import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeText, stepText, viewText } from '../../src/form/text.js';
import { readOne, readUnit } from './react-helpers.js';

const view = (code: string, options?: Parameters<typeof readOne>[1]): string => viewText(readOne(code, options).view);
const flat = (text: string): string => text.replace(/\s+/g, ' ');
const steps = (code: string): string[] => readOne(code).steps.map((s) => flat(stepText(s)));

test('a static member is a component of its own, and the parent keeps the way to it', () => {
  const unit = readUnit(`export function Card({ children }: { children?: React.ReactNode }) { return <div>{children}</div>; }
    function CardHeader({ title }: { title: string }) { return <h2>{title}</h2>; }
    Card.Header = CardHeader; Card.displayName = 'Card';
    export const Demo = () => <Card><Card.Header title="A" /></Card>;`);
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(unit.components.map((c) => c.name), ['Card', 'CardHeader', 'Demo']);
  assert.deepEqual(unit.module.map(codeText), ['Card.Header = CardHeader;']);
  assert.equal(viewText(unit.components[2]!.view), '<Card>\n  <Card.Header title="A" />\n</Card>');
});

test('default exports, exports under another name and generic components', () => {
  const unit = readUnit(`export default function Card() { return <p />; } function Row() { return <i />; } export { Row as Line };
    export function List<T extends { id: string }>({ items, of }: { items: T[]; of: (item: T) => React.ReactNode }) { return <ul>{items.map((x) => <li key={x.id}>{of(x)}</li>)}</ul>; }`);
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(unit.components.map((c) => [c.name, c.exported, c.isDefault, c.exportedAs]), [['Card', true, true, undefined], ['Row', true, false, 'Line'], ['List', true, false, undefined]]);
  assert.equal(flat(codeText(unit.components[2]!.typeParams!.params[0]!)), 'T extends { id: string; }');
});

test('a render prop is markup the component is given, called with values', () => {
  const c = readOne(`export function List({ items, row }: { items: string[]; row: (item: string, i: number) => React.ReactNode }) { return <ul>{items.map((x, i) => <li key={x}>{row(x, i)}</li>)}</ul>; }`);
  const [, row] = c.props;
  assert.equal(row!.markup, true);
  assert.match(viewText(c.view), /<\$slot name="row" args=\{\[x, i\]\} \/>/);
});

test('markup given to a component is one of its slots; a function that gives markup says which values it takes', () => {
  const shown = view(`export function A({ n }: { n: number }) { return <Box title={<b>{n}</b>} row={(x: number) => <i>{x + n}</i>} plain="text">rest</Box>; }
    function Box(p: { title: React.ReactNode; row: (x: number) => React.ReactNode; plain: string; children: React.ReactNode }) { return <div>{p.title}{p.row(2)}{p.plain}{p.children}</div>; }`);
  assert.match(flat(shown), /<Box plain="text"/);
  assert.match(flat(shown), /name="title"[^>]*> <b> \{n\} <\/b>/);
  assert.match(flat(shown), /name="row"[^>]*> <i> \{x \+ n\} <\/i>/);
  assert.match(flat(shown), /\{"rest"\}/);
});

test('rows: a body with constants, conditions, an index, a taken-apart item, and a list in a list', () => {
  const shown = view(`type Row = { id: string; tags: string[]; done: boolean };
    export function A({ rows }: { rows: Row[] }) {
      return <ul>{rows.map(({ id, tags, done }, i) => { const label = id + i; if (done) return null; return <li key={id}>{label}{tags.map((t) => <b key={t}>{t}</b>)}</li>; })}</ul>;
    }`);
  assert.match(flat(shown), /^<ul> <\$each list=\{rows\} item=\{\(\{ id, tags, done \}, i\) => \{ const label = id \+ i; \}\}/);
  assert.match(flat(shown), /<\$each list=\{tags\} item=\{\(t\) => \{\}\} key=\{t\}> <b> \{t\} <\/b> <\/\$each>/);
});

