import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { makeProject } from '../../src/analyzer/deps.js';
import { parseSource } from '../../src/analyzer/parse.js';
import { ASKED, Recorder, SavedProject } from '../../src/morph-file/answers.js';
import { CodeNames } from '../../src/morph-file/code-names.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import * as t from '@babel/types';
import { codeText } from '../../src/form/text.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

test('there is an answer for every question the compiler can ask about types', () => {
  const source = ts.createSourceFile('oracle.ts', readFileSync(join(PACKAGE_ROOT, 'src/ir/oracle.ts'), 'utf8'), ts.ScriptTarget.ES2022, true);
  const asked: string[] = [];
  ts.forEachChild(source, (n) => {
    if (!ts.isClassDeclaration(n) || n.name?.text !== 'TypeOracle') return;
    for (const m of n.members) if (ts.isMethodDeclaration(m) && !m.modifiers?.some((x) => x.kind === ts.SyntaxKind.PrivateKeyword)) asked.push(m.name.getText(source));
  });
  assert.ok(asked.length > 8, 'the methods were found');
  // (`standsFor` tells the oracle where a prop is read; it asks nothing)
  assert.deepEqual([...ASKED].sort(), asked.filter((name) => name !== 'standsFor').sort(), 'a new method of TypeOracle needs its entry in src/morph-file/answers.ts');
});

const CODE = `import type { MouseEvent } from 'react';
interface Item { id: string; 'data-x'?: number }
export function Card({ items, size = 2, tag: Tag = 'b', go }: { items: Item[]; size?: 1 | 2; tag?: 'b' | 'i'; go: (e: MouseEvent) => void }) {
  const half = size / 2;
  return <p onClick={(e) => go(e)} title={String(half)}>{items.map((item) => <Tag key={item.id}>{item.id}</Tag>)}{half}{size}</p>;
}
`;

test('what TypeScript said is given back without TypeScript, for every kind of question', () => {
  const project = tempProject({ 'card.tsx': CODE });
  const file = project.file('card.tsx');
  const texts = { codes: new Map([[file, CODE]]), pathOf: () => 'card.tsx' };
  const pieces: t.Node[] = [];
  t.traverseFast(parseSource(CODE, file).program, (n) => void pieces.push(n));
  const expressions = pieces.filter((n) => t.isExpression(n) && !t.isJSX(n));
  // where a type is from counts too: the Svelte writer drops the ones that nobody wrote, and knows them by that
  const print = (v: unknown): unknown => (v instanceof Map ? [...v].map(([k, x]) => [k, print(x)]) : v instanceof Set ? [...v] : v && typeof v === 'object' && 'type' in v && typeof v.type === 'string' ? `${codeText(v as t.Node)} from ${(v as t.Node).loc?.filename}` : v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => [k, print(x)]) : v);
  const everything = (oracle: TypeOracle): unknown[] => [
    ...['items', 'size', 'half', 'Tag', 'go', 'nobody'].flatMap((name) => [print(oracle.typeOf(file, 'Card', name)), oracle.tagKind(file, 'Card', name), oracle.mayHoldObject(file, 'Card', name)]),
    ...expressions.flatMap((n) => [oracle.numberKind(file, n.loc), oracle.elementKind(file, n.loc), oracle.functionKind(file, n.loc), oracle.propertiesOf(file, n.loc), oracle.mayHoldProperty(file, n.loc, 'id'), oracle.membersOfType(file, n.loc), oracle.typeOfExpression(file, n.loc), oracle.literalValues(file, n.loc)].map(print)),
    ...pieces.filter((n) => t.isIdentifier(n)).flatMap((n) => [print(oracle.typeAt(file, n.start!)), print(oracle.typeAtLocation(file, n.loc!.start.line, n.loc!.start.column))]),
  ];
  try {
    const recorder = new Recorder(makeProject(file), texts);
    const said = everything(recorder.types('vue', [file]));
    assert.deepEqual(said, everything(new TypeOracle(makeProject(file), [file], texts.codes)), 'recording changes no answer');
    assert.ok(new Set(said.map((s) => JSON.stringify(s))).size > 20, 'the questions have answers that differ');
    assert.ok(said.includes('number from oracle.ts'));
    project.remove();
    const saved = new SavedProject(makeProject(file), texts, recorder.saved());
    assert.deepEqual(everything(saved.types('vue', [file])), said);
    assert.deepEqual(saved.unanswered, []);
    // a question nobody recorded gets the answer of not knowing, and is named
    assert.equal(saved.types('vue', [file]).mayHoldProperty(file, expressions[0]!.loc, 'other'), null);
    assert.equal(saved.unanswered.length, 1);
    assert.match(saved.unanswered[0]!, /^may hold other of/);
  } finally {
    project.remove();
  }
});

