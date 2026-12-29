import * as t from '@babel/types';
import { pathTo } from '../../form/live/files.js';
import { declaredHere, exportsOf, importsOf, withDeclarations } from '../../form/live/module.js';
import { parseStatements } from '../../form/live/script.js';
import { withPartsApart } from '../../form/live/apart.js';
import { Defaults } from '../../form/live/defaults.js';
import { mistakesIn } from '../../form/live/sound.js';
import { isFunc, isUndefined } from '../../form/live/tree.js';
import { typeArgument } from '../../form/live/types.js';
import { freeNames } from '../../form/rename.js';
import { declaredIn, inScope, isTypeOnly, unwrap } from '../../form/scope.js';
import type { FormReader, FormUnit, ReaderInput } from '../../form/types.js';
import { walkCode, walkUnit } from '../../form/walk.js';
import { ComponentReader } from './component.js';
import { isContextMaker, isOwnKey, madeContext, madeWithFallback } from './context-keys.js';
import { isSveltePackage, SvelteNames, usesRunes } from './names.js';
import { STANDS_FOR } from './own-helpers.js';
import { parseSvelteFile } from './parse.js';
import { Project } from './project.js';
import { Report } from './report.js';
import { withoutMember, withSvelteTypes } from './types.js';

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

/** Reads a `.svelte` file, or a script file that goes with one, into the neutral form. */
export const readSvelte: FormReader = (input) => readSvelteWith(input).unit;

/** The same, with how much syntax the file held; for the check that nothing is dropped without a word. */
export function readSvelteWith(input: ReaderInput): { unit: FormUnit; size: number } {
  const project = projectOf(input);
  const report = new Report(input.file, input.code);
  const unit: FormUnit = {
    file: input.file,
    source: 'svelte',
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
  if (input.file.endsWith('.svelte')) readComponentFile(input, unit, project, report);
  else readScriptFile(input, unit, project, report);
  declareTextContexts(unit, project);
  withoutIdleImports(unit, project);
  withSvelteTypes(unit, project);
  withPartsApart(unit);
  report.close(unit);
  const whole = { file: input.file, line: 1, column: 0, endLine: 1, endColumn: 0 };
  if (!unit.unread.length) for (const problem of mistakesIn(unit, input, project.files)) report.lose('svelte-reader-mistake', `The reader misread this file. ${problem}`, whole);
  if (!report.trusted.length) delete unit.trusted;
  return { unit, size: report.size };
}

function readScriptFile(input: ReaderInput, unit: FormUnit, project: Project, report: Report): void {
  const language = /\.([mc]?[jt]sx?)$/.exec(input.file)?.[1]?.replace(/^[mc]/, '') ?? 'ts';
  const whole = report.lines.whole(input.file);
  const written = parseStatements(input.code, language, { offset: 0, line: 1, column: 1 }, report, whole);
  const statements = project.files.asRead(written, (...nodes) => report.took(...nodes));
  const own = project.ownFile(input.file);
  if (own) {
    // each use of it is read as what it stands for, so the form needs nothing of the file itself
    statements.forEach((s) => report.leftOut(s));
    return report.trust('svelte-own-file', `This file is written by Morph: ${STANDS_FOR[own]}.`, whole);
  }
  readModule(statements, unit, project, report, new SvelteNames(statements));
}

function readComponentFile(input: ReaderInput, unit: FormUnit, project: Project, report: Report): void {
  const parsed = parseSvelteFile(input.code, report);
  if (!parsed) return;
  if (parsed.options?.customElement) report.lose('svelte-custom-element', 'This component is also an element of the browser with a tag of its own, which the form has no word for.', report.lines.at(parsed.options, input.file));
  const asRead = (statements: t.Statement[]): t.Statement[] => project.files.asRead(statements, (...nodes) => report.took(...nodes));
  const [module, instance] = [asRead(parsed.module), asRead(parsed.instance)];
  const above = instance.filter((s) => t.isImportDeclaration(s) || (isTypeOnly(s) && !t.isVariableDeclaration(s) && !t.isExportNamedDeclaration(s)) || (t.isExportNamedDeclaration(s) && isTypeOnly(s)));
  const moved = ownHooks(instance.filter((s) => !above.includes(s)), (fn) => project.factsOf(fn, '', input.file) !== null);
  const outside = [...module, ...above, ...moved];
  const names = new SvelteNames(outside);
  readModule(outside, unit, project, report, names);
  const defaults = new Defaults(unit, parsed.typescript);
  const reader = new ComponentReader({ file: input.file, source: input.code, parsed, project, report, imports: unit.imports, defaults }, outside, instance.filter((s) => !outside.includes(s)));
  const component = reader.read();
  unit.components.push(component);
  reader.own.settle(unit);
  defaults.close();
  if (t.isTSTypeReference(component.propsType) && t.isIdentifier(component.propsType.typeName)) withoutElements(unit, component.propsType.typeName.name, reader.elementProps);
  const { css } = parsed;
  if (!css) return;
  const at = report.lines.at(css, input.file);
  const lang = css.attributes.find((a: { name?: string }) => a.name === 'lang') as { value?: { data?: string }[] | true } | undefined;
  const language = Array.isArray(lang?.value) ? lang.value[0]?.data : undefined;
  if (language && language !== 'css') report.lose('svelte-style-language', `This style is written in ${language}; the form holds plain CSS.`, at);
  else unit.styles.push({ css: css.content.styles, scoped: true, at });
}

/** A parent reaches an element of the component through its ref, so the type of the props has no member for it. */
function withoutElements(unit: FormUnit, name: string, members: readonly string[]): void {
  for (const s of unit.types) {
    const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSTypeAliasDeclaration(inner) && inner.id.name === name) inner.typeAnnotation = members.reduce((type, m) => withoutMember(type, m), inner.typeAnnotation);
    if (t.isTSInterfaceDeclaration(inner) && inner.id.name === name) inner.body.body = members.reduce((all, m) => (withoutMember(t.tsTypeLiteral(all), m) as t.TSTypeLiteral).members, inner.body.body);
  }
}