test('a keyed fragment and a keyed element outside a list are nodes that are made anew when the key changes', () => {
  assert.equal(view(`import { Fragment } from 'react'; export function A({ id }: { id: string }) { return <Fragment key={id}><i /><b /></Fragment>; }`), '<$keyed key={id}>\n  <i />\n  <b />\n</$keyed>');
  assert.equal(view(`export function A({ id }: { id: string }) { return <p key={id}>x</p>; }`), '<$keyed key={id}>\n  <p>\n    {"x"}\n  </p>\n</$keyed>');
});

test('a portal has its target, and html put in as text has its own node with trust said where it stands', () => {
  assert.equal(view(`import { createPortal } from 'react-dom'; export function A({ open }: { open: boolean }) { return open ? createPortal(<div>x</div>, document.body) : null; }`), '<$when>\n  <$case test={open}>\n    <$portal to={document.body}>\n      <div>\n        {"x"}\n      </div>\n    </$portal>\n  </$case>\n</$when>');
  assert.match(view(`export function A({ html }: { html: string }) { return <div className="x" dangerouslySetInnerHTML={{ __html: html }} />; }`), /<div class="x">\s+<\$html value=\{html\} \/>\s+<\/div>/);
});

test('createElement is the same view as the JSX for it', () => {
  const jsx = view(`export function A({ n }: { n: number }) { return <p className="a" onClick={() => {}}>{n}<b /></p>; }`);
  assert.equal(view(`import { createElement } from 'react'; export function A({ n }: { n: number }) { return createElement('p', { className: 'a', onClick: () => {} }, n, createElement('b')); }`), jsx);
});

test('Framer Motion: an animated tag keeps its animation props apart, an animated component is that component, presence is a node', () => {
  const unit = readUnit(`import { AnimatePresence, m, motion } from 'framer-motion';
    function Card({ a }: { a: string }) { return <p>{a}</p>; }
    const MotionCard = motion.create(Card);
    export function A({ open }: { open: boolean }) {
      return <AnimatePresence mode="wait">{open && <motion.div key="x" initial={{ opacity: 0 }} exit={{ opacity: 0 }} className="c"><m.span layout /><MotionCard a="1" whileHover={{ scale: 2 }} /></motion.div>}</AnimatePresence>;
    }`);
  assert.deepEqual(unit.unread, []);
  const shown = flat(viewText(unit.components.find((c) => c.name === 'A')!.view));
  assert.match(shown, /^<\$presence mode="wait">/);
  assert.match(shown, /<div class="c" motion:initial=\{\{ opacity: 0 \}\} motion:exit=\{\{ opacity: 0 \}\} ?>/);
  assert.match(shown, /<span motion:layout/);
  assert.match(shown, /<Card a="1" motion:whileHover=\{\{ scale: 2 \}\} \/>/);
});

test('a switch that returns, also with a default that goes on to what stands below', () => {
  assert.equal(
    view(`export function A({ kind }: { kind: 'a' | 'b' | 'c' }) { switch (kind) { case 'a': return <i />; case 'b': case 'c': return <b />; default: return null; } }`),
    `<$when>\n  <$case test={kind === 'a'}>\n    <i />\n  </$case>\n  <$case test={kind === 'b' || kind === 'c'}>\n    <b />\n  </$case>\n</$when>`,
  );
  assert.match(
    flat(view(`export function A({ kind }: { kind: string }) { switch (kind) { case 'a': return <i />; default: break; } return <u />; }`)),
    /<\$case test=\{kind === 'a'\}>.*<i \/>.*<\$else> <u \/> <\/\$else>/,
  );
});

test('a value built by several statements is one constant, and the variable inside has a name of its own', () => {
  const [label] = steps(`export function A({ on }: { on: boolean }) { let label = 'Off'; if (on) label = 'On'; return <p>{label}</p>; }`);
  assert.equal(label, "derived label = (() => { let label2 = 'Off'; if (on) label2 = 'On'; return label2; })()");
  const [rows] = steps(`export function A({ n }: { n: number }) { const rows: number[] = []; for (let i = 0; i < n; i++) rows.push(i); return <p>{rows.join()}</p>; }`);
  assert.match(rows!, /^derived rows: number\[\] = \(\(\) => \{ const rows2: number\[\] = \[\]; for .* rows2\.push\(i\); return rows2; \}\)\(\)$/);
});

