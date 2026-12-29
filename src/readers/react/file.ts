import * as t from '@babel/types';
import { atOf, within } from '../../form/at.js';
import { checkForm, undeclared } from '../../form/check.js';
import { freeNames } from '../../form/rename.js';
import { childrenOf, declaredBy, inScope, namesOf, unwrap } from '../../form/scope.js';
import type { FormImport, FormReader, FormUnit, ReaderInput } from '../../form/types.js';
import { walkCode, walkUnit } from '../../form/walk.js';
import { parseSource } from '../../analyzer/parse.js';
import { Account } from './account.js';
import { neutral } from './code.js';
import { readComponent, readCustomHook, type Exported, type FoundComponent } from './component.js';
import { isHookName } from './hook-names.js';
import { Imports } from './imports.js';
import { Reading, type AnyFunction, type FileReading } from './reading.js';
import { outsideTypes } from './outside-types.js';
import { callsOf, ownFunctions, readOwnFunctions } from './own-functions.js';
import { changingNames } from './steady.js';
import { givesMarkup } from './view.js';

export interface ReadFile {
  unit: FormUnit;
  /** how many syntax nodes the file has, and how many of them neither the form nor `unread` holds (always none; see Account) */
  nodes: number;
}

/** Reads a React file (.tsx, .jsx, .ts, .js) into the neutral form. */
export const readReact: FormReader = (input) => readReactFile(input).unit;

export function readReactFile({ file, code, files }: ReaderInput): ReadFile {
  const ast = parseSource(code, file);
  const account = new Account(ast);
  // before anything is renamed or replaced
  const own = ownFunctions(ast.program.body, code);
  const outside = freeNames(ast.program);
  const statements = ast.program.body;
  // `'use client'` tells a bundler where the file runs
  ast.program.directives.forEach((d) => account.leftOut(d));
  const imports = new Imports();
  const types: t.Statement[] = [];
  for (const s of statements) {
    if (t.isImportDeclaration(s)) {
      imports.add(s);
      account.leftOut(s);
    }
    const declared = t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s;
    if (t.isTSTypeAliasDeclaration(declared) || t.isTSInterfaceDeclaration(declared)) {
      types.push(s);
      account.took(s, declared);
    }
  }
  const reading: FileReading = {
    file,
    imports,
    account,
    contexts: new Set(),
    helpers: new Map(),
    animated: new Map(),
    reactHooks: new Set(),
    functions: new Map(),
    changing: changingNames(ast.program),
    components: new Set(),
    typeNames: outsideTypes(ast.program, file, files),
    moduleTypes: new Map(),
    unread: [],
    trusted: [],
  };
  const exports = exportsOf(statements);
  const parts = sortStatements(statements, exports, reading);

  const unit: FormUnit = { file, source: 'react', reads: 'snapshot', imports: [], module: [], types, contexts: parts.contexts, components: [], hooks: [], styles: [], unread: reading.unread, trusted: reading.trusted };
  for (const h of parts.hooks) unit.hooks.push(readCustomHook(h.name, h.fn, h.exported, h.at, reading));
  for (const c of parts.components) unit.components.push(readComponent(c.found, c.exported, reading));
  // module code last: a helper that every view has read in place is not needed any more
  const module = new Reading(reading);
  const kept = parts.module.filter((m) => !m.helper);
  for (const m of kept) unit.module.push(neutral(m.statement, module));
  for (const c of unit.contexts) if (c.fallback) c.fallback = neutral(c.fallback, module);
  const helpers = parts.module.filter((m) => m.helper);
  for (let more = true; more; ) {
    more = false;
    const read = namesReadBy(unit);
    for (const m of helpers.splice(0)) {
      if (exports.of(m.helper!).exported || read.has(m.helper!)) {
        unit.module.push(neutral(m.statement, module));
        more = true;
      } else helpers.push(m);
    }
  }
  for (const m of helpers) account.took(m.statement, ...childrenOf(m.statement), reading.helpers.get(m.helper!), ...(t.isVariableDeclaration(m.statement) ? m.statement.declarations.flatMap((d) => [d.id, d.init]) : []));

  account.holds(unit);
  const covered = (node: t.Node): boolean => {
    const at = atOf(node, file);
    return reading.unread.some((u) => within(at, u.at));
  };
  for (const node of account.missing(covered)) {
    reading.unread.push({ code: 'react-not-read', message: `This ${wordsOf(node.type)} is code the reader has no place for in the form.`, at: atOf(node, file) });
  }
  readOwnFunctions(unit, own);
  unit.imports = importsNeeded(imports.list, unit, reading.reactHooks);
  if (!unit.trusted?.length) delete unit.trusted;
  if (reading.unread.length) return { unit, nodes: account.size };
  // the reader's own mistakes, should it make one: a form nobody warned about has to be sound
  const lost = [...undeclared(unit)].filter((n) => !outside.has(n) && !WRITTEN_BY_THE_READER.has(n) && !callsOf(own).has(n)).map((n) => `The form reads ${n}, which the file does not have.`);
  for (const problem of [...checkForm(unit), ...lost]) reading.unread.push({ code: 'react-reader-mistake', message: `The reader misread this file. ${problem}`, at: atOf(ast.program, file) });
  return { unit, nodes: account.size };
}

