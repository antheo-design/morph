import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { convertAny, proveFiles } from '../../src/any/index.js';
import { tempProject } from '../helpers.js';

async function converted(files: Record<string, string>, main: string, typecheck?: boolean): Promise<Awaited<ReturnType<typeof convertAny>>> {
  const project = tempProject(files);
  try {
    return await convertAny(project.file(main), { root: project.dir, targets: ['react', 'vue'], ...(typecheck === undefined ? {} : { typecheck }) });
  } finally {
    project.remove();
  }
}

const TALLY = `import { Component, input, output, signal } from '@angular/core';

@Component({ selector: 'app-tally', template: \`<button type="button" (click)="add()">{{ label() }} {{ n() }}</button>\` })
export class TallyComponent {
  label = input.required<string>();
  picked = output<number>();
  n = signal(0);
  add() {
    this.n.update((x) => x + 1);
    this.picked.emit(this.n());
  }
}
`;

describe('any: the types of the React that is written', () => {
  it('declares the element of an Angular component, which stays, so the file passes the strict type check', async () => {
    const { targets } = await converted({ 'src/tally.component.ts': TALLY }, 'src/tally.component.ts');
    const [react, vue] = targets;
    assert.ok(react && vue);
    assert.deepEqual([react.status, react.diagnostics, react.validated], ['clean', [], true]);
    assert.match(react.files[0]?.contents ?? '', /declare module 'react' \{\s+namespace JSX \{\s+interface IntrinsicElements \{\s+'app-tally': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;/);
    assert.equal(vue.proof?.verdict, 'proved', JSON.stringify(vue.diagnostics));
    assert.doesNotMatch(vue.files.map((f) => f.contents).join('\n'), /declare module/);
  });

  it('declares what a custom element is given that no other element has', async () => {
    const files = { 'src/Meter.svelte': `<script lang="ts">\n  let { level }: { level: number } = $props();\n</script>\n\n<level-meter title="Level" {level} max="10" data-kind="bar"></level-meter>\n` };
    const [react] = (await converted(files, 'src/Meter.svelte')).targets;
    assert.ok(react);
    assert.match(react.files[0]?.contents ?? '', /HTMLElement> & \{\s*level\?: unknown;\s*max\?: unknown;?\s*\}/);
    assert.deepEqual(react.diagnostics.filter((d) => d.code === 'type-error'), []);
  });

  it('says what a strict type check has against it, and does not call it clean', async () => {
    const files = { 'src/Field.vue': `<script setup lang="ts">\nconst given: string | null = Math.random() > 0.5 ? 'a' : null;\n</script>\n\n<template>\n  <p :title="given">text</p>\n</template>\n` };
    const [react] = (await converted(files, 'src/Field.vue')).targets;
    assert.ok(react);
    assert.equal(react.status, 'partial');
    const found = react.diagnostics.find((d) => d.code === 'type-error');
    assert.equal(found?.file, 'src/Field.tsx');
    assert.match(found?.message ?? '', /^src\/Field\.tsx: line \d+: TS2322: Type 'string \| null' is not assignable/);
    const [unchecked] = (await converted(files, 'src/Field.vue', false)).targets;
    assert.deepEqual(unchecked?.diagnostics.filter((d) => d.code === 'type-error'), []);
  });

  it('checks a project that has React without its types with the types that come with Morph', async () => {
    const files = {
      'package.json': '{ "name": "shop" }',
      'node_modules/react/package.json': '{ "name": "react", "version": "19.0.0", "main": "index.js" }',
      'node_modules/react/index.js': 'exports.useState = () => {};',
      'src/Count.vue': `<script setup lang="ts">\nimport { ref } from 'vue';\nconst n = ref(0);\n</script>\n\n<template>\n  <button @click="n++">{{ n }}</button>\n</template>\n`,
    };
    const [react] = (await converted(files, 'src/Count.vue')).targets;
    assert.ok(react?.validated);
    assert.deepEqual(react.diagnostics.filter((d) => d.code === 'type-error'), []);
  });

  it('finds a file that is imported by an alias of the project among the written ones', async () => {
    const files = {
      'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
      'src/parts/Row.vue': `<script setup lang="ts">\ndefineProps<{ name: string }>();\n</script>\n\n<template>\n  <li>{{ name }}</li>\n</template>\n`,
      'src/List.vue': `<script setup lang="ts">\nimport Row from '@/parts/Row.vue';\n</script>\n\n<template>\n  <ul>\n    <Row name="one" />\n  </ul>\n</template>\n`,
    };
    const [react] = (await converted(files, 'src/List.vue')).targets;
    assert.deepEqual([react?.status, react?.diagnostics], ['clean', []]);
  });

  it('says what two parts of one name are, when they are not the same', async () => {
    const project = tempProject({ 'Tally.tsx': 'export function Tally() {\n  return <app-tally>one</app-tally>;\n}\n', 'Tally.vue': '<template>\n  <app-tally>one</app-tally>\n</template>\n' });
    try {
      const { components } = await proveFiles(project.file('Tally.tsx'), [project.file('Tally.vue')], { root: project.dir });
      const reasons = components.flatMap((c) => c.parts.map((p) => p.reason ?? ''));
      assert.ok(reasons.some((r) => r.startsWith('React shows the element <app-tally> where the Vue file shows the component <app-tally>.')), reasons.join('\n'));
    } finally {
      project.remove();
    }
  });
});
