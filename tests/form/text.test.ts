import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as t from '@babel/types';
import { atOf, placeText, within } from '../../src/form/at.js';
import { markupValue } from '../../src/form/names.js';
import { codeText, componentText, stepText, viewText } from '../../src/form/text.js';
import type { FormComponent, FormNode, FormStep } from '../../src/form/types.js';
import { at, each, element, expr, program, statement, text, value } from './helpers.js';

test('text a page shows is always in quotes, so nothing trims it or reads it as code', () => {
  assert.equal(viewText(element('p', [text(' a  b ')])), '<p>\n  {" a  b "}\n</p>');
  assert.equal(viewText(text('{x} <b> "q" \n')), '{"{x} <b> \\"q\\" \\n"}');
  // a string that is code is not a text: the page shows both, but a proof tells them apart
  assert.notEqual(viewText(value("'a'")), viewText(text('a')));
});

test('an attribute is written plainly only when JSX reads the same value back', () => {
  const attr = (name: string, code: string | true): string => viewText(element('a', [], { attrs: [{ name, value: code === true ? true : expr(code), at }] }));
  assert.equal(attr('title', "'x y'"), '<a title="x y" />');
  assert.equal(attr('title', "'a & b'"), "<a title={'a & b'} />");
  assert.equal(attr('title', "'say \"hi\"'"), "<a title={'say \"hi\"'} />");
  assert.equal(attr('disabled', true), '<a disabled />');
  assert.equal(attr('disabled', 'true'), '<a disabled={true} />');
  assert.equal(attr('...', 'rest'), '<a {...rest} />');
  assert.equal(attr('@click.prevent', 'x'), '<a {...$attr("@click.prevent", x)} />');
});

test('a line break in a template stays the same characters however far the code is indented', () => {
  const deep = viewText(element('div', [element('p', [value('`a\n  b`')])]));
  assert.match(deep, /\{`a\\n {2}b`\}/);
  // a tag can read the raw text, so there the break has to stay a break and nothing may be added after it
  const tagged = viewText(element('div', [element('p', [value('css`a\nb`')])]));
  assert.match(tagged, /css`a\nb`/);
});

test('events say all they are, in the order of the attributes around them', () => {
  const click = { name: 'click', handler: expr('go'), capture: false, passive: false, first: [], at };
  const spread = { name: '...', value: expr('rest'), at };
  assert.equal(viewText(element('a', [], { attrs: [spread], events: [{ ...click, after: 0 }] })), '<a on:click={go} {...rest} />');
  assert.equal(viewText(element('a', [], { attrs: [spread], events: [{ ...click, after: 1 }] })), '<a {...rest} on:click={go} />');
  assert.equal(viewText(element('a', [], { events: [{ ...click, capture: true, first: ['stop', 'prevent'] }] })), '<a on:click={$event(go, { capture: true, first: ["stop","prevent"] })} />');
});

test('every kind of node has a text of its own, and one that differs in a single thing differs in its text', () => {
  const component = (more: object): FormNode => ({ kind: 'component', name: 'Card', picks: null, props: [], events: [], ref: null, slots: [], at, ...more });
  const nodes: FormNode[] = [
    element('p'),
    element('p', [], { motion: { props: [] } }),
    element('p', [], { ref: expr('box') }),
    element('p', [text('')]),
    component({}),
    component({ picks: expr('Card') }),
    component({ slots: [{ name: 'icon', args: [], children: [] }] }),
    component({ slots: [{ name: 'icon', args: [], called: true, children: [] }] }),
    component({ slots: [{ name: 'icon', args: ['a'], children: [] }] }),
    component({ motion: { props: [] } }),
    value('a'),
    { kind: 'when', branches: [{ test: expr('a'), children: [] }], at },
    { kind: 'when', branches: [{ test: expr('a'), children: [] }, { test: null, children: [] }], at },
    each('list', 'a', null, []),
    each('list', 'a', 'i', []),
    each('list', null, 'i', []),
    each('list', null, null, []),
    each('list', 'a', null, [], 'a'),
    { kind: 'slot', name: 'children', args: [], fallback: [], at },
    { kind: 'slot', name: 'children', args: [], called: true, fallback: [], at },
    { kind: 'slot', name: 'children', args: [expr('a')], fallback: [], at },
    { kind: 'slot', name: 'children', args: [], fallback: [text('a')], at },
    { kind: 'group', children: [], at },
    { kind: 'group', locals: [statement('const a = 1;') as t.VariableDeclaration], children: [], at },
    { kind: 'keyed', key: expr('a'), children: [], at },
    { kind: 'presence', attrs: [], children: [], at },
    { kind: 'portal', to: null, children: [], at },
    { kind: 'portal', to: expr('a'), children: [], at },
    { kind: 'html', value: expr('a'), at },
  ];
  const texts = nodes.map(viewText);
  assert.equal(new Set(texts).size, nodes.length, texts.join('\n'));
  // it is JSX, so any parser of JSX reads it
  for (const one of texts) assert.doesNotThrow(() => expr(one.startsWith('{') ? `<>${one}</>` : one), one);
});

