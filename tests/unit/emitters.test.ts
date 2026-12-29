import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { compile } from '../../src/index.js';
import type { EmittedFile } from '../../src/types.js';
import { FIXTURES, assertAllCompile, tempProject } from '../helpers.js';

const component = (files: EmittedFile[], suffix: string): string => {
  const f = files.find((x) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}`);
  return f.contents;
};

test('Vue 3: script setup, refs, computed, effects with cleanup, plain timer refs', async () => {
  const r = await compile(join(FIXTURES, 'TodoList.tsx'), { targets: ['vue'] });
  const vue = r.targets[0];
  assert.ok(vue?.validated);
  assert.equal(vue.status, 'clean');
  assertAllCompile('vue', vue.files);
  const src = component(vue.files, 'TodoList.vue');
  assert.doesNotMatch(src, /use client/);
  assert.match(src, /<script setup lang="ts">/);
  assert.match(src, /defineProps<Props>\(\)/);
  assert.match(src, /const filter = ref<'all' \| 'open'>\('all'\)/);
  assert.match(src, /const listRef = ref<HTMLUListElement \| null>\(null\)/);
  // a timer ref is a plain variable, never wrapped in ref()
  assert.match(src, /let timer: ReturnType<typeof setInterval> \| null = null/);
  assert.match(src, /const visible = computed\(/);
  assert.match(src, /onMounted\(/);
  assert.match(src, /clearInterval\(timer\)/);
  assert.match(src, /removeEventListener\('resize', onResize\)/);
  assert.match(src, /onUnmounted\(\(\) => cleanup\?\.\(\)\)/);
  assert.match(src, /v-for="item in visible"/);
  assert.match(src, /:key="item\.id"/);
  assert.match(src, /<slot><\/slot>|<slot \/>/);
});

test('Vue and Svelte: numeric style values get px unless unitless; custom properties survive', async () => {
  const p = tempProject({
    'Box.tsx': "export function Box({ w }: { w: number }) { return <div style={{ width: 24, height: w, opacity: 0.5, zIndex: 2, '--accent': '#f00', margin: 0 }}>box</div>; }\n",
  });
  try {
    const r = await compile(p.file('Box.tsx'), { targets: ['vue', 'svelte'] });
    const vue = component(r.targets[0]?.files ?? [], 'Box.vue');
    assert.match(vue, /width: '24px'/);
    assert.match(vue, /height: toPx\(w\)/);
    assert.match(vue, /opacity: 0\.5/);
    assert.match(vue, /zIndex: 2/);
    assert.match(vue, /'--accent': '#f00'/);
    assert.match(vue, /margin: 0/);
    const svelte = component(r.targets[1]?.files ?? [], 'Box.svelte');
    assert.match(svelte, /style:width="24px"/);
    assert.match(svelte, /style:height=\{toPx\(w\)\}/);
    assert.match(svelte, /style:opacity="0\.5"/);
    assert.match(svelte, /style:--accent="#f00"/);
    for (const t of r.targets) assertAllCompile(t.target, t.files);
  } finally {
    p.remove();
  }
});

test('Svelte 5: runes, $derived, onMount cleanup, plain timer refs, bind:this', async () => {
  const r = await compile(join(FIXTURES, 'TodoList.tsx'), { targets: ['svelte'] });
  const sv = r.targets[0];
  assert.ok(sv?.validated);
  assert.equal(sv.status, 'clean');
  assertAllCompile('svelte', sv.files);
  const src = component(sv.files, 'TodoList.svelte');
  assert.match(src, /\$props\(\)/);
  assert.match(src, /let filter = \$state<'all' \| 'open'>\('all'\)/);
  assert.match(src, /let timer: ReturnType<typeof setInterval> \| null = null/);
  assert.doesNotMatch(src, /let timer = \$state/);
  assert.match(src, /const visible = \$derived\(/);
  assert.match(src, /onMount\(\(\) => \{/);
  assert.match(src, /return \(\) => \{\s*if \(timer\) clearInterval\(timer\);/);
  assert.match(src, /bind:this=\{listRef\}/);
  assert.match(src, /\{#each visible as item \(item\.id\)\}/);
  assert.match(src, /\{@render children\?\.\(\)\}/);
});

test('effects with dependencies re-run on change: Vue watch, Svelte $effect + untrack', async () => {
  const p = tempProject({
    'Tick.tsx': "import { useEffect, useState } from 'react';\nexport function Tick({ ms }: { ms: number }) { const [n, setN] = useState(0); useEffect(() => { const id = setTimeout(() => setN((x) => x + 1), ms); return () => clearTimeout(id); }, [ms]); return <span>{n}</span>; }\n",
  });
  try {
    const r = await compile(p.file('Tick.tsx'), { targets: ['vue', 'svelte'] });
    const vue = component(r.targets[0]?.files ?? [], 'Tick.vue');
    assert.match(vue, /watch\(\s*\(\) => ms,/);
    assert.match(vue, /onCleanup\(\(\) => clearTimeout\(id\)\)/);
    assert.match(vue, /n\.value = n\.value \+ 1/);
    const svelte = component(r.targets[1]?.files ?? [], 'Tick.svelte');
    assert.match(svelte, /\$effect\(\(\) => \{\s*msGiven;\s*return untrack\(/);
    assert.match(svelte, /return \(\) => clearTimeout\(id\)/);
    assert.match(svelte, /n = n \+ 1/);
    for (const t of r.targets) assertAllCompile(t.target, t.files);
  } finally {
    p.remove();
  }
});

test('a canvas loop types an untyped useRef(prop) from the prop and passes strict tsc, in the component file', async () => {
  const p = tempProject({
    'Glow.tsx': [
      "import { useEffect, useRef } from 'react';",
      'export interface GlowLook { speed: number; tint: { r: number } }',
      'export function Glow({ look }: { look: GlowLook }) {',
      '  const canvasRef = useRef<HTMLCanvasElement>(null);',
      '  const lookRef = useRef(look);',
      '  useEffect(() => { lookRef.current = look; }, [look]);',
      '  useEffect(() => {',
      '    const c = canvasRef.current;',
      '    if (!c) return;',
      "    const g = c.getContext('2d');",
      '    if (!g) return;',
      '    let raf = 0;',
      '    const frame = () => {',
      '      const L = lookRef.current;',
      '      g.fillStyle = `rgb(${L.tint.r}, 0, 0)`;',
      '      g.fillRect(0, 0, L.speed, 1);',
      '      raf = requestAnimationFrame(frame);',
      '    };',
      '    raf = requestAnimationFrame(frame);',
      '    return () => cancelAnimationFrame(raf);',
      '  }, []);',
      '  return <canvas ref={canvasRef} />;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Glow.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assertAllCompile(tr.target, tr.files);
      assert.deepEqual(tr.files.map((f) => f.path), [`Glow.${tr.target}`], `${tr.target}: one file`);
      const file = tr.files[0]?.contents ?? '';
      // the loop is framework-free code in the module script, next to the type it names
      const moduleScript = file.match(/<script (?:module )?lang="ts">([\s\S]*?)<\/script>/)?.[1] ?? '';
      assert.match(moduleScript, /export interface GlowLook/);
      assert.match(moduleScript, /lookRef: \{\s*current: GlowLook;?\s*\}/);
      // the module script passes the real compiler in strict mode
      const abs = join(p.dir, `out-${tr.target}`, 'Glow.module.ts');
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, moduleScript);
      const program = ts.createProgram([abs], { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'], skipLibCheck: true, types: [], paths: { '*': [join(process.cwd(), 'node_modules', '*')] } });
      const errors = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      assert.deepEqual(errors, [], `${tr.target} module script type-checks`);
    }
  } finally {
    p.remove();
  }
});

test('one source file with two exported components: one file each, types re-exported as types, a small private part in place', async () => {
  const p = tempProject({
    'types.ts': 'export interface Tone { hue: number }\nexport const TONES = [0, 120];\n',
    'Pair.tsx': [
      "export { Tone } from './types';",
      "export { TONES } from './types';",
      'export interface PairProps { label: string }',
      'export function Pair({ label }: PairProps) { return <div><Half label={label} /><Half label={label} /></div>; }',
      'function Half({ label }: { label: string }) { return <span>{label}</span>; }',
      "const SUFFIX = '!';",
      'export function Mark({ label }: PairProps) { return <b>{label}{SUFFIX}</b>; }',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Pair.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assertAllCompile(tr.target, tr.files);
      const ext = tr.target;
      assert.deepEqual(tr.files.map((f) => f.path).sort(), [`Mark.${ext}`, `Pair.${ext}`, 'types.ts'], `${tr.target} files`);
      const pair = component(tr.files, `Pair.${ext}`);
      const moduleScript = pair.match(/<script (?:module )?lang="ts">([\s\S]*?)<\/script>/)?.[1] ?? '';
      assert.match(moduleScript, /export type \{ Tone \} from '\.\/types'/);
      assert.match(moduleScript, /export \{ TONES \} from '\.\/types'/);
      assert.match(moduleScript, /export interface PairProps/);
      assert.doesNotMatch(moduleScript, /export \{[^}]*\bTone\b[^}]*\}/);
      // the other exported component reads the type from the main file (Vue writes props types out in full)
      const mark = component(tr.files, `Mark.${ext}`);
      assert.match(mark, /type Props = \{\s*label: string;\s*\}/);
      // a module constant it reads comes from the main file, which exports it for that reason
      assert.match(mark, new RegExp(`import \\{ SUFFIX \\} from '\\./Pair\\.${ext}'`));
      assert.match(moduleScript, /export const SUFFIX = '!'/);
      // the private part has no file: Vue writes it in place, Svelte as a snippet
      if (ext === 'vue') assert.equal((pair.match(/<span>\{\{ label \}\}<\/span>/g) ?? []).length, 2);
      else {
        assert.match(pair, /\{#snippet Half\(\{ label \}: \{ label: string;? \}\)\}<span>\{label\}<\/span>\{\/snippet\}/);
        assert.equal((pair.match(/\{@render Half\(\{ label \}\)\}/g) ?? []).length, 2);
      }
    }
  } finally {
    p.remove();
  }
});

test('files reached by import() are emitted, and plain modules keep export lists and a default value', async () => {
  const p = tempProject({
    'Gallery.tsx': [
      "import { useEffect, useState } from 'react';",
      "import { LOADERS } from './loaders';",
      'export function Gallery() {',
      "  const [name, setName] = useState('');",
      "  useEffect(() => { LOADERS.moon().then((m) => setName(m.default.name)); }, []);",
      '  return <p>{name}</p>;',
      '}',
      '',
    ].join('\n'),
    'loaders.ts': "export const LOADERS = { moon: () => import('./designs/moon') };\n",
    'designs/moon.ts': "import { size } from '../geometry';\nconst moon = { name: 'Moon', size: size(2) };\nexport default moon;\n",
    'geometry.ts': 'function size(n: number) { return n * 8; }\nexport { size };\n',
  });
  try {
    const r = await compile(p.file('Gallery.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assertAllCompile(tr.target, tr.files);
      assert.equal(tr.status, 'clean', `${tr.target}: ${tr.diagnostics.map((d) => d.code).join(', ')}`);
      const design = tr.files.find((f) => f.path === 'designs/moon.ts');
      assert.ok(design, `${tr.target} emits the file only import() reaches`);
      assert.match(design.contents, /export default moon;/);
      assert.match(tr.files.find((f) => f.path === 'geometry.ts')?.contents ?? '', /export \{ size \};/);
    }
  } finally {
    p.remove();
  }
});

test('Svelte: a handle member named like a prop is exported under its own name without a clash', async () => {
  const p = tempProject({
    'Card.tsx': [
      "import { forwardRef, useImperativeHandle, useState } from 'react';",
      'export interface CardHandle { open: () => void; close: () => void }',
      'export const Card = forwardRef<CardHandle, { open?: boolean }>(function Card({ open }, ref) {',
      '  const [shown, setShown] = useState(open ?? false);',
      '  const close = () => setShown(false);',
      '  useImperativeHandle(ref, () => ({ open: () => setShown(true), close }));',
      "  return <div data-open={shown}>card</div>;",
      '});',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Card.tsx'), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assertAllCompile('svelte', tr.files);
    assert.ok(tr.validated, tr.diagnostics.map((d) => d.message).join('; '));
    const card = tr.files.find((f) => f.path.endsWith('Card.svelte'));
    assert.ok(card);
    assert.match(card.contents, /export \{ openHandle as open \}/);
    assert.match(card.contents, /export \{ close \}/);
  } finally {
    p.remove();
  }
});
