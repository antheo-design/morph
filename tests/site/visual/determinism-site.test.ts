import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { compile, verify } from '../../../src/index.js';
import { SITE_ROOT, siteFile } from '../site-root.js';

// X6: the turntable spins (a 3D ring of photos) and drew React's own idle shot differently from run to run before the
// sandbox rasterized on the CPU: the same page must give the same pixels every run, and Vue's the same as React's.
test('determinism: the spinning turntable gives the same idle shot in three runs, on React and Vue', { timeout: 300_000 }, async () => {
  const file = siteFile('carousels', 'variants', 'turntable.tsx');
  const compiled = await compile(file, { targets: ['vue'] });
  const hashes: string[] = [];
  const matches: number[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await verify(file, { exportName: 'CarouselTurntable', targets: ['vue'], compiled, states: ['idle'], width: 900, height: 600, assetsDir: join(SITE_ROOT, 'public') });
    for (const fw of ['react', 'vue'] as const) {
      const shot = r.shots.find((s) => s.framework === fw);
      assert.ok(shot && shot.variance > 0, `${fw} rendered`);
      hashes.push(`${fw}:${createHash('sha1').update(shot.png).digest('hex')}`);
    }
    matches.push(r.minMatch);
  }
  console.log(`  ${matches.join(' ')}`);
  assert.equal(new Set(hashes.filter((h) => h.startsWith('react:'))).size, 1, hashes.join(' '));
  assert.equal(new Set(hashes.filter((h) => h.startsWith('vue:'))).size, 1, hashes.join(' '));
  assert.deepEqual(matches, [matches[0], matches[0], matches[0]]);
});
