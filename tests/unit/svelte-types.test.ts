import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { Diagnostic, EmittedFile } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

// Svelte output that svelte-check (svelte2tsx + strict TypeScript) accepts, for constructs whose types used to be lost

const typeErrors = (diagnostics: Diagnostic[]): string[] => diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message);

async function svelteOf(files: Record<string, string>, entry: string): Promise<{ files: EmittedFile[]; errors: string[]; source: (suffix: string) => string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const t = r.targets[0];
    assert.ok(t, 'a svelte result');
    assertAllCompile('svelte', t.files);
    const source = (suffix: string): string => {
      const f = t.files.find((x) => x.path.endsWith(suffix));
      assert.ok(f, `emitted ${suffix}`);
      return f.contents;
    };
    return { files: t.files, errors: typeErrors(t.diagnostics), source };
  } finally {
    p.remove();
  }
}

test('Svelte types: toPx takes a style value, so a numeric prop in a style directive checks', async () => {
  const { errors, source } = await svelteOf({ 'Box.tsx': 'export function Box({ size }: { size: number }) { return <div style={{ width: size, height: size }} />; }\n' }, 'Box.tsx');
  assert.match(source('Box.svelte'), /const toPx = \(value: string \| number \| null \| undefined\)/);
  assert.deepEqual(errors, []);
});

test('Svelte types: useRef<T>(null) kept as an object is typed T | null, as React types current', async () => {
  const hook = [
    "import { useEffect, useRef } from 'react';",
    'export function useCanvas() {',
    '  const ref = useRef<HTMLCanvasElement>(null);',
    '  const last = useRef<number>(null);',
    '  useEffect(() => { const c = ref.current; if (!c) return; last.current = c.width; }, []);',
    '  return ref;',
    '}',
    '',
  ].join('\n');
  const view = "import { useCanvas } from './use-canvas';\nexport function View() { const ref = useCanvas(); return <canvas ref={ref} />; }\n";
  const { errors, source } = await svelteOf({ 'use-canvas.ts': hook, 'View.tsx': view }, 'View.tsx');
  assert.match(source('use-canvas.svelte.ts'), /current: HTMLCanvasElement \| null/);
  assert.deepEqual(errors, []);
});

test("Svelte types: onChange on a field reads e.currentTarget (React's ChangeEvent typed target as the field)", async () => {
  const src = [
    "import { useState } from 'react';",
    'export function Field() {',
    "  const [v, setV] = useState('');",
    '  const [n, setN] = useState(0);',
    '  return <div><input value={v} onChange={(e) => setV(e.target.value)} /><select onChange={(e) => setN(Number(e.target.value))}><option>1</option></select></div>;',
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'Field.tsx': src }, 'Field.tsx');
  const out = source('Field.svelte');
  assert.match(out, /oninput=\{\(?e\)? => v = e\.currentTarget\.value\}/);
  assert.match(out, /onchange=\{\(?e\)? => n = Number\(e\.currentTarget\.value\)\}/);
  assert.deepEqual(errors, []);
});

test('Svelte types: an interface extending button attributes types children as a Snippet and takes style as a string', async () => {
  const src = [
    "import type React from 'react';",
    'export interface ShinyProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {',
    '  children?: React.ReactNode;',
    '  tone?: string;',
    '}',
    "export function Shiny({ children = 'Go', tone, style, ...props }: ShinyProps) {",
    "  return <button style={{ color: tone, ...style }} {...props}>{children}</button>;",
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'Shiny.tsx': src }, 'Shiny.tsx');
  const out = source('Shiny.svelte');
  assert.match(out, /children\?: Snippet;/);
  // the parent passes style as a string: it is its own part of the style, after the object, as the spread was
  assert.match(out, /toStyleString\(\s*\{\s*color: tone,?\s*\},\s*style,?\s*\)/);
  assert.deepEqual(errors, []);
});

test('Svelte types: a style prop the script reads as an object is read back from the string the parent passes', async () => {
  const src = [
    "import type { CSSProperties } from 'react';",
    'export function Chip({ size, style }: { size: number; style?: CSSProperties }) {',
    "  const box = { display: 'inline-block', width: size, ...style };",
    '  return <span style={box}>chip</span>;',
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'Chip.tsx': src }, 'Chip.tsx');
  const out = source('Chip.svelte');
  assert.match(out, /style\?: string;/);
  assert.match(out, /style: styleAttribute/);
  assert.match(out, /const style = \$derived\(toStyleObject\(styleAttribute\)\)/);
  assert.deepEqual(errors, []);
});

