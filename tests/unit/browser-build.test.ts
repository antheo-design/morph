import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AnyTarget, ConvertedTarget, ConvertOptions, ConvertOutcome, OpenOutcome, SaveOutcome } from '../../src/browser.js';
import { packageVersion } from '../../src/utils/version.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * The bundle the playground runs, made by its own script and run here: Node's modules are swapped for shims in it, so a
 * writer that starts to use one more of them fails here and not on the page.
 */

let folder = '';
type Files = Record<string, string>;
let convertSource: (files: Files, entry: string, targets: readonly AnyTarget[], options?: ConvertOptions) => Promise<ConvertOutcome>;
let openSource: (text: string) => Promise<OpenOutcome>;
let saveSource: (files: Files, entry: string) => Promise<SaveOutcome>;

before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'morph-browser-build-'));
  const file = join(folder, 'convert.mjs');
  execFileSync(process.execPath, [join(PACKAGE_ROOT, 'scripts', 'build-browser.mjs'), '--esm-only', file], { stdio: ['ignore', 'ignore', 'inherit'] });
  ({ convertSource, openSource, saveSource } = await import(pathToFileURL(file).href));
});
after(() => rmSync(folder, { recursive: true, force: true }));

async function convert(files: Files, target: AnyTarget, options?: ConvertOptions): Promise<ConvertedTarget> {
  const outcome = await convertSource(files, Object.keys(files)[0] ?? '', [target], options);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const [result] = outcome.result.targets;
  assert.ok(result);
  return result;
}
const textOf = (result: ConvertedTarget, name: string): string => result.files.find((f) => f.path.endsWith(name))?.contents ?? '';

const CARD = `
import { useState } from 'react';
export function Card({ title }: { title: string }) {
  const [on, setOn] = useState(false);
  return <div className="rounded-xl bg-zinc-900 p-4"><button className={on ? 'px-3 bg-red-500' : 'px-3'} onClick={() => setOn(!on)}>{title}</button></div>;
}`;

test('every target is written in the browser build', async () => {
  for (const target of ['vue', 'svelte', 'angular'] as const) assert.equal((await convert({ 'src/Card.tsx': CARD }, target)).status, 'clean', target);
});

test('a test that can be no number needs no branch for one, also without a type checker', async () => {
  const shown = (setup: string, test: string): string => `import { useState } from 'react';\nexport function Panel({ rows, wide = false, size }: { rows: number[]; wide?: boolean; size?: number }) {\n  ${setup}\n  return <div onClick={() => set((v) => v)}>{${test}}</div>;\n}`;
  const number = async (setup: string, test: string): Promise<boolean> => /'number'/.test(textOf(await convert({ 'src/Panel.tsx': shown(setup, test) }, 'vue'), '.vue'));
  const state = 'const [open, set] = useState(false);';
  assert.equal(await number(state, 'open && <p>hi</p>'), false);
  assert.equal(await number(`${state} const both = open && wide;`, 'both && <p>hi</p>'), false);
  assert.equal(await number("const [open, set] = useState<string | null>(null);", 'open && <p>hi</p>'), false);
  assert.equal(await number('const [open, set] = useState<number | boolean>(false);', 'open && <p>hi</p>'), true);
  assert.equal(await number('const [open, set] = useState(wide ? rows[0] : false);', 'open && <p>hi</p>'), true);
  // the row is no state, whatever it is called
  assert.equal(await number(state, 'rows.map((open, i) => <b key={i}>{open && <i>x</i>}</b>)'), true);
});

test('React Native output has the styles of its Tailwind classes, and says that its types were not checked', async () => {
  const result = await convert({ 'src/Card.tsx': CARD }, 'react-native');
  const code = textOf(result, 'Card.tsx');
  assert.match(code, /padding: 16,\s+borderRadius: 12,\s+backgroundColor: '#18181b'/);
  assert.match(code, /paddingHorizontal: 12/);
  assert.deepEqual(result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['rn-not-type-checked']);
});

