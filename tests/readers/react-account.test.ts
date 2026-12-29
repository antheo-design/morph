import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import * as t from '@babel/types';
import { parse } from '@babel/parser';
import generateModule from '@babel/generator';
import { childrenOf, isTypeOnly } from '../../src/form/scope.js';
import { unitText } from '../../src/form/text.js';
import type { FormUnit } from '../../src/form/types.js';
import { Account } from '../../src/readers/react/account.js';
import { leaves } from '../../src/readers/react/body-view.js';
import { readUnit } from './react-helpers.js';

const parsed = (code: string): t.File => parse(code, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
const empty = (): FormUnit => readUnit('');

test('the account lists what the form does not hold, by place and not by look', () => {
  const ast = parsed('show(first, second, first);');
  const call = (ast.program.body[0] as t.ExpressionStatement).expression as t.CallExpression;
  const account = new Account(ast);
  account.took(ast.program.body[0], call);
  // the form got the call without its last argument, which looks just like the first one
  account.holds({ ...empty(), module: [t.expressionStatement({ ...call, arguments: call.arguments.slice(0, 2) })] });
  const missing = account.missing(() => false);
  assert.deepEqual(missing.map((n) => [n.type, n.loc?.start.column]), [['Identifier', 20]]);
});

test('saying that a node was taken says nothing about what is in it', () => {
  const ast = parsed('const a = { b: hidden };');
  const account = new Account(ast);
  account.took(ast.program.body[0]);
  account.holds(empty());
  assert.deepEqual(account.missing(() => false).map((n) => n.type), ['VariableDeclarator']);
});

const component = (body: string, before = ''): string => `import { useState } from 'react';\n${before}\nexport function A({ a, list }: { a: string; list: string[] }) {\n${body}\n}`;

/** Code this reader has no form for, and what it says. None of it is anything a React file may not hold. */
const UNKNOWN: [string, string, string[]][] = [
  ['children spread into an element', component('return <p>{...list}</p>;'), ['react-spread-child']],
  ['a return inside a try', component('try { return <p>{a}</p>; } catch { return null; }'), ['react-return-inside']],
  ['a return inside a loop', component('for (const x of list) { if (x) return <p>{x}</p>; } return null;'), ['react-return-inside']],
  ['a class made on every render', component('class Row { x = a; } return <p>{new Row().x}</p>;'), ['react-declaration-inside']],
  ['a variable a function sets later', component('let last = a; const keep = () => { last = "x"; }; return <p onClick={keep}>{last}</p>;'), ['react-variable']],
  ['a component that runs on the server', 'export async function A() { const a = await load(); return <p>{a}</p>; } async function load(): Promise<string> { return ""; }', ['react-async-component']],
];
for (const [what, code, codes] of UNKNOWN) {
  test(`${what} is reported where it stands`, () => {
    const unit = readUnit(code);
    assert.deepEqual([...new Set(unit.unread.map((u) => u.code))], codes, unit.unread.map((u) => `${u.at.line}:${u.at.column} ${u.message}`).join('\n'));
    for (const u of unit.unread) assert.ok(u.at.line >= 1 && u.at.file === 'card.tsx' && u.message.length > 20);
  });
}

/* ---- nothing is dropped in silence: a mark put anywhere in a real component comes back in the form, or is reported ---- */

const MARK = 'mark_placed_here';
const FILES = readdirSync('benchmark/components').filter((f) => f.endsWith('.tsx'));

/** Every place in a file where a statement, an attribute, a child or a member can be added, as a function that adds it. */
function placesIn(ast: t.File): { what: string; add: () => void }[] {
  const out: { what: string; add: () => void }[] = [];
  const statements = (list: t.Statement[]): void => {
    list.forEach((s, i) => {
      // code below a return never runs, so the reader is right to leave it out
      if (list.slice(0, i).some((x) => leaves([x]))) return;
      out.push({ what: `a statement before the ${s.type} in line ${s.loc?.start.line}`, add: () => void list.splice(i, 0, t.expressionStatement(t.callExpression(t.identifier(MARK), []))) });
    });
  };
  const visit = (n: t.Node): void => {
    if (isTypeOnly(n)) return;
    if (t.isProgram(n) || t.isBlockStatement(n)) statements(n.body);
    if (t.isSwitchCase(n)) statements(n.consequent);
    if (t.isJSXOpeningElement(n)) out.push({ what: `an attribute of the tag in line ${n.loc?.start.line}`, add: () => void n.attributes.push(t.jsxAttribute(t.jsxIdentifier('data-more'), t.stringLiteral(MARK))) });
    if (t.isJSXElement(n) && n.closingElement) out.push({ what: `a child of the element in line ${n.loc?.start.line}`, add: () => void n.children.push(t.jsxExpressionContainer(t.identifier(MARK))) });
    if (t.isObjectExpression(n)) out.push({ what: `a member of the object in line ${n.loc?.start.line}`, add: () => void n.properties.unshift(t.objectProperty(t.identifier('more'), t.identifier(MARK))) });
    if (t.isArrayExpression(n)) out.push({ what: `an item of the list in line ${n.loc?.start.line}`, add: () => void n.elements.push(t.identifier(MARK)) });
    if (t.isCallExpression(n)) out.push({ what: `an argument of the call in line ${n.loc?.start.line}`, add: () => void n.arguments.push(t.identifier(MARK)) });
    childrenOf(n).forEach(visit);
  };
  visit(ast.program);
  return out;
}

const lost = (unit: FormUnit): boolean => unit.unread.length === 0 && !unitText(unit).includes(MARK);

test('a mark put in any place of a real component is in the form or reported', () => {
  let tried = 0;
  const silent: string[] = [];
  for (const [f, file] of FILES.entries()) {
    const code = readFileSync(path.join('benchmark/components', file), 'utf8');
    const count = placesIn(parsed(code)).length;
    // every third place, from another start in each file: all kinds and depths over the 41 files
    for (let i = f % 3; i < count; i += 3) {
      const ast = parsed(code);
      const place = placesIn(ast)[i]!;
      place.add();
      const unit = readUnit(generateModule.default(ast).code, { file });
      tried++;
      if (lost(unit)) silent.push(`${file}: ${place.what}`);
    }
  }
  assert.deepEqual(silent, []);
  assert.ok(tried > 500, `only ${tried} places were tried`);
});

test('the search for the mark finds a reader that loses it', () => {
  const unit = readUnit(component(`${MARK}(); return <p>{a}</p>;`));
  assert.equal(lost(unit), false);
  unit.components[0]!.steps = [];
  assert.equal(lost(unit), true);
});
