import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, verify } from '../../../src/index.js';
import type { Diagnostic, VerifyStep, WebTarget } from '../../../src/types.js';
import { siteFile } from '../site-root.js';

/**
 * The site's components whose only blocker on 0.3.8 was markup held at module level (`module-jsx`), converted and
 * rendered beside React with their own defaults (so the module's own icons and words are what renders):
 * - SpanCascade (Vue, Svelte, Angular), MemoryLedger (Vue, Svelte) and ProofChip (Vue): an `ICONS` table of elements
 *   read through a component's function that picks one by its argument (`const ic = (name) => icons?.[name] ?? ICONS[name]`);
 * - MemoryLedger and StarterPrompts (Vue, Svelte): a module function that splits text into word spans, each with a
 *   custom property (`style={{ '--ml-wi': wi } as CSSProperties}`), StarterPrompts' read as a member of what it returns
 *   (`{wordNodes(…).nodes}`);
 * - SelectField (Vue, Svelte): its icons are components a module factory makes (`export const IconChevron = make(<path/>)`).
 *
 * Once converted, four of them rendered other than React on Vue (and SelectField on Svelte too), each for an output fault
 * fixed with them (tests/unit/converted-not-wrong.test.ts): SelectField's list never opened (an effect on a live member
 * of a hook's object ran once), ProofChip was blank (a row value after a tag test was computed for every row),
 * StarterPrompts went blank on its ghost line (a module builder in a private component written in place printed as
 * text), and MemoryLedger's fields never took the focus (a callback ref ran before the parent's `inert` was patched).
 *
 * Each case asserts that the conversion has no error (the type warnings a partial file has are printed), that the state
 * at rest and every step match React's shot at 99% or more (a step React carries out is carried out), that the DOM facts
 * after each step are React's and that the page logs no error. The components' own scripts are discovered on the React
 * page (auto steps, at most 8); SpanCascade (selecting a span, the arrow keys) and SelectField (open, two arrow keys,
 * Enter) have written ones.
 *
 * Run one case: node --test --test-name-pattern="SpanCascade in vue" .test-build/tests/site/visual/module-markup-site.test.js
 */
interface Case {
  name: string;
  path: string[];
  exportName: string;
  targets: WebTarget[];
  props?: Record<string, unknown>;
  steps?: VerifyStep[];
  width?: number;
  height?: number;
}

const CASES: Case[] = [
  {
    name: 'SpanCascade',
    path: ['agents', 'span-cascade', 'SpanCascade.tsx'],
    exportName: 'SpanCascade',
    targets: ['vue', 'svelte', 'angular'],
    steps: [
      { name: 'select the tool span', action: 'click', target: { selector: '[data-span="order"]' }, wait: 1500 },
      { name: 'key: ArrowDown', action: 'press', key: 'ArrowDown', wait: 800 },
      { name: 'key: ArrowUp', action: 'press', key: 'ArrowUp', wait: 800 },
    ],
    width: 640,
    height: 640,
  },
  { name: 'MemoryLedger', path: ['agents', 'memory-ledger', 'MemoryLedger.tsx'], exportName: 'MemoryLedger', targets: ['vue', 'svelte'], width: 640, height: 720 },
  { name: 'StarterPrompts', path: ['agents', 'starter-prompts', 'StarterPrompts.tsx'], exportName: 'StarterPrompts', targets: ['vue', 'svelte'], width: 640, height: 640 },
  { name: 'ProofChip', path: ['agents', 'proof-chip', 'ProofChip.tsx'], exportName: 'ProofChip', targets: ['vue'], width: 560, height: 560 },
  {
    name: 'SelectField',
    path: ['kit', 'app-core', 'SelectField.tsx'],
    exportName: 'SelectField',
    targets: ['vue', 'svelte'],
    props: { label: 'Status', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }, { value: 'merged', label: 'Merged' }] },
    steps: [
      { name: 'open', action: 'click', target: { selector: 'button[aria-haspopup="listbox"]' }, wait: 600 },
      { name: 'key: ArrowDown', action: 'press', key: 'ArrowDown', wait: 300 },
      { name: 'key: ArrowDown again', action: 'press', key: 'ArrowDown', wait: 300 },
      { name: 'choose: Enter', action: 'press', key: 'Enter', wait: 800 },
    ],
    width: 420,
    height: 360,
  },
];

/** What a case shows that is not React's, each measured and explained in the 0.3.9 notes. */
const KNOWN: Record<string, { allowed?: RegExp; below?: Record<string, number> }> = {};

const said = (d: Diagnostic): string => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`;
const pct = (m: number): string => `${(m * 100).toFixed(2)}%`;

for (const c of CASES) {
  for (const target of c.targets) {
    test(`module markup: ${c.name} in ${target} matches React (rest and its steps)`, { timeout: 600_000 }, async () => {
      const file = siteFile(...c.path);
      const known = KNOWN[`${c.name}/${target}`] ?? {};
      const compiled = await compile(file, { targets: [target] });
      const result = compiled.targets.find((x) => x.target === target);
      assert.ok(result, `${target} was compiled`);
      assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'error').map(said), [], 'no error: the module markup converts');
      // the type warnings these files had before (a converted, partial file), listed, never errors
      const warned = result.diagnostics.filter((d) => d.code === 'type-error' || d.code === 'module-jsx').map(said);
      if (warned.length) console.log(`  ${c.name}/${target} (partial): ${warned.length} warning(s): ${warned.join(' | ').slice(0, 600)}`);
      assert.ok(result.validated, 'passes its compiler and the strict type check');

      const r = await verify(file, { exportName: c.exportName, props: c.props ?? {}, targets: [target], compiled, states: ['idle'], ...(c.steps ? { steps: c.steps } : { autoSteps: { maxSteps: 8 } }), width: c.width ?? 560, height: c.height ?? 560 });
      const ran = r.steps ?? [];
      console.log(`  ${c.name}/${target}: idle ${r.comparisons.map((x) => pct(x.match)).join(', ')}; ${ran.map((s) => `${s.step} ${pct(s.match)}`).join(', ')}`);

      const blank = [...r.shots.map((s) => ({ ...s, label: s.state })), ...(r.stepShots ?? []).map((s) => ({ ...s, label: s.step }))]
        .filter((s) => !(s.variance > 0 && s.box.width > 0 && s.box.height > 0))
        .map((s) => `${s.framework} ${s.label}`);
      assert.deepEqual(blank, [], 'no blank render');
      assert.equal(r.comparisons.length, 1, 'rest compared');
      if (c.steps) assert.equal(ran.length, c.steps.length, 'every step compared');
      assert.deepEqual(ran.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`), [], 'every step was carried out');
      const below = [...r.comparisons.map((x) => ({ label: x.state, match: x.match })), ...ran.map((s) => ({ label: s.step, match: s.match }))]
        .filter((x) => !(x.match >= (known.below?.[x.label] ?? 0.99)))
        .map((x) => `${x.label} ${pct(x.match)}`);
      assert.deepEqual(below, [], `${target}: every state and step matches React at 99% or more`);
      assert.deepEqual(ran.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} react=${m.react} ${target}=${m.actual}`)), [], "the DOM facts are React's after every step");
      assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), [], 'no page error');
    });
  }
}
