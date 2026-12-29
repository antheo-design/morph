import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, verify } from '../../../src/index.js';
import type { Diagnostic, VerifyStep, WebTarget } from '../../../src/types.js';
import { siteFile } from '../site-root.js';
import { QUESTIONS, TREE } from './agents-content.js';

/**
 * Site files whose only blocker on 0.3.8 was markup reached through a script value (`jsx-in-script`), converted in
 * 0.3.9 and rendered beside React on the targets each one was refused on:
 *
 * - AgentTree (Vue, Angular): its tree helper `renderNode` reads the file's element constants (`IconChevron`), renders
 *   `Roll`, a small component of the file, and a UI SDK part; Vue draws it with `h()`. Angular refuses it since it was
 *   built anew, because the helper calls itself: the case holds that it says so.
 * - MoodPals (Vue, Svelte): the face's render helper `dots(rx, ry, shine = true)` has a default parameter.
 * - QuickQuestions (Svelte, Angular): the module helper `words(text, from = 0)` has a default parameter.
 * - SplitMorph (Angular): `renderSplitIcon` renders a Lucide icon it picks from its arguments (`const Icon =
 *   ICONS[icon]`); it is a function of the class returning template-bank values.
 * - ToggleChecklist (Vue, Svelte, Angular): `const iconEl = renderHeaderIcon(icon)` is tested (`{iconEl && …}`), the
 *   test the helper's own tests; on Angular the helper picks its icon as SplitMorph's does.
 * - StepsSlider (Vue, Svelte): `customNode` is built from calls of the component's own render helper `shapeBox`.
 *
 * Each case asserts that the conversion reports no error and no type error, that the rest state and every step match
 * React at 99% or more with the step carried out, that the DOM facts are React's and that the page logs no error.
 *
 * Run one case: node --test --test-name-pattern="AgentTree in vue" .test-build/tests/site/visual/element-values-site.test.js
 */
interface Case {
  name: string;
  path: string[];
  exportName: string;
  targets: WebTarget[];
  props: Record<string, unknown>;
  steps: VerifyStep[];
  width: number;
  height: number;
  /** type errors of the file's other code, which the conversion had never reached before (it was refused): said, not hidden */
  knownTypeErrors?: Partial<Record<WebTarget, RegExp>>;
  /** the component is as wide as its box (`width: 100%`): it gets the viewport */
  fill?: boolean;
  /** targets that do not take what the component is written as today, and what is said about it */
  refused?: Partial<Record<WebTarget, RegExp>>;
  /** a step measured below 99% for a reason that is not the conversion's markup, explained at the case */
  below?: Record<string, number>;
}

/** MoodPals' rigs (a querySelectorAll typed by a variable, a sound engine made lazily, a prop art's optional values
 * written in place): none is markup, all are code 0.3.8 refused the file before reaching */
const MOOD_PALS_TYPES = /TS2344: Type 'HTMLElement' does not satisfy the constraint|TS2339: Property 'dispose' does not exist|TS2345: Argument of type '\(\) => \{ unlock|TS18050: The value 'undefined' cannot be used here|TS2872: This kind of expression is always truthy/;

