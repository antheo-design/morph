import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { checkForm, undeclared } from '../../src/form/check.js';
import { writeCell } from '../../src/form/names.js';
import { copy } from '../../src/form/rename.js';
import type { FormComponent, FormUnit } from '../../src/form/types.js';
import { readUnit } from '../readers/react-helpers.js';
import { at, each, element, expr, statement, value } from './helpers.js';

const CODE = `import { useRef, useState } from 'react';
import { cn } from './cn';
const LIMIT = 3;
export function Card({ size, children, ...rest }: { size: number; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef(0);
  const wide = size > LIMIT;
  const toggle = () => { setOpen((o) => !o); box.current += 1; };
  return <div {...rest} className={cn('a', wide && 'b')} onClick={toggle}>{open && children}{document.title}</div>;
}`;

/** The form of a sound component after one thing in it is broken. */
function broken(change: (c: FormComponent, unit: FormUnit) => void): string[] {
  const unit = readUnit(CODE);
  assert.deepEqual(checkForm(unit), [], 'the form has to be sound before it is broken');
  change(unit.components[0]!, unit);
  return checkForm(unit);
}

test('a sound form has no problems, and what it reads from outside is the platform', () => {
  const unit = readUnit(CODE);
  assert.deepEqual(checkForm(unit), []);
  assert.deepEqual([...undeclared(unit)], ['document']);
});

const BREAKS: [string, (c: FormComponent, unit: FormUnit) => void, RegExp][] = [
  ['a name two steps declare', (c) => void c.steps.push({ kind: 'derived', name: 'open', value: expr('1'), memo: false, type: null, at }), /open is declared twice/],
  ['a step that takes the name of a prop', (c) => void (c.steps.push({ kind: 'derived', name: 'size', value: expr('size'), memo: false, type: null, at })), /size is declared twice/],
  ['a step whose name is not in names', (c) => void c.steps.push({ kind: 'id', name: 'id', at }), /id is declared by a step but is not in names/],
  ['a name nothing declares', (c) => void c.names.set('lost', 'derived'), /lost is in names, but nothing declares it/],
  ['a cell that names calls a constant', (c) => void c.names.set('open', 'derived'), /names calls open a derived, but it is declared as a cell/],
  ['a write to a constant', (c) => void c.steps.push({ kind: 'run', statements: [t.expressionStatement(writeCell('wide', expr('true')))], at }), /wide is written with \$write, but it is no cell/],
  ['a latest value of something without one', (c) => void c.steps.push({ kind: 'run', statements: [statement('$latest(size);')], at }), /size is read with \$latest, but it is no cell/],
  ['a cell that is assigned to', (c) => void c.steps.push({ kind: 'run', statements: [statement('open = true;')], at }), /open is assigned to/],
  ['a parameter that hides a name of the component', (c) => void c.steps.push({ kind: 'run', statements: [statement('list.map((open) => open);')], at }), /open is declared again further in/],
  ['a row that hides a name of the component', (c) => void (c.view = each('[1]', 'x', 'size', [value('size')])), /size is declared again in the view/],
  ['a fallback that reads a step, which comes later', (c) => void (c.props[0]!.fallback = expr('wide ? 1 : 2')), /fallback of size reads wide, which is not there yet/],
  ['a fallback that reads a prop behind it', (c) => void (c.props[0]!.fallback = expr('children')), /fallback of size reads children, which is not there yet/],
  ['a slot no prop gives', (c) => void (c.view = element('p', [{ kind: 'slot', name: 'footer', args: [], fallback: [], at }])), /shows footer as markup it is given, but there is no such prop/],
  ['a forwarded ref that is none', (c) => void (c.forwards = 'wide'), /reach wide, which is no ref/],
  ['a handle nothing exposes', (c) => void (c.forwards = 'expose'), /reach expose, which is no ref/],
  ['a component that is called', (_, unit) => void unit.module.push(statement('const made = Card({ size: 1 });')), /Card is read as a component, but the code calls it/],
];
for (const [what, change, says] of BREAKS) {
  test(`the check finds ${what}`, () => {
    const problems = broken(change);
    assert.ok(problems.some((p) => says.test(p)), `it said: ${problems.join(' ') || 'nothing'}`);
  });
}

test('a name that is lost on the way shows up as one the form reads and nobody declares', () => {
  const unit = readUnit(CODE);
  const [card] = unit.components;
  card!.steps = copy(card!.steps).filter((s) => !('name' in s && s.name === 'wide'));
  card!.names.delete('wide');
  assert.ok(undeclared(unit).has('wide'));
});

test('a fallback may read the file and the props before it', () => {
  const unit = readUnit(CODE.replace('{ size, children,', '{ size, most = size + LIMIT, children,').replace('size: number;', 'size: number; most?: number;'));
  assert.ok(unit.components[0]!.props.some((p) => p.fallback));
  assert.deepEqual(checkForm(unit), []);
});

test('hooks are held to the same rules', () => {
  const unit = readUnit(`import { useState } from 'react';
export function useOpen(first: boolean) { const [open, setOpen] = useState(first); return { open, close: () => setOpen(false) }; }`);
  assert.deepEqual(checkForm(unit), []);
  unit.hooks[0]!.names.set('first', 'cell');
  unit.hooks[0]!.steps.push({ kind: 'id', name: 'open', at });
  const problems = checkForm(unit);
  assert.ok(problems.some((p) => /useOpen: open is declared twice/.test(p)), problems.join(' '));
});
