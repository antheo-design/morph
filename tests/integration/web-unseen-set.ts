import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { compileFile } from '../../src/pipeline.js';
import type { WebTarget } from '../../src/types.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { unitsOf } from '../readers/angular/samples.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED, firstDifference, load, PACKAGE, play, type Run, type Step } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

/**
 * Shapes ordinary apps are written in that a web target came out wrong or incomplete on the first time: tests/fixtures/
 * web-unseen, with what is done to each component in cases.json. The page of React and the page of the output take the
 * same steps, then a run of presses and typing of their own, and have to show and do the same after each.
 */
interface Case {
  file: string;
  component: string;
  steps: Step[];
  /** the callbacks it is given: what they are called with is compared */
  spies?: string[];
  /** the codes of what the compiler has to say on a target; nothing means that the output does all of it */
  says?: Partial<Record<WebTarget, string[]>>;
  /** what is known to differ on a target, which is then only converted */
  differs?: Partial<Record<WebTarget, string>>;
  /** it uses a package this repository does not have: it is only converted, and its types are not checked */
  packages?: boolean;
}

const FIXTURES = join(PACKAGE, 'tests/fixtures/web-unseen');
const cases = JSON.parse(readFileSync(join(FIXTURES, 'cases.json'), 'utf8')) as Case[];
const TARGETS: readonly WebTarget[] = ['vue', 'svelte', 'angular'];
const PLAINLY = { vue: vuely, svelte: sveltely, angular: angularly };
const UNCHECKED = new Set(['type-error', 'validation-failed']);
/** how many presses of its own each run makes after the steps */
const OWN = 20;

/** The tests of one part of the set, a file on one target at a time. */
export function webUnseen(part: number, of: number): void {
  const files = [...new Set(cases.map((one) => one.file))].filter((_, i) => i % of === part);
  for (const file of files) {
    for (const target of TARGETS) test(`${file} on ${target} does what React does`, { skip: NO_PAGE }, () => run(file, target));
  }
}

async function run(file: string, target: WebTarget): Promise<void> {
  const path = join(FIXTURES, file);
  const { targets, analysis } = await compileFile(path, { targets: [target] });
  const made = targets[0]!;
  const files = Object.fromEntries(made.files.filter((f) => !f.encoding).map((f) => [f.path, f.contents]));
  for (const one of cases.filter((c) => c.file === file)) {
    const says = one.says?.[target] ?? [];
    const said = made.diagnostics.filter((d) => d.severity !== 'info' && !(one.packages && UNCHECKED.has(d.code)));
    assert.deepEqual([...new Set(said.map((d) => d.code))].sort(), says, JSON.stringify(said, null, 1));
    if (!one.packages) assert.equal(made.status, says.length ? 'partial' : 'clean');
    if (one.packages || one.differs?.[target]) continue;
    const name = analysis.components.find((c) => c.name === one.component)?.name ?? one.component;
    const props = Object.fromEntries((one.spies ?? []).map((spy) => [spy, CALLED]));
    const plans: ['steps' | 'own', readonly Step[] | number][] = [...(one.steps.length ? [['steps', one.steps] as ['steps', Step[]]] : []), ['own', OWN]];
    for (const [plan, actions] of plans) {
      const inReact = await play((await load(readFileSync(path, 'utf8'), path, null))[one.component] as Parameters<typeof play>[0], props, actions, undefined, undefined, true);
      const ran = await playOutput(target, files, name, props, actions);
      const apart = firstDifference(shown(PLAINLY[target](inReact)), shown(PLAINLY[target](ran)));
      assert.equal(apart, null, `${one.component}, ${plan}: ${JSON.stringify(apart, null, 1)}`);
    }
  }
}

/** The output of a conversion on a page of its own framework. */
async function playOutput(target: WebTarget, files: Record<string, string>, name: string, props: Record<string, unknown>, actions: readonly Step[] | number): Promise<Run> {
  const paths = Object.keys(files);
  const isClass = new RegExp(`^(?:export (?:default )?)?class ${name}\\b`, 'm');
  const main = target === 'angular' ? paths.find((path) => isClass.test(files[path]!)) : paths.find((path) => basename(path) === `${name}.${target}`);
  assert.ok(main, `${name} is in none of ${paths.join(', ')}`);
  const ownNames = Object.fromEntries(Object.keys(props).map((key) => [key, key]));
  const sample = { files, main, props, actions, ownNames, isDrawnFirst: true };
  if (target === 'vue') return playVue(sample);
  if (target === 'svelte') return playSvelte(sample);
  const units = new Map(unitsOf(files));
  const unit = units.get(main);
  assert.ok(unit);
  units.set(main, { ...unit, components: unit.components.filter((c) => c.name === name) });
  return playAngular(sample, units);
}

/** A page without the elements that only hold others and have no box (a portal's, or markup handed on in Angular). */
function withoutHolders(page: string): string {
  const open: boolean[] = [];
  return page.replace(/<(\/?)(?:div|span)\b([^>]*)>/g, (tag: string, end: string, attributes: string) => {
    if (!end) open.push(attributes.trim() === 'style="display: contents"');
    return (end ? open.pop() : open.at(-1)) ? '' : tag;
  });
}

/** A page without the spaces a formatter leaves at either end of a block, where a browser shows none. */
const BLOCK = 'button|div|p|li|ul|ol|h\\d|section|article|header|footer|main|nav|aside|form|td|th|tr|option|dt|dd|summary';
const shown = (run: Run): Run => ({
  log: run.log.map((step) => ({ ...step, page: withoutHolders(step.page).replace(/ (?:form)?action="javascript:throw[^"]*"/g, '').replace(new RegExp(`(<(?:${BLOCK})\\b[^>]*>) `, 'g'), '$1').replace(new RegExp(` (?=</(?:${BLOCK})>)`, 'g'), '') })),
});
