import type { TmplAstElement } from '@angular/compiler';
import * as t from '@babel/types';
import { undeclared } from '../../form/check.js';
import { withPartsApart } from '../../form/live/apart.js';
import { declaredHere, exportsOf, importsOf, withDeclarations } from '../../form/live/module.js';
import { Defaults } from '../../form/live/defaults.js';
import { mistakesIn } from '../../form/live/sound.js';
import { isFunc, keyOf } from '../../form/live/tree.js';
import { inScope, unwrap } from '../../form/scope.js';
import type { FormReader, FormUnit, ReaderInput } from '../../form/types.js';
import { walkCode, walkUnit } from '../../form/walk.js';
import { ComponentReader } from './component.js';
import { tokenOf } from './contexts.js';
import { Expressions } from './expressions.js';
import { readHook } from './hooks.js';
import { hostElement, isBoxless, selected } from './host.js';
import { isAngularPackage, type AngularNames } from './names.js';
import { Lines } from './nodes.js';
import { STANDS_FOR } from './own-helpers.js';
import { OwnFunctions } from './own-uses.js';
import { angularClass, listTemplate, parseTemplateAt, textOf, type AngularClass, type Template } from './parse.js';
import { parseScript } from './script.js';
import { Project } from './project.js';
import { Report } from './report.js';

/** Reads the files of one conversion again and again, so what is learned about them is kept as long as they are. */
const projects = new WeakMap<ReadonlyMap<string, string>, Project>();

function projectOf(input: ReaderInput): Project {
  const files = input.files.get(input.file) === input.code ? input.files : new Map([...input.files, [input.file, input.code]]);
  const known = projects.get(files);
  if (known) return known;
  const made = new Project(files);
  projects.set(files, made);
  return made;
}

/** Reads a script file of an Angular project, with the templates its components have, into the neutral form. */
export const readAngular: FormReader = (input) => readAngularWith(input).unit;

/** The same, with how much syntax the file held; for the check that nothing is dropped without a word. */
export function readAngularWith(input: ReaderInput): { unit: FormUnit; size: number } {
  const project = projectOf(input);
  const others = templateFiles(input, project);
  const report = new Report(input.file, new Lines(input.code + others.map((o) => `\n${o.text}`).join(''), others));
  const unit: FormUnit = {
    file: input.file,
    source: 'angular',
    reads: 'live',
    imports: [],
    module: [],
    types: [],
    contexts: [],
    components: [],
    hooks: [],
    styles: [],
    unread: report.unread,
    trusted: report.trusted,
  };
  new FileReader(input, unit, project, report, others).read();
  withoutIdleImports(unit, project);
  withPartsApart(unit);
  report.close(unit);
  if (!unit.unread.length) for (const problem of [...mistakesIn(unit, input, project.files), ...lostMembers(unit, project)]) report.lose('angular-reader-mistake', `The reader misread this file. ${problem}`, report.lines.whole(input.file));
  if (!report.trusted.length) delete unit.trusted;
  return { unit, size: report.size };
}

/** A member of a class that the form reads and declares nowhere. A lost one would look like a name of the page. */
export function lostMembers(unit: FormUnit, project: Project): string[] {
  const members = new Set(
    project.files.statements(unit.file).flatMap((s) =>
      (angularClass(s, project.namesOf(unit.file))?.node.body.body ?? []).flatMap((m) => {
        const name = t.isClassProperty(m) || t.isClassMethod(m) ? keyOf(m) : null;
        // `Math = Math`: a name from outside, handed to the template
        return name === null || (t.isClassProperty(m) && t.isIdentifier(m.value, { name })) ? [] : [name];
      }),
    ),
  );
  return [...undeclared(unit)].filter((name) => members.has(name)).map((name) => `The form reads ${name}, which nothing in it declares.`);
}

interface TemplateFile {
  file: string;
  /** where it starts in the text the report counts lines in */
  from: number;
  text: string;
}