/**
 * Functions with runes written inside the script of a component that use nothing of it. Each component makes such a function
 * anew, and every one of them does the same, so it can stand beside the component, where the form has its hooks.
 */
function ownHooks(setup: t.Statement[], isHook: (fn: t.Function) => boolean): t.Statement[] {
  const functions = (s: t.Statement): t.Function[] => {
    if (t.isFunctionDeclaration(s)) return [s];
    if (!t.isVariableDeclaration(s, { kind: 'const' })) return [];
    const made = s.declarations.map((d) => (t.isIdentifier(d.id) && d.init ? unwrap(d.init) : null));
    return made.every(isFunc) ? made : [];
  };
  let moved = setup.filter((s) => functions(s).length > 0 && functions(s).every(isHook));
  for (let before = -1; before !== moved.length; ) {
    before = moved.length;
    const inside = new Set(declaredIn(setup.filter((s) => !moved.includes(s))));
    moved = moved.filter((s) => ![...freeNames(s)].some((name) => inside.has(name)));
  }
  return moved;
}

/** The code of a file outside its component: imports, types, contexts, functions with runes, helpers and constants. */
function readModule(statements: t.Statement[], unit: FormUnit, project: Project, report: Report, names: SvelteNames): void {
  const exported = exportsOf(statements);
  for (const s of statements) {
    if (t.isImportDeclaration(s)) {
      report.took(s, s.source, ...s.specifiers, ...s.specifiers.flatMap((x) => (t.isImportSpecifier(x) ? [x.local, x.imported] : [x.local])));
      s.attributes?.forEach((a) => report.leftOut(a));
      const own = project.ownFile(project.files.resolve(unit.file, s.source.value));
      if (own) report.trust('svelte-own-file', `${s.source.value} is a file Morph writes: ${STANDS_FOR[own]}.`, s);
      // types of Svelte are said of the form's values afterwards, and its functions where they are called
      else if (!isSveltePackage(s.source.value) || s.importKind === 'type') unit.imports.push(...importsOf(s).filter((i) => !isSveltePackage(i.from) || i.typeOnly));
      else unit.imports.push(...importsOf(s).filter((i) => i.typeOnly || (/^svelte(?:\/elements)?$/.test(i.from) && /^(?:Snippet|Component|HTML\w*Attributes|SVGAttributes)$/.test(i.imported))).map((i) => ({ ...i, typeOnly: true })));
      continue;
    }
    const inner = (t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s)) && s.declaration ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(inner) || t.isTSTypeAliasDeclaration(inner)) {
      report.took(s, inner);
      unit.types.push(s);
      continue;
    }
    if (t.isExportNamedDeclaration(s) && !s.declaration && !s.source) {
      // `export { a, b as c }`: said where each of them stands
      report.leftOut(s);
      if (s.specifiers.some((x) => t.isExportSpecifier(x) && !declaredHere(statements, x.local.name))) unit.module.push(s);
      continue;
    }
    if (t.isFunctionDeclaration(inner) && isContextMaker(inner, unit.file, project.files)) {
      // it is known by what it does, where a context is made with it
      report.leftOut(s);
      continue;
    }
    if (t.isFunctionDeclaration(inner) && inner.id && project.factsOf(inner, inner.id.name, unit.file)) {
      hook(inner.id.name, inner, s);
      continue;
    }
    if (t.isClassDeclaration(inner) && usesRunes(inner)) {
      report.loseAll('svelte-class', `${inner.id?.name ?? 'This class'} keeps state in its fields, and it cannot be read as a function with runes: ${inner.id ? project.files.whyClass(inner) : 'it has no name'}.`, s);
      continue;
    }
    if (t.isVariableDeclaration(inner)) {
      report.took(s, inner);
      const left = inner.declarations.filter((d) => !declarator(d, s));
      left.forEach((d) => svelteInModule(d));
      if (left.length) unit.module.push(left.length === inner.declarations.length ? s : withDeclarations(s, inner, left));
      continue;
    }
    svelteInModule(s);
    unit.module.push(s);
  }

  function hook(name: string, fn: t.Function, at: t.Node): void {
    report.took(at, fn, 'id' in fn ? fn.id : null);
    const read = project.readHook(project.factsOf(fn, name, unit.file)!, report);
    unit.hooks.push({ ...read.hook, name, exported: exported.has(name) || t.isExportNamedDeclaration(at) || t.isExportDefaultDeclaration(at), ...(exported.get(name) ? { exportedAs: exported.get(name)! } : {}) });
  }

  function declarator(d: t.VariableDeclarator, s: t.Statement): boolean {
    const init = d.init ? unwrap(d.init) : null;
    if (!init) return false;
    const isExported = (name: string): boolean => t.isExportNamedDeclaration(s) || exported.has(name);
    const made = t.isCallExpression(init) && names.api(init.callee) === 'createContext' ? madeContext(d.id) : null;
    if (made) {
      report.leftOut(d);
      unit.contexts.push({ name: made.name, exported: isExported(made.get), type: typeArgument(init as t.CallExpression), fallback: null, at: report.at(d) });
      return true;
    }
    if (!t.isIdentifier(d.id)) return false;
    const { name } = d.id;
    if (isFunc(init) && project.factsOf(init, name, unit.file)) {
      report.took(d, d.id, d.init);
      hook(name, init, s);
      return true;
    }
    const live = madeWithFallback(init, unit.file, project.files);
    if (live) {
      const [fallback] = live.arguments;
      report.leftOut(d);
      report.trust('svelte-context-fallback', `${name} is a context made with a function around Svelte's createContext: what a provider sets is followed, and where there is none the fallback stands.`, d);
      unit.contexts.push({ name, exported: isExported(name), type: typeArgument(live), fallback: t.isExpression(fallback) && !isUndefined(fallback) ? t.cloneNode(fallback, true) : null, at: report.at(d) });
      return true;
    }
    if (isOwnKey(init) && project.isContextWord(unit.file, name)) {
      report.leftOut(d);
      unit.contexts.push({ name, exported: isExported(name), type: null, fallback: null, at: report.at(d) });
      return true;
    }
    if (t.isStringLiteral(init) && project.isContextWord(unit.file, name)) {
      // `const KEY = 'tabs'`: the context is found by the text, so nothing needs the constant any more
      report.leftOut(d);
      return true;
    }
    const rune = t.isCallExpression(init) ? names.rune(init.callee) : null;
    const reactive = t.isNewExpression(init) && t.isIdentifier(init.callee) ? names.api(init.callee) ?? (project.isStateful(unit.file, init.callee.name) || project.hook(unit.file, init.callee.name) ? init.callee.name : null) : null;
    if (rune || reactive) {
      report.loseAll('svelte-shared-state', `${name} is state outside any component, shared by all that use it; the form has state in components and hooks, and contexts for what they share.`, d);
      return true;
    }
    return false;
  }

  /** Code outside the component that calls Svelte itself: the form has no such functions. */
  function svelteInModule(node: t.Node): void {
    walkCode(node, {
      name(n, place) {
        if (place.role === 'declare' || !t.isIdentifier(n) || inScope(place.scope, n.name)) return;
        const api = names.api(n) ?? names.rune(n);
        if (api) report.loseAll('svelte-module-api', `${api} of Svelte is used outside the component here, and the form has no reading for that.`, n);
      },
    });
  }
}

