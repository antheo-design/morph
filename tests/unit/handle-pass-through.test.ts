/**
 * A forwardRef component that passes its ref on to a child component exposing an imperative handle: Vue exposes the
 * child's members as getters of its current ones (through two levels), so a parent's ref reaches what React's
 * ref.current had. A child that is rendered only sometimes keeps the precise forward-ref warning. Prop writes are
 * reported where React recomputes them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileFiles(files: Record<string, string>, entry: string, targets: Target[]): Promise<Map<Target, TargetResult>> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets });
    return new Map(r.targets.map((x) => [x.target, x]));
  } finally {
    p.remove();
  }
}

function file(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}: ${result?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function codes(result: TargetResult | undefined): string[] {
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => d.code);
}

const STAGE = [
  "import { forwardRef, useImperativeHandle, useRef } from 'react';",
  'export interface StageHandle { capture: () => string | null; reset: (to: number) => void }',
  'export const Stage = forwardRef<StageHandle, { label: string }>(function Stage({ label }, ref) {',
  '  const canvas = useRef<HTMLCanvasElement>(null);',
  '  useImperativeHandle(ref, () => ({',
  "    capture: () => canvas.current?.toDataURL('image/png') ?? null,",
  '    reset: (to: number) => { if (canvas.current) canvas.current.width = to; },',
  '  }));',
  '  return <canvas ref={canvas} aria-label={label} />;',
  '});',
].join('\n');

const RING = [
  "import { forwardRef } from 'react';",
  "import { Stage, type StageHandle } from './Stage';",
  'export const Ring = forwardRef<StageHandle, { label: string; size: number }>(function Ring({ size, ...props }, ref) {',
  '  return <Stage ref={ref} {...props} />;',
  '});',
].join('\n');

const OUTER = [
  "import { forwardRef } from 'react';",
  "import { Ring } from './Ring';",
  "import type { StageHandle } from './Stage';",
  'export const Outer = forwardRef<StageHandle, { label: string }>(function Outer({ label }, ref) {',
  '  return (',
  '    <div className="frame">',
  '      <Ring ref={ref} label={label} size={2} />',
  '    </div>',
  '  );',
  '});',
].join('\n');

test('Vue: a ref passed on to a child that exposes a handle exposes the same members, through two levels', async () => {
  const r = await compileFiles({ 'Stage.tsx': STAGE, 'Ring.tsx': RING, 'Outer.tsx': OUTER }, 'Outer.tsx', ['vue']);
  const vue = r.get('vue');
  assert.deepEqual(codes(vue), [], vue?.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
  assert.equal(vue?.validated, true);
  const ring = file(vue, 'Ring.vue');
  assert.match(ring, /const inner = ref<InstanceType<typeof Stage> \| null>\(null\);/);
  assert.match(ring, /get capture\(\) \{\s*return inner\.value\?\.capture;\s*\}/);
  assert.match(ring, /get reset\(\) \{\s*return inner\.value\?\.reset;\s*\}/);
  assert.match(ring, /<Stage ref="inner"/);
  const outer = file(vue, 'Outer.vue');
  assert.match(outer, /const inner = ref<InstanceType<typeof Ring> \| null>\(null\);/);
  assert.match(outer, /get capture\(\) \{\s*return inner\.value\?\.capture;\s*\}/);
  assert.match(outer, /<Ring ref="inner"/);
  if (vue) assertAllCompile('vue', vue.files);
});

test('Svelte: a ref passed on to a child whose handle is functions exports the same functions, through two levels', async () => {
  const r = await compileFiles({ 'Stage.tsx': STAGE, 'Ring.tsx': RING, 'Outer.tsx': OUTER }, 'Outer.tsx', ['svelte']);
  const svelte = r.get('svelte');
  assert.deepEqual(codes(svelte), [], svelte?.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
  assert.equal(svelte?.validated, true);
  const ring = file(svelte, 'Ring.svelte');
  assert.match(ring, /let inner = \$state\.raw<ReturnType<typeof Stage>>\(\);/);
  assert.match(ring, /export function capture\(\.\.\.args: Parameters<ReturnType<typeof Stage>\['capture'\]>\) \{/);
  assert.match(ring, /return inner\.capture\(\.\.\.args\);/);
  assert.match(ring, /export function reset\(/);
  assert.match(ring, /<Stage bind:this=\{inner\}/);
  const outer = file(svelte, 'Outer.svelte');
  assert.match(outer, /let inner = \$state\.raw<ReturnType<typeof Ring>>\(\);/);
  assert.match(outer, /export function capture\(/);
  assert.match(outer, /<Ring bind:this=\{inner\}/);
  if (svelte) assertAllCompile('svelte', svelte.files);
});

test('a parent that reads the passed-on handle through its own ref compiles clean in Vue and Svelte', async () => {
  const shot = [
    "import { useRef } from 'react';",
    "import { Ring } from './Ring';",
    "import type { StageHandle } from './Stage';",
    'export function Shot() {',
    '  const stage = useRef<StageHandle>(null);',
    '  return (',
    '    <div>',
    '      <Ring ref={stage} label="a" size={1} />',
    '      <button type="button" onClick={() => stage.current?.reset(2)}>reset</button>',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Stage.tsx': STAGE, 'Ring.tsx': RING, 'Shot.tsx': shot }, 'Shot.tsx', ['vue', 'svelte']);
  for (const target of ['vue', 'svelte'] as const) {
    const result = r.get(target);
    assert.deepEqual(codes(result), [], `${target}: ${result?.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
    assert.equal(result?.validated, true);
    if (result) assertAllCompile(target, result.files);
  }
  // the template unwraps the ref: `stage` is the Ring instance, whose `reset` getter is the Stage's own
  assert.match(file(r.get('vue'), 'Shot.vue'), /<Ring ref="stage"[\s\S]*stage\?\.reset\(2\)/);
  // typed by the handle React's ref held: Ring's exported functions satisfy it (svelte-check ran above)
  assert.match(file(r.get('svelte'), 'Shot.svelte'), /let stage = \$state<StageHandle \| null>\(null\);[\s\S]*<Ring bind:this=\{stage\}[\s\S]*stage\?\.reset\(2\)/);
});

test('Svelte: a child handle with a value member is not passed on, and says why', async () => {
  const valued = STAGE.replace("    capture: () => canvas.current?.toDataURL('image/png') ?? null,", "    capture: () => canvas.current?.toDataURL('image/png') ?? null,\n    kind: 'stage',").replace('capture: () => string | null;', "capture: () => string | null; kind: string;");
  const r = await compileFiles({ 'Stage.tsx': valued, 'Ring.tsx': RING }, 'Ring.tsx', ['svelte']);
  const warn = r.get('svelte')?.diagnostics.find((d) => d.code === 'forward-ref');
  assert.match(warn?.message ?? '', /handle members are all functions/);
  assert.doesNotMatch(file(r.get('svelte'), 'Ring.svelte'), /export function/);
});

test('Vue: a ref passed on to a child rendered only sometimes keeps a precise warning', async () => {
  const cond = [
    "import { forwardRef } from 'react';",
    "import { Stage, type StageHandle } from './Stage';",
    'export const Maybe = forwardRef<StageHandle, { label: string; on: boolean }>(function Maybe({ label, on }, ref) {',
    '  return <div>{on ? <Stage ref={ref} label={label} /> : null}</div>;',
    '});',
  ].join('\n');
  const r = await compileFiles({ 'Stage.tsx': STAGE, 'Maybe.tsx': cond }, 'Maybe.tsx', ['vue']);
  const vue = r.get('vue');
  const warn = vue?.diagnostics.find((d) => d.code === 'forward-ref');
  assert.ok(warn, 'forward-ref warning');
  assert.match(warn.message, /always rendered/);
  assert.doesNotMatch(file(vue, 'Maybe.vue'), /defineExpose/);
});

test('a prop assigned in the component body is reported with its line: an error in Vue, a warning in Svelte', async () => {
  const src = [
    'export function Tip({ tooltip }: { tooltip?: string | { children: string } }) {',
    "  if (typeof tooltip === 'string') {",
    '    tooltip = { children: tooltip };',
    '  }',
    '  return <span>{tooltip?.children}</span>;',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Tip.tsx': src }, 'Tip.tsx', ['vue', 'svelte']);
  const vue = r.get('vue')?.diagnostics.find((d) => d.code === 'prop-write');
  assert.equal(vue?.severity, 'error');
  assert.equal(vue?.line, 3);
  assert.match(vue?.message ?? '', /"tooltip"/);
  const svelte = r.get('svelte')?.diagnostics.find((d) => d.code === 'prop-write');
  assert.equal(svelte?.severity, 'warning');
  assert.equal(svelte?.line, 3);
});