/** Names of the language in code the reader makes itself (props.ts). */
const WRITTEN_BY_THE_READER = new Set(['Object']);

/** `JSXSpreadChild` as `jsx spread child`. */
const wordsOf = (type: string): string => type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

interface Exports {
  of(name: string): Exported;
}

/** What the file exports, under which name. A component or hook has room for one name; `lists` says the others. */
function exportsOf(statements: readonly t.Statement[]): Exports {
  const named = new Map<string, string[]>();
  let byDefault: string | null = null;
  const add = (local: string, as: string): void => void named.set(local, [...(named.get(local) ?? []), as]);
  for (const s of statements) {
    if (t.isExportNamedDeclaration(s) && !s.source) {
      if (s.declaration) for (const n of s.declaration.type === 'VariableDeclaration' ? s.declaration.declarations.flatMap((d) => namesOf(d.id)) : declaredBy(s.declaration)) add(n, n);
      for (const x of s.specifiers) {
        if (!t.isExportSpecifier(x)) continue;
        if (exportedName(x) === 'default') byDefault = x.local.name;
        else add(x.local.name, exportedName(x));
      }
    }
    if (t.isExportDefaultDeclaration(s)) {
      const d = unwrap(s.declaration);
      if (t.isIdentifier(d)) byDefault = d.name;
      else if ((t.isFunctionDeclaration(d) || t.isClassDeclaration(d)) && d.id) byDefault = d.id.name;
    }
  }
  return {
    of(name) {
      const names = named.get(name);
      const as = names?.includes(name) ? name : names?.[0];
      const isDefault = byDefault === name;
      return { exported: as !== undefined || isDefault, isDefault, ...(isDefault && as === undefined ? { defaultOnly: true as const } : {}), ...(as !== undefined && as !== name ? { exportedAs: as } : {}) };
    },
  };
}

const exportedName = (x: t.ExportSpecifier): string => (t.isIdentifier(x.exported) ? x.exported.name : x.exported.value);

/** An export list without what the form says of its components, hooks and contexts themselves. Null when nothing is left. */
function listLeft(s: t.ExportNamedDeclaration, parts: Parts): t.ExportNamedDeclaration | null {
  const said = new Set<string>();
  for (const { found, exported } of parts.components) {
    if (exported.isDefault) said.add(`${found.name} default`);
    if (exported.exported && !exported.defaultOnly) said.add(`${found.name} ${exported.exportedAs ?? found.name}`);
  }
  for (const h of parts.hooks) said.add(`${h.name} ${h.exported.exportedAs ?? h.name}`);
  for (const c of parts.contexts) said.add(`${c.name} ${c.name}`);
  const specifiers = s.specifiers.filter((x) => !t.isExportSpecifier(x) || !said.has(`${x.local.name} ${exportedName(x)}`));
  return specifiers.length ? { ...s, specifiers } : null;
}

