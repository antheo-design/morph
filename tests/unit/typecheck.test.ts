import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { typecheckWeb, type TypeProblem } from '../../src/typecheck/index.js';
import type { EmittedFile } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const TYPES = 'export interface Item { id: string; label: string }\nexport const LIMIT = 3;\n';

function files(entries: Record<string, string>): EmittedFile[] {
  return Object.entries(entries).map(([path, contents]) => ({
    path,
    contents,
    kind: path.endsWith('.css') ? 'style' : path.endsWith('.vue') || path.endsWith('.svelte') ? 'component' : 'module',
  }));
}

function show(problems: TypeProblem[]): string {
  return problems.map((p) => `${p.path}:${p.line ?? '?'} ${p.message}`).join('\n');
}

/** The one problem at this file and line whose message starts with this TS code. */
function find(problems: TypeProblem[], path: string, line: number, code: string): TypeProblem | undefined {
  return problems.find((p) => p.path === path && p.line === line && p.message.startsWith(code));
}

// ---------------------------------------------------------------------------------------------------------- Vue

const VUE_CHILD = [
  '<script setup lang="ts">',
  "import type { Item } from './types';",
  'const props = defineProps<{ item: Item; count: number }>();',
  '</script>',
  '',
  '<template>',
  '  <li>{{ props.item.label }} {{ count }}</li>',
  '</template>',
  '',
].join('\n');

function vueParent(edit: (lines: string[]) => void = () => {}): string {
  const lines = [
    '<script setup lang="ts">', // 1
    "import { computed, ref } from 'vue';", // 2
    "import type { Item } from './types';", // 3
    "import { LIMIT } from './types';", // 4
    "import Child from './Child.vue';", // 5
    "import './list.css';", // 6
    "const props = withDefaults(defineProps<{ items: Item[]; title?: string }>(), { title: 'List' });", // 7
    'const open = ref(true);', // 8
    'const listEl = ref<HTMLUListElement | null>(null);', // 9
    'const left = computed(() => Math.min(props.items.length, LIMIT));', // 10
    'function toggle() { open.value = !open.value; listEl.value?.scrollTo(0, 0); }', // 11
    '</script>', // 12
    '', // 13
    '<template>', // 14
    '  <section class="list">', // 15
    '    <h2 @click="toggle">{{ title }} ({{ left }})</h2>', // 16
    '    <ul v-if="open" ref="listEl">', // 17
    '      <Child v-for="item in items" :key="item.id" :item="item" :count="left" />', // 18
    '    </ul>', // 19
    '  </section>', // 20
    '</template>', // 21
    '',
  ];
  edit(lines);
  return lines.join('\n');
}

const vueFiles = (parent: string): EmittedFile[] => files({ 'types.ts': TYPES, 'list.css': '.list { padding: 4px; }\n', 'Child.vue': VUE_CHILD, 'List.vue': parent });

test('typecheck Vue: a correct SFC pair (props, ref, computed, an imported type) has no errors', async () => {
  const started = performance.now();
  const problems = await typecheckWeb(vueFiles(vueParent()), 'vue');
  const cold = performance.now() - started;
  const again = performance.now();
  await typecheckWeb(vueFiles(vueParent()), 'vue');
  console.log(`vue typecheck: cold ${cold.toFixed(0)} ms, warm ${(performance.now() - again).toFixed(0)} ms`);
  assert.deepEqual(problems, [], show(problems));
});

test('typecheck Vue: catches a misspelled template name, a wrong prop type, a missing export and .value on a non-ref', async () => {
  const problems = await typecheckWeb(
    vueFiles(
      vueParent((l) => {
        l[2] = "import type { Itme as Item } from './types';";
        l[9] = 'const left = computed(() => Math.min(props.items.length.value, LIMIT));';
        l[15] = '    <h2 @click="toggle">{{ titel }} ({{ left }})</h2>';
        l[17] = '      <Child v-for="item in items" :key="item.id" :item="item" :count="title" />';
      }),
    ),
    'vue',
  );
  console.log(show(problems));
  assert.ok(find(problems, 'List.vue', 3, 'TS2724') ?? find(problems, 'List.vue', 3, 'TS2305'), `missing export:\n${show(problems)}`);
  assert.ok(find(problems, 'List.vue', 10, 'TS2339') ?? find(problems, 'List.vue', 10, 'TS2551'), `.value on a number:\n${show(problems)}`);
  assert.ok(problems.some((p) => p.path === 'List.vue' && p.line === 16 && /titel/.test(p.message)), `template name:\n${show(problems)}`);
  assert.ok(find(problems, 'List.vue', 18, 'TS2322'), `prop type:\n${show(problems)}`);
});

// ---------------------------------------------------------------------------------------------------------- Svelte

const SVELTE_CHILD = [
  '<script lang="ts">',
  "  import type { Item } from './types';",
  '  let { item, count }: { item: Item; count: number } = $props();',
  '</script>',
  '',
  '<li>{item.label} {count}</li>',
  '',
].join('\n');

const COUNTER = [
  'export function useCounter(start: number) {',
  '  let n = $state(start);',
  '  return { get n() { return n; }, inc() { n++; } };',
  '}',
  '',
].join('\n');