test('two targets that are told different things each get their own', () => {
  const project = tempProject({ 'card.tsx': CODE });
  const file = project.file('card.tsx');
  try {
    const texts = { codes: new Map([[file, CODE]]), pathOf: () => 'card.tsx' };
    const recorder = new Recorder(makeProject(file), texts);
    recorder.types('vue', [file]).typeOf(file, 'Card', 'half');
    const saved = recorder.saved();
    const [one] = saved.types.get('card.tsx')!;
    assert.deepEqual(one, { in: 'Card', of: 'half', nth: 1, ask: 'binding type', is: 'number' });
    saved.types.set('card.tsx', [{ ...one!, is: 'string', for: ['svelte'] }, { ...one!, for: ['vue', 'angular'] }]);
    const back = new SavedProject(makeProject(file), texts, saved);
    assert.equal(back.types('svelte', [file]).typeOf(file, 'Card', 'half')?.type, 'TSStringKeyword');
    assert.equal(back.types('angular', [file]).typeOf(file, 'Card', 'half')?.type, 'TSNumberKeyword');
    assert.equal(back.types('react-native', [file]).typeOf(file, 'Card', 'half'), null);
    assert.equal(back.unanswered.length, 1);
  } finally {
    project.remove();
  }
});

test('a piece of code keeps its name when the code is laid out otherwise, and only then', () => {
  const nameOf = (code: string, piece: string, nth = 0): unknown => {
    let at = -1;
    for (let i = 0; i <= nth; i++) at = code.indexOf(piece, at + 1);
    const names = new CodeNames('card.tsx', code);
    const place = (offset: number): { line: number; column: number; index: number } => ({ line: code.slice(0, offset).split('\n').length, column: offset - (code.lastIndexOf('\n', offset - 1) + 1), index: offset });
    return names.at({ start: place(at), end: place(at + piece.length), filename: '', identifierName: undefined });
  };
  const flat = 'const a = 1;\nfunction Card() { return go({ size: a, on }, [a, on]) + size; }';
  const tall = 'const a = 1;\n\n\nfunction Card() {\n  return (\n    go(\n      {\n        size: a,\n        on,\n      },\n      [a, on],\n    ) + size\n  );\n}';
  assert.deepEqual(nameOf(flat, 'go({ size: a, on }, [a, on])'), { in: 'Card', of: 'go({size: a, on}, [a, on])', nth: 1 });
  assert.deepEqual(nameOf(tall, tall.slice(tall.indexOf('go('), tall.indexOf(' + size'))), nameOf(flat, 'go({ size: a, on }, [a, on])'));
  assert.deepEqual(nameOf(flat, '[a, on]'), nameOf(tall, '[a, on]'));
  // the same words elsewhere are another piece
  assert.notDeepEqual(nameOf(flat, 'a, on]'), nameOf(flat, '[a, on]'));
  assert.deepEqual([nameOf(flat, 'size', 0), nameOf(flat, 'size', 1)].map((n) => (n as { nth: number }).nth), [1, 2]);
  assert.match((nameOf(flat, 'Card() {') as { of: string }).of, /^@/, 'no piece of the code is there');
});
