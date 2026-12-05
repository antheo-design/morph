import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, verify } from '../../src/index.js';
import { cleanup } from '../../src/utils/cleanup.js';
import { FIXTURES, alive, morphTempDirs, processes, sandboxBrowsers } from '../helpers.js';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Waits until the abandoned runs have had time to do their late work (a bundle finishing, a browser launching, a page
 * rendering), then reports what is left. A late step recreating the temp folder shows up only after it, so this waits
 * the whole quiet period rather than returning at the first clean look.
 */
async function leftAfterQuiet(tempBefore: Set<string>, browsersBefore: Set<number>, quietMs: number): Promise<{ temp: string[]; browsers: number[] }> {
  await wait(quietMs);
  return {
    temp: morphTempDirs().filter((d) => !tempBefore.has(d)),
    browsers: sandboxBrowsers().filter((p) => !browsersBefore.has(p.pid)).map((p) => p.pid),
  };
}

test('a verify stopped at any step (bundling, styling, serving, launching, rendering) leaves nothing behind, even after its late steps', { timeout: 240_000 }, async () => {
  const file = join(FIXTURES, 'PressButton.tsx');
  // compiled up front, so the run reaches the steps that touch disk and start processes within a few milliseconds
  const compiled = await compile(file, { targets: ['vue', 'svelte'] });
  const tempBefore = new Set(morphTempDirs());
  const browsersBefore = new Set(sandboxBrowsers().map((p) => p.pid));
  // limits from inside the first bundle to inside the page renders; each run is abandoned there and keeps going
  const limits = [5, 40, 120, 300, 600, 1000, 1500, 2200, 3000, 4000];
  const stopped: number[] = [];
  for (const totalTimeoutMs of limits) {
    try {
      await verify(file, { compiled, totalTimeoutMs, states: ['idle', 'hover'] });
    } catch (error) {
      assert.match(String(error), /took longer/);
      stopped.push(totalTimeoutMs);
    }
  }
  assert.ok(stopped.length >= 5, `most limits stop the run (stopped at ${stopped.join(', ')} ms)`);
  const left = await leftAfterQuiet(tempBefore, browsersBefore, 20_000);
  assert.deepEqual(left.temp, [], 'no temp folder left, and none recreated by a late step');
  assert.deepEqual(left.browsers, [], 'no Chromium left');
  assert.equal(cleanup.size, 0, 'nothing left registered');
});

test('two verifies at once: one that times out does not break the other', { timeout: 180_000 }, async () => {
  const tempBefore = new Set(morphTempDirs());
  const browsersBefore = new Set(sandboxBrowsers().map((p) => p.pid));
  const press = join(FIXTURES, 'PressButton.tsx');
  const compiled = await compile(press, { targets: ['vue', 'svelte'] });
  // the short one is stopped while both are bundling (each run has its own esbuild work in the one shared service)
  const short = verify(press, { compiled, totalTimeoutMs: 150, states: ['idle'] });
  const full = verify(press, { compiled, states: ['idle', 'hover', 'active'] });
  const [a, b] = await Promise.allSettled([short, full]);
  assert.equal(a.status, 'rejected');
  assert.match(String(a.status === 'rejected' ? a.reason : ''), /took longer/);
  assert.equal(b.status, 'fulfilled', `the other verify finished: ${b.status === 'rejected' ? String(b.reason) : ''}`);
  if (b.status === 'fulfilled') {
    assert.deepEqual(b.value.diagnostics.filter((d) => d.severity === 'error'), []);
    assert.equal(b.value.comparisons.length, 6);
    assert.ok(b.value.minMatch >= 0.99, `matches React (${b.value.minMatch})`);
  }
  // and a later verify in the same process still builds: nothing stopped the shared esbuild service
  const again = await verify(press, { compiled, states: ['idle'] });
  assert.ok(again.minMatch >= 0.99);
  const left = await leftAfterQuiet(tempBefore, browsersBefore, 5_000);
  assert.deepEqual(left.temp, []);
  assert.deepEqual(left.browsers, []);
  assert.equal(cleanup.size, 0);
});

test('a verify still builds after the esbuild service process died (as it does when the machine runs out of memory)', { timeout: 120_000 }, async () => {
  const press = join(FIXTURES, 'PressButton.tsx');
  const compiled = await compile(press, { targets: ['vue', 'svelte'] });
  // a verify starts the process's one esbuild service
  assert.ok((await verify(press, { compiled, states: ['idle'] })).minMatch >= 0.99);
  const services = processes().filter((p) => p.ppid === process.pid && /esbuild/i.test(p.cmd) && /--service/.test(p.cmd));
  assert.ok(services.length > 0, 'the esbuild service runs as a child process');
  for (const p of services) process.kill(p.pid);
  for (let i = 0; i < 40 && services.some((p) => alive(p.pid)); i++) await wait(100);
  // before the fix every later build failed with "The service is no longer running"
  const after = await verify(press, { compiled, states: ['idle'] });
  assert.deepEqual(after.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.ok(after.minMatch >= 0.99, `matches React (${after.minMatch})`);
});
