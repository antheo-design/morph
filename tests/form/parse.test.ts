import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { codeDifference, formDifference } from '../../src/form/equal.js';
import { TextParser } from '../../src/form/parse.js';
import { writtenCode, writtenView } from '../../src/form/text.js';
import type { FormNode, FormUnit } from '../../src/form/types.js';
import { MorphError } from '../../src/utils/errors.js';
import { readUnit } from '../readers/react-helpers.js';
import { at, each, element, expr, program, statement, text, value } from './helpers.js';

const tsx = new TextParser('card.tsx');

const EXPRESSIONS = [
  'size > 3 ? "a" : `b${size}`',
  "'a \"quoted\" text'",
  '`one\n  two \\` ${x} \\n`',
  '(a, b)',
  '(a?.b).c',
  'a?.b.c',
  '-(-x)',
  'async () => (await load())!.items as unknown as Item[]',
  '0x1F + 1_000 + 1e21 + .5',
  '/[a-z]\\/"/gi',
  'function* named<T>(this: Window, { a = 1, ...rest }: Props<T>, [b, , c]: number[] = []): Generator<T> { yield* rest; }',
  'async <T,>(x: T) => { for await (const y of x) if (y) continue; else break; }',
  'new (make())()',
  'new Map<string, number>([["a", 1]])',
  '{ ...a, [b]: 1, "c-d": 2, get e() { return 1; }, async *f() {}, g }',
  'class extends Base<T> { static #count = 0; declare x?: number; static { this.#count++; } }',
  'typeof import("./size") satisfies unknown',
  "import('./designs/' + name)",
  '`${"$markup_0_"}`',
];
const TYPES = ['string', '{ a?: number; readonly b: "x" | null; (x: number): void; [key: string]: unknown }', 'keyof typeof sizes', "import('./types').Size<number>[]", '(x: number, ...rest: string[]) => x is 3', 'T extends (infer U)[] ? U : never', '[first: string, second?: number]', '`${number}px`'];
const STATEMENTS = [
  'export const a = 1, b: number = 2;',
  'export default function Card() {}',
  'const Card = 1;\n',
  "export { size as 'the size' } from './size';",
  "export * as all from './all';",
  'export type { Size } from "./size";',
  'declare global { interface Window { morph: number } }',
  'enum Color { Red = 1, Green }',
  'label: for (const [k, v] of Object.entries(x)) { switch (k) { case "a": break label; default: throw new Error(); } }',
  "try { a(); } catch { b(); } finally { c(); }",
  'export interface A<T = string> extends B, C<T> { a: T }',
  'export = 1;',
];
const NODES: FormNode[] = [
  text('  a "b" {c} <d> & \n é'),
  value('x'),
  value('"shown as a value"'),
  value('null'),
  element('div', [text('a'), value('b'), element('br')], {
    attrs: [
      { name: 'class', value: expr("cn('a', b)"), at },
      { name: 'disabled', value: true, at },
      { name: '...', value: expr('rest'), at },
      { name: 'title', value: expr('"a \\"b\\" {c}"'), at },
      { name: ':odd.name', value: expr('1'), at },
      { name: '@odd', value: true, at },
      { name: 'on:thing', value: expr('2'), at },
      { name: 'ref', value: expr('"a"'), at },
      { name: 'xlink:href', value: expr('"#a"'), at },
      { name: 'data-x-1', value: expr('""'), at },
    ],
    ref: expr('box'),
    events: [
      { name: 'my-event.now', handler: expr('go'), capture: false, passive: true, first: [], after: 0, at },
      { name: 'wheel', handler: expr('zoom'), capture: true, passive: true, first: ['stop', 'prevent', 'self', 'once'], after: 3, at },
      { name: 'click', handler: expr('() => go(1)'), capture: false, passive: false, first: [], after: 10, at },
    ],
    motion: { props: [{ name: 'data-odd', value: expr('1'), after: 2, at }, { name: 'animate', value: expr('{ x: 1 }'), after: 10, at }] },
  }),
  element('my-element'),
  element('svg:rect'),
  element('Odd.tag'),
  { kind: 'component', name: 'Dialog.Root', picks: null, props: [{ name: 'open', value: true, at }], events: [], ref: null, slots: [], at },
  { kind: 'component', name: 'lower', picks: null, props: [], events: [], ref: expr('r'), motion: { props: [] }, slots: [], at },
  {
    kind: 'component',
    name: 'Tag',
    picks: expr('big ? H1 : H2'),
    props: [{ name: '...', value: expr('rest'), at }],
    events: [{ name: 'onChange', handler: expr('set'), capture: false, passive: false, first: [], after: 1, at }],
    ref: null,
    slots: [
      { name: 'icon', args: ['size', 'row'], after: 1, children: [element('i')] },
      { name: 'footer', args: [], called: true, after: 0, children: [] },
      { name: 'children', args: [], children: [text('Hi')] },
    ],
    at,
  },
  { kind: 'when', branches: [{ test: expr('a'), children: [text('1')] }, { test: expr('b && c'), children: [] }, { test: null, children: [text('2')] }], at },
  each('items', '{ id, name: label = "x" }', 'i', [value('label')], 'id'),
  each('3', null, null, [element('hr')]),
  { ...each('items', 'item', null, [value('size')]), locals: program('const size = item.a * 2; const { b } = item;').body as t.VariableDeclaration[] },
  { kind: 'slot', name: 'children', args: [], fallback: [text('nothing')], at },
  { kind: 'slot', name: 'renderRow', args: [expr('row'), expr('i + 1')], fallback: [], at },
  { kind: 'slot', name: 'footer', args: [], called: true, fallback: [], at },
  { kind: 'group', children: [text('a'), text('b')], at },
  { kind: 'group', locals: program('const a = 1;').body as t.VariableDeclaration[], children: [value('a')], at },
  { kind: 'keyed', key: expr('step'), children: [element('p')], at },
  { kind: 'presence', attrs: [{ name: 'mode', value: expr('"wait"'), at }], children: [element('p')], at },
  { kind: 'portal', to: expr('document.body'), children: [element('p')], at },
  { kind: 'portal', to: null, children: [], at },
  { kind: 'html', value: expr('markup'), at },
];

