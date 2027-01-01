import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { prove } from '../../src/proof/index.js';
import { readerOf } from '../../src/readers/index.js';

const READERS = { react: await readerOf('react'), vue: await readerOf('vue'), svelte: await readerOf('svelte'), angular: await readerOf('angular') };

/*
 * What a component shows where a parent gives no children, and what another component hands to the markup it is given. Every
 * pair is written by hand, and each has files beside it that look alike and do something else.
 */
type Output = 'vue' | 'svelte' | 'angular';
const NAMES: Record<Output, string> = { vue: 'Part.vue', svelte: 'Part.svelte', angular: 'part.ts' };
const unit = (framework: 'react' | Output, file: string, code: string) => READERS[framework]!({ file, code, files: new Map([[file, code]]) });
const found = (react: string, output: Output, code: string): string[] =>
  prove([unit('react', 'Part.tsx', react)], [unit(output, NAMES[output], code)]).flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved').map((o) => `${o.verdict}: ${o.what}: ${o.reason ?? ''}`));
const isSame = (react: string, output: Output, code: string): void => assert.deepEqual(found(react, output, code), []);
const says = (react: string, output: Output, code: string, sentence: RegExp): void => {
  const all = found(react, output, code);
  assert.ok(all.some((f) => sentence.test(f)), `${sentence} is not among:\n${all.join('\n') || '(all proved)'}`);
};

const REACT = `export function Part({ children = 'Save' }) { return <button type="button">{children}</button>; }`;
const VUE = `<template><button type="button"><slot>Save</slot></button></template>`;
const SVELTE = `<script lang="ts">
  import type { Snippet } from 'svelte';
  let { children }: { children?: Snippet } = $props();
</script>
<button type="button">{#if children}{@render children()}{:else}Save{/if}</button>`;
const ANGULAR = `import { Component } from '@angular/core';
@Component({ selector: 'app-part', host: { style: 'display: contents' }, template: \`<button type="button"><ng-content>Save</ng-content></button>\` })
export class Part {}`;

describe('a default for the children', () => {
  it('is what stands in for them in the other frameworks', () => {
    isSame(REACT, 'vue', VUE);
    isSame(REACT, 'svelte', SVELTE);
    isSame(REACT, 'angular', ANGULAR);
  });

  it('is not the same as another one, or as none', () => {
    for (const [output, code] of [['vue', VUE], ['svelte', SVELTE], ['angular', ANGULAR]] as const) {
      says(REACT, output, code.replace(/Save(?=<\/slot>|\{\/if\}|<\/ng-content>)/, 'Send'), /^differs: .*Send/);
      says(REACT, output, code.replace(/Save(?=<\/slot>|\{\/if\}|<\/ng-content>)/, ''), /^differs: /);
      says(REACT.replace(" = 'Save'", ''), output, code, /^differs: .*Save/);
    }
  });

  it('holds for markup too', () => {
    const [react, vue] = [REACT.replace("'Save'", '<b>Save</b>'), VUE.replace('Save', '<b>Save</b>')];
    isSame(react, 'vue', vue);
    says(react, 'vue', vue.replaceAll('b>', 'i>'), /^differs: /);
  });

  it('is there for code that asks for the children, which a slot does not know', () => {
    const asks = REACT.replace('{children}<', '{children}{children && <i>new</i>}<');
    says(asks, 'vue', VUE.replace('</slot>', '</slot><i v-if="$slots.default">new</i>'), /^(differs|open): /);
  });
});

describe('an object another component hands to a slot', () => {
  const react = `import { Menu } from './menu';
export function Part({ label }: { label: string }) { return <Menu render={<button type="button" className="trigger">{label}</button>} />; }`;
  const vue = `<script setup lang="ts">
import { Menu } from './menu';
defineProps<{ label: string }>();
</script>
<template><Menu><template #render="{ given }"><button v-bind="given" type="button" class="trigger">{{ label }}</button></template></Menu></template>`;

  it('leaves open what is in it, and the rest of the element is still compared', () => {
    const all = found(react, 'vue', vue);
    assert.ok(all.some((f) => /^open: the same object is spread on <button>/.test(f)), all.join('\n'));
    assert.deepEqual(all.filter((f) => /`(type|class)`/.test(f)), []);
    says(react, 'vue', vue.replace('class="trigger"', 'class="other"'), /^differs: `class` of <button>/);
    says(react, 'vue', vue.replace('type="button"', 'type="submit"'), /^differs: `type` of <button>/);
  });

  it('is not the item of a list, whose attributes the output has to spread as well', () => {
    const list = `export function Part({ rows }: { rows: { id: string; attrs: object }[] }) { return <ul>{rows.map((row) => <li key={row.id} {...row.attrs}>x</li>)}</ul>; }`;
    says(list, 'vue', `<script setup lang="ts">\ndefineProps<{ rows: { id: string; attrs: object }[] }>();\n</script>\n<template><ul><li v-for="row in rows" :key="row.id">x</li></ul></template>`, /^differs: the same object is spread on <li>/);
  });
});
