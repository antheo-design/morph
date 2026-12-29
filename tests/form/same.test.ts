import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeKey, sameCode } from '../../src/form/same.js';
import { each, element, expr, program, text, value } from './helpers.js';

const same = (a: string, b: string, anyLocals = false): boolean => sameCode(program(a), program(b), { anyLocals });

test('places, comments, parentheses, quotes and types do not make code different', () => {
  const pairs: [string, string][] = [
    ['a+b', '  a /* sum */ + b // here'],
    ['(a) + ((b))', 'a + b'],
    [`f('x')`, 'f("x")'],
    ['f(`x`)', `f('x')`],
    [`({ 'a': 1, b: 2 })`, '({ a: 1, "b": 2 })'],
    [`o['key']`, 'o.key'],
    ['(x as Foo).y', 'x.y'],
    ['x!.y', 'x.y'],
    ['f<string>(x satisfies T)', 'f(x)'],
    ['(a: string, b?: number): void => {}', '(a, b) => {}'],
    ['const a: Foo = 1', 'const a = 1'],
    ['({ a: a })', '({ a })'],
    ['0x10', '16'],
    ["x = '\\u0041'", "x = 'A'"],
  ];
  for (const [a, b] of pairs) assert.equal(same(a, b), true, `${a}   and   ${b}`);
});

test('everything that can change what code does makes it different', () => {
  const pairs: [string, string][] = [
    ['a + b', 'b + a'],
    ['a?.b', 'a.b'],
    ['a?.b.c', 'a?.b?.c'],
    // the chain stops at the parentheses: `(a?.b).c` throws where `a?.b.c` gives undefined
    ['(a?.b).c', 'a?.b.c'],
    ['f(a)', 'f?.(a)'],
    ['a == b', 'a === b'],
    ['a && b', 'a ?? b'],
    ['async () => a', '() => a'],
    ['() => ({ a })', '() => { a }'],
    ['let a = 1', 'const a = 1'],
    ['o[key]', 'o.key'],
    ['({ [key]: 1 })', '({ key: 1 })'],
    ["'1'", '1'],
    ['1n', '1'],
    ['null', 'undefined'],
    ['x++', '++x'],
    ['-x', '+x'],
    ['[a, , b]', '[a, b]'],
    ['f(...a)', 'f(a)'],
    ['`a${b}`', "'a' + b"],
    ['tag`\\n`', 'tag`\n`'],
    ['/a/g', '/a/i'],
    ['({ get a() { return 1; } })', '({ a() { return 1; } })'],
    ['(a) => a', '(b) => b'],
    ['if (a) b', 'if (a) b; else c'],
    ['new A()', 'A()'],
    ['class A { static b = 1 }', 'class A { b = 1 }'],
    ['function* f() {}', 'function f() {}'],
    ['for await (const a of b);', 'for (const a of b);'],
    ['delete a.b', 'void a.b'],
  ];
  for (const [a, b] of pairs) assert.equal(same(a, b), false, `${a}   and   ${b}`);
});

test('with anyLocals the names of inner things may differ, as long as each is used alike', () => {
  const alike: [string, string][] = [
    ['(a) => a + x', '(b) => b + x'],
    ['list.map((item, i) => { const n = item.n; return n + i; })', 'list.map((row, at) => { const count = row.n; return count + at; })'],
    ['({ a, b: c }) => a + c', '({ a: x, b: y }) => x + y'],
    ['function f(a) { return f(a); }', 'function g(b) { return g(b); }'],
  ];
  for (const [a, b] of alike) assert.equal(same(a, b, true), true, `${a}   and   ${b}`);
  const unlike: [string, string][] = [
    ['(a, b) => a - b', '(a, b) => b - a'],
    ['(a) => a + x', '(a) => a + y'],
    ['(a) => a + x', '(x) => x + x'],
    ['(a) => (b) => a', '(a) => (b) => b'],
    // the key of the object is what callers read, whatever the local is called
    ['({ a }) => a', '({ b }) => b'],
  ];
  for (const [a, b] of unlike) assert.equal(same(a, b, true), false, `${a}   and   ${b}`);
});

test('nodes of a view are compared the same way, down to the code in them', () => {
  const row = (item: string, body: string): ReturnType<typeof each> => each('items', item, null, [element('li', [value(body)])]);
  assert.equal(sameCode(row('a', "a['b']"), row('a', 'a.b')), true);
  assert.equal(sameCode(row('a', 'a.b'), row('c', 'c.b')), false);
  assert.equal(sameCode(row('a', 'a.b'), row('c', 'c.b'), { anyLocals: true }), true);
  assert.equal(sameCode(element('p', [text('a'), text('b')]), element('p', [text('b'), text('a')])), false);
  assert.equal(sameCode(element('p'), element('div')), false);
  assert.equal(sameCode(element('p', [], { attrs: [{ name: 'title', value: true, at: { file: 'x.tsx', line: 3, column: 9, endLine: 3, endColumn: 12 } }] }), element('p', [], { attrs: [{ name: 'title', value: true, at: { file: 'y.vue', line: 1, column: 0, endLine: 1, endColumn: 0 } }] })), true);
});

test('comparing does not change what is compared', () => {
  const node = expr('list.map((item) => item)');
  codeKey(node, { anyLocals: true });
  assert.equal(codeKey(node), codeKey(expr('list.map((item) => item)')));
});

test('nothing is the same as nothing, and not as something', () => {
  assert.equal(sameCode(null, undefined), true);
  assert.equal(sameCode(null, expr('a')), false);
});
