import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { asLatest, asMarkup, asWrite, latestOf, markupValue, propLocal, writeCell } from '../../src/form/names.js';
import { copy, freeNames, freshName, renameFree, renameInner, substitute, writesTo, type Piece } from '../../src/form/rename.js';
import { namesOf } from '../../src/form/scope.js';
import { codeText, viewText } from '../../src/form/text.js';
import { walkCode, walkNode } from '../../src/form/walk.js';
import { at, each, element, expr, program, statement, value } from './helpers.js';

const free = (code: string): string[] => [...freeNames(program(code))].sort();

test('free names are those a piece reads or writes and does not declare', () => {
  const cases: [string, string[]][] = [
    ['a + b.c + d[e]', ['a', 'b', 'd', 'e']],
    // keys, labels and members are not names; a computed key is
    ['({ a: b, [c]: 1, d() { return e; } })', ['b', 'c', 'e']],
    ['({ a })', ['a']],
    ['out: for (;;) { break out; }', []],
    // a parameter is in scope for the defaults after it, and for its own pattern
    ['(({ a = b }, c = a) => a + c + d)', ['b', 'd']],
    ['(function f() { return f + arguments.length; })', []],
    ['(() => arguments)', ['arguments']],
    // `const` belongs to its block, `var` to the function, and both are known above where they stand
    ['{ const a = 1; } a;', ['a']],
    ['{ var a = 1; } a;', []],
    ['f(); function f() { return g; }', ['g']],
    ['for (const x of list) x; x;', ['list', 'x']],
    ['for (x of list) y;', ['list', 'x', 'y']],
    ['try { a } catch (e) { e }', ['a']],
    ['switch (a) { case 1: const b = 2; default: b; }', ['a']],
    ['class A extends B { c = d; e() { return A; } }', ['B', 'd']],
    // writing is as much a use as reading
    ['x = 1; [y, z.w] = pair; n++;', ['n', 'pair', 'x', 'y', 'z']],
    // types are gone when the code runs
    ['const a = b as Foo<Bar>; function g(x: Baz): x is Qux { return x satisfies Quux; }', ['b']],
    ['type T = typeof a; interface I { b: C }', []],
    ['<Card size={a}><p {...b} /><c.D /></Card>', ['Card', 'a', 'b', 'c']],
    // what another file calls its things is no name of this one
    ["export { a as b } from './x'; export { type C, d }; export type { E }; const d = 1;", []],
    ['export { f };', ['f']],
  ];
  for (const [code, names] of cases) assert.deepEqual(free(code), names, code);
});

test('a view declares names too: a row its item and index, given markup its arguments, a group its constants', () => {
  const list = each('items', '{ id, label }', 'i', [element('li', [value('label + i + other')])], 'id + key');
  assert.deepEqual([...freeNames(list)].sort(), ['items', 'key', 'other']);
  const given: Piece = { kind: 'component', name: 'List', picks: null, props: [], events: [], ref: null, slots: [{ name: 'row', args: ['item'], children: [value('item + size')] }, { name: 'children', args: [], children: [value('item')] }], at };
  assert.deepEqual([...freeNames(given)].sort(), ['item', 'size']);
  const group: Piece = { kind: 'group', locals: [statement('const a = b;') as t.VariableDeclaration], children: [value('a + c')], at };
  assert.deepEqual([...freeNames(group)].sort(), ['b', 'c']);
});

test('names inside markup held by code count, with the scope the code is in', () => {
  const call = t.arrowFunctionExpression([t.identifier('row')], markupValue([element('b', [value('row + size')])]));
  assert.deepEqual([...freeNames(call)], ['size']);
});

test('the names of a pattern come in the order they are written', () => {
  const pattern = (statement('const { a, b: [c, , d = e] = [], ...f } = x;') as t.VariableDeclaration).declarations[0]!.id;
  assert.deepEqual(namesOf(pattern), ['a', 'c', 'd', 'f']);
});

test('renaming a free name leaves inner ones of the same name alone, and moves an inner one that would catch it', () => {
  const renamed = (code: string, from: string, to: string): string => codeText(renameFree(expr(code), from, to));
  assert.equal(renamed('a + ((a) => a)(1)', 'a', 'z'), 'z + (a => a)(1)');
  // without moving `z`, the outer value would become the parameter
  assert.equal(renamed('list.map((z) => z + a)', 'a', 'z'), 'list.map(z2 => z2 + z)');
  assert.equal(renamed('list.map((z) => z + 1)', 'a', 'z'), 'list.map(z => z + 1)');
  // the key of an object is its shape, not a name
  assert.equal(renamed('({ a, b: a })', 'a', 'z'), '{\n  a: z,\n  b: z\n}');
  assert.equal(renamed('({ z: a })', 'a', 'z'), '{\n  z: z\n}');
  assert.equal(renamed('(({ a: b = a }) => b)', 'a', 'z'), '({\n  a: b = z\n}) => b');
  assert.equal(renamed('a = a + 1', 'a', 'z'), 'z = z + 1');
});

