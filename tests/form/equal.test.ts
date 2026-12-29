import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeDifference, formDifference } from '../../src/form/equal.js';
import type { FormUnit } from '../../src/form/types.js';
import { readUnit } from '../readers/react-helpers.js';
import { expr } from './helpers.js';

const CODE = `import { forwardRef, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
type Size = 'a' | 'b';
const SIZES = { a: 1, b: 0x2 };
function useCount(start: number) { const [n, setN] = useState(start); return [n, () => setN((x) => x + 1)] as const; }
export const Card = forwardRef<HTMLDivElement, { size?: Size; items: string[]; children?: React.ReactNode }>(function Card({ size = 'a', items, children }, ref) {
  const [open, setOpen] = useState<boolean>(false);
  const [n, more] = useCount(SIZES[size]);
  const box = useRef<number | null>(null);
  useEffect(() => { box.current = n; return () => { box.current = null; }; }, [n]);
  const icon = <b>{n}</b>;
  return (
    <div ref={ref} className="card" onClick={() => setOpen(!open)}>
      <AnimatePresence mode="wait">{open && <motion.p animate={{ x: 1 }} exit={{ x: 0 }}>{children}</motion.p>}</AnimatePresence>
      {items.map((item) => <i key={item} title={item}>{item}{icon}</i>)}
    </div>
  );
});`;

const PLACES = new Set(['at', 'loc', 'start', 'end', 'range', 'leadingComments', 'trailingComments', 'innerComments', 'shorthand', 'extra', 'importKind', 'exportKind', 'file', 'type']);

/** Every text, number and flag of a form, as a way to change it. */
function values(of: unknown, path: string, out: { path: string; change: () => void }[]): typeof out {
  if (!of || typeof of !== 'object') return out;
  if (of instanceof Map) {
    for (const key of of.keys()) out.push({ path: `${path} at ${String(key)}`, change: () => void of.set(key, 'other') });
    return out;
  }
  const holder = of as Record<string, unknown>;
  for (const [name, v] of Object.entries(holder)) {
    if (PLACES.has(name)) continue;
    if (typeof v === 'string') out.push({ path: `${path}.${name}`, change: () => void (holder[name] = `${v}x`) });
    else if (typeof v === 'number') out.push({ path: `${path}.${name}`, change: () => void (holder[name] = v + 1) });
    else if (typeof v === 'boolean') out.push({ path: `${path}.${name}`, change: () => void (holder[name] = !v) });
    else if (Array.isArray(v) && v.length) out.push({ path: `${path}.${name}.length`, change: () => void v.pop() });
    values(v, `${path}.${name}`, out);
  }
  return out;
}

test('a form is equal to itself read again, wherever its parts stand', () => {
  assert.equal(formDifference(readUnit(CODE), readUnit(CODE)), null);
  assert.equal(formDifference(readUnit(CODE), readUnit(`// moved\n\n${CODE.replace(/\n {2}const icon/, '\n\n  /* the icon */ const icon')}`)), null);
});

test('one changed value anywhere in a form is seen, and the path to it is given', () => {
  const sound = readUnit(CODE);
  const count = values(readUnit(CODE), '', []).length;
  assert.ok(count > 150, `${count} values were found, which is fewer than this form has`);
  for (let i = 0; i < count; i++) {
    const other = readUnit(CODE);
    const one = values(other, '', [])[i]!;
    one.change();
    assert.ok(formDifference(sound, other), `a change of ${one.path} was not seen`);
  }
});

test('the kind of a node, the markup in code and the spelling of a number are seen', () => {
  assert.match(codeDifference(expr('a.b'), expr('a?.b'))!, /MemberExpression/);
  assert.match(codeDifference(expr('(a?.b).c'), expr('a?.b.c'))!, /Expression/);
  assert.match(codeDifference(expr('0x10'), expr('16'))!, /0x10.* and .*16/);
  const markup = (tag: string): FormUnit => readUnit(`export function Card({ n }: { n: number }) { const icons = { a: <${tag}>{n}</${tag}> }; return <p>{icons.a}</p>; }`);
  assert.equal(formDifference(markup('b'), markup('b')), null);
  assert.match(formDifference(markup('b'), markup('u'))!, /\$markup.*"b" and "u"/);
});

test('quotes, shorthand and parentheses in a type say nothing', () => {
  assert.equal(codeDifference(expr("'a'"), expr('"a"')), null);
  assert.equal(codeDifference(expr('{ a: a }'), expr('{ a }')), null);
  assert.equal(codeDifference(expr('x as (string)[]'), expr('x as string[]')), null);
  assert.notEqual(codeDifference(expr('x as (string | null)[]'), expr('x as string | null[]')), null);
});
