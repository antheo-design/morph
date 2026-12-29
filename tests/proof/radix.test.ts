import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { ProofReport } from '../../src/form/proof-types.js';
import { type ProofTarget, proveFile } from '../../src/proof/index.js';
import { RADIX_PROPS_SOURCE } from '../../src/targets/vue/radix/index.js';
import { told } from './told.js';

/**
 * Files that use Radix, against files that use the library like it of another framework. For each thing a right file is
 * proved by, a wrong one stands beside it that must not be.
 */
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function folder(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'morph-radix-'));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

async function reports(react: string, output: Record<string, string>, target: ProofTarget): Promise<ProofReport[]> {
  const proof = await proveFile(join(folder({ 'package.json': '{}', 'ui/part.tsx': react }), 'ui/part.tsx'), target, { output: folder(output) });
  assert.equal(proof.problem, null);
  return proof.reports;
}
const all = (rs: ProofReport[]): string => rs.map(told).join('\n\n');

/** The right file is proved; each change of it differs, or is left open where that is said. */
async function holdsApart(react: string, file: string, right: string, target: ProofTarget, wrong: Record<string, [string | RegExp, string, ('open')?]>): Promise<void> {
  const good = await reports(react, { [file]: right }, target);
  assert.ok(good.length && good.every((r) => r.verdict === 'proved'), all(good));
  for (const [what, [from, to, verdict = 'differs']] of Object.entries(wrong)) {
    const text = right.replace(from, to);
    assert.notEqual(text, right, `${what}: nothing was changed`);
    const bad = await reports(react, { [file]: text }, target);
    assert.ok(bad.some((r) => r.verdict === verdict), `${what} was not noticed\n${all(bad)}`);
  }
}

const SWITCH = `import * as React from 'react';
import { Switch as SwitchPrimitive } from 'radix-ui';
export function Part({ size = 'default', ...props }: React.ComponentProps<typeof SwitchPrimitive.Root> & { size?: string }) {
  return (
    <SwitchPrimitive.Root data-size={size} {...props}>
      <SwitchPrimitive.Thumb className="thumb" />
    </SwitchPrimitive.Root>
  );
}
`;
const SWITCH_VUE = `<script setup lang="ts">
import { useAttrs } from 'vue';
import { SwitchRoot, SwitchThumb } from 'reka-ui';
defineOptions({ inheritAttrs: false });
const { size = 'default' } = defineProps<{ size?: string }>();
const attrs: Record<string, unknown> = useAttrs();
${RADIX_PROPS_SOURCE}
</script>

<template>
  <SwitchRoot :data-size="size" v-bind="radixProps(attrs, { checked: 'modelValue', defaultChecked: 'defaultValue', onCheckedChange: 'onUpdate:modelValue' })">
    <SwitchThumb class="thumb" />
  </SwitchRoot>
</template>
`;

test('radix: what a parent gives reaches a part of reka-ui under its names', async () => {
  await holdsApart(SWITCH, 'ui/Part.vue', SWITCH_VUE, 'vue', {
    'a name that is left out': ["defaultChecked: 'defaultValue', ", ''],
    'another name': ["checked: 'modelValue'", "checked: 'value'"],
    'a name too many': ["checked: 'modelValue'", "checked: 'modelValue', name: 'id'"],
    'no names at all': [/radixProps\(attrs, \{[^}]*\}\)/, 'attrs'],
    'a helper that does something else': ['out[names[key] ?? key] = value', 'out[key] = value'],
    'another part': ['<SwitchThumb class="thumb" />', '<SwitchRoot class="thumb" />'],
    'a part that is missing': ['<SwitchThumb class="thumb" />', ''],
  });
});

test('radix: props written on a part have their names in reka-ui', async () => {
  const react = `import { useState } from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
export function Part() {
  const [on, setOn] = useState(false);
  return <p><SwitchPrimitive.Root checked={on} onCheckedChange={setOn} /></p>;
}
`;
  const vue = `<script setup lang="ts">
import { ref } from 'vue';
import { SwitchRoot } from 'reka-ui';
const on = ref(false);
</script>

<template>
  <p><SwitchRoot :model-value="on" @update:model-value="on = $event" /></p>
</template>
`;
  await holdsApart(react, 'ui/Part.vue', vue, 'vue', {
    'the name of React, which reka-ui does not know': [':model-value', ':checked'],
    // a function that is not given is never called; whether that shows is not looked at in a part of a package
    'the event of React': ['@update:model-value', '@checked-change', 'open'],
    'another prop': [':model-value', ':default-value'],
  });
});