interface Parts {
  contexts: FormUnit['contexts'];
  components: { found: FoundComponent; exported: Exported }[];
  hooks: { name: string; fn: AnyFunction; exported: Exported; at: t.Node }[];
  /** everything else, in order; `helper` names a function that returns markup and is only one when it is not read in place */
  module: { statement: t.Statement; helper: string | null }[];
}

function sortStatements(statements: readonly t.Statement[], exports: Exports, file: FileReading): Parts {
  const parts: Parts = { contexts: [], components: [], hooks: [], module: [] };
  const { account, imports } = file;
  const probe = new Reading(file);
  const inner = statements.flatMap((s) => (t.isExportNamedDeclaration(s) && s.declaration ? [s.declaration] : [s]));
  // what every name is, before any component is read
  const functions = new Map<string, AnyFunction>();
  for (const s of inner) {
    if (t.isFunctionDeclaration(s) && s.id) functions.set(s.id.name, s);
    if (t.isVariableDeclaration(s)) {
      for (const d of s.declarations) {
        if (!t.isIdentifier(d.id)) continue;
        const init = d.init && unwrap(d.init);
        if (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) functions.set(d.id.name, init);
        const written = t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : d.init;
        if (written) file.moduleTypes.set(d.id.name, written);
        if (t.isCallExpression(init) && imports.react(init.callee) === 'createContext') file.contexts.add(d.id.name);
        const animated = animatedOf(init, imports);
        if (animated) file.animated.set(d.id.name, animated);
      }
    }
  }
  file.functions = functions;
  const { called, shown } = usedIn(inner, imports);
  for (const [name, fn] of functions) {
    file.moduleTypes.set(name, functionTypeOf(fn));
    // `Icon('M4 2h8')` calls a helper that happens to have a capital
    if (!called.has(name) && (shown.has(name) || isComponent(name, fn, imports))) file.components.add(name);
    else if (/^[A-Z].*[a-z]/.test(name) && !called.has(name) && exports.of(name).exported) {
      file.trusted.push({ code: 'react-capital-function', message: `${name} returns no markup and calls no hook, and nothing in this file shows or calls it. It is read as a function; as a component that returns only text it would have to be shown here, or return an element.`, at: atOf(fn, file.file) });
    }
  }
  for (let found = true; found; ) {
    found = false;
    for (const [name, fn] of functions) {
      if (file.components.has(name) || isHookName(name) || file.helpers.has(name) || !givesMarkup(fn, probe)) continue;
      file.helpers.set(name, fn);
      found = true;
    }
  }
  const aliases = aliasesOf(inner, functions, imports);
  const lists = new Set<t.Statement>();
  for (const { statement, s } of statements.map((statement, i) => ({ statement, s: inner[i]! }))) {
    if (t.isImportDeclaration(s) || t.isTSTypeAliasDeclaration(s) || t.isTSInterfaceDeclaration(s) || t.isEmptyStatement(s)) {
      if (t.isEmptyStatement(s)) account.took(s);
      continue;
    }
    if (t.isExportNamedDeclaration(s) && !s.source && !s.declaration) {
      lists.add(s);
      parts.module.push({ statement: s, helper: null });
      continue;
    }
    if (t.isExportDefaultDeclaration(s)) {
      readDefault(s, parts, file, functions, statement);
      continue;
    }
    if (statement !== s) account.took(statement);
    if (t.isFunctionDeclaration(s) && s.id) {
      const { name } = s.id;
      if (aliases.has(name)) continue;
      if (isHookName(name)) parts.hooks.push({ name, fn: s, exported: exports.of(name), at: s });
      else if (file.components.has(name)) parts.components.push({ found: { name, fn: s, propsType: null, forwardsRef: false, refType: null, memo: false, at: s }, exported: exports.of(name) });
      else parts.module.push({ statement, helper: file.helpers.has(name) ? name : null });
      continue;
    }
    if (t.isClassDeclaration(s) && s.id && isClassComponent(s, imports)) {
      file.unread.push({ code: 'react-class-component', message: `${s.id.name} is a class component. Only function components are read; write it as a function.`, at: atOf(s, file.file) });
      continue;
    }
    if (isNameForTools(s)) {
      account.leftOut(s);
      continue;
    }
    if (!t.isVariableDeclaration(s)) {
      parts.module.push({ statement, helper: null });
      continue;
    }
    // one declaration can hold a component and a constant, so each declarator is sorted alone
    const left = s.declarations.filter((d) => !readDeclarator(d, s, parts, exports, file, functions, aliases));
    account.took(s);
    if (!left.length) continue;
    const declaration = left.length === s.declarations.length ? s : { ...s, declarations: left };
    const only = left.length === 1 && t.isIdentifier(left[0]!.id) ? left[0]!.id.name : null;
    parts.module.push({ statement: statement === s ? declaration : ({ ...statement, declaration } as t.ExportNamedDeclaration), helper: only && file.helpers.has(only) ? only : null });
  }
  parts.module = parts.module.flatMap((m) => {
    if (!lists.has(m.statement)) return [m];
    account.leftOut(m.statement);
    const left = listLeft(m.statement as t.ExportNamedDeclaration, parts);
    return left ? [{ statement: left, helper: null }] : [];
  });
  return parts;
}