test('every kind of step has a line of its own, with all that it says', () => {
  const fn = expr('() => {}') as t.ArrowFunctionExpression;
  const body = fn.body as t.BlockStatement;
  const steps: [FormStep, string][] = [
    [{ kind: 'cell', name: 'a', init: null, lazy: false, type: null, at }, 'cell a'],
    [{ kind: 'cell', name: 'a', init: expr('1'), lazy: true, type: null, at }, 'cell a lazy = 1'],
    [{ kind: 'reducer', name: 'a', dispatch: 'send', reduce: expr('f'), init: expr('1'), at }, 'reducer a, send = 1\n  by f'],
    [{ kind: 'derived', name: 'a', value: expr('b'), memo: false, type: null, at }, 'derived a = b'],
    [{ kind: 'derived', name: 'a', value: expr('b'), memo: true, type: null, deps: [expr('c')], given: expr('d'), at }, 'derived memo a = b  // deps [c]; given d'],
    [{ kind: 'derived', name: 'a', value: expr('b'), memo: true, type: null, deps: 'mount', at }, 'derived memo a = b  // deps mount'],
    [{ kind: 'element', name: 'a', type: null, at }, 'element a'],
    [{ kind: 'box', name: 'a', init: expr('0'), type: null, at }, 'box a = 0'],
    [{ kind: 'function', name: 'a', node: fn, at }, 'function a = () => {}'],
    [{ kind: 'effect', when: 'after-paint', deps: 'every', body, at }, 'effect after-paint every {}'],
    [{ kind: 'effect', when: 'before-paint', deps: [expr('a')], body, at }, 'effect before-paint [a] {}'],
    [{ kind: 'id', name: 'a', at }, 'id a'],
    [{ kind: 'context', name: 'a', context: 'Theme', at }, 'context a = Theme'],
    [{ kind: 'provide', context: 'Theme', value: expr('a'), at }, 'provide Theme = a'],
    [{ kind: 'hook', names: ['a'], pattern: expr('a') as t.Identifier, call: expr('useA()') as t.CallExpression, at }, 'hook a = useA()'],
    [{ kind: 'hook', names: [], pattern: null, call: expr('useA()') as t.CallExpression, at }, 'hook useA()'],
    [{ kind: 'expose', members: expr('({ a })') as t.ObjectExpression, at }, 'expose {\n  a\n}'],
    [{ kind: 'run', statements: [statement('a();')], at }, 'run {\n  a();\n}'],
  ];
  for (const [step, line] of steps) assert.equal(stepText(step), line);
});

test('markup inside code is printed where it stands', () => {
  const call = expr('f(x)') as t.CallExpression;
  call.arguments = [markupValue([element('b'), text('a')])];
  assert.equal(codeText(call), 'f($markup(<>\n  <b />\n  {"a"}\n</>))');
});

test('a component is printed with everything callers can see of it', () => {
  const c: FormComponent = {
    name: 'Card', exported: true, isDefault: true, exportedAs: 'Panel', props: [{ name: 'size', type: null, optional: true, fallback: expr('2'), markup: false, at }, { name: 'row', type: null, optional: false, fallback: null, markup: true, args: ['item'], at }],
    rest: 'rest', attributesOf: 'div', typeParams: null, forwards: 'box', steps: [], names: new Map([['size', 'prop']]), view: element('p'), at,
  };
  assert.equal(componentText(c), 'component Card (exported, default, as Panel)\n  prop size? = 2\n  prop row (markup of item)\n  rest rest, attributes of div\n  forwards box\n  names size:prop\n  view\n    <p />');
});

test('the place of a node is where it is written, and of a made one where its parts are', () => {
  const [, second] = program('a;\n  b.c;').body;
  assert.deepEqual(atOf(second!, 'x.tsx'), { file: 'x.tsx', line: 2, column: 2, endLine: 2, endColumn: 6 });
  assert.equal(placeText(atOf(second!, 'x.tsx')), 'x.tsx:2:3');
  const made = { ...expr('  a + b'), loc: null };
  assert.deepEqual(atOf(made, 'x.tsx'), { file: 'x.tsx', line: 1, column: 2, endLine: 1, endColumn: 7 });
});

test('within compares places by line first and then by column', () => {
  const place = (line: number, column: number, endLine: number, endColumn: number, file = 'x.tsx') => ({ file, line, column, endLine, endColumn });
  assert.equal(within(place(2, 0, 2, 5), place(1, 9, 3, 1)), true);
  assert.equal(within(place(1, 4, 1, 5), place(1, 4, 1, 5)), true);
  assert.equal(within(place(1, 3, 1, 5), place(1, 4, 1, 5)), false);
  assert.equal(within(place(1, 4, 2, 0), place(1, 4, 1, 9)), false);
  assert.equal(within(place(1, 4, 1, 5, 'y.tsx'), place(1, 0, 9, 0)), false);
});

test('a parameter or pattern that stands alone is printed with its type, so two hooks that differ in it read differently', () => {
  const fn = expr('(a: string, b?: number, { c }: { c: Set<string> } = make(), ...rest: string[]) => a') as t.ArrowFunctionExpression;
  assert.deepEqual(fn.params.map((p) => codeText(p).replace(/\s+/g, ' ')), ['a: string', 'b?: number', '{ c }: { c: Set<string>; } = make()', '...rest: string[]']);
});
