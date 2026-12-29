/** The results a process keeps: within a limit in bytes, the ones used longest ago dropped first, under keys that are digests. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BoundedCache, contentKey, textBytes } from '../../src/utils/bounded-cache.js';
import { validateFiles } from '../../src/validate.js';
import type { EmittedFile } from '../../src/types.js';
import { collectGarbage } from '../helpers.js';

const text = (letter: string, length = 100): string => letter.repeat(length);

test('past its limit a cache drops the entries used longest ago, and keeps the others', () => {
  // an entry of 100 characters is 200 bytes and 200 of bookkeeping
  const cache = new BoundedCache<string>(1200, textBytes);
  for (const k of ['a', 'b', 'c']) cache.set(k, text(k));
  assert.equal(cache.bytes, 1200);
  // `a` is used again: the oldest is now `b`
  assert.equal(cache.get('a')?.value, text('a'));
  cache.set('d', text('d'));
  assert.deepEqual(['a', 'b', 'c', 'd'].map((k) => cache.get(k)?.value), [text('a'), undefined, text('c'), text('d')]);
  assert.equal(cache.bytes, 1200);
  // one large entry pushes out as many as it takes
  cache.set('e', text('e', 400));
  assert.deepEqual(['a', 'c', 'd', 'e'].map((k) => cache.get(k) !== undefined), [false, false, false, true]);
  assert.equal(cache.bytes, 1000);
});

test('an entry set again is counted once, and one larger than the whole limit is not kept at the cost of the rest', () => {
  const cache = new BoundedCache<string>(1000, textBytes);
  cache.set('a', text('a'));
  cache.set('a', text('b', 50));
  assert.equal(cache.bytes, 300);
  assert.equal(cache.get('a')?.value, text('b', 50));
  cache.set('huge', text('h', 5000));
  assert.equal(cache.get('huge'), undefined);
  assert.equal(cache.get('a')?.value, text('b', 50));
});

test('a result that is null is an answer, not a missing one', () => {
  const cache = new BoundedCache<string | null>(1000, () => 0);
  cache.set('fine', null);
  assert.deepEqual(cache.get('fine')?.value, null);
  assert.notEqual(cache.get('fine'), undefined);
  assert.equal(cache.get('other'), undefined);
});

test('a key says where one part ends and the next begins', () => {
  assert.equal(contentKey('ab', 'c'), contentKey('ab', 'c'));
  assert.notEqual(contentKey('ab', 'c'), contentKey('a', 'bc'));
  assert.notEqual(contentKey('a', ''), contentKey('a'));
  assert.notEqual(contentKey('a', '1:b'), contentKey('a1:', 'b'));
});

const sfc: EmittedFile = { path: 'Tag.vue', kind: 'component', contents: "<script setup lang=\"ts\">\nimport type { Props } from './types';\ndefineProps<Props>();\n</script>\n\n<template><i>x</i></template>\n" };
const types = (contents: string): EmittedFile => ({ path: 'types.ts', kind: 'module', contents });

test('a component is checked again when a file it takes its props from changed, whatever its length', () => {
  const good = types('export interface Props { text: string }\n');
  const renamed = types('export interface Prips { text: string }\n');
  assert.equal(good.contents.length, renamed.contents.length);
  assert.deepEqual(validateFiles([sfc, good], 'vue'), []);
  assert.equal(validateFiles([sfc, renamed], 'vue').length, 1, 'the type the component names is no longer there');
  assert.deepEqual(validateFiles([sfc, good], 'vue'), []);
});

test('the check of a file does not keep its text', { timeout: 120_000 }, async () => {
  const file = (n: number): EmittedFile => ({ path: 'data.ts', kind: 'module', contents: `export const n = ${n};\n/*${String(n % 10).repeat(1_000_000)}*/\n` });
  for (let i = 0; i < 5; i++) validateFiles([file(i)], 'svelte');
  await collectGarbage();
  const before = process.memoryUsage().heapUsed;
  for (let i = 5; i < 65; i++) assert.deepEqual(validateFiles([file(i)], 'svelte'), []);
  await collectGarbage();
  const grown = (process.memoryUsage().heapUsed - before) / 2 ** 20;
  assert.ok(grown < 10, `60 checks of 1 MB files left ${grown.toFixed(1)} MB behind`);
});