test('a provider the whole view stands in is a step, so what is inside is the view; one around a part stays a node', () => {
  const whole = readOne(`import { createContext } from 'react'; const Ctx = createContext(0); export function A({ n }: { n: number }) { return <Ctx.Provider value={n}><p>x</p></Ctx.Provider>; }`);
  assert.deepEqual(whole.steps.map(stepText), ['provide Ctx = n']);
  assert.equal(viewText(whole.view), '<p>\n  {"x"}\n</p>');
  const part = readOne(`import { createContext } from 'react'; const Ctx = createContext(0); export function A({ n }: { n: number }) { return <div><Ctx.Provider value={n}><p>x</p></Ctx.Provider><Ctx value={2}><i /></Ctx></div>; }`);
  assert.deepEqual(part.steps, []);
  assert.match(flat(viewText(part.view)), /<Ctx\.Provider value=\{n\}> <p>.*<Ctx\.Provider value=\{2\}> <i \/>/);
});

test('props taken whole are what was given, so a default is never put out by a prop that was left out', () => {
  // nothing else reads them by name: they are all in the rest, which only has what was given
  const whole = readOne(`const DEFAULTS = { size: 2, label: 'a' }; export function A(props: { size?: number; label?: string }) { const p = { ...DEFAULTS, ...props }; return <b title={p.label}>{p.size}</b>; }`);
  assert.equal(whole.rest, 'props');
  assert.deepEqual(whole.steps.map((s) => flat(stepText(s))), ['derived p = { ...DEFAULTS, ...props }']);
  // read by name too: a prop that was left out is undefined there, and no key of React's props
  const both = readOne(`const DEFAULTS = { size: 2, label: 'a' }; export function A(props: { size?: number; label?: string }) { const p = { ...DEFAULTS, ...props }; return <b title={p.label} hidden={props.size === 0}>{p.size}</b>; }`);
  assert.deepEqual(both.props.map((p) => p.name), ['size']);
  assert.equal(flat(stepText(both.steps[0]!)), 'derived p = { ...DEFAULTS, ...Object.fromEntries(Object.entries({ ...props, size }).filter(([, given]) => given !== undefined)) }');
});

test('a prop whose name is no word of the language is read by one that is', () => {
  const c = readOne(`export function A({ 'aria-label': label, class: extra }: { 'aria-label': string; class: string }) { return <b aria-label={label} className={extra} />; }`);
  assert.deepEqual(c.props.map((p) => p.name), ['aria-label', 'class']);
  assert.equal(viewText(c.view), '<b aria-label={ariaLabel} class={classProp} />');
});

test('a ref both the component and its parent need is the component\'s own, handed on', () => {
  const c = readOne(`import { forwardRef, useCallback, useRef } from 'react';
    export const A = forwardRef<HTMLDivElement, {}>(function A(_, ref) {
      const own = useRef<HTMLDivElement | null>(null);
      const both = useCallback((node: HTMLDivElement | null) => { own.current = node; if (typeof ref === 'function') ref(node); else if (ref) ref.current = node; }, [ref]);
      return <div ref={both} onClick={() => own.current?.focus()} />;
    });`);
  assert.equal(c.forwards, 'own');
  assert.deepEqual([...c.names], [['own', 'element']]);
  assert.match(viewText(c.view), /^<div ref=\{own\} on:click=/);
});

test('a function with a capital that is called is no component, and one that gives a component inside a function is reported', () => {
  const unit = readUnit(`const Icon = (d: string) => <path d={d} />; export const A = () => <svg>{Icon('M0 0')}</svg>;`);
  assert.deepEqual(unit.components.map((c) => c.name), ['A']);
  assert.equal(viewText(unit.components[0]!.view), '<svg>\n  <path d="M0 0" />\n</svg>');
  assert.deepEqual(readUnit(`import { useState } from 'react'; export const make = () => function Inner() { const [n] = useState(0); return <b>{n}</b>; };`).unread.map((u) => u.code), ['react-component-inside']);
  assert.deepEqual(readUnit(`import { Component } from 'react'; export class A extends Component { render() { return <b />; } }`).unread.map((u) => u.code), ['react-class-component']);
});