test('code comes back from its text as the same nodes', () => {
  for (const code of EXPRESSIONS) assert.equal(codeDifference(expr(code), tsx.expression(writtenCode(expr(code)))), null, code);
  for (const code of STATEMENTS) assert.equal(codeDifference(statement(code), tsx.statement(writtenCode(statement(code)))), null, code);
  for (const code of TYPES) {
    const type = (): t.TSType => (statement(`type T = ${code};`) as t.TSTypeAliasDeclaration).typeAnnotation;
    assert.equal(codeDifference(type(), tsx.type(writtenCode(type()))), null, code);
  }
  for (const code of ['<T>', '<const T extends string = "a", U = T[]>']) {
    const list = (): t.Node => (statement(`function f${code}() {}`) as t.FunctionDeclaration).typeParameters!;
    assert.equal(codeDifference(list(), tsx.typeParameters(writtenCode(list()))), null, code);
  }
  for (const code of ['a', 'a?: number', '{ a = 1, ...rest }: Props', '[a, , b]: number[] = []', '...rest: string[]']) {
    const parameter = (): t.Node => (statement(`function f(${code}) {}`) as t.FunctionDeclaration).params[0]!;
    assert.equal(codeDifference(parameter(), tsx.pattern(writtenCode(parameter()))), null, code);
  }
});

test('a view comes back from its text as the same nodes', () => {
  for (const node of NODES) {
    const back = tsx.view(writtenView(node));
    assert.equal(formDifference({ view: node } as unknown as FormUnit, { view: back } as unknown as FormUnit), null, writtenView(node));
  }
});