test('renaming inside a view keeps rows and given markup apart from what is outside', () => {
  const list = each('items', 'size', null, [value('size + other')]);
  renameFree(list, 'other', 'size');
  assert.equal(viewText(list), '<$each list={items} item={(size2) => {}}>\n  {size2 + size}\n</$each>');
  const indexed = each('i', 'x', 'i', [value('i')]);
  renameInner(indexed, 'i', 'n');
  assert.equal(viewText(indexed), '<$each list={i} item={(x, n) => {}}>\n  {n}\n</$each>');
});

test('a component read from a name that becomes a small letter is still a value and not a tag', () => {
  const node = renameFree(expr('<Icon />'), 'Icon', 'icon');
  assert.deepEqual([...freeNames(node)], ['icon']);
});

test('substitute puts a value in place of a name without letting a local catch what the value reads', () => {
  const put = (code: string, name: string, by: string): string => codeText(substitute(expr(code), name, expr(by)));
  assert.equal(put('n * 2', 'n', 'a + b'), '(a + b) * 2');
  assert.equal(put('list.map((a) => a + n)', 'n', 'a.size'), 'list.map(a2 => a2 + a.size)');
  assert.equal(put('({ n })', 'n', '1'), '{\n  n: 1\n}');
  assert.equal(put('((n) => n)(n)', 'n', '1'), '(n => n)(1)');
});

test('writesTo sees every way to assign, and not an inner variable of the same name', () => {
  for (const code of ['x = 1', 'x++', '[x] = pair', '({ a: x } = o)', '() => { x += 1; }', '(x as any) = 2']) assert.equal(writesTo(expr(code), 'x'), true, code);
  for (const code of ['x.y = 1', '(x) => { x = 1; }', 'x + 1', '() => { let x; x = 1; }']) assert.equal(writesTo(expr(code), 'x'), false, code);
});

test('a fresh name is the first number that is free', () => {
  assert.equal(freshName('value', new Set()), 'value');
  assert.equal(freshName('value', new Set(['value', 'value2'])), 'value3');
});

test('a prop is read by its own name, or by the nearest one JavaScript has', () => {
  assert.deepEqual(['checked', 'aria-label', 'data-side', 'class', 'xlink:href'].map(propLocal), ['checked', 'ariaLabel', 'dataSide', 'classProp', 'xlinkHref']);
});

test('the neutral calls are read back as what they were made from', () => {
  assert.deepEqual(asWrite(writeCell('open', t.booleanLiteral(true)))?.cell, 'open');
  assert.equal(asLatest(latestOf('open')), 'open');
  const nodes = [element('b')];
  assert.equal(asMarkup(markupValue(nodes)), nodes);
  // code of the file that only looks like one is not one
  assert.equal(asWrite(expr('write(open, true)')), null);
  assert.equal(asWrite(expr('$write(open.a, true)')), null);
});

test('a copy shares no node with the original, but keeps where each stood and the markup it holds', () => {
  const original = t.callExpression(expr('f'), [markupValue([element('b', [value('x')])])]);
  original.callee.loc = expr('  f').loc ?? null;
  const twin = copy(original);
  renameFree(twin, 'x', 'y');
  assert.deepEqual([...freeNames(original)], ['f', 'x']);
  assert.deepEqual([...freeNames(twin)], ['f', 'y']);
  assert.equal(twin.callee.loc, original.callee.loc);
});

test('a walk gives each place its role and its scope, and does not enter what it put in', () => {
  const seen: string[] = [];
  walkCode(program('const { a = b } = c; d.e = f; g++; (h) => h;'), { name: (n, place) => void seen.push(`${n.name}:${place.role}`) });
  assert.deepEqual(seen, ['a:declare', 'b:read', 'c:read', 'd:read', 'f:read', 'g:write', 'h:declare', 'h:read']);
  let visits = 0;
  const doubled = walkCode(expr('x + 1'), { name: (n, place) => void (visits++, place.replace(t.binaryExpression('*', t.identifier(n.name), t.numericLiteral(2)))) });
  assert.equal(codeText(doubled), 'x * 2 + 1');
  assert.equal(visits, 1);
});

test('a walk goes through every part of a node: attributes, events, ref, animation and children', () => {
  const names: string[] = [];
  const node = element('div', [value('child')], {
    attrs: [{ name: 'title', value: expr('attr'), at }],
    events: [{ name: 'click', handler: expr('event'), capture: false, passive: false, first: [], at }],
    ref: expr('ref'),
    motion: { props: [{ name: 'animate', value: expr('motion'), at }] },
  });
  walkNode(node, { name: (n) => void names.push(n.name) });
  assert.deepEqual(names.sort(), ['attr', 'child', 'event', 'motion', 'ref']);
});
