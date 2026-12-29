import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compile } from '../../../src/index.js';
import type { FormUnit, Unread } from '../../../src/form/types.js';
import { CALLED, PACKAGE } from '../side-by-side.js';
import type { Files, Sample } from '../bundled.js';
import { unitsOf } from './beside.js';

/** What the Vue reader is tested on: samples written by hand, and what Morph makes of its benchmark. */
export interface Source {
  id: string;
  files: Files;
  main: string;
  props: Record<string, unknown>;
}

const SAMPLES = join(PACKAGE, 'tests', 'fixtures', 'readers-vue');
const BENCHMARK = join(PACKAGE, 'benchmark');

function filesIn(folder: string): Files {
  const all = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? all(join(dir, n)) : [join(dir, n)]));
  return Object.fromEntries(all(folder).map((p) => [relative(folder, p).replace(/\\/g, '/'), readFileSync(p, 'utf8').replaceAll('\r\n', '\n')]));
}

/** Every folder of samples: `Main.vue`, what it imports, and `props.json` with what it is given. */
export function samples(): Source[] {
  return readdirSync(SAMPLES).map((id) => {
    const { 'props.json': props = '{}', ...files } = filesIn(join(SAMPLES, id));
    return { id, files, main: 'Main.vue', props: JSON.parse(props) as Record<string, unknown> };
  });
}

interface Entry {
  id: string;
  file: string;
  export: string;
  props?: Record<string, unknown>;
  children?: string;
}
export const { components: BENCHMARKED } = JSON.parse(readFileSync(join(BENCHMARK, 'manifest.json'), 'utf8')) as { components: Entry[] };

/** One component of the benchmark as Morph writes it for Vue, with the files that go with it. */
export async function converted(c: Entry): Promise<Source> {
  const made = await compile(join(BENCHMARK, c.file), { targets: ['vue'], validate: false });
  const files = Object.fromEntries((made.targets.find((x) => x.target === 'vue')?.files ?? []).filter((f) => f.kind !== 'report').map((f) => [f.path, f.contents]));
  const main = Object.keys(files).find((f) => f === `${c.export}.vue` || f.endsWith(`/${c.export}.vue`));
  if (!main) throw new Error(`${c.id} was converted to ${Object.keys(files).join(', ')}, and none of these is ${c.export}.vue`);
  return { id: c.id, files, main, props: { ...c.props, ...(c.children === undefined ? {} : { children: c.children }) } };
}

export function unreadIn(units: ReadonlyMap<string, FormUnit>): (Unread & { file: string })[] {
  return [...units].flatMap(([file, unit]) => unit.unread.map((u) => ({ ...u, file })));
}

/** A source ready to be run: its function props write down their calls, under the names Vue has for them too. */
export function runnable(source: Source, units = unitsOf(source.files)): Sample {
  const all = units.get(source.main)!.components;
  const component = all.find((c) => c.isDefault) ?? all[0]!;
  const events = component.props.map((p) => p.name).filter((name) => /^on[A-Z]/.test(name));
  const text = Object.values(source.files).join('\n');
  const ownNames = Object.fromEntries(
    events.flatMap((name) => {
      const model = /^on([A-Z]\w*)Change$/.exec(name)?.[1]?.replace(/^./, (c) => c.toLowerCase());
      return model && new RegExp(`update:${model}\\b`).test(text) ? [[name, `onUpdate:${model}`]] : [];
    }),
  );
  return { files: source.files, main: source.main, props: { ...Object.fromEntries(events.map((name) => [name, CALLED])), ...source.props }, ownNames, actions: 24 };
}
