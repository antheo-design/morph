/** What Vue's own compiler and type check would keep from one conversion to the next, and morph lets go of. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import v8 from 'node:v8';
import ts from 'typescript';
import { parseCache } from '@vue/compiler-sfc';
import { typecheckWeb } from '../../src/typecheck/index.js';
import { validateFiles } from '../../src/validate.js';
import type { EmittedFile } from '../../src/types.js';
import { collectGarbage } from '../helpers.js';

const card = (name: string, rows: string): EmittedFile => ({
  path: `${name}.vue`,
  kind: 'component',
  contents: `<script setup lang="ts">
import { ref } from 'vue';
const open = ref(false);
const rows = [${rows}];
</script>

<template>
  <section class="card" @click="open = !open">
    <p v-for="row in rows" :key="row">{{ open ? row : '-' }}</p>
  </section>
</template>
`,
});

test("checked components do not stay in the Vue compiler's cache of parsed files", () => {
  parseCache.clear();
  for (const n of ['1', '2', '3']) assert.deepEqual(validateFiles([card('Card', n)], 'vue'), []);
  assert.equal(parseCache.size, 0);
});

test('a Vue type check leaves none of its files in memory', { timeout: 120_000 }, async () => {
  const SourceFile = ts.createSourceFile('any.ts', '', ts.ScriptTarget.ES2022).constructor as new () => ts.SourceFile;
  const parsed = async (files: EmittedFile[]): Promise<number> => {
    assert.deepEqual(await typecheckWeb(files, 'vue'), []);
    await collectGarbage();
    return v8.queryObjects(SourceFile, { format: 'count' });
  };
  const one = await parsed([card('A', '1')]);
  // the library files both checks read are kept for the next one: nothing else is
  assert.equal(await parsed(['A', 'B', 'C', 'D', 'E'].map((n) => card(n, '1, 2'))), one);
});
