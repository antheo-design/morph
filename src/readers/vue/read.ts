import * as t from '@babel/types';
import { freeNames } from '../../form/rename.js';
import { declaredIn, inScope, isTypeOnly, unwrap } from '../../form/scope.js';
import type { FormComponent, FormContext, FormImport, FormReader, FormUnit, ReaderInput } from '../../form/types.js';
import { walkCode, walkUnit } from '../../form/walk.js';
import { componentName } from '../../form/live/attributes.js';
import { ComponentReader, type ComponentInput } from './component.js';
import { Composables } from './composables.js';
import { asKept, withVueTypes } from './form-types.js';
import { withSetterTypes } from './given.js';
import { contextTyped, isInjectionKey, sharedFallback, withoutKeys } from './contexts.js';
import { Files } from './files.js';
import { isMotionPackage } from './libraries.js';
import { isMaker } from './makers.js';
import { OptionsAsSetup, optionsOf } from './options.js';
import { ownFile, STANDS_FOR } from './own-helpers.js';
import { OwnHelpers } from './own-uses.js';
import { parseStatements } from '../../form/live/script.js';
import { blockAt, parseVueFile } from './parse.js';
import { Report } from './report.js';
import { declareTextContexts } from './text-keys.js';
import { gathersProps } from './forwarding.js';
import { isWrittenOut, withLibraryWork } from './library-work.js';
import { withoutScopes } from './scopes.js';
import { declaredHere, exportsOf, importsOf, withDeclarations } from '../../form/live/module.js';
import { withPartsApart } from '../../form/live/apart.js';
import { Defaults } from '../../form/live/defaults.js';
import { mistakesIn } from '../../form/live/sound.js';
import { withOwnState } from './tidy.js';
import { isFunc, isStill } from '../../form/live/tree.js';
import { heldType, leavesOpen } from './type-meaning.js';
import { membersOfType, typeArgumentsOf } from '../../form/live/types.js';
import { MACROS, VUE_NAME, VUE_PACKAGES, VueNames } from './vue-names.js';

/** Reads the files of one conversion again and again, so what is learned about them is kept as long as they are. */
const tables = new WeakMap<ReadonlyMap<string, string>, Composables>();

function composablesOf(input: ReaderInput): Composables {
  const files = input.files.get(input.file) === input.code ? input.files : new Map([...input.files, [input.file, input.code]]);
  const known = tables.get(files);
  if (known) return known;
  const made: Composables = new Composables(new Files(files), (file) => void readParts({ file, code: files.get(file)!, files }));
  tables.set(files, made);
  return made;
}

/** Reads a `.vue` file, or a script file that goes with one, into the neutral form. */
export const readVue: FormReader = (input) => readVueWith(input).unit;

/** The same, with how much syntax the file held; for the check that nothing is dropped without a word. */
export function readVueWith(input: ReaderInput): { unit: FormUnit; size: number } {
  const { unit, report, composables } = readParts(input);
  declareTextContexts(unit, composables);
  withoutKeys(unit, composables, report);
  withoutIdleImports(unit);
  withVueTypes(unit, composables.files);
  withPartsApart(unit);
  const free = [...composables.notImported(input.file)];
  if (free.length) report.trust('vue-auto-import', `${free.join(', ')} ${free.length > 1 ? 'are' : 'is'} used here without an import, and taken as Vue's; tools such as Nuxt import them by themselves.`, { file: input.file, line: 1, column: 0, endLine: 1, endColumn: 0 });
  report.close(unit);
  const whole = { file: input.file, line: 1, column: 0, endLine: 1, endColumn: 0 };
  if (!unit.unread.length) for (const problem of mistakesIn(unit, input, composables.files)) report.lose('vue-reader-mistake', `The reader misread this file. ${problem}`, whole);
  if (!report.trusted.length) delete unit.trusted;
  return { unit, size: report.size };
}

