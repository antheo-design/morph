import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishFolder } from '../../src/registry/publish.js';
import { parseRegistryItem } from '../../src/registry/item.js';
import { FIXTURES, tempProject } from '../helpers.js';

// `antheo-morph publish --verify` (v0.3 Milestone C): the one browser run of the publish tests, on one small component
// (PressButton, Vue and Svelte). Run it through the browser flag; the rest of publish is in publish-registry.test.ts.

test('publish --verify: a clean component is verified with auto-steps and unmount, and the result is in the scorecard and the item', async () => {
  const project = tempProject({ 'PressButton.tsx': readFileSync(join(FIXTURES, 'PressButton.tsx'), 'utf8') });
  const out = mkdtempSync(join(tmpdir(), 'morph-publish-verify-'));
  try {
    const result = await publishFolder(project.dir, { out, targets: ['vue', 'svelte'], verify: true });
    const card = result.scorecard;
    assert.equal(card.verify, true);
    for (const target of ['vue', 'svelte'] as const) {
      const tc = card.components[0]?.targets[target];
      assert.equal(tc?.status, 'clean');
      assert.equal(tc?.published, true);
      assert.ok(tc?.verify && !tc.verify.error, `${target}: verify ran (${tc?.verify?.error ?? ''})`);
      assert.ok((tc?.verify?.lowestMatch ?? 0) >= 0.99, `${target}: lowest match ${tc?.verify?.lowestMatch}`);
      assert.equal(tc?.verify?.leakFree, true, `${target}: nothing left running`);
      assert.deepEqual(card.totals[target]?.verified, { run: 1, passed: 1 });
      // the same facts are on the item
      const item = JSON.parse(readFileSync(join(out, target, 'press-button.json'), 'utf8'));
      assert.equal(item.meta.morph.verified.leakFree, true);
      assert.ok(item.meta.morph.verified.lowestMatch >= 0.99);
      parseRegistryItem(JSON.stringify(item), `${target}/press-button.json`);
    }
    const md = readFileSync(join(out, 'SCORECARD.md'), 'utf8');
    assert.match(md, /## Verify/);
    assert.match(md, /\| PressButton\.tsx \| vue \| \d+\.\d\d%, no leaks \|/);
  } finally {
    project.remove();
    rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
