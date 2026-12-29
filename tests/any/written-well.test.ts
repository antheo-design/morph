import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { convertAny, type AnyTargetResult } from '../../src/any/index.js';
import { compileFile } from '../../src/pipeline.js';

/** Vue files as people and Morph write them, whose React has to pass React's own types and be proved. */
async function toReact(files: Record<string, string>, entry: string): Promise<{ result: AnyTargetResult; text: (name: string) => string; open: string[] }> {
  const root = mkdtempSync(join(tmpdir(), 'morph-written-'));
  try {
    writeFileSync(join(root, 'package.json'), '{}');
    for (const [name, code] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), code);
    }
    const { targets } = await convertAny(join(root, entry), { root, targets: ['react'] });
    const [result] = targets;
    assert.ok(result);
    const parts = result.proof?.components.flatMap((c) => c.parts) ?? [];
    assert.ok(parts.length, JSON.stringify(result.diagnostics));
    return { result, text: (name) => result.files.find((f) => f.path.endsWith(name))?.contents ?? '', open: parts.filter((p) => p.verdict !== 'proved').map((p) => `${p.verdict} ${p.id}: ${p.reason}`) };
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const clean = (r: AnyTargetResult): void => assert.equal(r.status, 'clean', JSON.stringify(r.diagnostics, null, 1));

test('a box Vue holds at its value is a plain controlled one in React', async () => {
  const root = mkdtempSync(join(tmpdir(), 'morph-held-'));
  let vue: Record<string, string>;
  try {
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'Tick.tsx'), `import { useState } from 'react';\nexport function Tick({ locked }: { locked?: boolean }) {\n  const [on, setOn] = useState(false);\n  return <input type="checkbox" aria-label="On" checked={on} onChange={() => { if (!locked) setOn(!on); }} />;\n}\n`);
    const { targets } = await compileFile(join(root, 'Tick.tsx'), { root, targets: ['vue'] });
    vue = Object.fromEntries(targets[0]!.files.map((f) => [f.path, f.contents]));
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  const entry = Object.keys(vue).find((name) => name.endsWith('Tick.vue'));
  assert.ok(entry && vue[entry]!.includes('v-controlled'), 'Vue holds this box by a directive');
  const { result, text, open } = await toReact(vue, entry);
  clean(result);
  assert.deepEqual(open, []);
  assert.doesNotMatch(text('Tick.tsx'), /\$controlled/);
  assert.match(text('Tick.tsx'), /checked=\{on\}/);
});

test("an element that Motion moves takes Motion's props, whether they land on it by themselves or are spread", async () => {
  const card = await toReact({ 'Card.vue': `<script setup lang="ts">\nimport { motion } from 'motion-v';\n</script>\n\n<template>\n  <motion.div :whileHover="{ y: -4 }" class="card"><slot /></motion.div>\n</template>\n` }, 'Card.vue');
  clean(card.result);
  assert.match(card.text('Card.tsx'), /Omit<\s*HTMLMotionProps<'div'>,[^>]*'ref'/);
  const button = await toReact(
    {
      'Press.vue': `<script lang="ts">
import type { MotionHTMLAttributes, MotionProps } from 'motion-v';
export interface PressProps extends Omit<MotionProps<'button'> & MotionHTMLAttributes<'button'>, 'children'> { tone?: string }
</script>
<script setup lang="ts">
import { useAttrs } from 'vue';
import { motion } from 'motion-v';
defineOptions({ inheritAttrs: false });
const { tone = 'dark' } = defineProps<{ tone?: string }>();
const attrs: Record<string, unknown> = useAttrs();
</script>

<template>
  <motion.button type="button" :data-tone="tone" :whilePress="{ scale: 0.96 }" v-bind="attrs">Go</motion.button>
</template>
`,
    },
    'Press.vue',
  );
  clean(button.result);
  assert.doesNotMatch(button.text('Press.tsx'), /MotionHTMLAttributes|MotionProps<'button'> &/);
});