const CASES: Case[] = [
  {
    name: 'AgentTree',
    path: ['agents', 'agent-tree', 'AgentTree.tsx'],
    exportName: 'AgentTree',
    targets: ['vue', 'angular'],
    props: { ...TREE, calm: true },
    // since it was built anew its helper calls itself for the branches of a branch
    refused: { angular: /renderNode renders itself \(a tree\)/ },
    steps: [
      { name: 'fold a branch', action: 'click', target: { selector: '.atr-fold[aria-label*="Coder"]' }, wait: 800 },
      { name: 'select a row', action: 'click', target: { selector: '[data-node-id="copy"] .atr-name' }, wait: 800 },
    ],
    width: 820,
    height: 720,
  },
  {
    name: 'MoodPals',
    path: ['creative', 'moods', 'mood-pals', 'MoodPals.tsx'],
    exportName: 'MoodPals',
    targets: ['vue', 'svelte'],
    props: { idle: false, loop: false },
    knownTypeErrors: { vue: MOOD_PALS_TYPES, svelte: MOOD_PALS_TYPES },
    fill: true,
    steps: [
      { name: 'key: ArrowRight', action: 'press', key: 'ArrowRight', target: { role: 'listbox' }, wait: 1500 },
      { name: 'key: ArrowRight again', action: 'press', key: 'ArrowRight', target: { role: 'listbox' }, wait: 1500 },
    ],
    width: 720,
    height: 520,
  },
  {
    name: 'QuickQuestions',
    path: ['agents', 'quick-questions', 'QuickQuestions.tsx'],
    exportName: 'QuickQuestions',
    targets: ['svelte', 'angular'],
    props: { ...QUESTIONS, autoAdvance: false },
    steps: [
      { name: 'pick an option', action: 'click', target: { text: 'Cart only' }, wait: 1500 },
      { name: 'next question', action: 'click', target: { selector: '.qc-next' }, wait: 1500 },
    ],
    width: 640,
    height: 560,
  },
  {
    name: 'SplitMorph',
    path: ['interactions', 'split-morph', 'SplitMorph.tsx'],
    exportName: 'SplitMorph',
    targets: ['angular'],
    props: {},
    steps: [
      { name: 'open the split', action: 'click', target: { selector: '.sm-btn-idle' }, wait: 1500 },
    ],
    // the Confirm button appears under the resting pointer: the Angular output takes its hover (1.03 scale, deeper fill),
    // React's does not until the pointer moves (97.97%, the Confirm button's outline and fill only). The icon is not on screen then.
    below: { 'open the split': 0.97 },
    width: 480,
    height: 280,
  },
  {
    name: 'ToggleChecklist',
    path: ['interactions', 'toggle-checklist', 'ToggleChecklist.tsx'],
    exportName: 'ToggleChecklist',
    targets: ['vue', 'svelte', 'angular'],
    props: {},
    steps: [{ name: 'open the list', action: 'click', target: { selector: '.tc-head-main' }, wait: 1200 }],
    width: 520,
    height: 560,
  },
  {
    name: 'StepsSlider',
    path: ['sliders', 'sliders', 'steps.tsx'],
    exportName: 'StepsSlider',
    targets: ['vue', 'svelte'],
    props: { thumb: 'pill' },
    steps: [
      { name: 'key: ArrowRight', action: 'press', key: 'ArrowRight', target: { role: 'slider' }, wait: 1200 },
      { name: 'key: End', action: 'press', key: 'End', target: { role: 'slider' }, wait: 1200 },
    ],
    width: 560,
    height: 300,
  },
];

const said = (d: Diagnostic): string => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`;
const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;

for (const c of CASES) {
  for (const target of c.targets) {
    test(`element values: ${c.name} in ${target} matches React (rest and its steps)`, { timeout: 600_000 }, async () => {
      const file = siteFile(...c.path);
      const compiled = await compile(file, { targets: [target] });
      const result = compiled.targets.find((x) => x.target === target);
      assert.ok(result, `${target} was compiled`);
      const known = c.knownTypeErrors?.[target];
      const refusal = c.refused?.[target];
      if (refusal) {
        assert.equal(result.status, 'unsupported');
        assert.match(result.diagnostics.filter((d) => d.severity === 'error').map(said).join('\n'), refusal, 'it is refused, and says why');
        return;
      }
      assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error' || (d.code === 'type-error' && !known?.test(d.message))).map(said), [], 'no error and no type error but the known ones');
      assert.ok(result.validated, 'passes its compiler and the strict type check');

      const r = await verify(file, { exportName: c.exportName, props: c.props, targets: [target], compiled, states: ['idle'], steps: c.steps, width: c.width, height: c.height, ...(c.fill ? { fill: true } : {}) });
      const ran = r.steps ?? [];
      console.log(`  ${c.name}/${target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

      const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
        .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
        .map((s) => `${s.framework} ${s.label}`);
      assert.deepEqual(blank, [], 'no blank render');
      assert.equal(r.comparisons.length, 1, `rest compared: ${r.diagnostics.map((d) => d.message).join(' | ')}`);
      assert.equal(ran.length, c.steps.length, 'every step compared');
      assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
      assert.deepEqual(ran.filter((s) => !s.changedInReact).map((s) => s.step), [], 'every step changes the React render');
      const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
        .filter((x) => !(x.match >= (c.below?.[x.label] ?? 0.99)))
        .map((x) => `${x.label} ${pct(x.match)}`);
      assert.deepEqual(below, [], `${target}: every state and step matches React at 99% or more`);
      assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} react=${m.react} ${target}=${m.actual}`)), [], "the DOM facts are React's after every step");
      assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    });
  }
}