test("the project's own theme counts, and a configuration file, which is code, is not run", async () => {
  const theme = '@import "tailwindcss";\n@config "../tailwind.config.js";\n@theme { --color-brand: #ff0044; }';
  const result = await convert({ 'src/Tag.tsx': 'export const Tag = () => <p className="text-brand p-2">x</p>;', 'src/index.css': theme, 'tailwind.config.js': 'globalThis.morphRan = true; module.exports = {};' }, 'react-native');
  assert.match(textOf(result, 'Tag.tsx'), /color: '#ff0044'/);
  assert.ok(result.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('tailwind.config.js could not be loaded: it is code')), JSON.stringify(result.diagnostics));
  assert.equal(Reflect.get(globalThis, 'morphRan'), undefined);
});

test('what only a web view could show is an error with its place, for the build cannot write one', async () => {
  const chart = "import { LineChart, Line } from 'recharts';\nexport const Chart = ({ data }: { data: { x: number }[] }) => <LineChart data={data}><Line dataKey=\"x\" /></LineChart>;";
  const result = await convert({ 'src/Chart.tsx': chart }, 'react-native');
  assert.equal(result.status, 'unsupported');
  assert.ok(result.diagnostics.some((d) => d.severity === 'error' && d.message.includes('recharts')), JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some((d) => d.code === 'no-web-view'));
});

/** One component, written by hand in each framework. */
const CART: Record<string, Files> = {
  react: {
    'src/cart-item.tsx': `import { useState } from 'react';
type Props = { name?: string; price?: number; max?: number };
export default function CartItem({ name = 'Linen tote', price = 38, max = 5 }: Props) {
  const [qty, setQty] = useState(1);
  const total = (qty * price).toFixed(2);
  return (
    <div className="w-72 rounded-2xl p-4">
      <p>{name}</p>
      <button type="button" disabled={qty <= 1} onClick={() => setQty((n) => n - 1)}>Less</button>
      <span>{qty}</span>
      <button type="button" disabled={qty >= max} onClick={() => setQty((n) => n + 1)}>More</button>
      {qty === max && <em>That is all we have</em>}
      <p>\${total}</p>
    </div>
  );
}`,
  },
  vue: {
    'src/CartItem.vue': `<script setup lang="ts">
import { computed, ref } from 'vue';
const props = withDefaults(defineProps<{ name?: string; price?: number; max?: number }>(), { name: 'Linen tote', price: 38, max: 5 });
const qty = ref(1);
const total = computed(() => (qty.value * props.price).toFixed(2));
</script>

<template>
  <div class="w-72 rounded-2xl p-4">
    <p>{{ name }}</p>
    <button type="button" :disabled="qty <= 1" @click="qty--">Less</button>
    <span>{{ qty }}</span>
    <button type="button" :disabled="qty >= max" @click="qty++">More</button>
    <em v-if="qty === max">That is all we have</em>
    <p>\${{ total }}</p>
  </div>
</template>`,
  },
  svelte: {
    'src/CartItem.svelte': `<script lang="ts">
  let { name = 'Linen tote', price = 38, max = 5 }: { name?: string; price?: number; max?: number } = $props();
  let qty = $state(1);
  const total = $derived((qty * price).toFixed(2));
</script>

<div class="w-72 rounded-2xl p-4">
  <p>{name}</p>
  <button type="button" disabled={qty <= 1} onclick={() => qty--}>Less</button>
  <span>{qty}</span>
  <button type="button" disabled={qty >= max} onclick={() => qty++}>More</button>
  {#if qty === max}
    <em>That is all we have</em>
  {/if}
  <p>\${total}</p>
</div>`,
  },
  angular: {
    'src/cart-item.ts': `import { Component, computed, input, signal } from '@angular/core';

@Component({
  selector: 'app-cart-item',
  template: \`
    <div class="w-72 rounded-2xl p-4">
      <p>{{ name() }}</p>
      <button type="button" [disabled]="qty() <= 1" (click)="less()">Less</button>
      <span>{{ qty() }}</span>
      <button type="button" [disabled]="qty() >= max()" (click)="more()">More</button>
      @if (qty() === max()) {
        <em>That is all we have</em>
      }
      <p>{{ total() }}</p>
    </div>
  \`,
})
export class CartItem {
  name = input('Linen tote');
  price = input(38);
  max = input(5);
  qty = signal(1);
  total = computed(() => '$' + (this.qty() * this.price()).toFixed(2));

  less() {
    this.qty.update((n) => n - 1);
  }
  more() {
    this.qty.update((n) => n + 1);
  }
}`,
  },
};
const TARGETS: readonly AnyTarget[] = ['react', 'vue', 'svelte', 'angular', 'react-native'];