/** A context found by a plain text is declared nowhere in Svelte. The form declares it once: in the first file that provides it, or in the first that asks. */
function declareTextContexts(unit: FormUnit, project: Project): void {
  const steps = [...unit.components, ...unit.hooks].flatMap((c) => c.steps);
  const declared = new Set([...unit.contexts.map((c) => c.name), ...unit.imports.map((i) => i.local)]);
  for (const step of steps) {
    if ((step.kind !== 'provide' && step.kind !== 'context') || declared.has(step.context)) continue;
    declared.add(step.context);
    const owner = project.homeOfContext(step.context);
    if (!owner) continue;
    if (owner.file !== unit.file) unit.imports.push({ from: pathTo(unit.file, owner.file), imported: step.context, local: step.context, typeOnly: false });
    else if (owner.is === 'text') unit.contexts.push({ name: step.context, exported: true, type: null, fallback: null, at: step.at });
  }
}

/** Imports the form has other words for: the key of a context, or the pair of functions for one. */
function withoutIdleImports(unit: FormUnit, project: Project): void {
  const used = new Set<string>();
  walkUnit(unit, {
    name: (n, place) => void (place.role !== 'declare' && used.add(n.name)),
    node: (n) => void (n.kind === 'component' && used.add(n.name.split('.')[0]!)),
  });
  const contexts = new Set([...unit.components, ...unit.hooks].flatMap((c) => c.steps).flatMap((s) => (s.kind === 'provide' || s.kind === 'context' ? [s.context] : [])));
  unit.imports = unit.imports.filter((i) => i.typeOnly || used.has(i.local) || contexts.has(i.local) || !project.isContextWord(unit.file, i.local));
}
