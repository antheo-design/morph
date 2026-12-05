import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { EmittedFile, VerifyResult, VerifyStep, WebTarget } from '../../src/types.js';
import { FIXTURES, PACKAGE_ROOT } from '../helpers.js';

// layout, layoutId and drag (v0.2 M2) in a real browser against React, on the harness's virtual clock. Each layout step
// is shot at rest AND part-way through the move (a `wait` of 0 to 96 virtual ms after the click): a FLIP that matched
// only at rest would fail those. Svelte and Angular play them with motion's own animateLayout and drag (the engines
// React's motion components use); Vue plays layout and drag the same way (v-motion-layout, v-motion-drag), layoutId with
// motion-v.

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

/** Every step changed something in React, matched at 99% or more with the same DOM state; unmounted, nothing leaked. */
function assertPasses(r: VerifyResult, steps: VerifyStep[], targets: WebTarget[]): void {
  for (const s of r.steps ?? []) console.log(`  ${s.target} ${s.step}: ${(s.match * 100).toFixed(2)}%${s.failure ? ` ${s.failure}` : ''}`);
  assert.deepEqual(r.pageErrors, []);
  // React's own motion leaves its window resize listener (and a frame loop): reported as React's, not the conversion's
  assert.deepEqual(r.diagnostics.filter((d) => d.code !== 'react-unmount-leak'), []);
  assert.equal(r.steps?.length, steps.length * targets.length);
  for (const s of r.steps ?? []) {
    assert.equal(s.changedInReact, true, `${s.step}: a step that changes nothing in React proves nothing`);
    assert.equal(s.failure, undefined, `${s.target} ${s.step}`);
    assert.deepEqual(s.state, [], `${s.target} ${s.step}`);
    assert.ok(s.match >= 0.99, `${s.target} ${s.step}: ${(s.match * 100).toFixed(2)}%`);
  }
  for (const l of (r.leaks ?? []).filter((x) => x.framework !== 'react')) assert.ok(l.clean, `${l.framework} leaks: ${JSON.stringify(l.beyondReact)}`);
}

const PILL_STEPS: VerifyStep[] = [
  { name: 'click Documentation, shot at once', action: 'click', target: { role: 'tab', name: 'Documentation' }, wait: 0 },
  { name: '32 ms into the move', action: 'wait', wait: 32 },
  { name: '80 ms into the move', action: 'wait', wait: 48 },
  { name: 'at rest on Documentation', action: 'wait', wait: 600 },
  { name: 'click Pricing, 48 ms in', action: 'click', target: { role: 'tab', name: 'Pricing' }, wait: 48 },
  { name: 'click Home while the pill moves, 16 ms in', action: 'click', target: { role: 'tab', name: 'Home' }, wait: 16 },
  { name: '64 ms into the redirected move', action: 'wait', wait: 48 },
  { name: 'at rest on Home', action: 'wait', wait: 600 },
];

test('layoutId: the 3-tab pill moves like React in Vue 3, Svelte 5 and Angular, mid-flight and at rest, unmount clean', { timeout: 300_000 }, async () => {
  const file = join(FIXTURES, 'LayoutPill.tsx');
  const r = await verify(file, { exportName: 'LayoutPill', targets: TARGETS, steps: PILL_STEPS, unmount: true });
  assertPasses(r, PILL_STEPS, TARGETS);
});

test('layoutId: without the layout action the mid-flight shots differ (the shots see the move)', { timeout: 300_000 }, async () => {
  const file = join(FIXTURES, 'LayoutPill.tsx');
  const compiled = await compile(file, { targets: ['svelte'] });
  const files: EmittedFile[] = (compiled.targets[0]?.files ?? []).map((f) => ({ ...f, contents: f.contents.replace(/use:motionLayout=\{\{[^]*?\n\}\}/, '') }));
  assert.ok(files.some((f) => f.path.endsWith('LayoutPill.svelte') && !f.contents.includes('use:motionLayout')), 'the action is taken out');
  const steps = PILL_STEPS.slice(0, 4);
  const r = await verify(file, { exportName: 'LayoutPill', targets: ['svelte'], files: { svelte: files }, steps });
  const by = new Map((r.steps ?? []).map((s) => [s.step, s.match]));
  console.log(`  without the action: ${[...by].map(([k, v]) => `${k} ${((v ?? 0) * 100).toFixed(2)}%`).join(', ')}`);
  // the pill jumps: the shots in the move differ from React's, the one at rest does not
  assert.ok((by.get('32 ms into the move') ?? 1) < 0.99);
  assert.ok((by.get('at rest on Documentation') ?? 0) >= 0.99);
});