/** Whether a declarator is a component, hook, context or animated element, which is then read as that. */
function readDeclarator(d: t.VariableDeclarator, s: t.VariableDeclaration, parts: Parts, exports: Exports, file: FileReading, functions: Map<string, AnyFunction>, aliases: Map<string, string>): boolean {
  const { account, imports } = file;
  if (!t.isIdentifier(d.id) || !d.init) return false;
  const { name } = d.id;
  const init = unwrap(d.init);
  if (t.isCallExpression(init) && imports.react(init.callee) === 'createContext') {
    const type = init.typeParameters?.params[0];
    const [fallback] = init.arguments;
    account.took(d, d.id, init, init.callee, ...(t.isMemberExpression(init.callee) ? [init.callee.object, init.callee.property] : []));
    parts.contexts.push({ name, exported: exports.of(name).exported, type: t.isTSType(type) ? type : null, fallback: t.isExpression(fallback) ? fallback : null, at: atOf(d, file.file) });
    return true;
  }
  // it is read as the component it is wrapped into
  if (aliases.has(name)) {
    account.took(d, d.id);
    return true;
  }
  const animated = file.animated.get(name);
  if (animated && !exports.of(name).exported) {
    account.leftOut(d);
    return true;
  }
  if (isHookName(name) && functions.has(name)) {
    account.took(d, d.id);
    parts.hooks.push({ name, fn: functions.get(name)!, exported: exports.of(name), at: s });
    return true;
  }
  const written = t.isTSTypeAnnotation(d.id.typeAnnotation) ? propsOfComponentType(d.id.typeAnnotation.typeAnnotation) : null;
  const found = componentOf(name, init, written, d, file, functions, aliases);
  if (!found) return false;
  account.took(d, d.id);
  file.components.add(name);
  parts.components.push({ found, exported: exports.of(name) });
  return true;
}

