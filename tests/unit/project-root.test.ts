import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findProjectRoot } from '../../src/analyzer/deps.js';
import { sourceOf } from '../../src/any/source.js';

const CARD = `<script setup lang="ts">
import { cn } from '../lib/utils'
</script>
<template><b :class="cn('a')">hi</b></template>`;

/** `card/ui/Card.vue`, which needs `card/lib/utils.ts` beside its own folder. */
function inFolder(work: (dir: string) => void): void {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'morph-root-')));
  const before = process.cwd();
  try {
    for (const sub of ['ui', 'lib']) mkdirSync(join(dir, sub));
    writeFileSync(join(dir, 'ui/Card.vue'), CARD);
    writeFileSync(join(dir, 'lib/utils.ts'), 'export const cn = (...names: string[]): string => names.join(" ");\n');
    work(dir);
  } finally {
    process.chdir(before);
    rmSync(dir, { recursive: true, force: true });
  }
}

test('without a package.json the project is the folder Morph runs in, when the file is inside it', () => {
  inFolder((dir) => {
    process.chdir(dir);
    assert.equal(findProjectRoot('ui/Card.vue'), dir);
    const source = sourceOf('ui/Card.vue');
    assert.deepEqual(source.diagnostics, []);
    assert.deepEqual([...source.code.keys()], ['ui/Card.vue', 'lib/utils.ts']);
    writeFileSync(join(dir, 'ui/package.json'), '{}');
    assert.equal(findProjectRoot('ui/Card.vue'), join(dir, 'ui'));
  });
});

test('a file that is there and outside the project is not called missing', () => {
  inFolder((dir) => {
    writeFileSync(join(dir, 'ui/package.json'), '{}');
    const [problem] = sourceOf(join(dir, 'ui/Card.vue')).diagnostics;
    assert.match(problem!.message, /^\.\.\/lib\/utils is outside the project, which is .*\/ui: the nearest folder with a tsconfig\.json or package\.json\. Morph reads no files beyond it\.$/);
    rmSync(join(dir, 'lib/utils.ts'));
    assert.equal(sourceOf(join(dir, 'ui/Card.vue')).diagnostics[0]!.message, 'Could not find ../lib/utils.');
  });
});
