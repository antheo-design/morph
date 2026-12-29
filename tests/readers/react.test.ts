import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { codeText, stepText, viewText } from '../../src/form/text.js';
import { readOne, readUnit } from './react-helpers.js';

const steps = (code: string): string[] => readOne(code).steps.map(stepText);
const view = (code: string): string => viewText(readOne(code).view);
/** The view of a component that returns this JSX and has the props a, b, items and children. */
const shown = (jsx: string): string => view(`export function Card({ a, b, items, children }: { a: string; b: boolean; items: { id: string; label: string }[]; children?: React.ReactNode }) { return ${jsx}; }`);

test('a setter call is a write, an updater reads the latest value, and a setter handed on is a function that writes', () => {
  const c = readOne(`import { useState } from 'react';
    export function Counter() {
      const [count, setCount] = useState<number>(0);
      const add = () => { setCount(1); setCount((c) => c + 1); setTimeout(() => setCount((c) => c * 2), 100); };
      return <Field onAdd={add} onChange={setCount} />;
    }
    function Field(props: { onAdd: () => void; onChange: (n: number) => void }) { return <button onClick={props.onAdd}>+</button>; }`);
  assert.deepEqual(c.steps.map(stepText), [
    'cell count: number = 0',
    `function add = () => {
  $write(count, 1);
  $write(count, $latest(count) + 1);
  setTimeout(() => $write(count, $latest(count) * 2), 100);
}`,
  ]);
  assert.equal(viewText(c.view), '<Field on:onAdd={add} on:onChange={next => $write(count, next)} />');
  assert.deepEqual([...c.names], [['count', 'cell'], ['add', 'function']]);
});

test('a longer updater stays a function that is called with the latest value', () => {
  const [, toggle] = steps(`import { useState } from 'react';
    export function List() {
      const [open, setOpen] = useState<Set<string>>(() => new Set());
      const toggle = (id: string) => setOpen((prev) => { const next = new Set(prev); next.add(id); return next; });
      return <ul onClick={() => toggle('a')} />;
    }`);
  assert.equal(
    toggle,
    `function toggle = (id: string) => $write(open, (prev => {
  const next = new Set(prev);
  next.add(id);
  return next;
})($latest(open)))`,
  );
});

test('a renamed prop is read by the name callers use, and a state of the same name steps aside', () => {
  const c = readOne(`import { useState } from 'react';
    export function Switch({ checked: checkedProp, onCheckedChange, ...rest }: { checked?: boolean; onCheckedChange?: (on: boolean) => void }) {
      const [checked, setChecked] = useState(false);
      const on = checkedProp ?? checked;
      return <button {...rest} aria-checked={on} onClick={() => { setChecked(!on); onCheckedChange?.(!on); }} />;
    }`);
  assert.deepEqual(c.props.map((p) => p.name), ['checked', 'onCheckedChange']);
  assert.deepEqual(c.steps.map(stepText), ['cell checked2 = false', 'derived on = checked ?? checked2']);
  assert.match(viewText(c.view), /\$write\(checked2, !on\);\s+onCheckedChange\?\.\(!on\);/);
  assert.equal(c.rest, 'rest');
});

test('props read from the object have the same form as props taken apart', () => {
  const apart = readOne(`export function A({ label, size = 2 }: { label: string; size?: number }) { return <b title={label}>{size}</b>; }`);
  const body = readOne(`export function A(props: { label: string; size?: number }) { const { size = 2 } = props; return <b title={props.label}>{size}</b>; }`);
  assert.equal(viewText(body.view), viewText(apart.view));
  assert.deepEqual(body.props.map((p) => [p.name, p.fallback && codeText(p.fallback)]).sort(), apart.props.map((p) => [p.name, p.fallback && codeText(p.fallback)]).sort());
});

test('text follows JSX and not HTML: line breaks at the ends go, a space in braces stays, touching texts are one', () => {
  assert.equal(shown(`<p>\n  Hello,{' '}\n  world\n  again &amp; again\n</p>`), '<p>\n  {"Hello, world again & again"}\n</p>');
  assert.equal(shown('<p> a <b /> c </p>'), '<p>\n  {" a "}\n  <b />\n  {" c "}\n</p>');
});

test('a falsy test that can be a number keeps its value as the other branch; one that cannot has none', () => {
  assert.equal(shown('<p>{items.length && <b />}</p>'), '<p>\n  <$when>\n    <$case test={items.length}>\n      <b />\n    </$case>\n    <$else>\n      {items.length}\n    </$else>\n  </$when>\n</p>');
  assert.equal(shown('<p>{items.length > 0 && <b />}</p>'), '<p>\n  <$when>\n    <$case test={items.length > 0}>\n      <b />\n    </$case>\n  </$when>\n</p>');
  assert.equal(shown('<p>{a && <b />}</p>'), '<p>\n  <$when>\n    <$case test={a}>\n      <b />\n    </$case>\n  </$when>\n</p>');
});

