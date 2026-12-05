import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lowerModule } from '../../src/ir/lower.js';
import type { ComponentIR, TNode } from '../../src/ir/model.js';

const lower = (code: string): ComponentIR => {
  const mod = lowerModule(code, { file: '/virtual/C.tsx', importedHook: () => null });
  const c = mod.components[0];
  assert.ok(c, 'a component');
  return c;
};

test("'use client' is stripped and props are read with defaults", () => {
  const c = lower("'use client';\nexport function C({ a = 1, b, className, ...rest }: { a?: number; b: string; className?: string }) { return <div className={className} {...rest}>{a}{b}</div>; }");
  assert.deepEqual(c.props.map((p) => [p.key, !!p.defaultValue, p.kind]), [['a', true, 'value'], ['b', false, 'value'], ['className', false, 'class']]);
  assert.equal(c.rest, 'rest');
});

test('DOM refs and mutable value refs are told apart', () => {
  const c = lower(`import { useEffect, useRef } from 'react';
export function C() {
  const box = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  const latest = useRef(0);
  useEffect(() => { raf.current = requestAnimationFrame(() => {}); return () => cancelAnimationFrame(raf.current); }, []);
  const pass = (r: { current: number }) => r.current;
  pass(latest);
  return <div ref={box} />;
}`);
  assert.equal(c.bindings.get('box')?.refKind, 'dom');
  assert.equal(c.bindings.get('raf')?.refKind, 'value');
  assert.equal(c.bindings.get('raf')?.escapes, false);
  assert.equal(c.bindings.get('latest')?.escapes, true);
});

test('state, derived values and their reactivity', () => {
  const c = lower(`import { useState } from 'react';
const LIMIT = 3;
export function C({ n }: { n: number }) {
  const [count, setCount] = useState(0);
  const doubled = count * 2;
  const label = 'fixed';
  const capped = Math.min(n, LIMIT);
  return <button onClick={() => setCount((x) => x + 1)}>{doubled}{label}{capped}</button>;
}`);
  assert.equal(c.bindings.get('count')?.kind, 'state');
  assert.equal(c.bindings.get('setCount')?.kind, 'setter');
  assert.equal(c.bindings.get('doubled')?.reactive, true);
  assert.equal(c.bindings.get('label')?.reactive, false);
  assert.equal(c.bindings.get('capped')?.reactive, true);
});

test('effects keep their dependencies and their cleanup', () => {
  const c = lower(`import { useEffect, useLayoutEffect } from 'react';
export function C({ ms }: { ms: number }) {
  useEffect(() => { const id = setInterval(() => {}, ms); return () => clearInterval(id); }, [ms]);
  useLayoutEffect(() => { document.title = 'x'; });
  return <i />;
}`);
  const effects = c.items.filter((i) => i.kind === 'effect');
  assert.equal(effects.length, 2);
  const [first, second] = effects;
  assert.ok(first?.kind === 'effect' && second?.kind === 'effect');
  assert.equal(first.deps?.length, 1);
  assert.equal(first.phase, 'effect');
  assert.equal(second.deps, null);
  assert.equal(second.phase, 'layout');
});

test('early returns, conditionals, loops with keys and fragments become template nodes', () => {
  const c = lower(`export function C({ items, open }: { items: { id: string; t: string }[]; open: boolean }) {
  if (!items.length) return null;
  return <><ul>{items.map((it) => <li key={it.id}>{it.t}</li>)}</ul>{open ? <b>open</b> : <i>closed</i>}{open && 'yes'}</>;
}`);
  assert.equal(c.template.type, 'if');
  const branches = (c.template as Extract<TNode, { type: 'if' }>).branches;
  assert.equal(branches.length, 2);
  const fragment = branches[1]?.children[0];
  assert.equal(fragment?.type, 'fragment');
  const kids = (fragment as Extract<TNode, { type: 'fragment' }>).children;
  const ul = kids[0] as Extract<TNode, { type: 'element' }>;
  assert.equal(ul.children[0]?.type, 'for');
  assert.ok((ul.children[0] as Extract<TNode, { type: 'for' }>).key);
  assert.equal(kids[1]?.type, 'if');
  assert.equal(kids[2]?.type, 'if');
});

test('Array.from loops with locals and nested useId calls', () => {
  const c = lower(`import { useId } from 'react';
export function C({ n }: { n: number }) {
  const gid = \`g-\${useId()}\`;
  return <svg>{Array.from({ length: n }, (_, i) => { const r = 10 + i; return <circle key={i} r={r} fill={\`url(#\${gid})\`} />; })}</svg>;
}`);
  assert.ok(c.items.some((i) => i.kind === 'id'));
  const svg = c.template as Extract<TNode, { type: 'element' }>;
  const loop = svg.children[0] as Extract<TNode, { type: 'for' }>;
  assert.equal(loop.type, 'for');
  assert.equal(loop.locals.length, 1);
  assert.equal(loop.index, 'i');
});

test('a canvas animation-frame effect is extracted into a framework-free core', () => {
  const c = lower(`import { useEffect, useRef } from 'react';
export function Waves({ color }: { color: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    let raf = 0;
    const frame = () => { ctx.fillStyle = color; ctx.fillRect(0, 0, 10, 10); raf = requestAnimationFrame(frame); };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [color]);
  return <canvas ref={canvas} />;
}`);
  const effect = c.items.find((i) => i.kind === 'effect');
  assert.ok(effect?.kind === 'effect');
  assert.ok(effect.core);
  assert.equal(effect.core.name, 'mountWaves');
  assert.equal(effect.core.elementRef, 'canvas');
  assert.deepEqual(effect.core.inputs, ['color']);
});

test('module-level element constants and maps are inlined, not left as module JSX', () => {
  const mod = lowerModule(
    `const ICON = { a: <b>A</b>, z: <i>Z</i> };
const STAR = <svg />;
export function C({ k }: { k: 'a' | 'z' }) { return <p>{STAR}{ICON[k]}{ICON.a}</p>; }`,
    { file: '/virtual/C.tsx', importedHook: () => null },
  );
  assert.equal(mod.moduleBody.length, 0);
  const p = mod.components[0]?.template as Extract<TNode, { type: 'element' }>;
  assert.equal(p.children[0]?.type, 'element');
  assert.equal(p.children[1]?.type, 'if');
  assert.equal((p.children[1] as Extract<TNode, { type: 'if' }>).branches.length, 2);
  assert.equal(p.children[2]?.type, 'element');
});
