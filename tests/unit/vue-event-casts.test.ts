/**
 * Wave 5 (V5), Vue: what React's types said about an element's handler survives in the template (casts to the DOM's
 * own element types the source wrote; the element React typed `currentTarget`, and onChange's `target`, by), and lucide
 * icons come from `@lucide/vue`. Each case runs the real Vue compiler and the strict type check.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function vue(files: Record<string, string>, entry: string): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['vue'] });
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

const warnings = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

test('Vue: a handler in a loop reading onChange target keeps the element React typed it by', async () => {
  const chk = [
    "import { useState } from 'react';",
    'export function Chk({ list }: { list: string[] }) {',
    '  const [picked, setPicked] = useState<string[]>([]);',
    '  return (',
    '    <div>',
    '      {list.map((r) => (',
    '        <input key={r} type="checkbox" checked={picked.includes(r)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r] : p.filter((x) => x !== r)))} />',
    '      ))}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await vue({ 'Chk.tsx': chk }, 'Chk.tsx');
  assert.deepEqual(warnings(r), []);
  assert.match(file(r, 'Chk.vue'), /\(e\.target as HTMLInputElement\)\.checked/);
  assertAllCompile('vue', r.files);
});

test('Vue: a cast to a DOM element type written in a template handler stays', async () => {
  const rows = [
    'export function Rows({ ids, onOpen }: { ids: string[]; onOpen: (id: string) => void }) {',
    '  return (',
    '    <table><tbody>',
    '      {ids.map((id) => (',
    "        <tr key={id} onClick={(e) => { if ((e.target as HTMLElement).closest('button, a')) return; onOpen(id); }}><td>{id}</td></tr>",
    '      ))}',
    '    </tbody></table>',
    '  );',
    '}',
  ].join('\n');
  const r = await vue({ 'Rows.tsx': rows }, 'Rows.tsx');
  assert.deepEqual(warnings(r), []);
  assert.match(file(r, 'Rows.vue'), /\(e\.target as HTMLElement\)\.closest\('button, a'\)/);
  assertAllCompile('vue', r.files);
});

test('Vue: lucide icons import from @lucide/vue', async () => {
  const icon = [
    "import { BookOpen, type LucideIcon } from 'lucide-react';",
    'export function Tile({ icon: Icon = BookOpen }: { icon?: LucideIcon }) {',
    '  return <span><Icon size={16} className="tile-icon" /></span>;',
    '}',
  ].join('\n');
  const r = await vue({ 'Tile.tsx': icon }, 'Tile.tsx');
  assert.deepEqual(warnings(r), []);
  const out = file(r, 'Tile.vue');
  assert.match(out, /from '@lucide\/vue'/);
  assert.doesNotMatch(out, /lucide-vue-next/);
  assertAllCompile('vue', r.files);
});

test('Vue: React nativeEvent reads become the DOM event Vue hands the handler', async () => {
  const keys = [
    "import React, { useState } from 'react';",
    'export function Keys({ items }: { items: string[] }) {',
    "  const [text, setText] = useState('');",
    '  const [picked, setPicked] = useState(-1);',
    '  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {',
    "    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;",
    "    setText('');",
    '  };',
    '  return (',
    '    <div>',
    '      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />',
    "      {items.map((item, i) => <button key={item} type=\"button\" data-on={picked === i} onPointerUp={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') setPicked(i); }}>{item}</button>)}",
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await vue({ 'Keys.tsx': keys }, 'Keys.tsx');
  assert.deepEqual(warnings(r), []);
  const out = file(r, 'Keys.vue');
  assert.doesNotMatch(out, /nativeEvent/);
  assert.match(out, /e\.isComposing/);
  assert.match(out, /\(e as (?:Event as )?PointerEvent\)\.pointerType/);
  assertAllCompile('vue', r.files);
});

test('Vue: a markup prop the child renders as a named slot is optional, so a caller that hands the slot type-checks', async () => {
  const parts = [
    "import type { ReactNode } from 'react';",
    'export function Panel({ label, extra }: { label: string; extra: ReactNode }) {',
    '  return <div><span>{label}</span>{extra}</div>;',
    '}',
    'export function Page({ error }: { error: string }) {',
    '  return <Panel label="Saved" extra={error ? <p role="alert">{error}</p> : null} />;',
    '}',
  ].join('\n');
  const r = await vue({ 'Page.tsx': parts }, 'Page.tsx');
  assert.deepEqual(warnings(r), []);
  assert.match(file(r, 'Panel.vue'), /extra\?: /);
  assertAllCompile('vue', r.files);
});

test('Vue: a page global read in a template expression (a handler kept in a loop) is bound in the setup script', async () => {
  const list = [
    "import { useRef } from 'react';",
    'export function Jump({ ids }: { ids: string[] }) {',
    '  const box = useRef<HTMLDivElement>(null);',
    '  return (',
    '    <div ref={box}>',
    '      {ids.map((id, i) => (',
    '        <button key={id} type="button" data-id={id} onClick={() => box.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(ids[i + 1] ?? id)}"]`)?.focus()}>{id}</button>',
    '      ))}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await vue({ 'Jump.tsx': list }, 'Jump.tsx');
  assert.deepEqual(warnings(r), []);
  const out = file(r, 'Jump.vue');
  assert.match(out, /const CSS = globalThis\.CSS;/);
  assert.match(out, /CSS\.escape\(/);
  assertAllCompile('vue', r.files);
});

test('Vue: a page global name that a prop or an import shadows is not bound to the page global', async () => {
  const lib = "export const CSS = { escape: (s: string) => `[${s}]` };\n";
  const list = [
    "import { useState } from 'react';",
    "import { CSS } from './lib';",
    'export function Hist({ ids, history }: { ids: string[]; history: string[] }) {',
    "  const [picked, setPicked] = useState('');",
    '  return (',
    '    <div data-picked={picked}>',
    '      {ids.map((id) => <button key={id} type="button" onClick={() => setPicked(CSS.escape(id) + history.length)}>{id}</button>)}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await vue({ 'lib.ts': lib, 'Hist.tsx': list }, 'Hist.tsx');
  assert.deepEqual(warnings(r), []);
  const out = file(r, 'Hist.vue');
  assert.doesNotMatch(out, /globalThis/);
  assertAllCompile('vue', r.files);
});

test('Vue: a ref object from a hook passed to a component as a prop carries ref-prop', async () => {
  const src = [
    "import { useRef, type RefObject } from 'react';",
    'function useBox() { const box = useRef<HTMLDivElement>(null); return { box }; }',
    'export function Shell({ boxRef }: { boxRef: RefObject<HTMLDivElement | null> }) { return <div ref={boxRef}>shell</div>; }',
    'export function Page() {',
    '  const { box } = useBox();',
    '  return <Shell boxRef={box} />;',
    '}',
  ].join('\n');
  const r = await vue({ 'Page.tsx': src }, 'Page.tsx');
  assert.ok(warnings(r).some((w) => w.startsWith('ref-prop:') && w.includes('"boxRef"')), warnings(r).join(' | '));
});

test('Vue: a props object spread after explicit props carries props-spread', async () => {
  const src = [
    'function Inner({ open, label }: { open?: boolean; label?: string }) { return <p>{label}{open ? "on" : "off"}</p>; }',
    'export function Outer(props: { open?: boolean; label?: string }) {',
    '  return <Inner open label="x" {...props} />;',
    '}',
  ].join('\n');
  const r = await vue({ 'Outer.tsx': src }, 'Outer.tsx');
  assert.ok(warnings(r).some((w) => w.startsWith('props-spread:') && w.includes('"label"')), warnings(r).join(' | '));
});

test('Vue: a cast in two steps goes or stays as one', async () => {
  const keys = [
    "import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';",
    'function Track({ keys }: { keys: (e: KeyboardEvent) => void }) {',
    '  return <input aria-label="track" onKeyDown={(e) => keys(e.nativeEvent)} />;',
    '}',
    'export function Keys() {',
    "  const [last, setLast] = useState('');",
    '  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => setLast(e.key);',
    '  return <div><Track keys={(e) => onKeyDown(e as unknown as ReactKeyboardEvent<HTMLDivElement>)} /><p>{last}</p></div>;',
    '}',
  ].join('\n');
  const r = await vue({ 'Keys.tsx': keys }, 'Keys.tsx');
  assert.deepEqual(warnings(r), []);
  assert.doesNotMatch(file(r, 'Keys.vue'), /as unknown\)/);
});