function readDefault(s: t.ExportDefaultDeclaration, parts: Parts, file: FileReading, functions: Map<string, AnyFunction>, statement: t.Statement): void {
  const { account } = file;
  const d = unwrap(s.declaration);
  if (t.isIdentifier(d)) {
    // a component says itself that it is the default; anything else has the statement for it
    if (file.components.has(d.name)) return account.took(s, d);
    return void parts.module.push({ statement, helper: null });
  }
  const name = t.isFunctionDeclaration(d) && d.id ? d.id.name : defaultName(file);
  const exported: Exported = { exported: true, isDefault: true, defaultOnly: true };
  if (t.isFunctionDeclaration(d) && isHookName(name)) {
    account.took(s);
    return void parts.hooks.push({ name, fn: d, exported: { exported: true, isDefault: false, exportedAs: 'default' }, at: s });
  }
  if (t.isClassDeclaration(d) && isClassComponent(d, file.imports)) {
    return void file.unread.push({ code: 'react-class-component', message: 'The default export is a class component. Only function components are read; write it as a function.', at: atOf(s, file.file) });
  }
  if (t.isFunctionDeclaration(d) && isComponent(name, d, file.imports)) {
    account.took(s);
    return void parts.components.push({ found: { name, fn: d, propsType: null, forwardsRef: false, refType: null, memo: false, at: s }, exported });
  }
  if (t.isExpression(d)) {
    // `export default memo(Card)` is Card
    const inner = unwrapped(d, file, functions);
    if (inner?.alias && parts.components.some((c) => c.found.name === inner.alias)) {
      account.took(s);
      const c = parts.components.find((x) => x.found.name === inner.alias)!;
      c.found.memo ||= inner.memo;
      c.exported = { ...c.exported, isDefault: true, ...(c.exported.exported ? {} : { exported: true, defaultOnly: true }) };
      return;
    }
    const found = componentOf(name, d, null, s, file, functions, new Map());
    if (found) {
      account.took(s);
      return void parts.components.push({ found, exported });
    }
  }
  parts.module.push({ statement, helper: null });
}

/** A default export without a name is called after its file: `price-card.tsx` gives PriceCard. */
function defaultName(file: FileReading): string {
  const base = (file.file.split(/[\\/]/).pop() ?? '').replace(/\.\w+$/, '');
  const name = base.replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_, _gap, c: string) => c.toUpperCase());
  return /^[A-Z]/.test(name) ? name : 'Default';
}

/** A component is a function with a capital name that returns markup or nothing, or calls hooks. Any function a tag names is one. */
function isComponent(name: string, fn: AnyFunction, imports: Imports): boolean {
  if (!/^[A-Z]/.test(name) || fn.generator) return false;
  if (/^[A-Z0-9_]+$/.test(name) && name.length > 1 && name.includes('_')) return false;
  let shows = t.isExpression(fn.body) && (t.isNullLiteral(unwrap(fn.body)) || t.isIdentifier(unwrap(fn.body), { name: 'children' }));
  walkCode(fn as t.Node, {
    enter(n) {
      if (t.isJSXElement(n) || t.isJSXFragment(n)) shows = true;
      if (t.isFunction(n) && n !== fn) return shows ? false : undefined;
      if (t.isCallExpression(n) && ((t.isIdentifier(n.callee) && isHookName(n.callee.name)) || MAKES_MARKUP.has(imports.react(n.callee) ?? ''))) shows = true;
      if (t.isReturnStatement(n) && n.argument && (t.isNullLiteral(unwrap(n.argument)) || t.isIdentifier(unwrap(n.argument), { name: 'children' }))) shows = true;
      return undefined;
    },
  });
  return shows;
}

const MAKES_MARKUP = new Set(['createPortal', 'createElement', 'cloneElement']);

/** The names a file calls as functions, and those it shows as tags. */
function usedIn(statements: readonly t.Statement[], imports: Imports): { called: Set<string>; shown: Set<string> } {
  const called = new Set<string>();
  const shown = new Set<string>();
  for (const s of statements) {
    walkCode(s as t.Node, {
      enter(n, place) {
        const outside = (id: t.Node | undefined): id is t.Identifier | t.JSXIdentifier => (t.isIdentifier(id) || t.isJSXIdentifier(id)) && !inScope(place.scope, id.name);
        if (t.isJSXOpeningElement(n) && outside(n.name)) shown.add(n.name.name);
        if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n)) return;
        if (outside(n.callee)) called.add(n.callee.name);
        if (imports.react(n.callee) === 'createElement' && outside(n.arguments[0])) shown.add(n.arguments[0].name);
      },
    });
  }
  return { called, shown };
}

interface Unwrapped {
  fn: AnyFunction | null;
  /** the component of the file that is wrapped by name (`memo(CardBase)`) */
  alias: string | null;
  propsType: t.TSType | null;
  forwardsRef: boolean;
  refType: t.TSType | null;
  wrapped: boolean;
  memo: boolean;
}

