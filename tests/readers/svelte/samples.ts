import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { compile } from '../../../src/index.js';
import type { FormUnit, Unread } from '../../../src/form/types.js';
import type { Files, Sample } from '../bundled.js';
import { CALLED, PACKAGE } from '../side-by-side.js';
import { unitsOf } from './beside.js';

/** What the Svelte reader is tested on: samples written by hand in the styles of Svelte 5 and 4, and what Morph makes of its benchmark. */
export interface Source {
  id: string;
  files: Files;
  main: string;
  props: Record<string, unknown>;
}

const SAMPLES = join(PACKAGE, 'tests', 'fixtures', 'readers-svelte');
const BENCHMARK = join(PACKAGE, 'benchmark');

function filesIn(folder: string): Files {
  const all = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? all(join(dir, n)) : [join(dir, n)]));
  return Object.fromEntries(all(folder).map((p) => [relative(folder, p).replace(/\\/g, '/'), readFileSync(p, 'utf8').replaceAll('\r\n', '\n')]));
}

/** Every folder of samples: `Main.svelte`, what it imports, and `props.json` with what it is given. */
export function samples(): Source[] {
  return readdirSync(SAMPLES).map((id) => {
    const { 'props.json': props = '{}', ...files } = filesIn(join(SAMPLES, id));
    return { id, files, main: 'Main.svelte', props: JSON.parse(props) as Record<string, unknown> };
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

/** One component of the benchmark as Morph writes it for Svelte, with the files that go with it. */
export async function converted(c: Entry): Promise<Source> {
  const made = await compile(join(BENCHMARK, c.file), { targets: ['svelte'], validate: false });
  const files = Object.fromEntries((made.targets.find((x) => x.target === 'svelte')?.files ?? []).filter((f) => f.kind !== 'report').map((f) => [f.path, f.contents]));
  const main = Object.keys(files).find((f) => f === `${c.export}.svelte` || f.endsWith(`/${c.export}.svelte`));
  if (!main) throw new Error(`${c.id} was converted to ${Object.keys(files).join(', ')}, and none of these is ${c.export}.svelte`);
  return { id: c.id, files, main, props: { ...c.props, ...(c.children === undefined ? {} : { children: c.children }) } };
}

export function unreadIn(units: ReadonlyMap<string, FormUnit>): (Unread & { file: string })[] {
  return [...units].flatMap(([file, unit]) => unit.unread.map((u) => ({ ...u, file })));
}

/** What the form calls `onKeyDown` or `onCount` is `onkeydown`, or the event `count`, in the file; null for one only `bind:` hears. */
function ownName(name: string, text: string): string | null {
  const low = name.toLowerCase();
  const taken = text.slice(0, Math.max(0, text.indexOf('$props('))).split(/\blet \{/).pop()!;
  if (new RegExp(`\\b${low}\\b`).test(taken)) return low;
  if (new RegExp(`\\b${name}\\b`).test(text)) return name;
  if (new RegExp(`\\b${low}\\b`).test(text)) return low;
  const event = [...text.matchAll(/\bdispatch\('([\w-]+)'|\bon:([\w-]+)(?=[\s/>|])/g)].map((m) => (m[1] ?? m[2])!).find((e) => `on${e.replaceAll('-', '')}`.toLowerCase() === low);
  return event ? `on:${event}` : null;
}

/** A source ready to be run: its function props write down their calls, under the names Svelte has for them too. */
export function runnable(source: Source, units = unitsOf(source.files)): Sample {
  const component = units.get(source.main)!.components[0]!;
  const text = source.files[source.main]!;
  const events = component.props.map((p) => p.name).filter((name) => /^on[A-Z]/.test(name));
  const own = events.flatMap((name): [string, string][] => (ownName(name, text) ? [[name, ownName(name, text)!]] : []));
  return { files: source.files, main: source.main, props: { ...Object.fromEntries(own.map(([name]) => [name, CALLED])), ...source.props }, ownNames: Object.fromEntries(own), actions: 24 };
}