test('files without types and without JSX, a comparison given to memo, and what stays React\'s own', () => {
  const jsx = readUnit(`import React, { Suspense, lazy } from 'react'; const Big = lazy(() => import('./big')); export const Card = ({ a }) => <React.StrictMode><Suspense fallback={<i />}><Big a={a} /></Suspense></React.StrictMode>;`, { file: 'card.jsx' });
  assert.deepEqual(jsx.unread, []);
  assert.equal(flat(viewText(jsx.components[0]!.view)), '<Suspense> <$give name="fallback"> <i /> </$give> <Big a={a} /> </Suspense>');
  const ts = readUnit(`import { useState } from 'react'; export function useOn() { const [on, setOn] = useState(false); return { on, toggle: () => setOn(!on) }; }`, { file: 'use-on.ts' });
  assert.deepEqual([ts.unread.length, ts.hooks.map((h) => h.name)], [0, ['useOn']]);
  const memo = readUnit(`import { memo } from 'react'; export const A = memo(function A({ a }: { a: string }) { return <p>{a}</p>; }, (x, y) => x.a === y.a);`);
  assert.deepEqual(memo.unread.map((u) => u.code), ['react-memo-compare']);
});

test('a function no one shows or calls and that returns only text is not taken for a component in silence', () => {
  const shown = readUnit(`function Price({ n }: { n: number }) { return n.toFixed(2); } export const A = () => <Price n={2} />;`);
  assert.deepEqual(shown.components.map((c) => c.name), ['Price', 'A']);
  const alone = readUnit(`export function Price({ n }: { n: number }) { return n.toFixed(2); }`);
  assert.deepEqual([alone.components.length, alone.trusted?.map((x) => x.code)], [0, ['react-capital-function']]);
});

test('what an export list says of anything but a component is kept, and a second name of a component too', () => {
  const unit = readUnit(`import { Star } from 'icons'; const sizes = [1, 2]; type Size = 1 | 2; const config = { sizes };
    function useOpen() { const [open] = useState(false); return open; } import { useState } from 'react';
    const Card = () => <p />; const useTwo = () => 2;
    export { sizes, sizes as all, Star, Card, Card as Panel, useTwo, type Size }; export default config;`);
  assert.deepEqual(unit.module.map(codeText).slice(-2), ['export { sizes, sizes as all, Star, Card as Panel, type Size };', 'export default config;']);
  assert.deepEqual(unit.components.map((c) => [c.name, c.exported, c.isDefault]), [['Card', true, false]]);
  assert.deepEqual(unit.hooks.map((h) => [h.name, h.exported]), [['useOpen', false], ['useTwo', true]]);
  assert.ok(unit.imports.some((i) => i.local === 'Star'), 'an import that is only handed on is still needed');
  const hook = readUnit(`export default function useTwo() { return 2; }`);
  assert.deepEqual(hook.hooks.map((h) => [h.exported, h.exportedAs]), [[true, 'default']]);
});

test('a function that shows itself further in stays a function, since reading it in place has no end', () => {
  const c = readOne(`type Item = { id: string; children?: Item[] };
    export function Tree({ items }: { items: Item[] }) {
      const row = (item: Item) => <li key={item.id}>{item.id}<ul>{item.children?.map((x) => row(x))}</ul></li>;
      const plain = (item: Item) => <b>{item.id}</b>;
      return <ul>{plain(items[0]!)}{items.map((x) => row(x))}</ul>;
    }`);
  assert.deepEqual(c.steps.map((s) => s.kind === 'function' && s.name), ['row']);
  assert.match(flat(viewText(c.view)), /^<ul> <b> \{items\[0\]!\.id\} <\/b> <\$each list=\{items\} item=\{\(x\) => \{\}\}> \{row\(x\)\} <\/\$each> <\/ul>$/);
});

