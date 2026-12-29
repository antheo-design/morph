import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ElementNode, TemplateChildNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { childrenOf, isTypeOnly } from '../../../src/form/scope.js';
import { unitText } from '../../../src/form/text.js';
import type { FormUnit } from '../../../src/form/types.js';
import { readVue } from '../../../src/readers/vue/index.js';
import { parseStatements } from '../../../src/form/live/script.js';
import { parseVueFile } from '../../../src/readers/vue/parse.js';
import { readVueWith } from '../../../src/readers/vue/read.js';
import { Report } from '../../../src/readers/vue/report.js';
import { Files } from '../../../src/readers/vue/files.js';
import { mistakesIn } from '../../../src/form/live/sound.js';
import { samples } from './samples.js';

const NOWHERE = { file: 'a.ts', line: 1, column: 0, endLine: 1, endColumn: 0 };
const empty = (): FormUnit => readVue({ file: 'a.ts', code: '', files: new Map() });
const listed = (code: string): { report: Report; statements: t.Statement[] } => {
  const report = new Report('a.ts');
  return { report, statements: parseStatements(code, 'ts', { offset: 0, line: 1, column: 1 }, report, NOWHERE) };
};

test('the account lists what the form does not hold, by place and not by look', () => {
  const { report, statements } = listed('show(first, second, first);');
  const call = (statements[0] as t.ExpressionStatement).expression as t.CallExpression;
  report.took(statements[0], call);
  // the form got the call without its last argument, which looks just like the first one
  report.close({ ...empty(), module: [t.expressionStatement({ ...call, arguments: call.arguments.slice(0, 2) })] });
  assert.deepEqual(report.unread.map((u) => [u.code, u.at.column, u.at.endColumn]), [['vue-not-read', 20, 25]]);
});

test('saying that a node was taken says nothing about what is in it', () => {
  const { report, statements } = listed('const a = { b: hidden };');
  report.took(statements[0]);
  report.close(empty());
  assert.deepEqual(report.unread.map((u) => [u.code, u.at.column]), [['vue-not-read', 6]]);
});

test('an element that was read and then forgotten is noticed', () => {
  const code = '<template><div><p>one</p><p>two</p></div></template>';
  const { unit } = readVueWith({ file: 'A.vue', code, files: new Map() });
  const { view } = unit.components[0]!;
  assert.deepEqual(unit.unread, []);
  assert.ok(view.kind === 'element');
  const second = view.children.pop()!;
  const report = new Report('A.vue');
  const visit = (nodes: TemplateChildNode[]): void => {
    for (const n of nodes) {
      report.listMarkup(n);
      if (n.type === 1) visit((n as ElementNode).children);
    }
  };
  visit(parseVueFile(code, report).descriptor.template!.ast!.children);
  report.close(unit);
  assert.deepEqual(report.unread.map((u) => [u.message.includes('<p>'), u.at.column]), [[true, second.at.column]]);
});

/* ---- nothing is dropped in silence: a mark put anywhere in a sample comes back in the form, or is reported ---- */

const MARK = 'markPlacedHere';

interface Place {
  what: string;
  at: number;
  text: string;
}

/** Every place of a file where a statement, an argument, a member, an attribute, a listener or a child can be added. */
function placesIn(file: string, code: string): Place[] {
  const report = new Report(file);
  const parsed = file.endsWith('.vue') ? parseVueFile(code, report) : { script: parseStatements(code, 'ts', { offset: 0, line: 1, column: 1 }, report, NOWHERE), setup: null, descriptor: null };
  const out: Place[] = [];
  const add = (what: string, at: number | null | undefined, text: string): void => void (typeof at === 'number' && out.push({ what, at, text }));
  const line = (n: t.Node): string => `in line ${n.loc?.start.line}`;
  const statements = (list: t.Statement[], inside: boolean): void => {
    for (const [i, s] of list.entries()) {
      // what stands below a return never runs, and imports may come in any order
      if (list.slice(0, i).some((x) => t.isReturnStatement(x) || t.isThrowStatement(x))) return;
      if (inside || !t.isImportDeclaration(s)) add(`a statement before the ${s.type} ${line(s)}`, s.loc?.start.index, `${MARK}();\n`);
    }
  };
  const visit = (n: t.Node): void => {
    if (isTypeOnly(n)) return;
    if (t.isBlockStatement(n)) statements(n.body, true);
    if (t.isObjectExpression(n)) add(`a member of the object ${line(n)}`, n.loc && n.loc.start.index + 1, `${MARK}: ${MARK}()${n.properties.length ? ',' : ''} `);
    if (t.isArrayExpression(n)) add(`an item of the list ${line(n)}`, n.loc && n.loc.start.index + 1, `${MARK}()${n.elements.length ? ',' : ''} `);
    if (t.isCallExpression(n)) add(`an argument of the call ${line(n)}`, n.loc && n.loc.end.index - 1, `${n.arguments.length ? ', ' : ''}${MARK}()`);
    childrenOf(n).forEach(visit);
  };
  for (const part of [parsed.script, parsed.setup ?? []]) {
    statements(part, false);
    part.forEach(visit);
  }
  const markup = (nodes: TemplateChildNode[]): void => {
    for (const n of nodes) {
      if (n.type !== 1) continue;
      const el = n as ElementNode;
      const after = el.loc.start.offset + 1 + el.tag.length;
      const where = `<${el.tag}> in line ${el.loc.start.line}`;
      if (el.tag !== 'template') {
        add(`an attribute of ${where}`, after, ` data-more="${MARK}"`);
        add(`a bound attribute of ${where}`, after, ` :data-more="${MARK}"`);
        add(`a listener of ${where}`, after, ` @pointerenter="${MARK}()"`);
      }
      const [first] = el.children;
      if (first && !/^(?:textarea|title|script|style)$/.test(el.tag)) add(`a child of ${where}`, first.loc.start.offset, `<u>${MARK}</u>`);
      markup(el.children);
    }
  };
  markup(parsed.descriptor?.template?.ast?.children ?? []);
  return out;
}