function svelteParent(edit: (lines: string[]) => void = () => {}): string {
  const lines = [
    '<script lang="ts">', // 1
    "  import type { Item } from './types';", // 2
    "  import { LIMIT } from './types';", // 3
    "  import Child from './Child.svelte';", // 4
    "  import { useCounter } from './counter.svelte.js';", // 5
    "  import './list.css';", // 6
    "  let { items, title = 'List' }: { items: Item[]; title?: string } = $props();", // 7
    '  let open = $state(true);', // 8
    '  let listEl: HTMLUListElement | null = $state(null);', // 9
    '  const left = $derived(Math.min(items.length, LIMIT));', // 10
    '  const clicks = useCounter(0);', // 11
    '  function toggle() { open = !open; clicks.inc(); listEl?.scrollTo(0, 0); }', // 12
    '</script>', // 13
    '', // 14
    '<section class="list">', // 15
    '  <h2 onclick={toggle}>{title} ({left}) {clicks.n}</h2>', // 16
    '  {#if open}', // 17
    '    <ul bind:this={listEl}>', // 18
    '      {#each items as item (item.id)}<Child {item} count={left} />{/each}', // 19
    '    </ul>', // 20
    '  {/if}', // 21
    '</section>', // 22
    '',
  ];
  edit(lines);
  return lines.join('\n');
}

const svelteFiles = (parent: string): EmittedFile[] =>
  files({ 'types.ts': TYPES, 'list.css': '.list { padding: 4px; }\n', 'counter.svelte.ts': COUNTER, 'Child.svelte': SVELTE_CHILD, 'List.svelte': parent });

test('typecheck Svelte: a correct component pair (props, $state, $derived, a rune module, an imported type) has no errors', async () => {
  const started = performance.now();
  const problems = await typecheckWeb(svelteFiles(svelteParent()), 'svelte');
  const cold = performance.now() - started;
  const again = performance.now();
  await typecheckWeb(svelteFiles(svelteParent()), 'svelte');
  console.log(`svelte typecheck: cold ${cold.toFixed(0)} ms, warm ${(performance.now() - again).toFixed(0)} ms`);
  assert.deepEqual(problems, [], show(problems));
});

test('typecheck Svelte: catches a misspelled template name, a wrong prop type, a missing export and .value on a non-ref', async () => {
  const problems = await typecheckWeb(
    svelteFiles(
      svelteParent((l) => {
        l[1] = "  import type { Itme as Item } from './types';";
        l[9] = '  const left = $derived(Math.min(items.length.value, LIMIT));';
        l[15] = '  <h2 onclick={toggle}>{titel} ({left}) {clicks.n}</h2>';
        l[18] = '      {#each items as item (item.id)}<Child {item} count={title} />{/each}';
      }),
    ),
    'svelte',
  );
  console.log(show(problems));
  assert.ok(find(problems, 'List.svelte', 2, 'TS2724') ?? find(problems, 'List.svelte', 2, 'TS2305'), `missing export:\n${show(problems)}`);
  assert.ok(find(problems, 'List.svelte', 10, 'TS2339') ?? find(problems, 'List.svelte', 10, 'TS2551'), `.value on a number:\n${show(problems)}`);
  assert.ok(problems.some((p) => p.path === 'List.svelte' && p.line === 16 && /titel/.test(p.message)), `template name:\n${show(problems)}`);
  assert.ok(find(problems, 'List.svelte', 19, 'TS2322'), `prop type:\n${show(problems)}`);
});

test('typecheck Svelte: a sibling module that does not export a name is caught in a plain .ts file too', async () => {
  const problems = await typecheckWeb(files({ 'types.ts': TYPES, 'use.ts': "import { MISSING } from './types';\nexport const x: number = MISSING;\n" }), 'svelte');
  assert.ok(find(problems, 'use.ts', 1, 'TS2305'), show(problems));
});

// ---------------------------------------------------------------------------------------------------------- real output

const LOADER = `import { useEffect, useRef, useState } from 'react';

export function Spinner({ size = 24, label = 'Loading' }: { size?: number; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [turns, setTurns] = useState(0);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    let frame = 0;
    const draw = (t: number) => {
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 3, 0, (t / 300) % (Math.PI * 2));
      ctx.stroke();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [size]);
  return (
    <button type="button" aria-label={label} onClick={() => setTurns(turns + 1)} style={{ width: size, height: size }}>
      <canvas ref={canvas} width={size} height={size} />
      {turns > 0 && <span>{turns}</span>}
    </button>
  );
}
`;

test('typecheck: morph output of a canvas component with state, effects and styles has no type errors', async () => {
  const p = tempProject({ 'Spinner.tsx': LOADER });
  try {
    const result = await compile(p.file('Spinner.tsx'), { targets: ['vue', 'svelte'], validate: false });
    for (const t of result.targets) {
      if (t.target !== 'vue' && t.target !== 'svelte') continue;
      assert.ok(t.files.length > 0, t.target);
      assert.deepEqual(show(await typecheckWeb(t.files, t.target)), show([]), t.target);
    }
  } finally {
    p.remove();
  }
});
