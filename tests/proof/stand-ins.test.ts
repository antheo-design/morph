import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type FileProof, proofLines, type ProofTarget, proveFile } from '../../src/proof/index.js';

/**
 * `$state` and `ref` give back a proxy for an object that is put in them, `$state.raw` and `shallowRef` the object. Played
 * with a parent that hands in a plain list, a row of the first kind is never `=== selected`, and React's is.
 */
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

async function proof(react: string, target: ProofTarget, output: string): Promise<FileProof> {
  const dir = mkdtempSync(join(tmpdir(), 'morph-stand-in-'));
  made.push(dir);
  writeFileSync(join(dir, 'package.json'), '{}');
  writeFileSync(join(dir, 'pick.tsx'), react);
  mkdirSync(join(dir, 'out'));
  writeFileSync(join(dir, 'out', target === 'vue' ? 'Pick.vue' : 'Pick.svelte'), output);
  return proveFile(join(dir, 'pick.tsx'), target, { output: join(dir, 'out') });
}
const told = (p: FileProof): string => proofLines(p).join('\n');

const TYPES = 'type Item = { id: string; label: string };';
const PROPS = '{ items, onPick }: { items: Item[]; onPick?: (item: Item | null) => void }';
const react = (body: string, row: string): string => `import { useState } from 'react';
${TYPES}
export function Pick(${PROPS}) {
  const [selected, setSelected] = useState<Item | null>(null);
  ${body}
  return <ul>{items.map((item) => <li key={item.id} ${row}>{item.label}</li>)}</ul>;
}
`;
const vue = (ref: string, body: string, row: string): string => `<script setup lang="ts">
import { ${ref} } from 'vue';
${TYPES}
const { items, onPick } = defineProps<{ items: Item[]; onPick?: (item: Item | null) => void }>();
const selected = ${ref}<Item | null>(null);
${body}
</script>
<template><ul><li v-for="item in items" :key="item.id" ${row}>{{ item.label }}</li></ul></template>
`;
const svelte = (rune: string, body: string, row: string): string => `<script lang="ts">
${TYPES}
let { items, onPick }: { items: Item[]; onPick?: (item: Item | null) => void } = $props();
let selected = ${rune}<Item | null>(null);
${body}
</script>
<ul>{#each items as item (item.id)}<li ${row}>{item.label}</li>{/each}</ul>
`;

/** What a component does with the item it keeps, in React, Vue and Svelte. */
const USES: Record<string, { react: [string, string]; vue: [string, string]; svelte: [string, string]; says: RegExp }> = {
  'the row that is kept is marked': {
    react: ['', "className={selected === item ? 'on' : 'off'} onClick={() => setSelected(item)}"],
    vue: ['', ":class=\"selected === item ? 'on' : 'off'\" @click=\"selected = item\""],
    svelte: ['', "class={selected === item ? 'on' : 'off'} onclick={() => (selected = item)}"],
    says: /gives back a proxy.*selected === item/,
  },
  'a function asks whether it is the kept one': {
    react: ['const toggle = (item: Item) => { setSelected(selected === item ? null : item); };', 'onClick={() => toggle(item)}'],
    vue: ['const toggle = (item: Item) => { selected.value = selected.value === item ? null : item; };', '@click="toggle(item)"'],
    svelte: ['const toggle = (item: Item) => { selected = selected === item ? null : item; };', 'onclick={() => toggle(item)}'],
    says: /gives back a proxy.*selected === item/,
  },
  'the place of the kept one is looked up': {
    react: ['', 'data-at={items.indexOf(selected!)} onClick={() => setSelected(item)}'],
    vue: ['', ':data-at="items.indexOf(selected!)" @click="selected = item"'],
    svelte: ['', 'data-at={items.indexOf(selected!)} onclick={() => (selected = item)}'],
    says: /gives back a proxy.*whether `items` has `selected`/,
  },
  'the parent is handed the kept one': {
    react: ['', 'onClick={() => setSelected(item)} onDoubleClick={() => onPick?.(selected)}'],
    vue: ['', '@click="selected = item" @dblclick="onPick?.(selected)"'],
    svelte: ['', 'onclick={() => (selected = item)} ondblclick={() => onPick?.(selected)}'],
    says: /`onPick` is given that proxy/,
  },
};

for (const [what, use] of Object.entries(USES)) {
  test(`stand-ins: ${what}`, async () => {
    for (const [target, deep, plain] of [['vue', vue('ref', ...use.vue), vue('shallowRef', ...use.vue)], ['svelte', svelte('$state', ...use.svelte), svelte('$state.raw', ...use.svelte)]] as const) {
      const wrong = await proof(react(...use.react), target, deep);
      assert.equal(wrong.verdict, 'open', told(wrong));
      assert.match(told(wrong), use.says);
      const right = await proof(react(...use.react), target, plain);
      assert.equal(right.verdict, 'proved', told(right));
    }
  });
}

test('stand-ins: a file of the browser is never wrapped, and a type of the component\'s own with that name is', async () => {
  const use = USES['the parent is handed the kept one']!;
  const files = (text: string, own: boolean): string => text.replace(TYPES, own ? TYPES.replace('Item', 'File') : '').replaceAll('Item', 'File').replaceAll('item.id', 'item.name').replaceAll('item.label', 'item.name').replace('{ id: string; label: string }', '{ name: string }');
  for (const [target, output] of [['vue', vue('ref', ...use.vue)], ['svelte', svelte('$state', ...use.svelte)]] as const) {
    const browser = await proof(files(react(...use.react), false), target, files(output, false));
    assert.equal(browser.verdict, 'proved', told(browser));
    const own = await proof(files(react(...use.react), true), target, files(output, true));
    assert.equal(own.verdict, 'open', told(own));
    assert.match(told(own), use.says);
  }
});

test('stand-ins: two of them for one object are the same one, and texts are never wrapped', async () => {
  const REACT = `import { useState } from 'react';
type File = { name: string };
export function Pick({ start, tags }: { start: string; tags: string[] }) {
  const [files, setFiles] = useState<File[]>([{ name: start }]);
  const [tag, setTag] = useState('');
  return (
    <ul>
      {files.map((file) => <li key={file.name} onClick={() => setFiles(files.filter((f) => f !== file))}>{file.name}</li>)}
      {tags.map((x) => <b key={x} data-on={tag === x} onClick={() => setTag(x)}>{x}</b>)}
    </ul>
  );
}
`;
  const SVELTE = `<script lang="ts">
type File = { name: string };
let { start, tags }: { start: string; tags: string[] } = $props();
let files = $state<File[]>([{ name: start }]);
let tag = $state('');
</script>
<ul>{#each files as file (file.name)}<li onclick={() => (files = files.filter((f) => f !== file))}>{file.name}</li>{/each}{#each tags as x (x)}<b data-on={tag === x} onclick={() => (tag = x)}>{x}</b>{/each}</ul>
`;
  const p = await proof(REACT, 'svelte', SVELTE);
  assert.equal(p.verdict, 'proved', told(p));
});