const SOURCES = samples().flatMap((s) => Object.keys(s.files).filter((f) => /\.(vue|ts)$/.test(f)).map((file) => ({ id: `${s.id}/${file}`, file, files: s.files })));

/** Places where nothing is lost with a mark: what stands there does nothing in Vue either. */
const NEVER_RUNS = new Set([
  // a composable is always called in a scope, so `if (getCurrentScope()) { …; return true }` leaves nothing below it
  'lib-vueuse/core.ts: a statement before the ReturnStatement in line 11',
]);

test('a form that lost a declaration, or reads a name of its own making, is said to be a mistake', () => {
  const code = '<script setup>\nimport { ref } from "vue"\nconst size = ref(document.title.length)\n</script>\n<template><p>{{ size }}</p></template>';
  const input = { file: 'Main.vue', code, files: new Map([['Main.vue', code]]) };
  const files = new Files(input.files);
  const unit = (): FormUnit => structuredClone(readVue(input));
  assert.deepEqual(mistakesIn(unit(), input, files), []);

  const withoutCell = unit();
  withoutCell.components[0]!.steps = [];
  withoutCell.components[0]!.names.delete('size');
  assert.deepEqual(mistakesIn(withoutCell, input, files), ['The form reads size, which nothing in it declares.']);

  const madeUp = unit();
  const [cell] = madeUp.components[0]!.steps;
  assert.ok(cell?.kind === 'cell');
  cell.init = t.identifier('size1');
  assert.deepEqual(mistakesIn(madeUp, input, files), ['The form reads size1, which nothing in it declares.']);

  const named = unit();
  named.components[0]!.names.set('left', 'cell');
  assert.deepEqual(mistakesIn(named, input, files), ['Main: left is in names, but nothing declares it.']);
});

test('a mark put anywhere in a sample comes back in its form, or is reported', () => {
  let placed = 0;
  const lost: string[] = [];
  for (const { id, file, files } of SOURCES) {
    const code = files[file]!;
    const before = readVue({ file, code, files: new Map(Object.entries(files)) });
    assert.deepEqual(before.unread, [], id);
    // every third place, begun elsewhere in each file: all kinds of places in all files, in a few seconds
    for (const [i, p] of placesIn(file, code).entries()) {
      if (i % 3 !== id.length % 3) continue;
      placed++;
      const marked = code.slice(0, p.at) + p.text + code.slice(p.at);
      const unit = readVue({ file, code: marked, files: new Map(Object.entries({ ...files, [file]: marked })) });
      // an event is a prop named after it (`onMarkPlacedHere`)
      const holds = (u: FormUnit): boolean => unitText(u).toLowerCase().includes(MARK.toLowerCase());
      if (unit.unread.length || holds(unit)) continue;
      // what a context is without a provider stands with the context, in the file that declares it
      const others = new Map(Object.entries({ ...files, [file]: marked }));
      if (![...others].some(([f, c]) => f !== file && /\.(vue|ts)$/.test(f) && holds(readVue({ file: f, code: c, files: others })))) lost.push(`${id}: ${p.what}`);
    }
  }
  assert.deepEqual(lost.filter((x) => !NEVER_RUNS.has(x)), []);
  assert.ok(placed > 1000, `only ${placed} marks were placed`);
});