test('layoutId: the benchmark tabs underline (useId layoutId) moves like React, mid-flight and at rest', { timeout: 300_000 }, async () => {
  const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'benchmark', 'manifest.json'), 'utf8')) as { components: { id: string; file: string; export: string; props: Record<string, unknown> }[] };
  const entry = manifest.components.find((c) => c.id === 'tabs');
  assert.ok(entry, 'the benchmark has its tabs');
  const steps: VerifyStep[] = [
    { name: 'click Overview, shot at once', action: 'click', target: { role: 'tab', name: 'Overview' }, wait: 0 },
    { name: '16 ms into the move', action: 'wait', wait: 16 },
    { name: '48 ms into the move', action: 'wait', wait: 32 },
    { name: '96 ms into the move', action: 'wait', wait: 48 },
    { name: 'at rest on Overview', action: 'wait', wait: 504 },
    { name: 'ArrowRight, 32 ms in', action: 'press', key: 'ArrowRight', wait: 32 },
    { name: 'at rest on Activity', action: 'wait', wait: 568 },
  ];
  const r = await verify(join(PACKAGE_ROOT, 'benchmark', entry.file), { exportName: entry.export, props: entry.props, targets: TARGETS, steps, unmount: true });
  assertPasses(r, steps, TARGETS);
});

test('layout: a switch knob (position) and a card that grows (size, layout="position" title) move like React in Vue 3, Svelte 5 and Angular', { timeout: 300_000 }, async () => {
  const steps: VerifyStep[] = [
    { name: 'switch on, shot at once', action: 'click', target: { role: 'switch', name: 'Wi-Fi' }, wait: 0 },
    { name: '16 ms into the slide', action: 'wait', wait: 16 },
    { name: '48 ms into the slide', action: 'wait', wait: 32 },
    { name: 'knob at rest', action: 'wait', wait: 600 },
    { name: 'open the card, 32 ms in', action: 'click', target: { text: 'Order summary' }, wait: 32 },
    { name: '96 ms into the growth', action: 'wait', wait: 64 },
    { name: 'card at rest open', action: 'wait', wait: 800 },
    { name: 'close the card, 48 ms in', action: 'click', target: { text: 'Order summary' }, wait: 48 },
    { name: 'card at rest closed', action: 'wait', wait: 800 },
  ];
  const r = await verify(join(FIXTURES, 'LayoutToggle.tsx'), { exportName: 'LayoutToggle', targets: TARGETS, steps, unmount: true });
  assertPasses(r, steps, TARGETS);
});

test('drag: constrained, elastic, x-only and snap-to-origin cards follow real pointer drags like React in Vue 3, Svelte 5 and Angular', { timeout: 300_000 }, async () => {
  const steps: VerifyStep[] = [
    { name: 'drag Held inside its box', action: 'drag', target: { text: 'Held' }, to: { dx: 60, dy: 30 }, moves: 6, duration: 120, wait: 400 },
    { name: 'drag Held past its right edge (elastic, then back to the edge)', action: 'drag', target: { text: 'Held' }, to: { dx: 160, dy: 0 }, moves: 8, duration: 160, wait: 0 },
    { name: 'Held 48 ms after release', action: 'wait', wait: 48 },
    { name: 'Held at rest on its edge', action: 'wait', wait: 800 },
    { name: 'drag Spring away (whileDrag grows it), released', action: 'drag', target: { text: 'Spring' }, to: { dx: 120, dy: 40 }, moves: 6, duration: 120, wait: 32 },
    { name: 'Spring 96 ms into its way back', action: 'wait', wait: 64 },
    { name: 'Spring at rest at its origin', action: 'wait', wait: 1000 },
    { name: 'drag Slide on x only, past its end', action: 'drag', target: { text: 'Slide' }, to: { dx: 260, dy: -40 }, moves: 8, duration: 160, wait: 600 },
  ];
  const r = await verify(join(FIXTURES, 'DragCards.tsx'), { exportName: 'DragCards', targets: TARGETS, steps, unmount: true, width: 480, height: 360 });
  assertPasses(r, steps, TARGETS);
});

test('drag: momentum (React default) glides on after a fling and stops in its constraints like React, mid-glide too', { timeout: 300_000 }, async () => {
  const steps: VerifyStep[] = [
    { name: 'fling right and down, shot at release', action: 'drag', target: { text: 'Fling' }, to: { dx: 120, dy: 40 }, moves: 4, duration: 64, wait: 0 },
    { name: '48 ms into the glide', action: 'wait', wait: 48 },
    { name: '160 ms into the glide', action: 'wait', wait: 112 },
    { name: 'at rest after the glide', action: 'wait', wait: 1500 },
    { name: 'fling past the right edge, 32 ms in', action: 'drag', target: { text: 'Fling' }, to: { dx: 200, dy: 0 }, moves: 4, duration: 48, wait: 32 },
    { name: '128 ms into the bounce at the edge', action: 'wait', wait: 96 },
    { name: 'at rest on the edge', action: 'wait', wait: 1500 },
  ];
  const r = await verify(join(FIXTURES, 'DragFling.tsx'), { exportName: 'DragFling', targets: TARGETS, steps, unmount: true });
  assertPasses(r, steps, TARGETS);
});
