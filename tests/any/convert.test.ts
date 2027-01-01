import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { convertAny } from '../../src/any/index.js';
import { compared } from '../../src/any/proof.js';
import { runAny } from '../../src/cli/any.js';
import { readVue } from '../../src/readers/vue/index.js';
import { withScope } from '../../src/writers/react/index.js';
import { tempProject } from '../helpers.js';

const FILES = {
  'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }',
  'tsconfig.app.json': '{ "compilerOptions": { "strict": true, "paths": { "@/*": ["./src/*"] } } }',
  'src/lib/use-count.ts': `import { computed, ref } from 'vue';
export function useCount(from: number) {
  const n = ref(from);
  const twice = computed(() => n.value * 2);
  return { n, twice, more: () => { n.value++; } };
}
`,
  'src/ui/Count.vue': `<script setup lang="ts">
import { useCount } from '@/lib/use-count';
const props = defineProps<{ from?: number }>();
const emit = defineEmits<{ change: [n: number] }>();
const { n, twice, more } = useCount(props.from ?? 1);
</script>
<template>
  <button class="count" @click="more(); emit('change', n)">{{ n }} of {{ twice }}</button>
</template>
<style scoped>
.count { color: red; }
</style>
`,
  'src/ui/Gone.vue': `<script setup lang="ts">
import { Transition } from 'vue';
</script>
<template>
  <Transition name="fade"><p>x</p></Transition>
</template>
`,
  'src/ui/Late.vue': `<script setup lang="ts">
import { ref } from 'vue';
const name = ref('');
</script>
<template>
  <input v-model="name" />
  <p>{{ name }}</p>
</template>
`,
};

const RATE = `<script lang="ts">
  let { max = 5, label, onrate }: { max?: number; label: string; onrate?: (n: number) => void } = $props();
  let rated = $state(0);
  const full = $derived(rated === max);
  function rate(n: number) {
    rated = n;
    onrate?.(n);
  }
</script>

<fieldset aria-label={label}>
  {#each Array.from({ length: max }, (_, i) => i + 1) as n (n)}
    <button type="button" aria-pressed={n <= rated} onclick={() => rate(n)}>{n}</button>
  {/each}
  {#if full}<p>Thank you!</p>{/if}
</fieldset>

<style>
  button { color: red; }
</style>
`;

const COUNT = `import { Component, computed, input, output, signal } from '@angular/core';

@Component({
  selector: 'app-count',
  host: { style: 'display: contents' },
  template: \`
    <section [attr.aria-label]="label()">
      <button type="button" (click)="add(1)">{{ label() }}: {{ count() }}</button>
      @if (many()) {
        <p class="note">That is a lot.</p>
      } @else {
        <p>Go on.</p>
      }
      <ul>
        @for (n of seen(); track n) {
          <li>{{ $index + 1 }}. {{ n }}</li>
        } @empty {
          <li>Nothing yet.</li>
        }
      </ul>
    </section>
  \`,
})
export class Count {
  readonly label = input.required<string>();
  readonly step = input(1);
  readonly counted = output<number>();
  protected readonly count = signal(0);
  protected readonly seen = signal<number[]>([]);
  protected readonly many = computed(() => this.count() > 3);
  protected add(times: number) {
    const next = this.count() + times * this.step();
    this.count.set(next);
    this.seen.update((all) => [...all, next]);
    this.counted.emit(next);
  }
}
`;

