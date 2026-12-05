import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import type { LeakCounts, UnmountLeaks, VerifyResult, WebTarget } from '../../src/types.js';
import { FIXTURES } from '../helpers.js';

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];
const NOTHING: LeakCounts = { raf: 0, intervals: 0, timeouts: 0, listeners: [], observers: [] };

const counts = (l: UnmountLeaks): LeakCounts => ({ raf: l.raf, intervals: l.intervals, timeouts: l.timeouts, listeners: l.listeners, observers: l.observers });

function leaksOf(r: VerifyResult, framework: UnmountLeaks['framework']): UnmountLeaks {
  const entry = r.leaks?.find((l) => l.framework === framework);
  assert.ok(entry, `${framework} was not measured after unmount: ${JSON.stringify(r.diagnostics)}`);
  return entry;
}

/** Every framework really rendered the component (a page that never drew anything cannot pass a leak check). */
function assertRendered(r: VerifyResult, frameworks: UnmountLeaks['framework'][]): void {
  for (const framework of frameworks) {
    const idle = r.shots.find((s) => s.framework === framework && s.state === 'idle');
    assert.ok(idle && idle.box.width > 0 && idle.box.height > 0 && idle.variance > 0, `${framework}: blank render`);
  }
}

test('unmount: React, Vue, Svelte and Angular each leave nothing running after unmount', { timeout: 240_000 }, async () => {
  const file = join(FIXTURES, 'UnmountEverything.tsx');
  const compiled = await compile(file, { targets: TARGETS });
  // every part of the fixture converts: a target that dropped an effect would pass the leak check for nothing
  for (const t of compiled.targets) assert.equal(t.status, 'clean', `${t.target}: ${JSON.stringify(t.diagnostics)}`);
  const r = await verify(file, { exportName: 'UnmountEverything', targets: TARGETS, compiled, unmount: true });
  assertRendered(r, ['react', ...TARGETS]);
  assert.deepEqual(r.pageErrors, []);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.leaks?.map((l) => l.framework), ['react', ...TARGETS]);
  for (const l of r.leaks ?? []) {
    console.log(`  ${l.framework}: runtime leaves ${JSON.stringify(l.runtime)}`);
    assert.deepEqual(counts(l), NOTHING, `${l.framework} left something running`);
    assert.equal(l.clean, true, l.framework);
    if (l.framework !== 'react') assert.deepEqual(l.beyondReact, NOTHING, l.framework);
  }
});

test('unmount: the probe catches the one cleanup a React source forgets, and nothing else', { timeout: 120_000 }, async () => {
  const file = join(FIXTURES, 'UnmountForgets.tsx');
  const r = await verify(file, { exportName: 'UnmountForgets', targets: [], unmount: true });
  assertRendered(r, ['react']);
  const react = leaksOf(r, 'react');
  // its canvas loop and its interval are cleaned up: only the window resize listener is left
  assert.deepEqual(counts(react), { ...NOTHING, listeners: [{ target: 'window', type: 'resize', count: 1 }] });
  assert.equal(react.clean, false);
  const said = r.diagnostics.filter((d) => d.code === 'react-unmount-leak');
  assert.equal(said.length, 1, JSON.stringify(r.diagnostics));
  assert.match(said[0]?.message ?? '', /window resize listener/);
});
