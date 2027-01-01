import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TmplAstBoundText, TmplAstElement } from '@angular/compiler';
import * as t from '@babel/types';
import type { FormUnit } from '../../../src/form/types.js';
import { childrenOf, isTypeOnly } from '../../../src/form/scope.js';
import { unitText } from '../../../src/form/text.js';
import { Expressions } from '../../../src/readers/angular/expressions.js';
import { readAngular } from '../../../src/readers/angular/index.js';
import { AngularNames } from '../../../src/readers/angular/names.js';
import { Lines, spanOf, type NgNode } from '../../../src/readers/angular/nodes.js';
import { angularClass, listTemplate, parseTemplateAt, piecesOf, visitTemplate, type Template } from '../../../src/readers/angular/parse.js';
import { parseScript } from '../../../src/readers/angular/script.js';
import { Project } from '../../../src/readers/angular/project.js';
import { lostMembers, readAngularWith } from '../../../src/readers/angular/read.js';
import { Report } from '../../../src/readers/angular/report.js';
import { component, read, samples } from './samples.js';

/** The template of the first component of a script, with where it stands. */
function templateIn(code: string, file: string): Template[] {
  const statements = parseScript(code, file);
  const names = new AngularNames(statements);
  return statements.flatMap((s) => {
    const literal = angularClass(s, names)?.meta.get('template');
    if (!literal) return [];
    const lines = new Lines(code);
    return [parseTemplateAt(lines, { start: literal.start! + 1, end: literal.end! - 1, escaped: true }, false, new Expressions(lines, () => null)).template];
  });
}

test('an element that was read and then forgotten is noticed', () => {
  const code = component('<div><p>one</p><p>two</p></div>');
  const { unit } = readAngularWith({ file: 'main.ts', code, files: new Map() });
  const { view } = unit.components[0]!;
  assert.deepEqual(unit.unread, []);
  assert.ok(view.kind === 'element');
  const second = view.children.pop()!;
  const report = new Report('main.ts', new Lines(code));
  for (const made of templateIn(code, 'main.ts')) listTemplate(made.nodes, made.code, report);
  report.close(unit);
  assert.deepEqual(report.unread.map((u) => [u.code, u.message.includes('<p>'), u.at.column]), [['angular-not-read', true, second.at.column]]);
});

test('a form that lost a member of the class is said to be a mistake', () => {
  const code = component('<p>{{ size() }} {{ Math.max(1, 2) }}</p>', 'size = signal(document.title.length); Math = Math;');
  const input = { file: 'main.ts', code, files: new Map([['main.ts', code]]) };
  const project = new Project(input.files);
  const unit = structuredClone(readAngular(input));
  assert.deepEqual(unit.unread, []);
  assert.deepEqual(lostMembers(unit, project), []);
  unit.components[0]!.steps = [];
  unit.components[0]!.names.delete('size');
  assert.deepEqual(lostMembers(unit, project), ['The form reads size, which nothing in it declares.']);
});

/* ---- nothing is dropped in silence: a mark put anywhere in a sample comes back in the form, or is reported ---- */

const MARK = 'markPlacedHere';

interface Place {
  what: string;
  at: number;
  text: string;
}