/** The components, hooks and contexts of a file. What files give to each other is learned while they are read (told.ts). */
function readParts(input: ReaderInput): { unit: FormUnit; report: Report; composables: Composables } {
  const report = new Report(input.file);
  const composables = composablesOf(input);
  const unit: FormUnit = {
    file: input.file,
    source: 'vue',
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
  if (input.file.endsWith('.vue')) readComponentFile(input, unit, composables, report);
  else readScriptFile(input, unit, composables, report);
  return { unit, report, composables };
}

function readScriptFile(input: ReaderInput, unit: FormUnit, composables: Composables, report: Report): void {
  const language = /\.([mc]?[jt]sx?)$/.exec(input.file)?.[1]?.replace(/^[mc]/, '') ?? 'ts';
  const lines = input.code.split('\n');
  const whole = { file: input.file, line: 1, column: 0, endLine: lines.length, endColumn: lines.at(-1)!.length };
  const statements = composables.files.writtenOut(parseStatements(input.code, language, { offset: 0, line: 1, column: 1 }, report, whole), report);
  const own = ownFile(input.code);
  if (own) {
    // each use of it is read as what it stands for, so the form needs nothing of the file itself
    statements.forEach((s) => report.leftOut(s));
    return report.trust('vue-own-file', `This file is written by Morph: ${STANDS_FOR[own]}.`, whole);
  }
  const names = new VueNames(statements, false, composables.notImported(input.file));
  const typescript = language.startsWith('ts');
  const defaults = new Defaults(unit, typescript);
  const given = { file: input.file, code: input.code, template: null, typescript, composables, report, imports: unit.imports, own: new OwnHelpers(input.code, report), defaults };
  readModule(statements, unit, composables, report, names, (options, called) => fromOptions({ ...given, called }, options, names, statements));
  defaults.close();
}

/** A component written as an object of options. One without a template draws itself with a function. */
function fromOptions(given: Omit<ComponentInput, 'options'>, options: t.ObjectExpression, names: VueNames, outside: t.Statement[]): FormComponent {
  const { statements, ...rest } = new OptionsAsSetup(given.report, names.declared).read(options);
  if (!rest.render && !given.template) given.report.loseAll('vue-component-made', 'This component has neither a template nor a render function that is written out, so what it draws cannot be told.', options);
  return new ComponentReader({ ...given, options: rest }, outside, statements).read();
}

function readComponentFile(input: ReaderInput, unit: FormUnit, composables: Composables, report: Report): void {
  const parsed = parseVueFile(input.code, report);
  const { descriptor } = parsed;
  const own = new OwnHelpers(input.code, report);
  const { typescript } = parsed;
  const generic = descriptor.scriptSetup?.attrs.generic;
  const script = composables.files.writtenOut(own.takeFrom(parsed.script), report);
  const setup = parsed.setup && own.takeFrom(parsed.setup);
  const inSetup = setup ?? [];
  const free = composables.notImported(input.file);
  const imports = new VueNames(script, false, free);
  const options = optionsOf(script, (callee) => imports.of(callee));
  if (options) report.took(options.statement, ...options.around);
  const above = [...script.filter((s) => s !== options?.statement), ...inSetup.filter((s) => t.isImportDeclaration(s) || (isTypeOnly(s) && !t.isVariableDeclaration(s)))];
  const outside = [...above, ...ownComposables(inSetup.filter((s) => !above.includes(s)), (fn) => composables.setUps.setsUp(input.file, fn))];
  const names = new VueNames(outside.filter((s) => script.includes(s) || !isTypeOnly(s) || t.isImportDeclaration(s)), true, free);
  readModule(outside, unit, composables, report, names, (o, called) => fromOptions({ ...given, called, template: null }, o, names, outside));
  const given = { file: input.file, code: input.code, template: descriptor.template, typescript, composables, report, imports: unit.imports, own, defaults: new Defaults(unit, typescript), ...(typeof generic === 'string' ? { generic } : {}) };
  const vue = (callee: t.Node): string | null => names.of(callee);
  const packaged = (name: string): { from: string; imported: string } | null => {
    const found = composables.files.find(input.file, name);
    return found?.in === 'package' ? found : null;
  };
  const written = withLibraryWork(inSetup.filter((s) => !outside.includes(s)), packaged, report);
  const inside = withOwnState(withoutScopes(written, vue, report), vue, new Set(input.code.match(/[\w$]+/g)));
  if (options && !setup) {
    unit.components.push(fromOptions(given, options.options, names, outside));
  } else if (setup || !script.some((s) => t.isExportDefaultDeclaration(s))) {
    // the options beside a <script setup> say what defineOptions would
    if (options) inside.unshift(t.expressionStatement(t.callExpression(t.identifier(`${VUE_NAME}defineOptions`), [options.options])));
    unit.components.push(new ComponentReader(given, outside, inside).read());
  }
  own.settle(unit);
  given.defaults.close();
  for (const style of descriptor.styles) {
    const at = blockAt(style, input.file);
    if (style.src) report.lose('vue-block-src', `This style is in another file (${style.src}); write it in the component to have it read.`, at);
    else if (style.lang && style.lang !== 'css') report.lose('vue-style-language', `This style is written in ${style.lang}; the form holds plain CSS.`, at);
    else if (style.module) report.lose('vue-style-module', 'This style is a CSS module, whose class names are made while building; the form has class names as written.', at);
    else {
      if (/\bv-bind\s*\(/.test(style.content)) report.lose('vue-style-bind', 'This style takes values of the component through v-bind(); set a custom property in :style and read it with var().', at);
      unit.styles.push({ css: style.content, scoped: style.scoped === true, at });
    }
  }
  for (const block of descriptor.customBlocks) report.lose('vue-custom-block', `The block <${block.type}> belongs to a tool of the project; what it does to the component is not here.`, blockAt(block, input.file));
}

/**
 * Composables written inside `<script setup>` that use nothing of it. Setup makes such a function anew for each instance,
 * and every one of them does the same, so it can stand beside the component, where the form has its hooks.
 */
function ownComposables(setup: t.Statement[], isComposable: (fn: t.Function) => boolean): t.Statement[] {
  const functions = (s: t.Statement): t.Function[] => {
    if (t.isFunctionDeclaration(s)) return [s];
    if (!t.isVariableDeclaration(s, { kind: 'const' })) return [];
    const made = s.declarations.map((d) => (t.isIdentifier(d.id) && d.init ? unwrap(d.init) : null));
    return made.every(isFunc) ? made : [];
  };
  let moved = setup.filter((s) => functions(s).length > 0 && functions(s).every((fn) => isComposable(fn)));
  for (let before = -1; before !== moved.length; ) {
    before = moved.length;
    const inside = new Set([...declaredIn(setup.filter((s) => !moved.includes(s))), ...MACROS]);
    moved = moved.filter((s) => ![...freeNames(s)].some((name) => inside.has(name)));
  }
  return moved;
}

/** The code of a file outside its component: imports, types, contexts, composables, helpers and constants. */
function readModule(statements: t.Statement[], unit: FormUnit, composables: Composables, report: Report, names: VueNames, component: (options: t.ObjectExpression, called: string) => FormComponent): void {
  const exported = exportsOf(statements);
  for (const s of statements) {
    if (t.isImportDeclaration(s)) {
      report.took(s, s.source, ...s.specifiers, ...s.specifiers.flatMap((x) => (t.isImportSpecifier(x) ? [x.local, x.imported] : [x.local])));
      s.attributes?.forEach((a) => report.leftOut(a));
      if (VUE_PACKAGES.has(s.source.value)) for (const x of s.specifiers) if (!t.isImportSpecifier(x)) report.spaces.add(x.local.name);
      if (!VUE_PACKAGES.has(s.source.value)) unit.imports.push(...importsOf(s).flatMap((i) => counterpart(i, unit.file, composables.files, report, s)));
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
    if (t.isFunctionDeclaration(inner) && inner.id && composables.isComposable(unit.file, inner, inner.id.name)) {
      hook(inner.id.name, inner, s);
      continue;
    }
    if (t.isVariableDeclaration(inner)) {
      report.took(s, inner);
      const left = inner.declarations.filter((d) => !declarator(d, s));
      left.forEach((d) => vueInModule(d, names, report));
      if (left.length) unit.module.push(left.length === inner.declarations.length ? s : withDeclarations(s, inner, left));
      continue;
    }
    const made = t.isExportDefaultDeclaration(s) && !unit.file.endsWith('.vue') ? madeBy(s.declaration, s, s) : null;
    if (made) {
      unit.components.push({ ...made, exported: true, isDefault: true, defaultOnly: true });
      continue;
    }
    if (t.isExportDefaultDeclaration(s) && (unit.file.endsWith('.vue') || (t.isCallExpression(s.declaration) && names.of(s.declaration.callee) === 'defineComponent'))) {
      report.loseAll('vue-component-made', 'This component is not written out as an object of options, or has no template, so what it does cannot be told.', s);
      continue;
    }
    vueInModule(s, names, report);
    unit.module.push(s);
  }

  /** `defineComponent({ … })`, here or as the value of a constant */
  function madeBy(node: t.Node, at: t.Node, s: t.Statement, called = componentName(unit.file)): FormComponent | null {
    const call = unwrap(node);
    if (!t.isCallExpression(call) || names.of(call.callee) !== 'defineComponent' || call.arguments.length !== 1) return null;
    const [first] = call.arguments;
    const options = t.isExpression(first) ? unwrap(first) : null;
    if (!t.isObjectExpression(options)) return null;
    report.took(at, node, call, call.callee, first, options);
    const as = exported.get(called);
    const { defaultOnly: _, ...made } = component(options, called);
    return { ...made, exported: exported.has(called) || t.isExportNamedDeclaration(s), ...(as ? { exportedAs: as } : {}), isDefault: false };
  }

  function hook(name: string, fn: t.Function, at: t.Node): void {
    report.took(at, fn, 'id' in fn ? fn.id : null);
    const read = composables.read(fn, name, unit.file, report);
    unit.hooks.push({ ...read.hook, exported: exported.has(name) || t.isExportNamedDeclaration(at) || t.isExportDefaultDeclaration(at), ...(exported.get(name) ? { exportedAs: exported.get(name)! } : {}) });
  }

  function declarator(d: t.VariableDeclarator, s: t.Statement): boolean {
    if (!t.isIdentifier(d.id) || !d.init) return false;
    const { name } = d.id;
    const init = unwrap(d.init);
    if (isFunc(init) && composables.isComposable(unit.file, init, name)) {
      report.took(d, d.id, d.init);
      hook(name, init, s);
      return true;
    }
    const made = madeBy(init, d, s, name);
    if (made) {
      report.took(d.id, d.init);
      unit.components.push(made);
      return true;
    }
    const context = contextOf(d, name, s);
    if (context) {
      report.leftOut(d);
      unit.contexts.push(context);
      return true;
    }
    const vue = t.isCallExpression(init) ? names.of(init.callee) : null;
    if (vue && /^(?:ref|shallowRef|reactive|shallowReactive|computed|customRef|readonly)$/.test(vue)) {
      report.loseAll('vue-shared-state', `${name} is state outside any component, shared by all that use it; the form has state in components and composables, and contexts for what they share.`, d);
      return true;
    }
    return false;
  }

  /** The type of a context, with the functions its providers give to set the refs that others write. */
  function withWhatIsGiven(type: t.TSType, name: string): t.TSType {
    const typed = { type, file: unit.file };
    const gives = composables.elsewhere.underContext(name).written.size || leavesOpen(typed, composables.files) ? composables.providedAs(name, typed) : null;
    const setters = new Map(gives?.is === 'object' ? [...gives.members].flatMap(([key, x]): [string, string][] => (x.is === 'ref' && x.set !== undefined ? [[key, x.set]] : [])) : []);
    const { members } = membersOfType(typed, composables.files);
    const kept = asKept(typed, gives, composables.files);
    return setters.size ? withSetterTypes(kept, setters, (key) => heldType(members.get(key)?.type?.type ?? null)) : kept;
  }

  /** `export const TabsKey: InjectionKey<Tabs> = Symbol('tabs')` */
  function contextOf(d: t.VariableDeclarator, name: string, s: t.Statement): FormContext | null {
    const written = t.isIdentifier(d.id) && t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : t.isTSAsExpression(d.init) ? d.init.typeAnnotation : null;
    const init = unwrap(d.init!);
    const symbol = t.isCallExpression(init) && t.isIdentifier(init.callee, { name: 'Symbol' }) && (!init.arguments.length || (init.arguments.length === 1 && isStill(init.arguments[0]!)));
    if (!symbol || !(contextTyped(d) || isInjectionKey(name, unit.file, composables))) return null;
    const type = typeArgumentsOf(written)[0] ?? null;
    const fallback = sharedFallback(name, unit.file, composables);
    const holds = type && withWhatIsGiven(type, name);
    // `InjectionKey<Group>` with `inject(groupKey, null)`: what is found by the key is a Group or null
    const orNull = holds !== null && t.isNullLiteral(fallback) && !(t.isTSUnionType(holds) && holds.types.some((x) => t.isTSNullKeyword(x)));
    return { name, exported: t.isExportNamedDeclaration(s) || exported.has(name), type: orNull ? t.tsUnionType([holds, t.tsNullKeyword()]) : holds, fallback, at: report.at(d) };
  }
}

/** Code outside the component that calls Vue itself (`defineAsyncComponent`, `h`): the form has no such functions. */
function vueInModule(node: t.Node, names: VueNames, report: Report): void {
  walkCode(node, {
    name(n, place) {
      if (place.role === 'declare' || inScope(place.scope, n.name)) return;
      const m = names.meaning(n.name);
      if (m?.is === 'api') report.loseAll('vue-module-api', `${m.name} of Vue is used outside the component here, and the form has no reading for that.`, n);
    },
  });
}

/** An import from a file Morph writes, as what that file stands for; any other import as it is. */
function counterpart(i: FormImport, file: string, files: Files, report: Report, at: t.Node): FormImport[] {
  const from = files.resolve(file, i.from);
  const own = from ? ownFile(files.text(from) ?? '') : null;
  if (own !== 'motion-layout' && own !== 'slot' && own !== 'controlled' && own !== 'default-value') return [i];
  report.trust('vue-own-file', `${i.local} comes from a file Morph writes: ${STANDS_FOR[own]}.`, at);
  // the directives were read as motion props where they stand
  return own === 'slot' && i.imported === 'Slot' ? [{ ...i, from: '@radix-ui/react-slot' }] : [];
}

/**
 * Imports the form has other words for: `motion.div` is an element with motion, so nothing needs `motion` itself, and a
 * maker that was written out is called by nobody.
 */
function withoutIdleImports(unit: FormUnit): void {
  const used = new Set<string>();
  walkUnit(unit, {
    name: (n, place) => void (place.role !== 'declare' && used.add(n.name)),
    node: (n) => void (n.kind === 'component' && used.add(n.name.split('.')[0]!)),
  });
  unit.imports = unit.imports.filter((i) => used.has(i.local) || i.typeOnly || !(isMotionPackage(i.from) || isMaker(i.from, i.imported) || gathersProps(i.from, i.imported) || isWrittenOut(i.from, i.imported)));
}