test('early returns are the branches of one when, and a step after one says under which condition it is reached', () => {
  const c = readOne(`import { useState } from 'react';
    export function User({ user, busy }: { user: { name: string } | null; busy: boolean }) {
      const [open] = useState(false);
      if (busy) return <i />;
      if (!user) return null;
      const name = user.name.trim();
      return <b hidden={open}>{name}</b>;
    }`);
  assert.deepEqual(c.steps.map(stepText), ['cell open = false', 'derived name = user.name.trim()  // given !busy && user']);
  assert.equal(viewText(c.view), '<$when>\n  <$case test={busy}>\n    <i />\n  </$case>\n  <$case test={!user} />\n  <$else>\n    <b hidden={open}>\n      {name}\n    </b>\n  </$else>\n</$when>');
});

test('markup in variables, helpers, tables of the file and functions called on the spot is read where it is shown', () => {
  const whole = `<div>\n  <$when>\n    <$case test={b}>\n      <i title={a} />\n    </$case>\n    <$else>\n      <u />\n    </$else>\n  </$when>\n</div>`;
  const props = '{ a, b }: { a: string; b: boolean }';
  assert.equal(view(`export function X(${props}) { const icon = b ? <i title={a} /> : <u />; return <div>{icon}</div>; }`), whole);
  assert.equal(view(`export function X(${props}) { let icon = <u />; if (b) icon = <i title={a} />; return <div>{icon}</div>; }`), whole);
  assert.equal(view(`export function X(${props}) { const icon = (t: string) => { if (b) return <i title={t} />; return <u />; }; return <div>{icon(a)}</div>; }`), whole);
  assert.equal(view(`export function X(${props}) { return <div>{(() => { if (b) return <i title={a} />; return <u />; })()}</div>; }`), whole);
  assert.equal(view(`const icon = (t: string, on: boolean) => (on ? <i title={t} /> : <u />); export function X(${props}) { return <div>{icon(a, b)}</div>; }`), whole);
});

test('a helper that reads a name of its file is not read in place where the component has that name too', () => {
  const unit = readUnit(`const size = 2; const icon = () => <i title={String(size)} />; export function X({ size }: { size: number }) { return <b data-size={size}>{icon()}</b>; }`);
  assert.deepEqual(unit.unread, []);
  assert.match(viewText(unit.components[0]!.view), /\{icon\(\)\}/);
  assert.equal(unit.module.map(codeText).join('\n'), 'const size = 2;\nconst icon = () => $markup(<i title={String(size)} />);');
});

test('a construct the reader does not know is reported at its place, never dropped', () => {
  const unit = readUnit(`import { useEffect } from 'react';
export function X({ list }: { list: string[] }) {
  useEffect(async () => { await list; }, []);
  return <ul>{...list}</ul>;
}`);
  assert.deepEqual(unit.unread.map((u) => [u.code, u.at.line]), [['react-hook-shape', 3], ['react-spread-child', 4]]);
});

test('every wrapper around a component gives the same component', () => {
  const ways = [
    `import { memo } from 'react'; export const Card = memo(function Card({ a }: { a: string }) { return <p>{a}</p>; });`,
    `import * as React from 'react'; const CardBase = ({ a }: { a: string }) => <p>{a}</p>; export const Card = React.memo(CardBase); Card.displayName = 'Card';`,
    `import type { FC } from 'react'; export const Card: FC<{ a: string }> = ({ a }) => <p>{a}</p>;`,
    `function Card({ a }: { a: string }) { return <p>{a}</p>; } export { Card };`,
    `import React, { forwardRef } from 'react'; export const Card = React.memo(forwardRef<HTMLElement, { a: string }>(({ a }, _ref) => <p>{a}</p>));`,
  ];
  for (const code of ways) {
    const unit = readUnit(code);
    assert.deepEqual(unit.unread, [], code);
    assert.deepEqual(unit.components.map((c) => [c.name, c.exported, c.props.map((p) => p.name), viewText(c.view)]), [['Card', true, ['a'], '<p>\n  {a}\n</p>']], code);
    assert.deepEqual(unit.module, [], code);
  }
});

test('an attribute has its HTML name, an event its DOM name', () => {
  assert.equal(
    shown('<label className="x" htmlFor="y" tabIndex={0} onDoubleClick={() => {}} onFocus={() => {}} onClickCapture={() => {}} onWheel={() => {}}><svg viewBox="0 0 1 1" strokeWidth={2} /></label>'),
    '<label\n  class="x"\n  for="y"\n  tabindex={0}\n  on:dblclick={() => {}}\n  on:focusin={() => {}}\n  on:click={$event(() => {}, { capture: true })}\n  on:wheel={$event(() => {}, { passive: true })}\n>\n  <svg viewBox="0 0 1 1" stroke-width={2} />\n</label>',
  );
});

test('the names of a component are plain Babel nodes with their places', () => {
  const c = readOne(`export function A({ a }: { a: string }) {\n  return <p title={a} />;\n}`);
  assert.equal(c.view.kind, 'element');
  if (c.view.kind !== 'element') return;
  assert.deepEqual(c.view.at, { file: 'card.tsx', line: 2, column: 9, endLine: 2, endColumn: 24 });
  assert.ok(t.isIdentifier(c.view.attrs[0]!.value as t.Node));
});
