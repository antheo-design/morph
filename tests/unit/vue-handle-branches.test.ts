/**
 * Wave 5 (V5), Vue: a forwarded ref passed on to one of several children, exactly one rendered on every path (an early
 * return, a ternary), reaches whichever one renders; and the causes of the type errors the shared renderer module had
 * (event unions, inline `import()` types, prop types the declaring file imports, callback refs on handle children). All
 * cases run the real Vue compiler and the strict type check (compile() validates and type-checks by default).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileFiles(files: Record<string, string>, entry: string, targets: Target[] = ['vue']): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets });
    const [result] = r.targets;
    assert.ok(result);
    return result;
  } finally {
    p.remove();
  }
}

function file(result: TargetResult, suffix: string): string {
  const f = result.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}: ${result.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function warnings(result: TargetResult): string[] {
  return result.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
}

const CANVASES = [
  "import { forwardRef, useImperativeHandle, useRef } from 'react';",
  'export interface PaintHandle { getCanvas: () => HTMLCanvasElement | null; paint: (color: string) => void }',
  'export const Solid = forwardRef<PaintHandle, { label: string }>(function Solid({ label }, ref) {',
  '  const canvas = useRef<HTMLCanvasElement>(null);',
  '  useImperativeHandle(ref, () => ({',
  '    getCanvas: () => canvas.current,',
  "    paint: (color: string) => { const c = canvas.current?.getContext('2d'); if (c) { c.fillStyle = color; c.fillRect(0, 0, 4, 4); } },",
  '  }));',
  '  return <canvas ref={canvas} aria-label={label} />;',
  '});',
  'export const Striped = forwardRef<PaintHandle, { label: string }>(function Striped({ label }, ref) {',
  '  const canvas = useRef<HTMLCanvasElement>(null);',
  '  useImperativeHandle(ref, () => ({',
  '    getCanvas: () => canvas.current,',
  "    paint: (color: string) => { const c = canvas.current?.getContext('2d'); if (c) { c.fillStyle = color; c.fillRect(0, 0, 2, 8); } },",
  '  }));',
  '  return <canvas ref={canvas} aria-label={label} width={8} />;',
  '});',
].join('\n');

const OUTER = [
  "import { forwardRef } from 'react';",
  "import { Solid, Striped, type PaintHandle } from './canvases';",
  'const Middle = forwardRef<PaintHandle, { striped: boolean }>(function Middle({ striped }, ref) {',
  '  if (striped) return <Striped label="middle striped" ref={ref} />;',
  '  return <Solid label="middle solid" ref={ref} />;',
  '});',
  "export const Outer = forwardRef<PaintHandle, { mode: 'solid' | 'middle' | 'striped'; deep: boolean }>(function Outer({ mode, deep }, ref) {",
  "  if (mode === 'solid') return <Solid label=\"outer solid\" ref={ref} />;",
  "  return mode === 'middle' ? <Middle striped={deep} ref={ref} /> : <Striped label=\"outer striped\" ref={ref} />;",
  '});',
].join('\n');

test('Vue: a ref passed on to one of several children (early return, ternary, two levels) reaches the one rendered', async () => {
  const vue = await compileFiles({ 'canvases.tsx': CANVASES, 'Outer.tsx': OUTER }, 'Outer.tsx');
  assert.deepEqual(warnings(vue), []);
  assert.equal(vue.validated, true);
  const outer = file(vue, 'Outer.vue');
  assert.match(outer, /const inner = ref<InstanceType<typeof Solid> \| InstanceType<typeof Middle> \| InstanceType<typeof Striped> \| null>\(null\);/);
  assert.match(outer, /get paint\(\) \{\s*return inner\.value\?\.paint;\s*\}/);
  assert.match(outer, /get getCanvas\(\) \{\s*return inner\.value\?\.getCanvas;\s*\}/);
  assert.equal(outer.match(/ref="inner"/g)?.length, 3);
  const middle = file(vue, 'OuterMiddle.vue');
  assert.match(middle, /const inner = ref<InstanceType<typeof Striped> \| InstanceType<typeof Solid> \| null>\(null\);/);
  assert.equal(middle.match(/ref="inner"/g)?.length, 2);
  assertAllCompile('vue', vue.files);
});

test('Vue: a branch that renders none of them keeps the forward-ref warning', async () => {
  const some = OUTER.replace("if (mode === 'solid') return <Solid label=\"outer solid\" ref={ref} />;", "if (mode === 'solid') return <p>none</p>;");
  const vue = await compileFiles({ 'canvases.tsx': CANVASES, 'Outer.tsx': some }, 'Outer.tsx');
  assert.ok(warnings(vue).some((w) => w.startsWith('forward-ref:') && w.includes('<Middle>')), warnings(vue).join(' | '));
  assert.doesNotMatch(file(vue, 'Outer.vue'), /defineExpose/);
});

test('Vue: children whose handles have different members keep the forward-ref warning', async () => {
  const uneven = CANVASES.replace('    getCanvas: () => canvas.current,\n    paint: (color: string) => { const c = canvas.current?.getContext(\'2d\'); if (c) { c.fillStyle = color; c.fillRect(0, 0, 2, 8); } },', "    getCanvas: () => canvas.current,\n    paint: (color: string) => { const c = canvas.current?.getContext('2d'); if (c) { c.fillStyle = color; c.fillRect(0, 0, 2, 8); } },\n    clear: () => {},")
    .replace('export const Striped = forwardRef<PaintHandle,', 'export const Striped = forwardRef<PaintHandle & { clear: () => void },');
  assert.notEqual(uneven, CANVASES);
  const vue = await compileFiles({ 'canvases.tsx': uneven, 'Outer.tsx': OUTER }, 'Outer.tsx');
  assert.ok(warnings(vue).some((w) => w.startsWith('forward-ref:')), warnings(vue).join(' | '));
});

test('Vue: a handler typed for a union of React events on one element takes the union of the DOM events', async () => {
  const pad = [
    "import React, { useState } from 'react';",
    'export function Pad() {',
    '  const [at, setAt] = useState(0);',
    '  const point = (event: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => event.clientX - event.currentTarget.getBoundingClientRect().left;',
    '  const down = (event: React.PointerEvent<HTMLCanvasElement>) => setAt(point(event));',
    '  const twice = (event: React.MouseEvent<HTMLCanvasElement>) => setAt(point(event) * 2);',
    '  return <canvas onPointerDown={down} onDoubleClick={twice} data-at={at} />;',
    '}',
  ].join('\n');
  const vue = await compileFiles({ 'Pad.tsx': pad }, 'Pad.tsx');
  assert.deepEqual(warnings(vue), []);
  const out = file(vue, 'Pad.vue');
  assert.match(out, /const point = \(event: PointerEvent \| MouseEvent\) =>/);
  assert.match(out, /\(event\.currentTarget as HTMLCanvasElement\)\.getBoundingClientRect\(\)/);
  assertAllCompile('vue', vue.files);
});

test('Vue: props flattened from another file name the types that file imports from where it imports them', async () => {
  const types = 'export interface Studio { id: string; hue: number }\nexport interface Layer { name: string }\n';
  const base = [
    "import type { Studio } from '../model/types';",
    "import type { Layer as Sheet } from '../model/types';",
    'export interface BaseProps { state: Studio; layers?: Sheet[] }',
    'export function Base({ state, layers }: BaseProps) {',
    '  return <p>{state.id} {layers?.length ?? 0}</p>;',
    '}',
  ].join('\n');
  const field = [
    "import type { BaseProps } from '../base/Base';",
    'export interface FieldProps extends BaseProps { label: string }',
    'export function Field({ state, layers, label }: FieldProps) {',
    '  return <span title={label}>{state.hue} {layers?.map((l) => l.name).join(",")}</span>;',
    '}',
  ].join('\n');
  const vue = await compileFiles({ 'model/types.ts': types, 'base/Base.tsx': base, 'field/Field.tsx': field }, 'field/Field.tsx');
  assert.deepEqual(warnings(vue), []);
  const out = file(vue, 'Field.vue');
  assert.doesNotMatch(out, /import type \{[^}]*Studio[^}]*\} from '..\/base\/Base.vue'/);
  assert.match(out, /import type \{[^}]*Studio[^}]*\} from '..\/model\/types'/);
  assertAllCompile('vue', vue.files);
});

test('Vue: an inline callback ref on a child that exposes a handle is typed as the handle', async () => {
  const stack = [
    "import { useRef } from 'react';",
    "import { Solid, type PaintHandle } from './canvases';",
    'export function Stack({ ids }: { ids: string[] }) {',
    '  const handles = useRef(new Map<string, PaintHandle>());',
    "  const paintAll = () => { for (const h of handles.current.values()) h.paint('#000'); };",
    '  return (',
    '    <div onClick={paintAll}>',
    '      {ids.map((id) => <Solid key={id} label={id} ref={(handle) => { if (handle) handles.current.set(id, handle); }} />)}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const vue = await compileFiles({ 'canvases.tsx': CANVASES, 'Stack.tsx': stack }, 'Stack.tsx');
  assert.deepEqual(warnings(vue), []);
  assert.match(file(vue, 'Stack.vue'), /const handle = instance as PaintHandle \| null;/);
  assertAllCompile('vue', vue.files);
});

test('Vue: an inline callback ref that acts on null warns: React calls it with null on every render, Vue on unmount only', async () => {
  const stack = [
    "import { useRef } from 'react';",
    "import { Solid, type PaintHandle } from './canvases';",
    'export function Stack({ ids }: { ids: string[] }) {',
    '  const handles = useRef(new Map<string, PaintHandle>());',
    '  const gone = useRef(0);',
    '  return (',
    '    <div>',
    '      {ids.map((id) => <Solid key={id} label={id} ref={(handle) => { if (handle) handles.current.set(id, handle); else { handles.current.delete(id); gone.current += 1; } }} />)}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const vue = await compileFiles({ 'canvases.tsx': CANVASES, 'Stack.tsx': stack }, 'Stack.tsx');
  assert.ok(warnings(vue).some((w) => w.startsWith('ref-callback:') && w.includes('<Solid>')), warnings(vue).join(' | '));
});
