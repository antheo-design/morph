/**
 * The overnight corpus run (`batch ../../src/components --corpus`) stopped making progress at 220 of 380 files, in
 * src/components/backgrounds, and sat there for hours. These are the files it was on, each compiled to every target in
 * its own process under a hard time limit, so a hang fails the test instead of stalling it. The other robustness tests
 * are in tests/integration/robustness.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteFile } from '../site-root.js';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'src', 'cli.js');
const BACKGROUNDS = siteFile('backgrounds');

for (const name of ['radar-mosaic.tsx', 'radial-gradient.tsx', 'sine-wrapped-fan.tsx', 'solar-corona.tsx']) {
  test(`backgrounds/${name} compiles to every target within 120 s`, { timeout: 150_000 }, () => {
    const started = Date.now();
    const run = spawnSync(process.execPath, [CLI, 'convert', join(BACKGROUNDS, name), '--target', 'vue,svelte,angular,react-native', '--json'], { encoding: 'utf8', timeout: 120_000, maxBuffer: 256 * 1024 * 1024 });
    assert.equal(run.error, undefined, `finished (${run.error ? String(run.error) : ''})`);
    assert.ok(run.status === 0 || run.status === 2, `exited normally (status ${run.status}): ${run.stderr.slice(0, 300)}`);
    const result = JSON.parse(run.stdout) as { targets: { target: string }[] };
    assert.deepEqual(result.targets.map((t) => t.target), ['vue', 'svelte', 'angular', 'react-native']);
    assert.ok(Date.now() - started < 120_000);
  });
}