test('the type of what a computed holds is the type of the name alone', async () => {
  const { result, text } = await toReact(
    {
      'List.vue': `<script setup lang="ts">
import { computed } from 'vue';
const { names } = defineProps<{ names: string[] }>();
const rows = computed(() => names.map((name) => ({ name, long: name.length > 3 })));
function shown(row: (typeof rows.value)[number]) { return row.long ? row.name.slice(0, 3) : row.name; }
</script>

<template>
  <ul><li v-for="row in rows" :key="row.name">{{ shown(row) }}</li></ul>
</template>
`,
    },
    'List.vue',
  );
  clean(result);
  assert.match(text('List.tsx'), /\(typeof rows\)\[number\]/);
});

test('a function a child waits on is kept, and one that reads what a render shows is not', async () => {
  const child = `<script setup lang="ts">
import { onWatcherCleanup, watch } from 'vue';
const { id, onDone } = defineProps<{ id: string; onDone: (id: string) => void }>();
watch([() => id, () => onDone], () => {
  const timer = setTimeout(() => onDone(id), 500);
  onWatcherCleanup(() => clearTimeout(timer));
}, { immediate: true, flush: 'post' });
</script>

<template>
  <li>{{ id }}</li>
</template>
`;
  const parent = (body: string): string => `<script setup lang="ts">
import { shallowRef } from 'vue';
import Row from './Row.vue';
const { start, keep = '' } = defineProps<{ start: string[]; keep?: string }>();
const ids = shallowRef<string[]>(start);
const done = (id: string) => (ids.value = ${body});
</script>

<template>
  <ul><Row v-for="id in ids" :key="id" :id="id" :onDone="done" /></ul>
</template>
`;
  const steady = await toReact({ 'Row.vue': child, 'Rows.vue': parent('ids.value.filter((x) => x !== id)') }, 'Rows.vue');
  assert.match(steady.text('Rows.tsx'), /const done = useCallback\(\s*\(id: string\) => setIds\(\(prev\) => prev\.filter\(\(x\) => x !== id\)\),\s*\[\],?\s*\)/);
  assert.deepEqual(steady.open.filter((o) => o.startsWith('differs')), []);
  const reads = await toReact({ 'Row.vue': child, 'Rows.vue': parent('ids.value.filter((x) => x !== id || x === keep)') }, 'Rows.vue');
  assert.doesNotMatch(reads.text('Rows.tsx'), /useCallback/);
});

test("a handler joined with a caller's in one object takes React's event", async () => {
  const { result, text } = await toReact(
    {
      'Field.vue': `<script setup lang="ts">
import { ref, useAttrs } from 'vue';
defineOptions({ inheritAttrs: false });
const attrs: Record<string, unknown> = useAttrs();
const typed = ref('');
function put(event: Event) { typed.value = (event.target as HTMLInputElement).value; }
</script>

<template>
  <p>{{ typed.length }}<input class="field" @input="put" v-bind="attrs" /></p>
</template>
`,
    },
    'Field.vue',
  );
  clean(result);
  assert.match(text('Field.tsx'), /put\(event: \w*SyntheticEvent\)/);
});

test('a function with the name of an event the root is given too is compared under another name', async () => {
  const vue = (body: string): string => `<script setup lang="ts">
import { ref } from 'vue';
const { items = [], onPick } = defineProps<{ items?: { id: string }[]; onPick?: (id: string) => void }>();
const at = ref(0);
function onClick() { ${body} }
</script>

<template>
  <button type="button" @click="onClick">{{ at }}</button>
</template>
`;
  const plain = await toReact({ 'Next.vue': vue('at.value += 1;') }, 'Next.vue');
  clean(plain.result);
  assert.deepEqual(plain.open, []);
  // what fails on both sides is no difference; only what a caller's own handler does after it is left open
  const fails = await toReact({ 'Pick.vue': vue('onPick?.(items[at.value]!.id);') }, 'Pick.vue');
  clean(fails.result);
  assert.deepEqual(fails.open.filter((o) => o.startsWith('differs')), []);
});
