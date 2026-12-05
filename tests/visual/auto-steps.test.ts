import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { EmittedFile, VerifyResult, VerifyStep, WebTarget } from '../../src/types.js';
import { FIXTURES, PACKAGE_ROOT } from '../helpers.js';

// auto-steps (v0.2 M1) in a real browser: a script discovered on the React page alone, then compared in every target
// by the unchanged steps runner. The multi-control card is given a viewport tall enough to hold it with its disclosure
// open (a control half outside the viewport is never a candidate).

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];
const CONTROLS = join(FIXTURES, 'AutoControls.tsx');
const SIZE = { width: 480, height: 420 };

/** The discovered script of every run of the card: discovery reads the React page only, so they must all be equal. */
const discovered: VerifyStep[][] = [];

/** Every discovered step ran in every target and matched React at 99% or more with the same DOM state; nothing leaked. */
function assertPasses(r: VerifyResult, targets: WebTarget[]): void {
  const found = r.discoveredSteps ?? [];
  assert.ok(found.length >= 4, `only ${found.length} step(s) discovered: ${JSON.stringify(found)}`);
  assert.deepEqual(r.pageErrors, []);
  const steps = r.steps ?? [];
  assert.equal(steps.length, found.length * targets.length, 'every discovered step compared in every target');
  for (const s of steps) {
    assert.equal(s.failure, undefined, `${s.target} ${s.step}: ${s.failure}`);
    assert.ok(s.match >= 0.99, `${s.target} ${s.step}: ${(s.match * 100).toFixed(2)}% < 99%`);
    assert.deepEqual(s.state, [], `${s.target} ${s.step}: ${JSON.stringify(s.state)}`);
  }
  assert.equal(r.diagnostics.filter((d) => d.code === 'step-state').length, 0, JSON.stringify(r.diagnostics));
  assert.equal(r.diagnostics.filter((d) => d.severity === 'error').length, 0, JSON.stringify(r.diagnostics));
  assert.ok(r.minMatch >= 0.99, `minMatch ${r.minMatch}`);
  // unmounted: every target leaves nothing React does not leave
  const leaks = r.leaks ?? [];
  assert.equal(leaks.length, targets.length + 1);
  for (const l of leaks.filter((x) => x.framework !== 'react')) assert.ok(l.clean, `${l.framework} leaks: ${JSON.stringify(l.beyondReact)}`);
  console.log(`  ${r.exportName}: ${found.length} steps: ${found.map((s) => s.name).join(', ')}; lowest ${(r.minMatch * 100).toFixed(2)}%`);
}

test('auto-steps: a card of tabs, a switch, a field and a disclosure behaves like React in Vue 3, Svelte 5 and Angular', { timeout: 300_000 }, async () => {
  const r = await verify(CONTROLS, { exportName: 'AutoControls', targets: TARGETS, autoSteps: true, unmount: true, ...SIZE });
  assertPasses(r, TARGETS);
  const found = r.discoveredSteps ?? [];
  // each kind of control was reached, the revealed checkbox included
  for (const kind of [/^click tab /, /^ArrowRight on tab /, /^click switch /, /^Space on switch /, /^type into textbox /, /^click button "Show advanced"/, /checkbox/]) {
    assert.ok(found.some((s) => kind.test(s.name)), `${kind}: ${found.map((s) => s.name).join(', ')}`);
  }
  // every locator is framework-neutral: role and name, text, or a selector of tags and semantic attributes
  for (const s of found) {
    const target = 'target' in s ? s.target : undefined;
    if (target && 'selector' in target) assert.doesNotMatch(target.selector, /[.#]|data-v-|svelte-|_ng/);
  }
  discovered.push(found);
});

test('auto-steps: discovery is deterministic: the same component gives the same steps on every run', { timeout: 300_000 }, async () => {
  const a = await verify(CONTROLS, { exportName: 'AutoControls', targets: ['vue'], states: ['idle'], autoSteps: true, ...SIZE });
  const b = await verify(CONTROLS, { exportName: 'AutoControls', targets: ['vue'], states: ['idle'], autoSteps: true, ...SIZE });
  assert.ok((a.discoveredSteps ?? []).length >= 4);
  assert.deepEqual(b.discoveredSteps, a.discoveredSteps);
  // and the same as the three-target run's: the targets never take part in discovery
  for (const earlier of discovered) assert.deepEqual(a.discoveredSteps, earlier);
  discovered.push(a.discoveredSteps ?? []);
});

test('auto-steps: the benchmark tabs (framer-motion layoutId underline) behave like React in Vue 3, Svelte 5 and Angular', { timeout: 300_000 }, async () => {
  const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'benchmark', 'manifest.json'), 'utf8')) as { components: { id: string; file: string; export: string; props: Record<string, unknown> }[] };
  const entry = manifest.components.find((c) => c.id === 'tabs');
  assert.ok(entry, 'the benchmark has its tabs');
  const r = await verify(join(PACKAGE_ROOT, 'benchmark', entry.file), { exportName: entry.export, props: entry.props, targets: TARGETS, autoSteps: true, unmount: true });
  assertPasses(r, TARGETS);
  assert.ok((r.discoveredSteps ?? []).filter((s) => s.action === 'press' && s.key === 'ArrowRight').length >= 2);
});