for (const [from, files] of Object.entries(CART)) {
  test(`a component in ${from} is written for every other framework, and every part of each is proved`, async () => {
    for (const target of TARGETS.filter((t) => t !== from)) {
      const result = await convert(files, target, { prove: true });
      // the types of a phone's file are what no browser can check
      assert.deepEqual(result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), target === 'react-native' ? ['rn-not-type-checked'] : [], target);
      assert.equal(result.proof?.verdict, 'proved', `${target}: ${JSON.stringify(result.proof?.components.flatMap((c) => c.parts.filter((p) => p.verdict !== 'proved')))}`);
    }
  });
}

test('the result names the framework of the source, and has nothing for that one', async () => {
  const outcome = await convertSource(CART.vue!, 'src/CartItem.vue', ['vue']);
  assert.ok(outcome.ok);
  assert.deepEqual([outcome.result.framework, outcome.result.targets], ['vue', []]);
});

test('what does not parse is said with its line, in every framework', async () => {
  const react = await convertSource({ 'src/a.tsx': 'export const A = () =>\n  <p>' }, 'src/a.tsx', ['vue']);
  assert.deepEqual(react.ok || [react.error.code, react.error.line], ['parse-error', 2]);
  const broken: Files[] = [{ 'src/A.vue': '<script setup>\nconst a = ;\n</script>\n<template><p /></template>' }, { 'src/A.svelte': '<script>\n  let a = ;\n</script>\n<p>x</p>' }, { 'src/a.ts': "import { Component } from '@angular/core';\n@Component({ template: `<p>` })\nexport class A {\n  a = ;\n}" }];
  for (const files of broken) {
    const { status, diagnostics } = await convert(files, 'react');
    assert.equal(status, 'unsupported');
    assert.ok(diagnostics.some((d) => d.severity === 'error' && d.line), JSON.stringify(diagnostics));
  }
});

test('a .morph file is saved, opened and converted without a disk', async () => {
  const saved = await saveSource(CART.react!, 'src/cart-item.tsx');
  assert.ok(saved.ok, JSON.stringify(saved));
  const opened = await openSource(saved.text);
  assert.ok(opened.ok, JSON.stringify(opened));
  assert.deepEqual([opened.entry, opened.savedBy, Object.keys(opened.files)], ['src/cart-item.tsx', packageVersion(), ['src/cart-item.tsx']]);
  assert.match(opened.files['src/cart-item.tsx'] ?? '', /That is all we have/);
  for (const target of TARGETS.filter((t) => t !== 'react')) assert.equal((await convert(opened.files, target, { morph: saved.text })).proof?.verdict, 'proved', target);
});

test('a file that is no .morph file is refused with a sentence, and so is a component that is not there', async () => {
  for (const text of ['', '{"no":1}', '<p>']) {
    const opened = await openSource(text);
    assert.ok(!opened.ok && opened.error.message.length > 20, JSON.stringify(opened));
  }
  const saved = await saveSource({ 'src/a.tsx': 'export const A = () => <p>' }, 'src/a.tsx');
  assert.ok(!saved.ok && saved.refused.length > 0);
});
