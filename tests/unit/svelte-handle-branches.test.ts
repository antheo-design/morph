/**
 * Svelte: a forwarded ref put on one of several branch children (each rendering on its own way through the markup)
 * binds the same local in every branch, and each handle member is a getter of the mounted child's, as React's
 * ref.current is the mounted child's handle. With the type fixes the renderer family needed: props an interface takes
 * from its `extends Omit<…>`, handle members a type marks optional that the literal always has, a list row's helper
 * reading a renamed prop, and a callback ref on a component that hands it a handle (warned, not converted).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function svelteOf(files: Record<string, string>, entry: string): Promise<TargetResult | undefined> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    return r.targets[0];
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
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
}

const HANDLE = 'export interface PadHandle { capture: () => string | null; extra?: () => number }';

const FULL = [
  "import { forwardRef, useImperativeHandle, useRef } from 'react';",
  "import type { PadHandle } from './types';",
  'export const Full = forwardRef<PadHandle, { label: string }>(function Full({ label }, ref) {',
  '  const canvas = useRef<HTMLCanvasElement>(null);',
  '  useImperativeHandle(ref, () => ({',
  "    capture: () => canvas.current?.toDataURL('image/png') ?? null,",
  '    extra: () => 2,',
  '  }));',
  '  return <canvas ref={canvas} aria-label={label} />;',
  '});',
].join('\n');

const LITE = [
  "import { forwardRef, useImperativeHandle } from 'react';",
  "import type { PadHandle } from './types';",
  'export const Lite = forwardRef<PadHandle, { label: string }>(function Lite({ label }, ref) {',
  '  useImperativeHandle(ref, () => ({ capture: () => null }));',
  '  return <p>{label}</p>;',
  '});',
].join('\n');

const PICK = [
  "import { forwardRef, useState } from 'react';",
  "import { Full } from './Full';",
  "import { Lite } from './Lite';",
  "import type { PadHandle } from './types';",
  'export const Chooser = forwardRef<PadHandle, { label: string; lite: boolean; plain: boolean }>(function Chooser({ label, lite, plain }, ref) {',
  '  const [off, setOff] = useState(false);',
  '  if (lite) return <Lite ref={ref} label={label} />;',
  '  return plain || off ? <Lite ref={ref} label={label} /> : <div><button type="button" onClick={() => setOff(true)}>off</button><Full ref={ref} label={label} /></div>;',
  '});',
].join('\n');

test('Svelte: a ref put on one of several branch children binds one local in each, members as getters of the mounted one', async () => {
  const svelte = await svelteOf({ 'types.ts': HANDLE, 'Full.tsx': FULL, 'Lite.tsx': LITE, 'Chooser.tsx': PICK }, 'Chooser.tsx');
  assert.deepEqual(codes(svelte), []);
  assert.equal(svelte?.validated, true);
  const chooser = file(svelte, 'Chooser.svelte');
  assert.match(chooser, /let inner = \$state\.raw<ReturnType<typeof Lite> \| ReturnType<typeof Full>>\(\);/);
  // every child has capture; only Full has extra: read behind an `in` test, undefined while Lite is mounted
  assert.match(chooser, /const capture = \$derived\(inner\?\.capture\);/);
  assert.match(chooser, /const extra = \$derived\(inner && 'extra' in inner \? inner\.extra : undefined\);/);
  assert.match(chooser, /export \{\s*capture,\s*extra,?\s*\};/);
  assert.equal(chooser.match(/bind:this=\{inner\}/g)?.length, 3);
  if (svelte) assertAllCompile('svelte', svelte.files);
});

test('Svelte: branch children that do not cover every way through the markup keep the forward-ref warning', async () => {
  const some = PICK.replace('  return plain || off ? <Lite ref={ref} label={label} /> : <div><button type="button" onClick={() => setOff(true)}>off</button><Full ref={ref} label={label} /></div>;', '  return plain || off ? <p>none</p> : <div><button type="button" onClick={() => setOff(true)}>off</button><Full ref={ref} label={label} /></div>;');
  const svelte = await svelteOf({ 'types.ts': HANDLE, 'Full.tsx': FULL, 'Lite.tsx': LITE, 'Chooser.tsx': some }, 'Chooser.tsx');
  assert.ok(svelte?.diagnostics.some((d) => d.code === 'forward-ref'), codes(svelte).join(' | '));
  assert.doesNotMatch(file(svelte, 'Chooser.svelte'), /\$derived\(inner/);
});

test('Svelte: a handle member the type marks optional and the literal always has is typed as present', async () => {
  // a handle built in a block (not an object literal): held once, typed by the handle type
  const block = FULL.replace('  useImperativeHandle(ref, () => ({', '  useImperativeHandle(ref, () => {\n    const scale = 2;\n    return {').replace('    extra: () => 2,\n  }));', '    extra: () => scale,\n  };\n  });');
  assert.match(block, /const scale = 2;/);
  const svelte = await svelteOf({ 'types.ts': HANDLE, 'Full.tsx': block }, 'Full.tsx');
  assert.deepEqual(codes(svelte), []);
  const full = file(svelte, 'Full.svelte');
  assert.match(full, /const handle: PadHandle & Required<Pick<PadHandle, 'extra'>> =/);
  assert.match(full, /export function extra\(\.\.\.args: Parameters<typeof handle\.extra>\) \{\s*return handle\.extra\(\.\.\.args\);/);
  if (svelte) assertAllCompile('svelte', svelte.files);
});

test("Svelte: props an interface takes from its extends Omit<…> keep the heritage's types", async () => {
  const base = 'export interface BaseProps { state: { n: number }; width?: number; layers?: string[] }';
  const child = [
    "import type { BaseProps } from './base';",
    "interface ChildProps extends Omit<BaseProps, 'layers'> { onDone?: () => void }",
    'export function Child({ state, width, onDone }: ChildProps) {',
    '  return <button type="button" style={{ width }} onClick={onDone}>{state.n}</button>;',
    '}',
  ].join('\n');
  const svelte = await svelteOf({ 'base.ts': base, 'Child.tsx': child }, 'Child.tsx');
  assert.deepEqual(codes(svelte), []);
  const out = file(svelte, 'Child.svelte');
  assert.match(out, /type Props = Omit<BaseProps, 'layers'> & \{/);
  assert.doesNotMatch(out, /state\?: string|width\?: string/);
});

test('Svelte: a callback ref on a component that hands it a handle is warned, not attached', async () => {
  const list = [
    "import { useRef } from 'react';",
    "import { Lite } from './Lite';",
    "import type { PadHandle } from './types';",
    'export function List({ ids }: { ids: string[] }) {',
    '  const pads = useRef(new Map<string, PadHandle>());',
    '  return <div>{ids.map((id) => <Lite key={id} label={id} ref={(value) => { if (value) pads.current.set(id, value); else pads.current.delete(id); }} />)}</div>;',
    '}',
  ].join('\n');
  const svelte = await svelteOf({ 'types.ts': HANDLE, 'Lite.tsx': LITE, 'List.tsx': list }, 'List.tsx');
  assert.ok(svelte?.diagnostics.some((d) => d.code === 'component-callback-ref' && d.severity === 'warning'), codes(svelte).join(' | '));
  assert.doesNotMatch(file(svelte, 'List.svelte'), /@attach/);
});

test("Svelte: a list row's helper reads a prop renamed for a rune by its new name", async () => {
  const src = [
    "import { useRef, useState } from 'react';",
    'type Item = { id: string; name: string };',
    'export function Rows({ state, items }: { state: { prefix: string }; items: Item[] }) {',
    '  const [count, setCount] = useState(0);',
    '  const seen = useRef(new Map<string, string>());',
    '  return <ul onClick={() => setCount(count + 1)}>{items.map((item) => {',
    '    const label = seen.current.get(item.id) ?? `${state.prefix}${item.name}`;',
    '    seen.current.set(item.id, label);',
    '    return <li key={item.id}>{label}{count}</li>;',
    '  })}</ul>;',
    '}',
  ].join('\n');
  const svelte = await svelteOf({ 'Rows.tsx': src }, 'Rows.tsx');
  assert.deepEqual(codes(svelte), []);
  assert.equal(svelte?.validated, true);
  const out = file(svelte, 'Rows.svelte');
  assert.match(out, /state: stateValue/);
  assert.doesNotMatch(out, /\$\{state\.prefix\}/);
  if (svelte) assertAllCompile('svelte', svelte.files);
});

test('Svelte: an inline callback ref that only stores the element converts as before; one that does more is warned', async () => {
  const make = (body: string): string => [
    "import { useRef, useState } from 'react';",
    'export function Cells({ ids }: { ids: string[] }) {',
    '  const [n, setN] = useState(0);',
    '  const nodes = useRef(new Map<string, HTMLElement>());',
    '  const ready = useRef(new Set<string>());',
    '  const calls = useRef(0);',
    '  const list = useRef<(HTMLElement | null)[]>([]);',
    `  return <div><button type="button" onClick={() => setN(n + 1)}>{n}</button>{ids.map((id, i) => <span key={id} ref={(el) => ${body}}>{id}</span>)}</div>;`,
    '}',
  ].join('\n');
  const settles = ['{ list.current[i] = el; }', 'void (list.current[i] = el)', '{ list.current[i] = el as HTMLElement | null; }', '{ if (el) nodes.current.set(id, el); else nodes.current.delete(id); }', "{ if (el) el.title = 'n' + n; }"];
  for (const body of settles) {
    const svelte = await svelteOf({ 'Cells.tsx': make(body) }, 'Cells.tsx');
    assert.ok(!svelte?.diagnostics.some((d) => d.code === 'ref-callback'), `${body}: ${codes(svelte).join(' | ')}`);
    assert.match(file(svelte, 'Cells.svelte'), /@attach/);
  }
  const extra = ['{ calls.current += 1; }', '{ if (el) nodes.current.set(id, el); else { nodes.current.delete(id); ready.current.delete(id); } }'];
  for (const body of extra) {
    const svelte = await svelteOf({ 'Cells.tsx': make(body) }, 'Cells.tsx');
    const warn = svelte?.diagnostics.find((d) => d.code === 'ref-callback');
    assert.equal(warn?.severity, 'warning', `${body}: ${codes(svelte).join(' | ')}`);
    assert.match(warn?.message ?? '', /after every render/);
  }
});
