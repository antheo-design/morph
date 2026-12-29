import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeText, stepText, unitText, viewText } from '../../src/form/text.js';
import { readOne, readUnit } from './react-helpers.js';

/** The steps of a component with this body; it has the props a, b and list. */
const body = (code: string, imports: string): string[] =>
  readOne(`import { ${imports} } from 'react';\nexport function Card({ a, b, list }: { a: string; b: number; list: string[] }) {\n${code}\n}`).steps.map(stepText);

test('useState: lazy, by a function of the file, without a value, and as a pair with other names', () => {
  assert.deepEqual(
    body(
      `const [open, setOpen] = useState(() => b > 1);
       const [rows, setRows] = useState(make);
       const [, redraw] = useState(0);
       const [only] = useState<string | null>(null);
       return <p onClick={() => { setOpen(false); setRows(make()); redraw((n) => n + 1); }}>{only}{rows.length}{open && a}</p>;
     }
     function make(): string[] { return [];`,
      'useState',
    ),
    ['cell open lazy = b > 1', 'cell rows lazy = make()', 'cell redrawState = 0', 'cell only: string | null = null'],
  );
});

test('a setter used above its state writes the same cell, and one only looked at stays a write', () => {
  const [close, open] = body(`const close = () => setOpen(false); const [open, setOpen] = useState(true); return <p onClick={close}>{open && a}</p>;`, 'useState');
  assert.equal(close, 'function close = () => $write(open, false)');
  assert.equal(open, 'cell open = true');
});

test('a first value that may be a function is asked for as React asks, and one nothing is known of is taken on trust', () => {
  const read = (type: string, first = 'a'): [string, string[]] => {
    const unit = readUnit(`import { useState } from 'react'; import { getStored } from './store'; export function A<T>({ a }: { a: ${type} }) { const [v, setV] = useState(${first}); return <b onClick={() => setV(a)}>{String(v)}</b>; }`);
    assert.deepEqual(unit.unread, []);
    return [stepText(unit.components[0]!.steps[0]!), (unit.trusted ?? []).map((x) => x.code)];
  };
  const choice = 'cell v lazy = typeof a === "function" ? a() : a';
  assert.deepEqual(read('number | (() => number)'), [choice, []]);
  assert.deepEqual(read('T | (() => T)'), [choice, []]);
  assert.deepEqual(read('number'), ['cell v = a', []]);
  assert.deepEqual(read('() => number'), ['cell v lazy = a()', []]);
  assert.deepEqual(read('number', 'getStored'), ['cell v = getStored', ['react-first-value']]);
});

test('markup in a constant is read where it is shown when it is the same there, and stays a step when it is not', () => {
  const step = (markup: string, shown = '{kept}', between = ''): boolean =>
    readOne(`import { useRef } from 'react'; import { size } from './lib'; let made = 0; const next = () => made++; const twice = (s: string) => s + s;
      export function A({ a, on }: { a: string; on: () => void }) { const box = useRef(0); const kept = ${markup}; ${between} return <p title={String(box)}>${shown}</p>; }`).steps.some((s) => s.kind === 'derived' && s.name === 'kept');
  for (const same of ['<b>{a}</b>', '<b>{twice(a).trim()}</b>', '[...a].sort().map((x) => <i key={x}>{x}</i>)', '<b onClick={() => { made++; }}>{a}</b>', '<b>{new Date(a).getFullYear()}</b>']) assert.equal(step(same, '{kept}{kept}', 'on();'), false, same);
  for (const other of ['<b>{Math.random()}</b>', '<b>{Date.now()}</b>', '<b>{new Date().getFullYear()}</b>', '<b>{box.current}</b>', '<b>{next()}</b>', '<b>{made}</b>']) assert.equal(step(other), true, other);
  // nothing is known of a function of another file: it stays one call, and in its place among what is done here
  assert.equal(step('<b>{size(a)}</b>'), false);
  assert.equal(step('<b>{size(a)}</b>', '{kept}{kept}'), true);
  assert.equal(step('<b>{size(a)}</b>', '{a && kept}'), true);
  assert.equal(step('<b>{size(a)}</b>', '{kept}', 'on();'), true);
});