/**
 * Takes off `memo`, `forwardRef` and the like, which change when React renders and how a ref arrives, not what the component does.
 * Where rendering again does show, `readComponent` says so.
 */
function unwrapped(expr: t.Expression, file: FileReading, functions: Map<string, AnyFunction>): Unwrapped | null {
  const e = unwrap(expr);
  if (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) return { fn: e, alias: null, propsType: null, forwardsRef: false, refType: null, wrapped: false, memo: false };
  if (t.isIdentifier(e)) return functions.has(e.name) || file.components.has(e.name) ? { fn: functions.get(e.name) ?? null, alias: e.name, propsType: null, forwardsRef: false, refType: null, wrapped: false, memo: false } : null;
  if (!t.isCallExpression(e)) return null;
  const wrapper = file.imports.wrapper(e.callee);
  const [first, second] = e.arguments;
  if (!wrapper || !t.isExpression(first)) return null;
  const inside = unwrapped(first, file, functions);
  if (!inside) return null;
  file.account.took(e, e.callee, ...(t.isMemberExpression(e.callee) ? [e.callee.object, e.callee.property] : []), t.isIdentifier(unwrap(first)) ? unwrap(first) : null);
  if (second) file.unread.push({ code: 'react-memo-compare', message: 'memo is given its own comparison, so the component can keep showing old props. The form has no place for that.', at: atOf(second, file.file) });
  const types = e.typeParameters?.params ?? [];
  const type = wrapper === 'forwardRef' ? types[1] : types[0];
  const held = wrapper === 'forwardRef' ? types[0] : null;
  return { ...inside, wrapped: true, memo: inside.memo || wrapper === 'memo', refType: t.isTSType(held) ? held : inside.refType, forwardsRef: inside.forwardsRef || wrapper === 'forwardRef', propsType: (t.isTSType(type) && !t.isTSTypeQuery(type) ? type : null) ?? inside.propsType };
}

function componentOf(name: string, init: t.Expression, written: t.TSType | null, at: t.Node, file: FileReading, functions: Map<string, AnyFunction>, aliases: Map<string, string>): FoundComponent | null {
  if (t.isIdentifier(init)) return null;
  if (!t.isCallExpression(init) && !(functions.get(name) && file.components.has(name))) return null;
  const inside = unwrapped(init, file, functions);
  if (!inside?.fn || (inside.alias && aliases.get(inside.alias) !== name)) return null;
  return { name, fn: inside.fn, propsType: inside.propsType ?? written, forwardsRef: inside.forwardsRef, refType: inside.refType, memo: inside.memo, at };
}

/** Functions that are only there to be wrapped (`const Card = memo(CardBase)`): they are read as the component they become. */
function aliasesOf(statements: readonly t.Statement[], functions: Map<string, AnyFunction>, imports: Imports): Map<string, string> {
  const wraps = new Map<string, string>();
  const uses = new Map<string, number>();
  for (const s of statements) {
    walkCode(s as t.Node, { name: (n, place) => void (place.role === 'read' && functions.has(n.name) && uses.set(n.name, (uses.get(n.name) ?? 0) + 1)) });
    if (!t.isVariableDeclaration(s)) continue;
    for (const d of s.declarations) {
      let e = d.init && unwrap(d.init);
      let wrapped = false;
      while (t.isCallExpression(e) && imports.wrapper(e.callee) && t.isExpression(e.arguments[0])) {
        e = unwrap(e.arguments[0]);
        wrapped = true;
      }
      if (wrapped && t.isIdentifier(e) && t.isIdentifier(d.id) && functions.has(e.name)) wraps.set(e.name, d.id.name);
    }
  }
  for (const name of [...wraps.keys()]) if (uses.get(name) !== 1) wraps.delete(name);
  return wraps;
}

