/**
 * verify writes a target's files to a temporary folder, away from the source project; a package the project has in its
 * own node_modules (shadcn's `class-variance-authority`, a `cn` helper) still resolves, from the project first, while
 * the frameworks' own packages come from morph's copy. No browser runs here: only the bundle is built.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleEntry } from '../../src/verify/bundle.js';
import { tempProject } from '../helpers.js';

test('a target bundle resolves a package that only the source project has in its node_modules', async () => {
  const p = tempProject({
    'package.json': '{ "name": "outside", "private": true }\n',
    'node_modules/tiny-fake-pkg/package.json': '{ "name": "tiny-fake-pkg", "version": "1.0.0", "main": "index.js" }\n',
    'node_modules/tiny-fake-pkg/index.js': "export const tiny = 'tiny-fake-pkg resolved from the project';\n",
  });
  const out = mkdtempSync(join(tmpdir(), 'morph-bundle-test-'));
  try {
    const file = join(out, 'Badge.vue');
    writeFileSync(file, "<script setup lang=\"ts\">\nimport { tiny } from 'tiny-fake-pkg';\n</script>\n\n<template><b>{{ tiny }}</b></template>\n");
    const built = await bundleEntry({ framework: 'vue', file, exportName: 'default', props: {}, children: null, outDir: out, project: { root: p.dir, aliases: {}, exact: {} }, nextFonts: [] });
    const js = readFileSync(built.js, 'utf8');
    assert.match(js, /tiny-fake-pkg resolved from the project/);
    // the framework itself is morph's one copy, not looked for in the project (which has none)
    assert.match(js, /createApp/);
  } finally {
    rmSync(out, { recursive: true, force: true });
    p.remove();
  }
});