test('Svelte types: a component spreading its rest into another forwards children through the rest', async () => {
  const child = "export interface ChildProps { tone?: string; className?: string }\nexport function Child({ tone, className }: ChildProps) { return <i className={className}>{tone}</i>; }\n";
  const parent = "import { Child, type ChildProps } from './Child';\nexport interface ParentProps extends ChildProps { big?: boolean }\nexport function Parent({ big = false, ...rest }: ParentProps) { return <Child tone={big ? 'loud' : 'soft'} {...rest} />; }\n";
  const { errors, source } = await svelteOf({ 'Child.tsx': child, 'Parent.tsx': parent }, 'Parent.tsx');
  const out = source('Parent.svelte');
  assert.match(out, /<Child tone=\{big \? 'loud' : 'soft'\} \{\.\.\.rest\} \/>/);
  assert.doesNotMatch(out, /@render children/);
  assert.deepEqual(errors, []);
});

test('Svelte types: a callback ref is typed with its element; a snippet with no props takes no argument', async () => {
  const src = [
    "import { useRef } from 'react';",
    'function Title() { return <h2>Title</h2>; }',
    'export function List() {',
    '  const nodes = useRef<(HTMLDivElement | null)[]>([]);',
    '  return <section><Title />{[0, 1].map((i) => <div key={i} ref={(el) => { nodes.current[i] = el; }}>{i}</div>)}</section>;',
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'List.tsx': src }, 'List.tsx');
  const out = source('List.svelte');
  assert.match(out, /const set: \(el: HTMLDivElement \| null\) => void = /);
  assert.match(out, /\{@render Title\(\)\}/);
  assert.deepEqual(errors, []);
});

test("Svelte types: markup keeps its author's casts, and onLoad's currentTarget is the element React typed", async () => {
  const src = [
    "import { useState } from 'react';",
    'export function Pic({ src }: { src: string }) {',
    '  const [w, setW] = useState(0);',
    "  return <div onClick={(e) => { const r = (e.target as Element).closest<HTMLElement>('[data-row]'); if (r) setW(r.offsetWidth); }}><img src={src} alt=\"\" onLoad={(e) => setW(e.currentTarget.naturalWidth)} />{w}</div>;",
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'Pic.tsx': src }, 'Pic.tsx');
  const out = source('Pic.svelte');
  assert.match(out, /\(e\.target as Element\)\.closest<HTMLElement>\('\[data-row\]'\)/);
  assert.match(out, /\(e\.currentTarget as HTMLImageElement\)\.naturalWidth/);
  assert.deepEqual(errors, []);
});

test('Svelte types: a live hook argument read twice in a getter is read once, so TypeScript narrows it', async () => {
  const hook = "export function useUrls(urls?: readonly string[]) {\n  return urls && urls.length ? [...urls] : ['a.png'];\n}\n";
  const view = "import { useUrls } from './use-urls';\nexport function Strip({ urls }: { urls?: string[] }) { const list = useUrls(urls); return <ul>{list.map((u) => <li key={u}>{u}</li>)}</ul>; }\n";
  const { errors, source } = await svelteOf({ 'use-urls.ts': hook, 'Strip.tsx': view }, 'Strip.tsx');
  const out = source('use-urls.svelte.ts');
  assert.match(out, /const urlsValue = urls\(\);/);
  assert.match(out, /urlsValue && urlsValue\.length \? \[\.\.\.urlsValue\]/);
  assert.deepEqual(errors, []);
});

test("Svelte types: an interface the file's other component files import is exported from the main file's module script", async () => {
  const src = [
    "import { useState } from 'react';",
    'interface Point { x: number; y: number }',
    'function Dot({ at }: { at: Point }) {',
    '  const [on, setOn] = useState(false);',
    '  return <i onClick={() => setOn(!on)} style={{ left: at.x, top: at.y }}>{on ? 1 : 0}</i>;',
    '}',
    'export default function Dots() {',
    '  const p: Point = { x: 1, y: 2 };',
    '  return <div><Dot at={p} /></div>;',
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'Dots.tsx': src }, 'Dots.tsx');
  assert.match(source('DotsDot.svelte'), /import type \{ Point \} from '\.\/Dots\.svelte'/);
  assert.match(source('Dots.svelte'), /export interface Point/);
  assert.deepEqual(errors, []);
});

test("Svelte types: useImperativeHandle members are typed by the ref's handle type", async () => {
  const src = [
    "import { useImperativeHandle, type Ref } from 'react';",
    'export interface PadHandle { press: (x: number, label: string) => string }',
    'export function Pad({ ref }: { ref?: Ref<PadHandle> }) {',
    '  useImperativeHandle(ref, () => ({ press: (x, label) => `${label}${x.toFixed(1)}` }));',
    '  return <div />;',
    '}',
    '',
  ].join('\n');
  const { errors, source } = await svelteOf({ 'Pad.tsx': src }, 'Pad.tsx');
  assert.match(source('Pad.svelte'), /export const press/);
  assert.deepEqual(errors, []);
});