test('radix: a CSS variable has the name of the library', async () => {
  const react = `import { Popover as P } from 'radix-ui';
export function Part() {
  return <P.Content className="origin-(--radix-popover-content-transform-origin)">x</P.Content>;
}
`;
  const vue = `<script setup lang="ts">
import { PopoverContent } from 'reka-ui';
</script>

<template>
  <PopoverContent class="origin-(--reka-popover-content-transform-origin)">x</PopoverContent>
</template>
`;
  await holdsApart(react, 'ui/Part.vue', vue, 'vue', {
    'the variable of Radix, which reka-ui does not set': ['--reka-', '--radix-'],
    'another variable': ['transform-origin', 'available-width'],
  });
  const svelte = `<script lang="ts">
import { Popover as P } from 'bits-ui';
</script>

<P.Content class="origin-(--bits-floating-transform-origin)">x</P.Content>
`;
  await holdsApart(react, 'ui/Part.svelte', svelte, 'svelte', { 'the variable of Radix, which bits-ui does not set': ['--bits-floating-', '--radix-popover-content-'] });
});

test('radix: a mark on a part without an element does nothing, and one on a part with an element does', async () => {
  const react = `import { Dialog as D } from 'radix-ui';
export function Part() {
  return <D.Portal data-slot="portal"><D.Title data-slot="title">x</D.Title></D.Portal>;
}
`;
  const svelte = `<script lang="ts">
import { Dialog as D } from 'bits-ui';
</script>

<D.Portal><D.Title data-slot="title">x</D.Title></D.Portal>
`;
  await holdsApart(react, 'ui/Part.svelte', svelte, 'svelte', { 'a mark that is lost': [' data-slot="title"', ''] });
});

test('radix: in Svelte the children go on with the rest of the props to a component, and not to an element', async () => {
  const react = `import * as React from 'react';
import { Dialog as D } from 'radix-ui';
export function Part({ className, ...props }: React.ComponentProps<typeof D.Title>) {
  return <D.Title className={className} {...props} />;
}
`;
  const svelte = `<script lang="ts">
import type { Snippet } from 'svelte';
import { Dialog as D } from 'bits-ui';
let { class: className, ...props }: D.TitleProps & { class?: string; children?: Snippet } = $props();
</script>

<D.Title class={className} {...props} />
`;
  await holdsApart(react, 'ui/Part.svelte', svelte, 'svelte', { 'children that are taken and not shown': ['...props }:', 'children, ...props }:'] });
  const element = `import * as React from 'react';
export function Part({ className, ...props }: React.ComponentProps<'h2'>) {
  return <h2 className={className} {...props} />;
}
`;
  const lost = `<script lang="ts">
import type { Snippet } from 'svelte';
let { class: className, ...props }: { class?: string; children?: Snippet } = $props();
</script>

<h2 class={className} {...props}></h2>
`;
  const [r] = await reports(element, { 'ui/Part.svelte': lost }, 'svelte');
  assert.equal(r?.verdict, 'differs', told(r!));
});

test('radix: a part a library does not have is no proof of a difference, and one it has is', async () => {
  const react = `import { Checkbox as C } from 'radix-ui';
export function Part() {
  return <C.Root><C.Indicator>x</C.Indicator></C.Root>;
}
`;
  const svelte = (inside: string): string => `<script lang="ts">
import { Checkbox as C } from 'bits-ui';
</script>

${inside}
`;
  const [written] = await reports(react, { 'ui/Part.svelte': svelte('<C.Root><span>x</span></C.Root>') }, 'svelte');
  assert.equal(written?.verdict, 'open', told(written!));
  const [gone] = await reports(react, { 'ui/Part.svelte': svelte('<button><span>x</span></button>') }, 'svelte');
  assert.equal(gone?.verdict, 'differs', told(gone!));
});