test('markup that code holds comes back, one level inside another', () => {
  const unit = readUnit("export const Card = ({ on }: { on: boolean }) => { const label = on ? <b>{[1].map((n) => <i key={n}>{n}</i>)}</b> : null; const icon = { a: <><u /><s /></> }; return <p title={String(label)}>{label}{icon.a}</p>; };");
  const [card] = unit.components;
  for (const step of card!.steps) {
    if (step.kind !== 'derived') continue;
    const written = writtenCode(step.value);
    assert.match(written, /\$markup\(/);
    assert.equal(codeDifference(step.value, tsx.expression(written)), null, written);
  }
});

test('the comments and empty lines of a statement are kept', () => {
  const code = 'function go() {\n  // first\n  a();\n\n  /* then */\n  b();\n}';
  assert.equal(writtenCode(statement(code)), code);
  assert.equal(writtenCode(tsx.statement(code)), code);
});

test('plain TypeScript keeps a cast that JSX has no room for', () => {
  const ts = new TextParser('cast.ts');
  assert.equal(ts.expression('<number>x').type, 'TSTypeAssertion');
  assert.throws(() => tsx.expression('<number>x'), MorphError);
});

test('text that no form was printed as is refused', () => {
  const refused = (read: () => unknown, message: RegExp): void => assert.throws(read, (error) => error instanceof MorphError && error.code === 'form-text' && message.test(error.message));
  refused(() => tsx.expression('a b'), /./);
  refused(() => tsx.expression('<b />'), /stands in a \$markup/);
  refused(() => tsx.expression('$markup(1)'), /one piece of markup/);
  refused(() => tsx.statement('a(); b();'), /not one statement/);
  refused(() => tsx.statement(''), /not one statement/);
  refused(() => tsx.statement('"use strict"'), /not one statement/);
  refused(() => tsx.type('string; type U = number'), /more than one piece/);
  refused(() => tsx.type('string; steal()'), /more than one piece/);
  refused(() => tsx.pattern('a, b'), /not one parameter/);
  refused(() => tsx.pattern('a) => { steal() }; ((b'), /does not parse/);
  refused(() => tsx.typeParameters('() {} function g<T>'), /more than one piece/);
  refused(() => tsx.view('<b>plain</b>'), /stands in quotes/);
  refused(() => tsx.view('<$unknown />'), /\$unknown/);
  refused(() => tsx.view('<a /><b />'), /not one node/);
  refused(() => tsx.view('{"a"}{"b"}'), /not one node/);
  refused(() => tsx.view('<$when><b /></$when>'), /holds \$case and \$else/);
  refused(() => tsx.view('<$case test={a} />'), /no <\$case> here/);
  refused(() => tsx.view('<$when><$case test={a} else={b} /></$when>'), /A <\$case> has test/);
  refused(() => tsx.view('<$keyed key={a} key={b} />'), /each once/);
  refused(() => tsx.view('<$slot {...steal} name="a" />'), /A <\$slot> has name/);
  refused(() => tsx.view('<$html value={a}><b /></$html>'), /nothing in it/);
  refused(() => tsx.view('<$html />'), /needs value/);
  refused(() => tsx.view('<$slot name={a} />'), /name in quotes/);
  refused(() => tsx.view('</><b /><>'), /./);
});

test('code nested deeper than any person writes is refused before it can use up the stack', () => {
  const deep = (open: string, close: string, n: number): string => open.repeat(n) + '1' + close.repeat(n);
  for (const n of [500, 200_000]) {
    assert.throws(() => tsx.expression(deep('[', ']', n)), MorphError);
    assert.throws(() => tsx.view(deep('<b>', '</b>', n).replace('1', '{1}')), MorphError);
  }
  assert.ok(tsx.expression(deep('[', ']', 60)));
});
