/**
 * Dead code in generated Vue, Svelte and Angular files.
 *
 * The detector (tests/dead-code-detector.ts) parses every emitted file of a validated target (script blocks with Babel,
 * markup with the framework's own parser: @vue/compiler-sfc, svelte/compiler, @angular/compiler) and reports what is
 * declared or imported and never read, an empty <style>, a leftover React import and a helper declared twice. This file
 * checks the detector itself and asserts zero findings over the 41 benchmark components. The same assertion over a spread
 * of real components from the maintainers' monorepo is tests/site/unit/dead-code-site.test.ts.
 *
 * Debugging aids (never needed to pass): DEAD_CODE_EXTRA=a.tsx,b.tsx adds files (reported, not asserted); the others are
 * listed with inspectFiles in tests/dead-code-detector.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { EmittedFile } from '../../src/types.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';
import { detect, extraFiles, helperFileFindings, inspectFiles, type Finding } from '../dead-code-detector.js';


// ---------------------------------------------------------------------------------------------------------------------
// the detector's own checks: it must see real dead code and must not cry wolf

const vue = (contents: string): EmittedFile => ({ path: 'x.vue', contents, kind: 'component' });
const svelte = (contents: string): EmittedFile => ({ path: 'x.svelte', contents, kind: 'component' });
const names = (f: Finding[]): string[] => f.map((x) => `${x.kind}:${x.name}`).sort();

test('detector: Vue finds unused imports, helpers, types and an empty style', () => {
  const found = detect(
    vue(`<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Slot } from 'vue';
type Unused = { a: number };
const UNITLESS = new Set(['opacity']);
function toPx(n: number): string { return n + 'px'; }
const count = ref(0);
</script>
<template><div>{{ count }}</div></template>
<style scoped>
</style>`),
  );
  assert.deepEqual(names(found), ['empty-style:<style>', 'unused-declaration:UNITLESS', 'unused-declaration:toPx', 'unused-import:Slot', 'unused-import:computed', 'unused-type:Unused']);
});

test('detector: Vue does not cry wolf on template-only use, refs, directives, tags, props and types', () => {
  const found = detect(
    vue(`<script setup lang="ts">
import { ref } from 'vue';
import Child from './Child.vue';
import { vFocus } from './focus';
import type { Item } from './types';
type Props = { items: Item[] };
const { items } = defineProps<Props>();
const box = ref<HTMLElement | null>(null);
const label = 'x';
function onPick(i: Item) { return i; }
const rows = [1];
</script>
<template>
  <Child v-focus ref="box" :title="label" @click="onPick(items[0])" />
  <p v-for="(r, i) in rows" :key="i">{{ r }}</p>
</template>`),
  );
  assert.deepEqual(names(found), []);
});

test('detector: Vue sees through shadowing: a local of the same name does not keep a helper alive', () => {
  const found = detect(vue(`<script setup lang="ts">\nfunction toPx(n: number) { return n; }\nconst f = (toPx: number) => toPx;\nconsole.log(f(1));\n</script>\n<template><i /></template>`));
  assert.deepEqual(names(found), ['unused-declaration:toPx']);
});

test('detector: Vue module script and setup script share one scope; exports are used', () => {
  const found = detect(
    vue(`<script lang="ts">
const variants = { a: 'x' } as const;
export type V = keyof typeof variants;
const helper = 1;
</script>
<script setup lang="ts">
const v = variants.a + helper;
</script>
<template><b>{{ v }}</b></template>`),
  );
  assert.deepEqual(names(found), []);
});

test('detector: Svelte finds unused imports, helpers and snippets; markup, actions and snippets count as reads', () => {
  const found = detect(
    svelte(`<script lang="ts">
import { fade } from 'svelte/transition';
import Child from './Child.svelte';
import { tap } from './actions';
import type { Snippet } from 'svelte';
import type { Unused } from './u';
function toStyle(n: number) { return n; }
let { children, extra }: { children?: Snippet; extra?: string } = $props();
let open = $state(false);
</script>
{#snippet row(x: number)}<i>{x}</i>{/snippet}
{#snippet dead()}<i></i>{/snippet}
<div use:tap transition:fade class:open>{@render row(1)}<Child /></div>
{@render children?.()}
<style>
</style>`),
  );
  assert.deepEqual(names(found), ['empty-style:<style>', 'unused-declaration:toStyle', 'unused-import:Unused', 'unused-snippet:dead']);
});

test('detector: Angular counts class members read by the template string, flags the rest and a React import', () => {
  const f: EmittedFile = {
    path: 'x.ts', kind: 'component',
    contents: `import { Component, input } from '@angular/core';
import { useState } from 'react';
import { cn } from './utils';
import { toPx } from './utils';
const UNITLESS = new Set(['a']);
@Component({ selector: 'x-y', template: \`<div [class]="cn2('a')" (click)="pick()">{{ label() }}</div>\`, styles: [''] })
export class X {
  public readonly label = input('a');
  protected readonly cn2 = cn;
  protected pick(): void { this.used(); }
  private used(): void {}
  private dead(): void {}
  protected readonly deadToo = 1;
}`,
  };
  assert.deepEqual(names(detect(f)), ['empty-style:<style>', 'react-import:useState', 'unused-declaration:UNITLESS', 'unused-import:toPx', 'unused-import:useState', 'unused-member:dead', 'unused-member:deadToo']);
});

test('detector: Angular reads each class against its own template when a file holds several', () => {
  const f: EmittedFile = {
    path: 'x.ts',
    kind: 'component',
    contents: `import { Component } from '@angular/core';
import { cn } from './utils';
@Component({ selector: 'a-a', template: \`<i [class]="cn('a')"></i>\` })
export class A {
  protected readonly cn = cn;
}
@Component({ selector: 'b-b', template: \`<b>{{ shown() }}</b>\` })
export class B {
  protected readonly cn = cn;
  protected shown(): string { return 'b'; }
}`,
  };
  assert.deepEqual(names(detect(f)), ['unused-member:cn']);
});

test('emitters: a value only a dropped part of the React code read is not declared', async () => {
  const p = tempProject({
    'Box.tsx': [
      "import { useId, useMemo } from 'react';",
      'export function Box({ w, hidden }: { w: number; hidden?: boolean }) {',
      '  const id = useId();',
      '  const area = useMemo(() => w * 2, [w]);',
      "  return <div style={{ width: w }}>box</div>;",
      '}',
      '',
    ].join('\n'),
    'Dot.tsx': 'export function Dot() { return <span className="dot" />; }\n',
  });
  try {
    const box = await compile(p.file('Box.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const target of box.targets) {
      for (const file of target.files) {
        assert.deepEqual(detect(file), [], `${target.target} ${file.path}`);
        assert.doesNotMatch(file.contents, /useId|area|UNITLESS|slotText/, `${target.target} ${file.path}`);
      }
    }
    // `toPx` is there because the style reads a number at run time; the prop nothing reads is not destructured
    const vue = box.targets[0]?.files.find((f) => f.path.endsWith('Box.vue'))?.contents ?? '';
    assert.match(vue, /toPx\(w\)/);
    assert.doesNotMatch(vue, /hidden,|hidden =/);
    const dot = await compile(p.file('Dot.tsx'), { targets: ['vue', 'svelte'] });
    for (const target of dot.targets) {
      const file = target.files.find((f) => /Dot\.(vue|svelte)$/.test(f.path));
      assert.ok(file, `${target.target} Dot`);
      assert.doesNotMatch(file.contents, /<style/, `${target.target}: no empty style block`);
      assert.equal(detect(file).length, 0, `${target.target} Dot`);
      // nothing to set up: Svelte needs no script; a Vue script setup holds only the component's name (no Props type, no props call)
      if (target.target === 'svelte') assert.doesNotMatch(file.contents, /<script/);
      else assert.match(file.contents, /<script setup lang="ts">\r?\ndefineOptions\(\{ name: 'Dot' \}\);\r?\n<\/script>/);
    }
  } finally {
    p.remove();
  }
});


test('emitters: a key a dependency list alone reads (`const key = JSON.stringify(rows.map(…))`) is not declared', async () => {
  const p = tempProject({
    'Pick.tsx': [
      "import { useMemo, useState } from 'react';",
      'export function Pick({ rows }: { rows: { id: string; label: string }[] }) {',
      '  const [chosen, setChosen] = useState<string[]>([]);',
      '  const key = JSON.stringify(rows.map((r) => [r.id, r.label, chosen.includes(r.id)]));',
      '  const list = useMemo(() => rows.map((r) => ({ value: r.id, on: chosen.includes(r.id) })), [key]);',
      '  return <ul>{list.map((r) => <li key={r.value} onClick={() => setChosen([...chosen, r.value])}>{r.value}{r.on ? " on" : ""}</li>)}</ul>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const out = await compile(p.file('Pick.tsx'), { targets: ['vue', 'svelte'] });
    for (const target of out.targets) {
      for (const file of target.files) {
        assert.deepEqual(detect(file), [], `${target.target} ${file.path}`);
        // (a Svelte $derived is lazy: never read, its expression never runs, so it goes as Vue's computed does)
        assert.doesNotMatch(file.contents, /\bkey = /, `${target.target} ${file.path}`);
      }
    }
  } finally {
    p.remove();
  }
});

test('detector: the Svelte motion helper file is there only when imported, exporting what is imported', () => {
  const file = (path: string, contents: string): EmittedFile => ({ path, contents, kind: 'module' });
  const helper = file('motion-action.ts', 'export function motionAction() {}\nexport function motionExit() {}\n');
  const uses = file('a/A.svelte', "<script lang=\"ts\">\nimport { motionAction } from '../motion-action';\n</script>\n");
  assert.deepEqual(names(helperFileFindings([helper, uses])), ['unused-declaration:motion-action.ts: motionExit']);
  assert.deepEqual(names(helperFileFindings([helper])), ['unused-declaration:motion-action.ts, which no file imports']);
  assert.deepEqual(names(helperFileFindings([uses])), ['unused-import:motionAction from a motion-action.ts the conversion lacks']);
  assert.deepEqual(helperFileFindings([file('motion-action.ts', 'export function motionAction() {}\n'), uses]), []);
});

// ---------------------------------------------------------------------------------------------------------------------
// the fixed list

const BENCHMARK = join(PACKAGE_ROOT, 'benchmark');
const benchmarkFiles = (JSON.parse(readFileSync(join(BENCHMARK, 'manifest.json'), 'utf8')) as { components: { file: string }[] }).components.map((c) => join(BENCHMARK, c.file));

test('generated Vue, Svelte and Angular files contain no dead code', { timeout: 30 * 60_000 }, async () => {
  const { lines, inspected } = await inspectFiles('benchmark', [...benchmarkFiles, ...extraFiles()], benchmarkFiles);
  assert.equal(lines.length, 0, `dead code in generated files:\n${lines.join('\n')}`);
  assert.ok(inspected.vue > 40 && inspected.svelte > 40, `inspected ${JSON.stringify(inspected)} files`);
});
