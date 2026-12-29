import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * shadcn/ui components over Radix primitives (tests/fixtures/radix, MIT, see LICENSE-shadcn.md) on Angular: React renders
 * real Radix; Angular renders `@radix-ng/primitives` directives (or Radix's own element, for a plain part) through morph's
 * map (targets/angular/radix). The same assertions as tests/visual/radix.test.ts, in the same order:
 *   1. the conversion has no error and no type error (a refused or gated case instead carries the react-library error
 *      that says why, and is not verified);
 *   2. the idle render and every scripted step match React's shot (99% at the 0.1 threshold), with no allowance, and
 *      every step changes the React render (or the step after an arrow key does);
 *   3. unmounting leaves nothing running that React does not;
 *   4. the DOM facts that differ from React's are exactly the ones disclosed in
 *      tests/fixtures/radix/dom-differences-angular.json;
 *   5. a case with disclosed differences carries a located radix-behaviour or radix-data warning, one with none none.
 *
 * Run one case: node --test --test-name-pattern="radix angular: Toggle" .test-build-<you>/tests/visual/radix-angular.test.js
 */
const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');
const FIXTURES = ['Toggle', 'Separator', 'Label', 'Switch', 'Progress', 'ProgressValue', 'AspectRatio', 'ToggleGroup', 'ToggleGroupContext', 'Accordion', 'RadioGroup', 'Checkbox', 'ToggleGroupSplit', 'DirectionDirect', 'DialogPlain', 'Sheet', 'Popover'];

interface Difference {
  step: string;
  fact: string;
  react: string | null;
  actual: string | null;
}

type Disclosure = { why?: string; differences: Difference[] } | { refused: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';

function toDifference(v: unknown, where: string): Difference {
  assert.ok(isRecord(v), `${where}: a difference is an object`);
  assert.deepEqual(Object.keys(v).sort(), ['actual', 'fact', 'react', 'step'], `${where}: a difference has exactly step, fact, react, actual`);
  const { step, fact, react, actual } = v;
  assert.ok(typeof step === 'string' && typeof fact === 'string' && isNullableString(react) && isNullableString(actual), `${where}: step and fact are strings, react and actual strings or null`);
  return { step, fact, react, actual };
}

function toDisclosure(v: unknown, where: string): Disclosure {
  assert.ok(isRecord(v), `${where}: missing from dom-differences-angular.json`);
  if ('refused' in v) {
    assert.deepEqual(Object.keys(v), ['refused'], `${where}: a refused case has exactly refused`);
    const { refused } = v;
    assert.ok(typeof refused === 'string' && refused.trim().length > 0, `${where}: a refused case says why`);
    return { refused };
  }
  const { why, differences } = v;
  assert.ok(Array.isArray(differences), `${where}: differences is a list`);
  const list = differences.map((d, i) => toDifference(d, `${where}[${i}]`));
  if (list.length) {
    assert.deepEqual(Object.keys(v).sort(), ['differences', 'why'], `${where}: a case with differences has exactly why and differences`);
    assert.ok(typeof why === 'string' && why.trim().length > 0, `${where}: a case with differences says why`);
    return { why, differences: list };
  }
  assert.deepEqual(Object.keys(v), ['differences'], `${where}: a case with no differences has no why`);
  return { differences: list };
}

function readDisclosures(): Map<string, Disclosure> {
  const parsed: unknown = JSON.parse(readFileSync(join(RADIX, 'dom-differences-angular.json'), 'utf8'));
  assert.ok(isRecord(parsed), 'dom-differences-angular.json is an object');
  assert.deepEqual(Object.keys(parsed).sort(), [...FIXTURES].sort(), 'dom-differences-angular.json has exactly the fixtures');
  return new Map(FIXTURES.map((name) => [name, toDisclosure(parsed[name], name)]));
}

const normalise = (list: Difference[]): Difference[] =>
  [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0));

const moves = (step: VerifyStep | undefined): boolean => step?.action === 'press' && /^Arrow/.test(step.key);

test('radix angular: dom-differences-angular.json covers every fixture, each difference with its why', () => {
  assert.equal(readDisclosures().size, FIXTURES.length);
});

for (const name of FIXTURES) {
  test(`radix angular: ${name} matches React (idle, steps, unmount, DOM differences disclosed)`, { timeout: 240_000 }, async () => {
    const disclosed = readDisclosures().get(name);
    assert.ok(disclosed, `${name} is in dom-differences-angular.json`);
    const file = join(RADIX, `${name}.tsx`);
    const steps = JSON.parse(readFileSync(join(RADIX, `${name}.steps.json`), 'utf8')) as VerifyStep[];

    // 1. conversion
    const compiled = await compile(file, { targets: ['angular'] });
    const result = compiled.targets.find((x) => x.target === 'angular');
    assert.ok(result, 'angular was compiled');
    if ('refused' in disclosed) {
      const why = result.diagnostics.filter((d) => d.severity === 'error' && d.code === 'react-library' && d.line !== undefined && d.message.includes(disclosed.refused));
      assert.equal(why.length, 1, `${name}: the conversion is refused with a located react-library error saying why`);
      assert.notEqual(result.status, 'clean', `${name}: a refused conversion is not clean`);
      return;
    }
    assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error'), [], 'no error-level diagnostic');
    assert.deepEqual(result.diagnostics.filter((d) => d.code === 'type-error'), [], 'no type-error warning');
    const said = result.diagnostics.filter((d) => d.severity === 'warning' && (d.code === 'radix-behaviour' || d.code === 'radix-data')).map((d) => `${d.code} ${d.line ?? '(no line)'}: ${d.message}`);

    const r = await verify(file, { exportName: `${name}Demo`, targets: ['angular'], compiled, states: ['idle'], steps, unmount: true });
    const ran = r.steps ?? [];
    const leaks = (r.leaks ?? []).filter((l) => l.framework === 'angular');
    const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;
    console.log(`  ${name}/angular: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

    // 2. pixels
    assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
      .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
      .map((s) => `${s.framework} ${s.label}`);
    assert.deepEqual(blank, [], 'no blank render');
    assert.equal(r.comparisons.length, 1, `idle compared: ${r.diagnostics.map((d) => d.message).join(' | ')}`);
    assert.equal(ran.length, steps.length, 'every step compared');
    assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
    const proves = ran.filter((s) =>
      !moves(steps[s.index]) ? !s.changedInReact : !s.changedInReact && ran.find((x) => x.index > s.index && !moves(steps[x.index]))?.changedInReact !== true,
    );
    assert.deepEqual(proves.map((s) => s.step), [], 'every step changes the React render (or the step after an arrow key does)');
    const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
      .filter((x) => !(x.match >= 0.99))
      .map((x) => `${x.label} ${pct(x.match)}`);
    assert.deepEqual(below, [], 'angular: every state and step matches React at 99% or more');

    // 3. unmount
    assert.equal(leaks.length, 1, 'the unmount was measured');
    for (const l of leaks) assert.equal(l.clean, true, `angular leaves running after unmount: ${JSON.stringify(l.beyondReact)}`);

    // 4. DOM facts
    const found = ran.flatMap((s) => s.state.map((m) => ({ step: s.step, fact: m.fact, react: m.react, actual: m.actual })));
    assert.deepEqual(normalise(found), normalise(disclosed.differences), `${name}: the DOM differences from React are exactly the ones in dom-differences-angular.json`);

    // 5. said as a warning exactly when something differs
    if (disclosed.differences.length) {
      assert.ok(said.length > 0, `${name}: the disclosed differences are said as a warning`);
      assert.ok(said.every((s) => !s.includes('(no line)')), `${name}: every such warning is located`);
    } else assert.deepEqual(said, [], `${name}: no behaviour warning where nothing differs`);
  });
}
