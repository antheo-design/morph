/** What a verify leaves behind once it is over: no timer that keeps the process alive, and no folder of a run that was killed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweepTempDirs } from '../../src/utils/cleanup.js';
import { waitAtMost } from '../../src/verify/sandbox.js';

const timers = (): number => process.getActiveResourcesInfo().filter((name) => name === 'Timeout').length;

test('waiting for a browser to close is bounded, and leaves no timer once it has closed', async () => {
  const before = timers();
  await waitAtMost(Promise.resolve(), 60_000);
  assert.equal(timers(), before);
  await assert.rejects(waitAtMost(Promise.reject(new Error('it was gone already')), 60_000), /gone already/);
  assert.equal(timers(), before);
  const started = Date.now();
  await waitAtMost(new Promise<void>(() => undefined), 30);
  assert.ok(Date.now() - started < 5000);
});

test('the temporary folders of runs killed over a day ago are removed, and nothing else', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'morph-sweep-'));
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  try {
    for (const name of ['antheo-morph-aB3xY9', 'antheo-morph-fresh1', 'antheo-morph-fonts', 'antheo-morph-project', 'someone-elses-aB3xY9']) {
      mkdirSync(join(parent, name, 'www'), { recursive: true });
      writeFileSync(join(parent, name, 'www', 'index.html'), '');
      if (name !== 'antheo-morph-fresh1') utimesSync(join(parent, name), twoDaysAgo, twoDaysAgo);
    }
    writeFileSync(join(parent, 'antheo-morph-aFile1'), '');
    utimesSync(join(parent, 'antheo-morph-aFile1'), twoDaysAgo, twoDaysAgo);
    await sweepTempDirs(parent);
    assert.deepEqual(readdirSync(parent).sort(), ['antheo-morph-aFile1', 'antheo-morph-fonts', 'antheo-morph-fresh1', 'antheo-morph-project', 'someone-elses-aB3xY9']);
    await sweepTempDirs(join(parent, 'not-there'));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
