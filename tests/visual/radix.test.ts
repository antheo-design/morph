import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { VerifyStep, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * shadcn/ui components over Radix primitives (tests/fixtures/radix, MIT, see LICENSE-shadcn.md), each with a small demo.
 * React renders real Radix; Vue renders reka-ui and Svelte bits-ui, through morph's maps of Radix (ir/radix). Each case
 * runs to the end and then asserts, in this order:
 *   1. the conversion has no error and no type error (a refused case instead carries the react-library error that
 *      says why, and is not verified);
 *   2. the idle render and every scripted step match React's shot (99% at the 0.1 threshold), with no allowance;
 *   3. unmounting leaves nothing running that React does not, with no allowance;
 *   4. the DOM facts that differ from React's, over all steps, are exactly the ones disclosed for that fixture and target
 *      in tests/fixtures/radix/dom-differences.json (`[]` for a case that must match React fully). A disclosed
 *      difference that goes away fails as surely as a new one;
 *   5. the conversion carries a located radix-behaviour or radix-data warning exactly when the case has disclosed
 *      differences, so a known difference never comes out as a clean result.
 * The measured pixel values are printed for every case before anything is asserted.
 *
 * Run one case: node --test --test-name-pattern="radix: Dialog in vue" .test-build-<you>/tests/visual/radix.test.js
 */
const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');
const FIXTURES = [
  'Dialog',
  'Tabs',
  'Accordion',
  'Switch',
  'Checkbox',
  'DropdownMenu',
  'DropdownMenuChecks',
  'Popover', 'PopoverAnchor',
  'Select',
  'Tooltip',
  'Slider',
  'Progress',
  'AspectRatio',
  'Toggle',
  'Collapsible',
  'RadioGroup',
  'ToggleGroup',
  'AlertDialog',
  'HoverCard',
  'ScrollArea',
  'Direction',
  'Menubar',
  'NavigationMenu',
  'ContextMenu',
];
const TARGETS: WebTarget[] = ['vue', 'svelte'];

/** One DOM fact that differs from React's after a step, as recorded. */
interface Difference {
  step: string;
  fact: string;
  react: string | null;
  actual: string | null;
}

/**
 * The disclosed differences of one fixture on one target: none, or each one with why the library behaves so; or, for a
 * fixture the target refuses, the reason its refusal gives (`{ "refused": "<why>" }`).
 */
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
  assert.ok(isRecord(v), `${where}: missing from dom-differences.json`);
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

/** The whole file, read and checked; every fixture and target must be in it, and nothing else. */
function readDisclosures(): Map<string, Disclosure> {
  const parsed: unknown = JSON.parse(readFileSync(join(RADIX, 'dom-differences.json'), 'utf8'));
  assert.ok(isRecord(parsed), 'dom-differences.json is an object');
  assert.deepEqual(Object.keys(parsed).sort(), [...FIXTURES].sort(), 'dom-differences.json has exactly the fixtures');
  const out = new Map<string, Disclosure>();
  for (const name of FIXTURES) {
    const byTarget: unknown = parsed[name];
    assert.ok(isRecord(byTarget), `${name}: an object of targets`);
    assert.deepEqual(Object.keys(byTarget).sort(), [...TARGETS].sort(), `${name}: exactly the targets`);
    for (const target of TARGETS) out.set(`${name}/${target}`, toDisclosure(byTarget[target], `${name}/${target}`));
  }
  return out;
}

/** Order does not matter: both lists are compared sorted. */
const normalise = (list: Difference[]): Difference[] =>
  [...list].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : JSON.stringify(a) > JSON.stringify(b) ? 1 : 0));

/** An arrow key: it moves a highlight or focus, which the next step's result shows. */
const moves = (step: VerifyStep | undefined): boolean => step?.action === 'press' && /^Arrow/.test(step.key);

test('radix: dom-differences.json covers every fixture and target, each difference with its why', () => {
  assert.equal(readDisclosures().size, FIXTURES.length * TARGETS.length);
});