test('a memo around markup stays one: it also decides what is drawn again', () => {
  const [step] = readOne(`import { useMemo } from 'react'; export function A({ a }: { a: string }) { const kept = useMemo(() => <b>{a}</b>, [a]); return <p>{kept}</p>; }`).steps;
  assert.equal(stepText(step!).replace(/\s+/g, ' '), 'derived memo kept = $markup(<b> {a} </b>) // deps [a]');
});

test('useReducer has its reducer, first state and dispatch, with or without a function that makes the state', () => {
  const plain = readOne(`import { useReducer } from 'react'; const step = (n: number, by: number) => n + by;
    export function A() { const [n, move] = useReducer(step, 1); return <b onClick={() => move(2)}>{n}</b>; }`);
  assert.deepEqual(plain.steps.map(stepText), ['reducer n, move = 1\n  by step']);
  assert.deepEqual([...plain.names], [['n', 'cell'], ['move', 'function']]);
  const made = readOne(`import { useReducer } from 'react'; const step = (n: number, by: number) => n + by; const twice = (n: number) => n * 2;
    export function A({ from }: { from: number }) { const [n, move] = useReducer(step, from, twice); return <b onClick={() => move(2)}>{n}</b>; }`);
  assert.deepEqual(made.steps.map(stepText), ['reducer n, move = twice(from)\n  by step']);
});

test('useMemo and useCallback keep the list they are told to follow, and a setter in it is gone', () => {
  assert.deepEqual(
    body(
      `const [n, setN] = useState(0);
       const long = useMemo(() => list.filter((x) => x.length > n), [list, n]);
       const first = useMemo(() => { const [x] = list; return x; }, []);
       const add = useCallback((by: number) => setN((x) => x + by), [setN]);
       return <p onClick={() => add(b)} title={first}>{long.length}</p>;`,
      'useState, useMemo, useCallback',
    ),
    [
      'cell n = 0',
      'derived memo long = list.filter(x => x.length > n)  // deps [list, n]',
      `derived memo first = (() => {
  const [x] = list;
  return x;
})()  // deps mount`,
      'function add = (by: number) => $write(n, $latest(n) + by)  // deps mount',
    ],
  );
});

test('the three effects keep when they run, their list and their cleanup', () => {
  assert.deepEqual(
    body(
      `useEffect(() => { const id = setInterval(tick, b); return () => clearInterval(id); }, [b]);
       useLayoutEffect(() => { tick(); });
       useInsertionEffect(() => tick(), []);
       useEffect(tick, [a]);
       return <p>{a}</p>;
     }
     function tick(): void {`,
      'useEffect, useLayoutEffect, useInsertionEffect',
    ),
    [
      `effect after-paint [b] {
  const id = setInterval(tick, b);
  return () => clearInterval(id);
}`,
      `effect before-paint every {
  tick();
}`,
      `effect before-paint mount {
  return tick();
}`,
      `effect after-paint [a] {
  return tick();
}`,
    ],
  );
});

test('an insertion effect says that React runs it earlier than the form can', () => {
  const unit = readUnit(`import { useInsertionEffect } from 'react'; export function A() { useInsertionEffect(() => { document.title = 'a'; }, []); return <p />; }`);
  assert.deepEqual([unit.unread.length, unit.trusted?.map((x) => x.code)], [0, ['react-insertion-effect']]);
});

test('a ref is an element or a box by how it is used', () => {
  const c = readOne(`import { useRef } from 'react';
    export function A({ onSize }: { onSize: (n: number) => void }) {
      const box = useRef<HTMLDivElement>(null);
      const timer = useRef(0);
      const seen = useRef<Map<string, HTMLElement>>(new Map());
      const go = () => { timer.current += 1; onSize(box.current!.offsetWidth); };
      return <div ref={box} onClick={go}><i ref={(el) => { if (el) seen.current.set('i', el); }} /></div>;
    }`);
  assert.deepEqual([...c.names].filter(([, kind]) => kind !== 'prop'), [['box', 'element'], ['timer', 'box'], ['seen', 'box'], ['go', 'function']]);
  assert.match(viewText(c.view), /<div ref=\{box\} on:click=\{go\}>/);
  assert.match(viewText(c.view), /seen\.current\.set\('i', el\)/);
});