/** Every place of a script and its templates where a statement, an argument, a member, an attribute, a listener or a child can be added. */
function placesIn(file: string, code: string): Place[] {
  const out: Place[] = [];
  const add = (what: string, at: number | null | undefined, text: string): void => void (typeof at === 'number' && out.push({ what, at, text }));
  const line = (n: t.Node): string => `in line ${n.loc?.start.line}`;
  let inTemplate = false;
  const mark = (): string => (inTemplate ? MARK : `${MARK}()`);
  const statements = (list: t.Statement[], inside: boolean): void => {
    for (const [i, s] of list.entries()) {
      // what stands below a return never runs, and imports may come in any order
      if (list.slice(0, i).some((x) => t.isReturnStatement(x) || t.isThrowStatement(x))) return;
      if (inside || !t.isImportDeclaration(s)) add(`a statement before the ${s.type} ${line(s)}`, t.isClassDeclaration((s as t.ExportNamedDeclaration).declaration) ? null : s.start, `${MARK}();\n`);
    }
  };
  const visit = (n: t.Node): void => {
    if (isTypeOnly(n)) return;
    // the decorator has names and texts, no code
    if (t.isDecorator(n)) return;
    if (t.isBlockStatement(n)) statements(n.body, true);
    if (t.isClassBody(n)) for (const m of n.body) add(`a member before the one ${line(m)}`, m.start, `${MARK} = ${MARK}();\n`);
    if (t.isObjectExpression(n)) add(`a member of the object ${line(n)}`, n.start! + 1, `${MARK}: ${mark()}${n.properties.length ? ',' : ''} `);
    if (t.isArrayExpression(n)) add(`an item of the list ${line(n)}`, n.start! + 1, `${mark()}${n.elements.length ? ',' : ''} `);
    if (t.isCallExpression(n)) add(`an argument of the call ${line(n)}`, n.end! - 1, `${n.arguments.length ? ', ' : ''}${mark()}`);
    childrenOf(n).forEach(visit);
  };
  const markup = ({ nodes, code: parsed }: Template): void => {
    inTemplate = true;
    visitTemplate(nodes, (n: NgNode) => {
      for (const piece of piecesOf(n, parsed)) if (piece) visit(piece);
      if (n instanceof TmplAstBoundText) add(`a text at ${spanOf(n).start}`, spanOf(n).start, `{{ ${MARK} }}`);
      if (!(n instanceof TmplAstElement)) return;
      const where = `<${n.name}> at ${spanOf(n).start}`;
      const after = spanOf(n).start + 1 + n.name.replace(/^:\w+:/, '').length;
      add(`an attribute of ${where}`, after, ` data-more="${MARK}"`);
      add(`a binding of ${where}`, after, ` [attr.data-more]="${MARK}"`);
      add(`a class of ${where}`, after, ` [class.more]="${MARK}"`);
      add(`a style of ${where}`, after, ` [style.top]="${MARK}"`);
      add(`a listener of ${where}`, after, ` (pointerenter)="${MARK}()"`);
      add(`a reference of ${where}`, after, ` #${MARK}`);
      const [first] = n.children;
      if (first && !/^(?:textarea|title|option|select|table|tbody|tr)$/.test(n.name)) add(`a child of ${where}`, spanOf(first as NgNode).start, `<u>${MARK}</u>`);
    });
    inTemplate = false;
  };
  if (file.endsWith('.html')) {
    const lines = new Lines(code);
    markup(parseTemplateAt(lines, { start: 0, end: code.length, escaped: false }, false, new Expressions(lines, () => null)).template);
    return out;
  }
  const script = parseScript(code, file);
  statements(script, false);
  script.forEach(visit);
  templateIn(code, file).forEach(markup);
  return out;
}

const SOURCES = samples().flatMap((s) => Object.keys(s.files).map((file) => ({ id: `${s.id}/${file}`, file, files: s.files })));

test('a mark put anywhere in a sample comes back in its form, or is reported', () => {
  let placed = 0;
  const lost: string[] = [];
  for (const { id, file, files } of SOURCES) {
    const code = files[file]!;
    const scripts = Object.keys(files).filter((f) => f.endsWith('.ts'));
    for (const f of scripts) assert.deepEqual(readAngular({ file: f, code: files[f]!, files: new Map(Object.entries(files)) }).unread, [], id);
    for (const p of placesIn(file, code)) {
      placed++;
      const all = new Map(Object.entries({ ...files, [file]: code.slice(0, p.at) + p.text + code.slice(p.at) }));
      const holds = (f: string): boolean => {
        const unit = readAngular({ file: f, code: all.get(f)!, files: all });
        return unit.unread.length > 0 || unitText(unit).toLowerCase().includes(MARK.toLowerCase());
      };
      if (!scripts.some(holds)) lost.push(`${id}: ${p.what}`);
    }
  }
  assert.deepEqual(lost, []);
  assert.ok(placed > 350, `only ${placed} marks were placed`);
});

test('how a file is found and what it loads: the default export by its name, and a style sheet for the whole page', () => {
  const file = (encapsulation: string, end: string): FormUnit =>
    read(`import { Component, ViewEncapsulation } from '@angular/core';\n@Component({ selector: 'ui-a', host: { style: 'display: contents' }, encapsulation: ViewEncapsulation.${encapsulation}, styleUrl: './a.css', template: '<p>a</p>' })\n${end}`, { 'a.css': 'p { color: red }' });
  const said = (u: FormUnit): unknown => [u.unread, u.module.length, u.components.map((c) => [c.exported, c.isDefault, c.defaultOnly ?? false, c.exportedAs ?? null]), u.styles.map((s) => [s.css, s.scoped]), u.imports.map((i) => [i.from, i.imported])];
  assert.deepEqual(said(file('None', 'export class A {}\nexport default A;')), [[], 0, [[true, true, false, null]], [], [['./a.css', '']]]);
  assert.deepEqual(said(file('Emulated', 'class A {}\nexport default A;')), [[], 0, [[true, true, true, null]], [['p { color: red }', true]], []]);
  assert.deepEqual(said(file('Emulated', 'class A {}\nexport { A as B };')), [[], 0, [[true, false, false, 'B']], [['p { color: red }', true]], []]);
});

test('a part of Angular the reader has no word for is reported with its place', () => {
  const deferred = read(component('<div>@defer { <p>later</p> }</div>'));
  assert.deepEqual(deferred.unread.map((u) => [u.code, u.at.line]), [['angular-block', 4]]);
  const icu = read(component('<p i18n>{n, plural, =1 {one} other {many}}</p>', 'n = 1;'));
  assert.ok(icu.unread.length > 0);
});