/** The templates that stand in files of their own, behind the script in one text. */
function templateFiles(input: ReaderInput, project: Project): TemplateFile[] {
  const out: TemplateFile[] = [];
  let from = input.code.length + 1;
  let statements: t.Statement[];
  try {
    statements = project.files.statements(input.file);
  } catch {
    return [];
  }
  for (const s of statements) {
    const url = textOf(angularClass(s, project.namesOf(input.file))?.meta.get('templateUrl'));
    const file = url === null ? null : besideOf(input.file, url, project);
    if (file === null || out.some((o) => o.file === file)) continue;
    const text = project.files.text(file)!;
    out.push({ file, from, text });
    from += text.length + 1;
  }
  return out;
}

/** A file a decorator names: always looked for beside the class, with or without `./`. */
function besideOf(file: string, path: string, project: Project): string | null {
  return project.files.resolve(file, /^\.{0,2}\//.test(path) ? path : `./${path}`);
}

class FileReader {
  private readonly own: OwnFunctions;
  private readonly defaults: Defaults;
  private statements: t.Statement[] = [];
  private exported = new Map<string, string | null>();
  /** the class behind `export default Name` */
  private byDefault: string | null = null;
  private counters: ReadonlySet<string> = new Set();
  private readonly names: AngularNames;

  constructor(
    private readonly input: ReaderInput,
    private readonly unit: FormUnit,
    private readonly project: Project,
    private readonly report: Report,
    private readonly others: readonly TemplateFile[],
  ) {
    this.own = new OwnFunctions(input.code, report);
    this.defaults = new Defaults(unit, true);
    this.names = project.namesOf(input.file);
  }

  read(): void {
    const { input, report, project } = this;
    const whole = report.lines.whole(input.file);
    try {
      parseScript(input.code, input.file);
    } catch (error) {
      return report.lose('angular-syntax', `The script does not parse: ${(error instanceof Error ? error.message : String(error)).replace(/\.$/, '')}.`, whole);
    }
    const all = project.files.statements(input.file);
    all.forEach((s) => report.list(s));
    const ownFile = project.ownFile(input.file);
    if (ownFile) {
      // each use of it is read as what it stands for, so the form needs nothing of the file itself
      all.forEach((s) => report.leftOut(s));
      return report.trust('angular-own-file', `This file is written by Morph: ${STANDS_FOR[ownFile]}.`, whole);
    }
    this.statements = this.own.takeFrom(all);
    this.exported = exportsOf(this.statements);
    const last = this.statements.find((s) => t.isExportDefaultDeclaration(s));
    this.byDefault = t.isExportDefaultDeclaration(last) && t.isIdentifier(last.declaration) ? last.declaration.name : null;
    this.counters = countersOf(this.statements);
    this.statements.forEach((s) => this.statement(s));
    this.own.settle(this.unit);
    this.defaults.close();
  }

  private statement(s: t.Statement): void {
    const { report, unit, project } = this;
    if (t.isImportDeclaration(s)) return this.importing(s);
    const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(inner) || t.isTSTypeAliasDeclaration(inner)) {
      report.took(s, inner);
      return void unit.types.push(s);
    }
    if (t.isExportNamedDeclaration(s) && !s.declaration && !s.source) {
      // `export { a, b as c }`: said where each of them stands
      report.leftOut(s);
      if (s.specifiers.some((x) => t.isExportSpecifier(x) && !declaredHere(this.statements, x.local.name))) unit.module.push(s);
      return;
    }
    if (t.isExportDefaultDeclaration(s) && t.isIdentifier(s.declaration) && this.statements.some((x) => angularClass(x, this.names)?.name === this.byDefault)) {
      // said where the class stands
      return report.leftOut(s);
    }
    if (t.isFunctionDeclaration(inner) && inner.id && project.factsOfHook(inner, inner.id.name, unit.file)) return this.hook(inner.id.name, inner, s);
    const made = angularClass(s, this.names);
    if (made) return this.classWith(made, s);
    if (t.isVariableDeclaration(inner)) {
      report.took(s, inner);
      const left = inner.declarations.filter((d) => !this.declarator(d, s));
      left.forEach((d) => this.outside(d));
      if (left.length) unit.module.push(left.length === inner.declarations.length ? s : withDeclarations(s, inner, left));
      return;
    }
    this.outside(s);
    unit.module.push(s);
  }

  private importing(s: t.ImportDeclaration): void {
    const { report, unit, project } = this;
    const from = s.source.value;
    report.took(s, s.source, ...s.specifiers, ...s.specifiers.flatMap((x) => (t.isImportSpecifier(x) ? [x.local, x.imported] : [x.local])));
    s.attributes?.forEach((a) => report.leftOut(a));
    const own = project.ownFile(project.files.resolve(unit.file, from));
    if (own) return report.trust('angular-own-file', `${from} is a file Morph writes: ${STANDS_FOR[own]}.`, s);
    // what comes from Angular is read where it is used, and the form has other words for it
    if (!isAngularPackage(from)) unit.imports.push(...importsOf(s));
  }

  private classWith(made: AngularClass, s: t.Statement): void {
    const { report, project, unit } = this;
    if (made.kind !== 'Component') return report.loseAll('angular-class', `${made.name} is ${made.kind === 'Injectable' ? 'a service' : `a ${made.kind.toLowerCase()}`}, for which the form has no word.`, s);
    const facts = project.factsOf(made, unit.file);
    const template = this.template(made);
    if (!template) return report.leftOut(s);
    const reader = new ComponentReader({ facts, template, host: this.host(made, facts.selector, template), project, report, imports: unit.imports, counters: this.counters, own: this.own, defaults: this.defaults, sheet: (path) => this.sheet(path) });
    const component = reader.read(s);
    const named = component.exported ? !component.isDefault : this.exported.has(made.name);
    const isDefault = component.isDefault || made.name === this.byDefault;
    unit.components.push({ ...component, exported: named || isDefault, isDefault, ...(isDefault && !named ? { defaultOnly: true as const } : {}), ...(this.exported.get(made.name) ? { exportedAs: this.exported.get(made.name)! } : {}) });
    unit.styles.push(...reader.styles);
    unit.imports.push(...reader.sheetsOfThePage.map((from) => ({ from, imported: '', local: '', typeOnly: false })));
  }

  /** The element around the component, when it takes part in the page. */
  private host(made: AngularClass, selector: string | null, template: Template): { element: TmplAstElement; tag: string } | null {
    const { report } = this;
    const found = isBoxless(made) ? null : selected(selector);
    const object = made.meta.get('host');
    if (!found || (object && !t.isObjectExpression(object))) return null;
    // a decorator without `host` still has an element around the component, with nothing on it
    const element = hostElement(report.lines, object ?? null, made.decorator, new Expressions(report.lines, () => null));
    if (!element) return null;
    element.name = found.tag;
    listTemplate([element], template.code, report);
    return { element, tag: found.tag };
  }

  private sheet(path: string): string | null {
    const file = besideOf(this.unit.file, path, this.project);
    return file === null ? null : (this.project.files.text(file) ?? null);
  }

  private template(made: AngularClass): Template | null {
    const { report, input } = this;
    const keeps = t.isBooleanLiteral(made.meta.get('preserveWhitespaces'), { value: true });
    const literal = made.meta.get('template');
    const url = textOf(made.meta.get('templateUrl'));
    const file = url === null ? null : besideOf(input.file, url, this.project);
    const other = this.others.find((o) => o.file === file);
    const place =
      literal && textOf(literal) !== null
        ? { start: literal.start! + 1, end: literal.end! - 1, escaped: true }
        : other
          ? { start: other.from, end: other.from + other.text.length, escaped: false }
          : null;
    if (!place) {
      report.lose('angular-template-text', literal ? `The template of ${made.name} is put together while the code runs.` : url === null ? `${made.name} has no template here.` : `The template ${url} is not among the files.`, made.decorator);
      return null;
    }
    const expressions = new Expressions(report.lines, () => null);
    const { template, errors } = parseTemplateAt(report.lines, place, keeps, expressions);
    for (const e of errors) report.lose('angular-template-syntax', `Angular does not take this template: ${e.message.split('\n')[0]}`, report.lines.at({ start: e.at, end: e.at }, input.file));
    if (errors.length) return null;
    listTemplate(template.nodes, template.code, report);
    return template;
  }

  private hook(name: string, fn: t.Function, at: t.Node): void {
    const { report, project, unit, exported } = this;
    report.took(at, fn, 'id' in fn ? fn.id : null);
    const read = readHook(project.factsOfHook(fn, name, unit.file)!, project, report, this.own);
    unit.hooks.push({ ...read.hook, name, exported: exported.has(name) || t.isExportNamedDeclaration(at) || t.isExportDefaultDeclaration(at), ...(exported.get(name) ? { exportedAs: exported.get(name)! } : {}) });
  }

  /** A constant of the file that is something else in the form; false for one that stays the code it is. */
  private declarator(d: t.VariableDeclarator, s: t.Statement): boolean {
    const { report, project, unit, names } = this;
    const init = d.init ? unwrap(d.init) : null;
    if (!init || !t.isIdentifier(d.id)) return false;
    const { name } = d.id;
    if (this.counters.has(name)) {
      report.leftOut(d);
      return true;
    }
    if (isFunc(init) && project.factsOfHook(init, name, unit.file)) {
      report.took(d, d.id, d.init);
      this.hook(name, init, s);
      return true;
    }
    const token = tokenOf(init, names);
    if (token) {
      report.leftOut(d);
      this.outside(token.fallback);
      unit.contexts.push({ name, exported: this.exported.has(name), type: token.type, fallback: token.fallback, at: report.at(d) });
      return true;
    }
    const api = t.isCallExpression(init) || t.isNewExpression(init) ? names.api(init.callee) : null;
    if (api) {
      report.loseAll('angular-shared-state', `${name} is made by ${api} of Angular outside any component, shared by all that use it, for which this reader has no reading.`, d);
      return true;
    }
    return false;
  }

  /** Code outside the components that calls Angular itself: the form has no such functions. */
  private outside(node: t.Node): void {
    const { report, names } = this;
    walkCode(node, {
      name(n, place) {
        if (place.role === 'declare' || !t.isIdentifier(n) || inScope(place.scope, n.name)) return;
        const api = names.api(n);
        if (api) report.loseAll('angular-module-api', `${api} of Angular is used outside the component here, and the form has no reading for that.`, n);
      },
    });
  }
}