test('useId, useContext and use, alone or inside an expression', () => {
  const unit = readUnit(`import { createContext, use, useContext, useId } from 'react';
    const Theme = createContext({ color: 'red', size: 2 });
    export function A() {
      const id = useId();
      const { color } = useContext(Theme);
      const size = use(Theme).size * 2;
      return <b id={id} style={{ color, fontSize: size }} />;
    }`);
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(unit.components[0]!.steps.map(stepText), ['id id', 'context theme = Theme', 'taken {\n  color\n} = theme', 'context theme2 = Theme', 'derived size = theme2.size * 2']);
  assert.deepEqual(unit.contexts.map((c) => [c.name, c.fallback && codeText(c.fallback)]), [['Theme', "{\n  color: 'red',\n  size: 2\n}"]]);
});

test("React's other hooks and hooks of the project stay calls, under React's own names, and what they give is named", () => {
  const unit = readUnit(`import * as React from 'react';
    import { useSyncExternalStore as store } from 'react';
    import { useScroll, useTransform } from 'framer-motion';
    import { useSize } from './use-size';
    export function A({ name }: { name: string }) {
      const online = store(listen, () => navigator.onLine, () => true);
      const [busy, start] = React.useTransition();
      const late = React.useDeferredValue(name);
      const [shown, show] = React.useOptimistic(name, (_, next: string) => next);
      const [state, send, waiting] = React.useActionState(save, null);
      const { scrollY } = useScroll();
      const y = useTransform(scrollY, [0, 100], [0, 1]);
      const width = useSize(React.useMemo(() => ({ name }), [name])).width;
      return <form action={send}><b title={late} data-y={y.get()} data-busy={busy || waiting} onClick={() => start(() => show('x'))}>{shown}{online && state}{width}</b></form>;
    }
    const listen = (f: () => void) => { addEventListener('online', f); return () => removeEventListener('online', f); };
    async function save(_: string | null): Promise<string | null> { return null; }`);
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(unit.components[0]!.steps.map((s) => stepText(s).replace(/\s+/g, ' ')), [
    'hook online = useSyncExternalStore(listen, () => navigator.onLine, () => true)',
    'hook [busy, start] = useTransition()',
    'hook late = useDeferredValue(name)',
    'hook [shown, show] = useOptimistic(name, (_, next: string) => next)',
    'hook [state, send, waiting] = useActionState(save, null)',
    'hook { scrollY } = useScroll()',
    'hook y = useTransform(scrollY, [0, 100], [0, 1])',
    'derived memo memo = { name } // deps [name]',
    'hook size = useSize(memo)',
    'derived width = size.width',
  ]);
  const react = unit.imports.filter((i) => i.from === 'react').map((i) => i.local);
  assert.deepEqual(react.sort(), ['useActionState', 'useDeferredValue', 'useOptimistic', 'useSyncExternalStore', 'useTransition']);
});

test('a hook of the file is read like a component, with what it gives back', () => {
  const unit = readUnit(`import { useEffect, useState } from 'react';
    export function useSaved<T>(key: string, first: T) {
      const [value, setValue] = useState<T>(first);
      useEffect(() => { localStorage.setItem(key, JSON.stringify(value)); }, [key, value]);
      return [value, setValue] as const;
    }
    export function A() { const [name, setName] = useSaved('name', ''); return <input value={name} onChange={(e) => setName(e.target.value)} />; }`);
  assert.deepEqual(unit.unread, []);
  const [hook] = unit.hooks;
  assert.equal(hook!.name, 'useSaved');
  assert.deepEqual(hook!.params.map(codeText), ['key: string', 'first: T']);
  assert.deepEqual(hook!.steps.map((s) => stepText(s).split('\n')[0]), ['cell value: T = first', 'effect after-paint [key, value] {']);
  assert.match(codeText(hook!.returns!), /^\[value, next => \$write\(value, next\)\]/);
  assert.match(unitText(unit), /^hook useSaved<T>\(key: string, first: T\) \(exported\)$/m);
  assert.match(unitText(readUnit('export function useOn(): [boolean] { return [true]; }', { file: 'use-on.ts' })), /^hook useOn\(\): \[boolean\] \(exported\)$/m);
  assert.deepEqual(unit.components[0]!.steps.map(stepText), ["hook [name, setName] = useSaved('name', '')"]);
});