test('markup and text given to a function of the file are what the view shows where that function puts them', () => {
  const shown = view(`import { isValidElement } from 'react';
    const row = (label: React.ReactNode, end: React.ReactNode, name: string) => <p>{label}, {name}{isValidElement(end) ? end : null}</p>;
    export function A({ icon }: { icon?: React.ReactNode }) { return <div>{row(<><b />one</>, icon, 'two')}</div>; }`);
  assert.equal(flat(shown), '<div> <p> <b /> {"one, two"} <$when> <$case test={isValidElement(icon)}> <$slot name="icon" /> </$case> </$when> </p> </div>');
});

test('the type written for a ref is what a parent\'s ref holds, whichever way the component takes it', () => {
  const held = (code: string): string | null => {
    const { refType } = readOne(code);
    return refType ? codeText(refType) : null;
  };
  assert.equal(held(`import { forwardRef } from 'react'; export const A = forwardRef<HTMLInputElement, { a?: string }>(({ a }, ref) => <input ref={ref} title={a} />);`), 'HTMLInputElement');
  assert.equal(held(`import { forwardRef, type ForwardedRef } from 'react'; export const A = forwardRef(({ a }: { a?: string }, ref: ForwardedRef<HTMLInputElement>) => <input ref={ref} title={a} />);`), 'HTMLInputElement');
  assert.equal(held(`import type { Ref } from 'react'; export function A({ a, ref }: { a?: string; ref?: Ref<HTMLInputElement> }) { return <input ref={ref} title={a} />; }`), 'HTMLInputElement');
  assert.equal(held(`export function A({ a }: { a?: string }) { return <input title={a} />; }`), null);
});

test('an argument of a helper stands where it is read when it can, and in a constant when it has to be worked out once', () => {
  const shown = (call: string): string =>
    flat(view(`import { nextId, format } from './lib'; const badge = (id: string, more?: string) => <b id={id} title={id}>{more}</b>;
      export function A({ a, on }: { a: string; on: () => string }) { return <p>{${call}}</p>; }`));
  assert.equal(shown('badge(a + "1", a.trim())'), '<p> <b id={a + "1"} title={a + "1"}> {a.trim()} </b> </p>');
  assert.equal(shown('badge("x", format(a))'), '<p> <b id="x" title="x"> {format(a)} </b> </p>', 'read once, at once: it may stand there');
  assert.match(shown('badge(nextId())'), /const id = nextId\(\); .*<b id=\{id\} title=\{id\}>/);
  assert.match(shown('badge(nextId(), format(a))'), /const id = nextId\(\); const more = format\(a\); .*<b id=\{id\} title=\{id\}> \{more\}/, 'and in the order they were called');
});

test('an argument a handler reads is the one of the render', () => {
  const shown = (of: string): string => flat(view(`import { useRef } from 'react'; export function A({ on }: { on: (n: number) => void }) { const box = useRef(0); const row = (n: number) => <b onClick={() => on(n)} />; return <p>{row(${of})}</p>; }`));
  assert.match(shown('box.current'), /const n = box\.current; .*on\(n\)/);
  assert.match(shown('Date.now()'), /const n = Date\.now\(\); .*on\(n\)/);
  assert.doesNotMatch(shown('3'), /const n/);
});

test('the list a row is given is the one list, and not made again for each row', () => {
  const shown = (list: string): string => flat(view(`export function A({ rows }: { rows: string[] }) { return <p>{${list}.map((r, i, all) => <b key={r}>{all.length - i}</b>)}</p>; }`));
  assert.match(shown('rows'), /list=\{rows\} .*\{rows\.length - i\}/);
  assert.match(shown('[...rows].sort()'), /const (all\d*) = \[\.\.\.rows\]\.sort\(\); .*list=\{\1\} .*\{\1\.length - i\}/);
});

test('a value given as markup that nothing says the type of may be a 0, and that is said', () => {
  const said = (props: string): string[] => (readUnit(`export function A({ children }: ${props}) { return <p>{children && <b>{children}</b>}</p>; }`).trusted ?? []).map((x) => x.code);
  assert.deepEqual(said('any'), ['react-markup-number']);
  assert.deepEqual(said('{ children?: React.ReactNode }'), ['react-markup-number']);
  assert.deepEqual(said('{ children?: React.ReactElement }'), []);
});