test('auto-steps: a control a step reveals (a dialog\'s Close) is explored right after the step that revealed it', { timeout: 300_000 }, async () => {
  const r = await verify(join(FIXTURES, 'StepDialog.tsx'), { exportName: 'StepDialog', targets: ['vue'], states: ['idle'], autoSteps: true });
  // the trigger opens the dialog, its Close is tried next and closes it; Escape then changes nothing, so it is dropped
  assert.deepEqual(
    (r.discoveredSteps ?? []).map((s) => s.name),
    ['click button "Delete"', 'click button "Close"'],
  );
  for (const s of r.steps ?? []) {
    assert.equal(s.changedInReact, true, s.step);
    assert.ok(s.match >= 0.99 && s.state.length === 0, `${s.step}: ${(s.match * 100).toFixed(2)}% ${JSON.stringify(s.state)}`);
  }
});

test('auto-steps alone catch a Svelte switch that does not toggle (supplied in place of the output)', { timeout: 300_000 }, async () => {
  const compiled = await compile(CONTROLS, { targets: ['svelte'], typecheck: false });
  const svelte = compiled.targets.find((t) => t.target === 'svelte');
  assert.ok(svelte && svelte.status === 'clean');
  let sabotaged = 0;
  const files: EmittedFile[] = svelte.files.map((f) => {
    if (!f.path.endsWith('.svelte')) return f;
    // the switch's handler sets it off instead of toggling it
    const contents = f.contents.replace('onclick={() => email = !email}', () => {
      sabotaged++;
      return 'onclick={() => email = false}';
    });
    return { ...f, contents };
  });
  assert.equal(sabotaged, 1, 'the Svelte output had the switch handler to break');
  const r = await verify(CONTROLS, { exportName: 'AutoControls', targets: ['svelte'], files: { svelte: files }, autoSteps: true, unmount: true, ...SIZE });
  // the script is React's alone, so it is the one the honest targets passed
  assert.deepEqual(r.discoveredSteps, discovered[0] ?? r.discoveredSteps);
  // the first paint is the same: only the behaviour is broken
  for (const c of r.comparisons.filter((x) => x.state === 'idle')) assert.ok(c.match >= 0.99, `idle ${c.match}`);
  const toggle = (r.steps ?? []).find((s) => s.step.startsWith('click switch'));
  assert.ok(toggle, JSON.stringify(r.discoveredSteps));
  assert.equal(toggle.changedInReact, true);
  assert.ok(toggle.match < 0.99, `the dead switch still scored ${(toggle.match * 100).toFixed(2)}%`);
  assert.deepEqual(toggle.state, [{ fact: 'switch "Email alerts" aria-checked', react: 'true', actual: 'false' }]);
  assert.ok(r.minMatch < 0.99, `minMatch ${r.minMatch}`);
  assert.ok(r.diagnostics.some((d) => d.code === 'step-state' && d.target === 'svelte'), JSON.stringify(r.diagnostics));
  console.log(`  sabotaged svelte: lowest ${(r.minMatch * 100).toFixed(2)}%; ${toggle.step} ${(toggle.match * 100).toFixed(2)}%`);
});