test('a handle: members, the functions it is made with, the element itself, and any other ref by what React does', () => {
  const own = readOne(`import { forwardRef, useImperativeHandle, useState } from 'react';
    export const A = forwardRef<{ go(): void }, { a: string }>(function A({ a }, outer) {
      const [n, setN] = useState(0);
      useImperativeHandle(outer, () => { const go = () => setN(2); return { go }; }, []);
      return <p title={a}>{n}</p>;
    });`);
  assert.equal(own.forwards, 'expose');
  assert.deepEqual(own.props.map((p) => p.name), ['a']);
  assert.deepEqual(own.steps.map(stepText), ['cell n = 0', 'function go2 = () => $write(n, 2)  // deps mount', 'expose {\n  go: go2\n}  // deps mount']);

  const element = readOne(`import { forwardRef, useImperativeHandle, useRef } from 'react';
    export const A = forwardRef<HTMLInputElement, {}>(function A(_, ref) { const inner = useRef<HTMLInputElement>(null); useImperativeHandle(ref, () => inner.current!); return <input ref={inner} />; });`);
  assert.equal(element.forwards, 'inner');
  assert.deepEqual(element.steps.map(stepText), ['element inner: HTMLInputElement']);

  const other = readOne(`import { useImperativeHandle } from 'react';
    export function A({ api }: { api?: React.Ref<{ go(): void }> }) { useImperativeHandle(api, () => ({ go() {} }), []); return <p />; }`);
  assert.equal(other.forwards, null);
  assert.equal(other.steps.length, 1);
  assert.match(stepText(other.steps[0]!), /^effect before-paint \[api\] \{/);
  assert.match(stepText(other.steps[0]!), /to\.current = handle;/);
});

test('hooks after an early return, in a branch or with a shape React would not take are reported', () => {
  const codes = (code: string): string[] => readUnit(`import { useEffect, useMemo, useState } from 'react';\nexport function A({ a }: { a: string }) { ${code} }`).unread.map((u) => u.code);
  assert.ok(codes(`if (a) return null; const [n] = useState(0); return <b>{n}</b>;`).includes('react-hook-after-return'));
  assert.ok(codes(`const n = a ? useMemo(() => 1, []) : 2; return <b>{n}</b>;`).length > 0);
  assert.deepEqual(codes(`useEffect(async () => {}, []); return <b />;`), ['react-hook-shape']);
  assert.deepEqual(codes(`const deps = [a]; useEffect(() => {}, deps); return <b />;`), ['react-hook-shape']);
});

test('a component in memo that shows how often it rendered is said, since a form has no place for memo', () => {
  const said = (code: string): string[] => (readUnit(`import { forwardRef, memo, useRef, useState } from 'react'; ${code}`).trusted ?? []).map((x) => `${x.code} ${x.at.line}`);
  const body = (inside: string, shown: string): string => `function A({ on, a }: { on: () => void; a: string }) { ${inside} return <p title={a}>{${shown}}</p>; }`;
  assert.deepEqual(said(`\nexport const B = memo(${body('', 'Math.random()')});`), ['react-memo 2']);
  assert.deepEqual(said(`\n${body('const times = useRef(0); times.current++;', 'times.current')}\nexport default memo(A);`), ['react-memo 2']);
  assert.deepEqual(said(`export const B = memo(forwardRef<HTMLElement, object>(function A(_, ref) { const [n] = useState(0); return <b ref={ref}>{n}{Date.now()}</b>; }));`), ['react-memo 1']);
  assert.deepEqual(said(`export const B = memo(${body('const roll = () => Math.random();', 'roll()')});`), ['react-memo 1']);
  // the same again for the same props, or not in memo at all
  assert.deepEqual(said(`export const B = memo(${body('const [was, setWas] = useState(a); if (was !== a) setWas(a); let shown: string; if (a) shown = a + was; else shown = was; const all: string[] = []; for (const c of shown) all.push(c);', 'all.join()')});`), []);
  assert.deepEqual(said(`export const B = memo(${body('const [n, setN] = useState(() => Math.random()); const newest = useRef(on); newest.current = on;', '<i onClick={() => { newest.current(); setN(n + Math.random()); }}>{n}</i>')});`), []);
  assert.deepEqual(said(`export ${body('', 'Math.random()')}`), []);
});