for (const name of FIXTURES) {
  for (const target of TARGETS) {
    test(`radix: ${name} in ${target} matches React (idle, steps, unmount, DOM differences disclosed)`, { timeout: 240_000 }, async () => {
      const disclosed = readDisclosures().get(`${name}/${target}`);
      assert.ok(disclosed, `${name}/${target} is in dom-differences.json`);
      const file = join(RADIX, `${name}.tsx`);
      const steps = JSON.parse(readFileSync(join(RADIX, `${name}.steps.json`), 'utf8')) as VerifyStep[];
      const exportName = `${name}Demo`;

      // 1. conversion
      const compiled = await compile(file, { targets: [target] });
      const result = compiled.targets.find((x) => x.target === target);
      assert.ok(result, `${target} was compiled`);
      if ('refused' in disclosed) {
        // not converted: a located react-library error says why, and nothing is verified
        const why = result.diagnostics.filter((d) => d.severity === 'error' && d.code === 'react-library' && d.line !== undefined && d.message.includes(disclosed.refused));
        assert.equal(why.length, 1, `${name}/${target}: the conversion is refused with a located react-library error saying why`);
        assert.notEqual(result.status, 'clean', `${name}/${target}: a refused conversion is not clean`);
        return;
      }
      const errors = result.diagnostics.filter((d) => d.severity === 'error');
      assert.deepEqual(errors, [], 'no error-level diagnostic');
      const typeErrors = result.diagnostics.filter((d) => d.code === 'type-error');
      assert.deepEqual(typeErrors, [], 'no type-error warning');
      // a known difference from React is said where it arises (asserted last, so every measure is printed first)
      const said = result.diagnostics.filter((d) => d.severity === 'warning' && (d.code === 'radix-behaviour' || d.code === 'radix-data')).map((d) => `${d.code} ${d.line ?? '(no line)'}: ${d.message}`);

      const r = await verify(file, { exportName, targets: [target], compiled, states: ['idle'], steps, unmount: true });
      const ran = r.steps ?? [];
      const leaks = (r.leaks ?? []).filter((l) => l.framework === target);
      const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;
      console.log(`  ${name}/${target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

      // 2. pixels: every state and every step, every shortfall listed at once
      assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
      const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
        .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
        .map((s) => `${s.framework} ${s.label}`);
      assert.deepEqual(blank, [], 'no blank render');
      assert.equal(r.comparisons.length, 1, 'idle compared');
      assert.equal(ran.length, steps.length, 'every step compared');
      assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
      // a step that changes nothing in React proves nothing, except an arrow key that moves the highlight inside a
      // portal (too faint to see at the 0.1 threshold): the step after it picks what it moved to, and must change React
      const proves = ran.filter((s) =>
        !moves(steps[s.index]) ? !s.changedInReact : !s.changedInReact && ran.find((x) => x.index > s.index && !moves(steps[x.index]))?.changedInReact !== true,
      );
      assert.deepEqual(proves.map((s) => s.step), [], 'every step changes the React render (or the step after an arrow key does)');
      const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
        .filter((x) => !(x.match >= 0.99))
        .map((x) => `${x.label} ${pct(x.match)}`);
      assert.deepEqual(below, [], `${target}: every state and step matches React at 99% or more`);

      // 3. unmount
      assert.equal(leaks.length, 1, 'the unmount was measured');
      for (const l of leaks) assert.equal(l.clean, true, `${target} leaves running after unmount: ${JSON.stringify(l.beyondReact)}`);

      // 4. DOM facts: exactly the disclosed differences, no more and no fewer
      const found = ran.flatMap((s) => s.state.map((m) => ({ step: s.step, fact: m.fact, react: m.react, actual: m.actual })));
      assert.deepEqual(normalise(found), normalise(disclosed.differences), `${name}/${target}: the DOM differences from React are exactly the ones in dom-differences.json`);

      // 5. the conversion said them: a case with disclosed differences carries a located radix-behaviour or radix-data
      // warning, a case with none carries none (a user never gets a clean result for a known difference)
      if (disclosed.differences.length) {
        assert.ok(said.length > 0, `${name}/${target}: the disclosed differences are said as a warning`);
        assert.ok(said.every((s) => !s.includes('(no line)')), `${name}/${target}: every such warning is located`);
      } else assert.deepEqual(said, [], `${name}/${target}: no behaviour warning where nothing differs`);
    });
  }
}