describe('any: a file of a project', () => {
  const project = tempProject(FILES);
  after(project.remove);
  const root = project.dir;

  it('is converted with the files it imports, each in its own place', async () => {
    const result = await convertAny(project.file('src/ui/Count.vue'), { root });
    assert.deepEqual([result.file, result.framework, result.targets.map((t) => t.target)], ['src/ui/Count.vue', 'vue', ['react', 'svelte']]);
    const [react, svelte] = result.targets;
    assert.deepEqual(react!.files.map((f) => f.path).sort(), ['src/lib/use-count.ts', 'src/ui/Count.css', 'src/ui/Count.tsx']);
    const code = Object.fromEntries(react!.files.map((f) => [f.path, f.contents]));
    assert.match(code['src/ui/Count.tsx']!, /import \{ useCount \} from '@\/lib\/use-count';/);
    assert.match(code['src/ui/Count.tsx']!, /onChange\?\.\(/);
    assert.match(code['src/lib/use-count.ts']!, /useState\(from\)/);
    assert.match(code['src/ui/Count.css']!, /\.count/);
    assert.deepEqual([react!.validated, svelte!.validated], [true, true]);
    for (const { target, status, diagnostics } of result.targets) {
      assert.equal(status, 'partial', target);
      assert.match(diagnostics.find((d) => d.code === 'react-hook-value-late')?.message ?? '', /^n is read right after a call of the hook it comes from/);
    }
    for (const { target, proof } of [react!, svelte!]) {
      const parts = proof!.components.flatMap((c) => c.parts);
      assert.ok(parts.length > 5);
      // `more(); emit('change', n)` hands over the new number in Vue; a hook of React has it after the next render, which is said
      assert.deepEqual(parts.filter((p) => p.verdict !== 'proved' && p.about === 'events').map((p) => p.what), ['`click` on <button> does the same'], target);
      assert.deepEqual(parts.filter((p) => p.verdict === 'differs' && p.about !== 'events').map((p) => `${target}: ${p.what} ${p.reason}`), []);
      assert.ok(parts.every((p) => !p.original || p.original.file.startsWith('src/')), 'places are places in the original');
    }
  });

  it('is refused with the place when a part of it has no counterpart, and then nothing is written', async () => {
    const { status, targets } = await convertAny(project.file('src/ui/Gone.vue'), { root, targets: ['react', 'vue'] });
    assert.equal(status, 'unsupported');
    for (const t of targets) {
      assert.deepEqual([t.files, t.proof], [[], null]);
      assert.deepEqual(t.diagnostics.map((d) => [d.severity, d.code, d.file]), [['error', 'react-package', 'src/ui/Gone.vue']]);
    }
  });

  it('says what React does otherwise, with the line in the original', async () => {
    const { status, targets } = await convertAny(project.file('src/ui/Late.vue'), { root, targets: ['react'] });
    assert.equal(status, 'partial');
    const note = targets[0]!.diagnostics.find((d) => d.code === 'react-composing');
    assert.deepEqual([note?.severity, note?.file, note?.line], ['warning', 'src/ui/Late.vue', 6]);
  });

  it('never names the folder it works in', async () => {
    const result = await convertAny(project.file('src/ui/Count.vue'), { root, targets: ['react', 'vue', 'svelte'] });
    assert.doesNotMatch(JSON.stringify(result), /antheo-morph-|[\\/]Temp[\\/]/i);
  });

  it('goes from Svelte to every other framework', async () => {
    const rate = tempProject({ 'Rate.svelte': RATE });
    try {
      const { framework, targets } = await convertAny(rate.file('Rate.svelte'), { root: rate.dir, targets: ['react', 'vue', 'angular'], typecheck: false });
      assert.equal(framework, 'svelte');
      assert.deepEqual(targets.map((t) => [t.target, t.status, t.validated]), [['react', 'clean', true], ['vue', 'clean', true], ['angular', 'clean', true]]);
      assert.deepEqual(targets[2]!.diagnostics.filter((d) => d.severity !== 'info'), []);
      const [react, vue, angular] = targets.map((t) => t.files.map((f) => f.contents).join('\n'));
      // the space between the list and the condition behind it, which Angular drops when it is written as text
      assert.match(angular!, /\}\s*\{\{ ' ' \}\}\s*@if \(full\(\)\)/);
      assert.match(react!, /onRate\?\.\(n\)/);
      assert.match(vue!, /v-for="n in/);
    } finally {
      rate.remove();
    }
  });

  it('an element without the mark of its scoped style sheet is not the same', async () => {
    const [svelte] = (await convertAny(project.file('src/ui/Count.vue'), { root, targets: ['svelte'], typecheck: false })).targets;
    const read = [project.file('src/ui/Count.vue'), project.file('src/lib/use-count.ts')].map((f) => readFileSync(f, 'utf8'));
    const files = new Map([['src/ui/Count.vue', read[0]!], ['src/lib/use-count.ts', read[1]!]]);
    const units = [...files].map(([file, code]) => withScope(readVue({ file, code, files })));
    const unmarked = svelte!.files.map((f) => ({ ...f, contents: f.contents.replace(/ data-v-[\w-]+=(?:""|'')| data-v-[\w-]+(?=[\s>])/g, '') }));
    assert.notDeepEqual(unmarked, svelte!.files);
    const differs = (await compared(units, 'svelte', unmarked))!.components.flatMap((c) => c.parts).filter((p) => p.verdict === 'differs');
    assert.match(differs.map((p) => p.what).join('\n'), /data-v-/);
  });

  it('goes from Angular to every framework, and each is proved the same', async () => {
    const count = tempProject({ 'count.ts': COUNT });
    try {
      const { framework, targets } = await convertAny(count.file('count.ts'), { root: count.dir, targets: ['react', 'vue', 'svelte', 'angular'], typecheck: false });
      assert.equal(framework, 'angular');
      assert.deepEqual(targets.map((t) => [t.target, t.status, t.validated, t.proof?.verdict]), ['react', 'vue', 'svelte', 'angular'].map((t) => [t, 'clean', true, 'proved']));
      const react = targets[0]!.files[0]!.contents;
      assert.match(react, /onCounted\?\.\(next\)/);
      assert.match(react, /step\?: number/);
    } finally {
      count.remove();
    }
  });

  it('a React file is told where it belongs, and what cannot be read is said with its place', async () => {
    const other = tempProject({ 'A.tsx': 'export const A = () => <p>a</p>;\n', 'b.component.ts': "import { Component } from '@angular/core';\n@Component({\n  selector: 'app-b',\n  template: '@defer { <p>b</p> }',\n})\nexport class B {}\n" });
    try {
      await assert.rejects(convertAny(other.file('A.tsx'), { root: other.dir }), /A\.tsx is React already/);
      const { targets } = await convertAny(other.file('b.component.ts'), { root: other.dir, targets: ['react'] });
      assert.deepEqual([targets[0]!.status, targets[0]!.files], ['unsupported', []]);
      assert.deepEqual(targets[0]!.diagnostics.map((d) => [d.severity, d.line]).slice(0, 1), [['error', 4]]);
    } finally {
      other.remove();
    }
  });

  it('the command writes each target into its own folder and says what was proved', async () => {
    const { lines } = await runAny(project.file('src/ui/Count.vue'), { targets: ['react', 'svelte'], out: project.file('out'), typecheck: false });
    const text = lines.join('\n');
    assert.match(text, /^src\/ui\/Count\.vue \(Vue\): /);
    assert.match(text, /react: \w+, passes its compiler, 3 files, \d+ of \d+ parts proved the same as the Vue file/);
    assert.match(text, /svelte: \w+, passes its compiler, \d files, \d+ of \d+ parts proved the same as the Vue file/);
    assert.ok(existsSync(join(root, 'out', 'react', 'src', 'ui', 'Count.tsx')));
    assert.match(readFileSync(join(root, 'out', 'svelte', 'src', 'ui', 'Count.svelte'), 'utf8'), /\$props\(\)/);
  });
});