/** `motion.create(X)`, `motion(X)` and `motion.custom(X)`: X. */
function animatedOf(init: t.Node | null | undefined, imports: Imports): t.Expression | null {
  if (!t.isCallExpression(init)) return null;
  const path = imports.motion(init.callee);
  const [first] = init.arguments;
  return path?.[0] === 'motion' && (path.length === 1 || path[1] === 'create' || path[1] === 'custom') && t.isExpression(first) ? first : null;
}

/** `FC<Props>`, `React.FunctionComponent<Props>`: Props. */
function propsOfComponentType(type: t.TSType): t.TSType | null {
  if (!t.isTSTypeReference(type)) return null;
  const name = t.isIdentifier(type.typeName) ? type.typeName.name : t.isTSQualifiedName(type.typeName) ? type.typeName.right.name : '';
  return /^(FC|FunctionComponent|VFC|ComponentType|ForwardRefRenderFunction)$/.test(name) ? (type.typeParameters?.params[name === 'ForwardRefRenderFunction' ? 1 : 0] ?? null) : null;
}

function isClassComponent(c: t.ClassDeclaration, imports: Imports): boolean {
  const react = imports.react(c.superClass);
  return react === 'Component' || react === 'PureComponent';
}

/** `Card.displayName = 'Card'` is read by React's developer tools only. */
function isNameForTools(s: t.Statement): boolean {
  if (!t.isExpressionStatement(s) || !t.isAssignmentExpression(s.expression)) return false;
  const { left } = s.expression;
  return t.isMemberExpression(left) && t.isIdentifier(left.property, { name: 'displayName' }) && t.isIdentifier(left.object) && /^[A-Z]/.test(left.object.name);
}

/** What calling a function of the file gives, when its type says. */
function functionTypeOf(fn: AnyFunction): t.TSType {
  const type = t.tsFunctionType(null, [], t.isTSTypeAnnotation(fn.returnType) ? fn.returnType : null);
  return type;
}

function namesReadBy(unit: FormUnit): Set<string> {
  const names = new Set<string>();
  walkUnit(unit, {
    name: (n, place) => void (place.role !== 'declare' && names.add(n.name)),
    node: (n) => void (n.kind === 'component' && !n.picks && names.add(n.name.split('.')[0]!)),
    step: (s) => void (s.kind === 'context' || s.kind === 'provide' ? names.add(s.context.split('.')[0]!) : undefined),
  });
  return names;
}

/**
 * The imports the form still reads. React's own are gone with the code they were for, unless code calls them (`Children`).
 * `hooks`: the ones that are still called, under their export name, which the file may have imported in another way.
 */
function importsNeeded(list: readonly FormImport[], unit: FormUnit, hooks: ReadonlySet<string>): FormImport[] {
  const read = namesReadBy(unit);
  const typed = typeNamesIn(unit);
  const kept = list.flatMap((i): FormImport[] => {
    if (i.imported === '' || (!i.typeOnly && read.has(i.local))) return [i];
    return typed.has(i.local) ? [{ ...i, typeOnly: true }] : [];
  });
  const missing = [...hooks].filter((h) => read.has(h) && !kept.some((i) => i.local === h && !i.typeOnly));
  return [...kept, ...missing.map((h): FormImport => ({ from: 'react', imported: h, local: h, typeOnly: false }))];
}

/** Names that types in the form speak of. */
function typeNamesIn(unit: FormUnit): Set<string> {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object' || value instanceof Map) return;
    if (Array.isArray(value)) return value.forEach(visit);
    const node = value as t.Node;
    let root: t.Node | null = t.isTSTypeReference(node) ? node.typeName : t.isTSExpressionWithTypeArguments(node) ? node.expression : t.isTSTypeQuery(node) ? node.exprName : null;
    while (t.isTSQualifiedName(root)) root = root.left;
    if (t.isIdentifier(root)) names.add(root.name);
    for (const [key, inner] of Object.entries(value)) if (key !== 'loc' && key !== 'at' && !key.endsWith('Comments')) visit(inner);
  };
  visit([unit.types, unit.module, unit.contexts, unit.components, unit.hooks]);
  return names;
}
