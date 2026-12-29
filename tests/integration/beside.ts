import assert from 'node:assert/strict';
import { compileFile } from '../../src/pipeline.js';
import type { Target } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { firstDifference, load, play } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

const SIDES = {
  vue: { run: playVue, plainly: vuely },
  svelte: { run: playSvelte, plainly: sveltely },
  angular: { run: playAngular, plainly: angularly },
} as const;
type Web = keyof typeof SIDES;
const WEB: Web[] = ['vue', 'svelte', 'angular'];

export interface Beside {
  props?: Record<string, unknown>;
  /** how much is pressed and typed in each of them, one after the other */
  actions?: number;
  /** the callbacks React calls by another name than the output does */
  ownNames?: Record<string, string>;
  /** codes of warnings that are meant to be there */
  says?: string[];
  targets?: Web[];
}

export type Converted = Partial<Record<Web, Record<string, string>>>;

async function converted(files: Record<string, string>, entry: string, targets: Web[], says: string[]): Promise<{ made: Converted; react: () => Promise<Record<string, unknown>>; remove: () => void }> {
  const project = tempProject(files);
  const result = await compileFile(project.file(entry), { root: project.dir, targets: targets as Target[], typecheck: false }).catch((e: unknown) => {
    project.remove();
    throw e;
  });
  const made: Converted = {};
  for (const x of result.targets) {
    assert.deepEqual([...new Set(x.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${says.includes(d.code) ? '' : d.message}`))].filter((d) => !says.some((s) => d === `${s}: `)), [], x.target);
    made[x.target as Web] = Object.fromEntries(x.files.map((f) => [f.path, f.contents]));
  }
  return { made, react: () => load(files[entry]!, project.file(entry), null), remove: project.remove };
}

const mainOf = (target: Web, files: Record<string, string>, entry: string): string => {
  const name = entry.replace(/^.*\//, '').replace(/\.tsx$/, '');
  if (target !== 'angular') return Object.keys(files).find((f) => f.endsWith(`${name}.${target}`)) ?? '';
  return Object.keys(files).find((f) => new RegExp(`export class ${name}(Component)?\\b`).test(files[f]!)) ?? '';
};

/**
 * Converts a component (the default export of its file, called as the file is) and plays it beside React: everything in it
 * is pressed and typed into, and after each step both have to show the same and to have told the same.
 */
export async function besideReact(files: Record<string, string>, entry: string, { props = {}, actions = 10, ownNames, says = [], targets = WEB }: Beside = {}): Promise<Converted> {
  const { made, react, remove } = await converted(files, entry, targets, says);
  try {
    const inReact = await play((await react()).default as Parameters<typeof play>[0], props, actions);
    for (const target of targets) {
      const { run, plainly } = SIDES[target];
      const output = made[target]!;
      const apart = firstDifference(plainly(inReact), plainly(await run({ files: output, main: mainOf(target, output, entry), props, actions, ...(ownNames ? { ownNames } : {}) })));
      assert.equal(apart, null, `${target} ${JSON.stringify(apart, null, 1)}\n${Object.values(output).join('\n')}`);
    }
  } finally {
    remove();
  }
  return made;
}

/** Converts a component that React refuses to render, and says that each output refuses as well, with the same words. */
export async function refusesLikeReact(files: Record<string, string>, entry: string, words: RegExp, { props = {}, says = [], targets = WEB }: Beside = {}): Promise<Converted> {
  const { made, react, remove } = await converted(files, entry, targets, says);
  try {
    const inReact = await play((await react()).default as Parameters<typeof play>[0], props, 0);
    assert.match(JSON.stringify(inReact.log), words, 'React renders it');
    for (const target of targets) {
      const output = made[target]!;
      await assert.rejects(SIDES[target].run({ files: output, main: mainOf(target, output, entry), props, actions: 0 }), words, `${target}\n${Object.values(output).join('\n')}`);
    }
  } finally {
    remove();
  }
  return made;
}
