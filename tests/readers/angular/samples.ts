import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { FormUnit, Unread } from '../../../src/form/types.js';
import { compile } from '../../../src/index.js';
import { readAngular } from '../../../src/readers/angular/index.js';
import { PACKAGE } from '../side-by-side.js';

/** What the Angular reader is tested on: components written by hand, and what Morph makes of its benchmark. */
export interface Source {
  id: string;
  files: Record<string, string>;
}

const SAMPLES = join(PACKAGE, 'tests', 'fixtures', 'readers-angular');
const BENCHMARK = join(PACKAGE, 'benchmark');

function filesIn(folder: string): Record<string, string> {
  const all = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? all(join(dir, n)) : [join(dir, n)]));
  return Object.fromEntries(all(folder).map((p) => [relative(folder, p).replace(/\\/g, '/'), readFileSync(p, 'utf8').replaceAll('\r\n', '\n')]));
}

/** Every folder of samples: `main.ts` with what it imports and names. */
export const samples = (): Source[] => readdirSync(SAMPLES).map((id) => ({ id, files: filesIn(join(SAMPLES, id)) }));

interface Entry {
  id: string;
  file: string;
  export: string;
  props?: Record<string, unknown>;
  children?: string;
}
export const { components: BENCHMARKED } = JSON.parse(readFileSync(join(BENCHMARK, 'manifest.json'), 'utf8')) as { components: Entry[] };

/** One component of the benchmark as Morph writes it for Angular, with the files that go with it. */
export async function converted(c: Entry): Promise<Source> {
  const made = await compile(join(BENCHMARK, c.file), { targets: ['angular'], validate: false });
  const files = (made.targets.find((x) => x.target === 'angular')?.files ?? []).filter((f) => f.kind !== 'report');
  return { id: c.id, files: Object.fromEntries(files.map((f) => [f.path, f.contents])) };
}

/** The unit of every script file. */
export function unitsOf(files: Record<string, string>): Map<string, FormUnit> {
  const all = new Map(Object.entries(files));
  return new Map([...all].filter(([f]) => f.endsWith('.ts')).map(([file, code]) => [file, readAngular({ file, code, files: all })]));
}

/** One file with one component, read alone. */
export const read = (code: string, files: Record<string, string> = {}): FormUnit => readAngular({ file: 'main.ts', code, files: new Map(Object.entries({ ...files, 'main.ts': code })) });

/** A component around a template and the members of its class. */
export function component(template: string, members = '', { imports = '', meta = '', above = '' } = {}): string {
  const names = new Set([...`${members} ${above}`.matchAll(/\b(signal|computed|input|output|model|linkedSignal|effect|afterRenderEffect|afterNextRender|afterEveryRender|untracked|viewChild|viewChildren|contentChild|inject|DestroyRef|ElementRef|InjectionToken|Injectable)\b/g)].map((m) => m[1]!));
  return `import { ${['Component', ...names].join(', ')} } from '@angular/core';\n${imports}\n${above}\n@Component({ selector: 'ui-a', host: { style: 'display: contents' }, ${meta} template: \`${template}\` })\nexport class A {\n${members}\n}\n`;
}

export function unreadIn(units: ReadonlyMap<string, FormUnit>): (Unread & { file: string })[] {
  return [...units].flatMap(([file, unit]) => unit.unread.map((u) => ({ ...u, file })));
}