/** `let nextId = 0`, which the classes of the file only count up (`nextId++`) while they are made. */
function countersOf(statements: readonly t.Statement[]): Set<string> {
  const counters = new Set(statements.flatMap((s) => (t.isVariableDeclaration(s, { kind: 'let' }) ? s.declarations : []).flatMap((d) => (t.isIdentifier(d.id) && t.isNumericLiteral(d.init) ? [d.id.name] : []))));
  if (!counters.size) return counters;
  for (const s of statements) {
    const declared = t.isVariableDeclaration(s) ? new Set<t.Node>(s.declarations.map((d) => d.id)) : new Set<t.Node>();
    walkCode(s, {
      name(n, place) {
        if (!counters.has(n.name) || declared.has(n) || inScope(place.scope, n.name)) return;
        if (!t.isUpdateExpression(place.parent, { operator: '++' }) || !(t.isIdentifier(n))) counters.delete(n.name);
      },
    });
  }
  return counters;
}

/** Imports only the decorators named: a directive the template is read without. */
function withoutIdleImports(unit: FormUnit, project: Project): void {
  const used = new Set<string>();
  walkUnit(unit, {
    name: (n, place) => void (place.role !== 'declare' && used.add(n.name)),
    node: (n) => void (n.kind === 'component' && used.add(n.name.split('.')[0]!)),
  });
  unit.imports = unit.imports.filter((i) => i.typeOnly || !i.local || used.has(i.local) || project.classNamed(unit.file, i.local) === null && i.from !== '@lucide/angular');
}
