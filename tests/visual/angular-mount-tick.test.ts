/**
 * The Angular page runs the component's after-render code at mount, as React's page runs its effects at once
 * (verify/bundle.ts angularEntry): a component whose effect starts a clock and draws from it shows the same first
 * frame in both. Before the page ran the application's tick, Angular's afterNextRender waited one frame (16 ms), and
 * these stripes, moving a pixel per millisecond, drew half a period off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import { FIXTURES } from '../helpers.js';

test('angular page: after-render code runs at mount, as React effects do', { timeout: 180_000 }, async () => {
  const file = join(FIXTURES, 'MountClock.tsx');
  const compiled = await compile(file, { targets: ['angular'] });
  const ng = compiled.targets[0];
  assert.ok(ng);
  assert.equal(ng.status, 'clean', JSON.stringify(ng.diagnostics));
  const r = await verify(file, { exportName: 'MountClock', targets: ['angular'], compiled, states: ['idle'], steps: [{ name: 'a frame on', action: 'wait', wait: 100 }] });
  assert.deepEqual(r.pageErrors, []);
  const idle = r.comparisons.find((c) => c.target === 'angular' && c.state === 'idle');
  assert.ok(idle, 'idle compared');
  assert.ok(idle.match >= 0.99, `idle ${idle.match}`);
  const step = r.steps?.find((s) => s.target === 'angular');
  assert.ok(step && step.changedInReact, 'the stripes moved in React');
  assert.ok(step.match >= 0.99, `step ${step.match}`);
});