test('a provider inside a component of a package gives its context to the same ones', async () => {
  const react = `import * as React from 'react';
import { ToggleGroup as T } from 'radix-ui';
const Size = React.createContext('sm');
export function Part({ size, children }: { size: string; children?: React.ReactNode }) {
  return <T.Root type="single"><Size.Provider value={size}>{children}</Size.Provider></T.Root>;
}
`;
  const vue = `<script lang="ts">
import type { InjectionKey, Ref } from 'vue';
const Size: InjectionKey<Ref<string>> = Symbol('Size');
</script>

<script setup lang="ts">
import { computed, provide } from 'vue';
import { ToggleGroupRoot } from 'reka-ui';
const { size } = defineProps<{ size: string }>();
provide(Size, computed(() => size));
</script>

<template>
  <ToggleGroupRoot type="single"><slot></slot></ToggleGroupRoot>
</template>
`;
  await holdsApart(react, 'ui/Part.vue', vue, 'vue', { 'another value': ['computed(() => size)', "computed(() => 'lg')"], 'no value': [/provide\(Size.*\n/, '\n'] });
});

test('what stands in for the children counts only where there are none', async () => {
  const react = `import type { ReactNode } from 'react';
export function Part({ children }: { children?: ReactNode }) {
  return <li>{children ?? <b>none</b>}</li>;
}
`;
  const vue = `<template>
  <li><slot v-if="$slots.default != null"></slot><b v-else>none</b></li>
</template>
`;
  await holdsApart(react, 'ui/Part.vue', vue, 'vue', { 'another text': ['none', 'nothing'], 'nothing in its place': ['<b v-else>none</b>', ''] });
});

const PICKED = `import * as React from 'react';
import { Slot } from 'radix-ui';
export function Part({ asChild = false, tone, ...props }: React.ComponentProps<'button'> & { asChild?: boolean; tone?: string }) {
  const Comp = asChild ? Slot.Root : 'button';
  return <Comp data-tone={tone} {...props} />;
}
`;

test('asChild: Vue picks the same tag', async () => {
  const vue = `<script setup lang="ts">
import { useAttrs } from 'vue';
import { Slot } from '@radix-ui/react-slot';
defineOptions({ inheritAttrs: false });
const { asChild = false, tone } = defineProps<{ asChild?: boolean; tone?: string }>();
const attrs = useAttrs();
</script>

<template>
  <component :is="asChild ? Slot : 'button'" :data-tone="tone" v-bind="attrs"><slot></slot></component>
</template>
`;
  await holdsApart(PICKED, 'ui/Part.vue', vue, 'vue', { 'another tag': ["'button'", "'a'"], 'the other way round': ["asChild ? Slot : 'button'", "asChild ? 'button' : Slot"] });
});

test('asChild: in Svelte the element without it is compared, and the snippet is left open', async () => {
  const svelte = (button: string): string => `<script lang="ts">
import type { Snippet } from 'svelte';
let { child, tone, children, ...props }: { child?: Snippet<[{ props: Record<string, unknown> }]>; tone?: string; children?: Snippet } = $props();
</script>

{#if child}{@render child({ props: { 'data-tone': tone, ...props } })}{:else}${button}{/if}
`;
  const [right] = await reports(PICKED, { 'ui/Part.svelte': svelte('<button data-tone={tone} {...props}>{@render children?.()}</button>') }, 'svelte');
  assert.equal(right?.verdict, 'open', told(right!));
  const [wrong] = await reports(PICKED, { 'ui/Part.svelte': svelte('<button data-tone="x" {...props}>{@render children?.()}</button>') }, 'svelte');
  assert.equal(wrong?.verdict, 'differs', told(wrong!));
});

test('a hook that gives one thing gives it in a box in Svelte', async () => {
  const react = `import { useState } from 'react';
export function useCount() {
  const [count] = useState(1);
  return count;
}
export function Part() {
  const count = useCount();
  return <p>{count}</p>;
}
`;
  const hook = (value: string): string => `<script module lang="ts">
export function useCount() {
  let count = $state(1);
  return {
    get value() {
      return ${value};
    },
  };
}
</script>

<script lang="ts">
const count = useCount();
</script>

<p>{count.value}</p>
`;
  await holdsApart(react, 'ui/Part.svelte', hook('count'), 'svelte', { 'another value': ['return count;', 'return count + 1;'], 'the box itself': ['{count.value}', '{count}'] });
});
