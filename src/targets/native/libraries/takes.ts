import * as t from '@babel/types';
import { parseSource } from '../../../analyzer/parse.js';
import { attributeOf } from '../elements/file.js';
import { NATIVE_RUNTIME } from '../runtime.generated.js';
import { jsxNameOf } from '../tree.js';

/**
 * What a part of a library does with the props it is given, read from the helper that stands in for it. Nothing is listed
 * by hand: a prop the helper does not read is one the person converting has to hear about.
 */
export interface Takes {
  /** the props it reads */
  read: ReadonlySet<string>;
  /** it hands them on to a component of a package, which may read any */
  any: boolean;
  /** it draws nothing at all, whatever it is given */
  nothing: boolean;
}

interface Found {
  read: Set<string>;
  any: boolean;
}

/** A helper's file: what each of its names is, here or in another helper. */
interface Module {
  functions: ReadonlyMap<string, t.Function>;
  /** `const A = B`, `Object.assign(A, { Input })` by `A` and `A.Input`, and `export { A as B }` */
  aliases: ReadonlyMap<string, string>;
  exports: ReadonlyMap<string, string>;
  imports: ReadonlyMap<string, { piece: string | null; name: string }>;
  types: ReadonlySet<string>;
  /** it gives everything of a package as well */
  open: boolean;
}

const modules = new Map<string, Module | null>();

function moduleOf(piece: string): Module | null {
  const known = modules.get(piece);
  if (known !== undefined) return known;
  const helper = NATIVE_RUNTIME[piece];
  if (!helper) return null;
  const [functions, aliases, exports, imports, types] = [new Map<string, t.Function>(), new Map<string, string>(), new Map<string, string>(), new Map<string, { piece: string | null; name: string }>(), new Set<string>()];
  const pieceOf = (from: string): string | null => (from.startsWith('./') ? from.slice(2) : null);
  const declare = (node: t.Statement | t.Declaration | t.Expression, isOut: boolean): void => {
    if (t.isFunctionDeclaration(node) && node.id) {
      functions.set(node.id.name, node);
      if (isOut) exports.set(node.id.name, node.id.name);
    } else if (t.isClassDeclaration(node) && node.id) {
      if (isOut) exports.set(node.id.name, node.id.name);
    } else if (t.isVariableDeclaration(node)) {
      for (const { id, init } of node.declarations) {
        if (!t.isIdentifier(id)) continue;
        if (isOut) exports.set(id.name, id.name);
        if (t.isFunction(init)) functions.set(id.name, init);
        else if (t.isIdentifier(init)) aliases.set(id.name, init.name);
        else if (t.isCallExpression(init) && t.isMemberExpression(init.callee) && t.isIdentifier(init.callee.property, { name: 'assign' })) {
          const [whole, parts] = init.arguments;
          if (t.isIdentifier(whole)) aliases.set(id.name, whole.name);
          else if (t.isFunction(whole)) functions.set(id.name, whole);
          if (t.isObjectExpression(parts)) for (const p of parts.properties) if (t.isObjectProperty(p) && t.isIdentifier(p.key) && t.isIdentifier(p.value)) aliases.set(`${id.name}.${p.key.name}`, p.value.name);
        }
      }
    } else if ((t.isTSInterfaceDeclaration(node) || t.isTSTypeAliasDeclaration(node)) && isOut) types.add(node.id.name);
  };
  let open = false;
  for (const statement of parseSource(helper.code, `${piece}.${helper.ext}`).program.body) {
    if (t.isImportDeclaration(statement)) {
      for (const s of statement.specifiers) imports.set(s.local.name, { piece: pieceOf(statement.source.value), name: t.isImportSpecifier(s) && t.isIdentifier(s.imported) ? s.imported.name : t.isImportDefaultSpecifier(s) ? 'default' : '*' });
    } else if (t.isExportAllDeclaration(statement)) open = true;
    else if (t.isExportNamedDeclaration(statement)) {
      if (statement.declaration) declare(statement.declaration, true);
      for (const s of statement.specifiers) {
        if (!t.isExportSpecifier(s) || !t.isIdentifier(s.exported)) continue;
        const as = s.exported.name;
        if (statement.source) {
          imports.set(`export ${as}`, { piece: pieceOf(statement.source.value), name: s.local.name });
          exports.set(as, `export ${as}`);
        } else exports.set(as, s.local.name);
        if (statement.exportKind === 'type' || s.exportKind === 'type') types.add(as);
      }
    } else if (t.isExportDefaultDeclaration(statement)) {
      const { declaration } = statement;
      if (t.isFunctionDeclaration(declaration)) {
        functions.set(declaration.id?.name ?? 'default', declaration);
        exports.set('default', declaration.id?.name ?? 'default');
      } else if (t.isIdentifier(declaration)) exports.set('default', declaration.name);
    } else declare(statement, false);
  }
  const made: Module = { functions, aliases, exports, imports, types, open };
  modules.set(piece, made);
  return made;
}

/** The function behind a name of a helper, through its aliases and imports. */
function functionOf(piece: string, name: string, isExport: boolean): { piece: string; node: t.Function } | null {
  const module = moduleOf(piece);
  let local = module && (isExport ? module.exports.get(name) : name);
  if (!module) return null;
  // `Command.Input` of a name that holds its parts
  if (!local && isExport && name.includes('.')) local = name;
  for (let steps = 0; local && steps < 10; steps++) {
    const node = module.functions.get(local);
    if (node) return { piece, node };
    const from = module.imports.get(local);
    if (from) return from.piece ? functionOf(from.piece, from.name, true) : null;
    local = module.aliases.get(local);
  }
  return null;
}

const taken = new Map<string, Takes | null>();

/** What a part takes; null when the helper gives it in another way than as a component of its own. */
export function takesOf(piece: string, part: string): Takes | null {
  const key = `${piece} ${part}`;
  const known = taken.get(key);
  if (known !== undefined) return known;
  const found = functionOf(piece, part, true);
  let made: Takes | null = null;
  if (found) {
    const into: Found = { read: new Set(), any: false };
    follow(found.piece, found.node, 0, into, new Set());
    made = { ...into, nothing: drawsNothing(found.node) };
  }
  taken.set(key, made);
  return made;
}

/** A part of a library that hands on what draws it (`moving`): its style, a function of its state, says what moves. */
export const movesByState = (node: t.JSXElement | undefined, host: { from: string; part?: string } | null | undefined): boolean => !!node && !!host?.part && !attributeOf(node, 'asChild') && !!takesOf(host.from.slice('helper:'.length), host.part)?.read.has('moving');

/** `return null;` and no more */
function drawsNothing(node: t.Function): boolean {
  return t.isBlockStatement(node.body) && node.body.body.length === 1 && t.isReturnStatement(node.body.body[0]) && t.isNullLiteral(node.body.body[0].argument);
}

/** Adds what a function reads of one of its parameters. */
function follow(piece: string, node: t.Function, index: number, into: Found, seen: Set<t.Node>): void {
  const param = node.params[index];
  if (!param || seen.has(node)) return;
  seen.add(node);
  const bound = t.isAssignmentPattern(param) ? param.left : param;
  if (t.isIdentifier(bound)) return reads(piece, node.body, bound.name, into, seen);
  if (t.isObjectPattern(bound)) pattern(piece, bound, node.body, into, seen);
}

/** `{ loop: _loop, align = 'start', ...props }`: a name with `_` before it is taken out and left there. */
function pattern(piece: string, bound: t.ObjectPattern, body: t.Node, into: Found, seen: Set<t.Node>): void {
  const left = new Set<string>();
  for (const property of bound.properties) {
    if (t.isRestElement(property)) {
      if (!t.isIdentifier(property.argument)) continue;
      const rest: Found = { read: new Set(), any: false };
      reads(piece, body, property.argument.name, rest, seen);
      for (const name of rest.read) if (!left.has(name)) into.read.add(name);
      into.any ||= rest.any;
      continue;
    }
    const name = t.isIdentifier(property.key) ? property.key.name : t.isStringLiteral(property.key) ? property.key.value : null;
    const local = t.isAssignmentPattern(property.value) ? property.value.left : property.value;
    if (name === null) continue;
    left.add(name);
    if (!t.isIdentifier(local) || !local.name.startsWith('_')) into.read.add(name);
  }
}

/** Adds what some code reads of an object it has by a name: its members, and what those read that it is handed to. */
function reads(piece: string, body: t.Node, name: string, into: Found, seen: Set<t.Node>): void {
  const is = (node: t.Node | null | undefined): boolean => t.isIdentifier(node, { name });
  const hand = (to: string, index: number): void => {
    const found = functionOf(piece, to, false);
    if (found) follow(found.piece, found.node, index, into, new Set(seen));
    else into.any = true;
  };
  t.traverse(body, {
    enter(node, ancestors) {
      if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && is(node.object)) {
        const { property } = node;
        const member = t.isStringLiteral(property) ? property.value : t.isIdentifier(property) && !node.computed ? property.name : null;
        if (member === null) into.any = true;
        else into.read.add(member);
      } else if (t.isJSXSpreadAttribute(node) && handed(node.argument, is)) {
        const opening = ancestors[ancestors.length - 1]?.node;
        if (t.isJSXOpeningElement(opening)) hand(jsxNameOf(opening.name), 0);
      } else if (t.isCallExpression(node)) {
        node.arguments.forEach((argument, i) => {
          if (is(argument) && t.isIdentifier(node.callee)) hand(node.callee.name, i);
        });
      } else if (t.isVariableDeclarator(node) && is(node.init) && t.isObjectPattern(node.id)) pattern(piece, node.id, body, into, seen);
    },
  });
}

/** `{...props}` and `{...(props as FloatingProps)}` */
const handed = (node: t.Expression, is: (node: t.Node) => boolean): boolean => is(t.isTSAsExpression(node) ? node.expression : node);

const given = new Map<string, Set<string>>();

/** The names a helper gives, values and types, by which an import asks for them. */
export function exportsOf(piece: string): ReadonlySet<string> {
  let names = given.get(piece);
  const module = moduleOf(piece);
  if (!names) given.set(piece, (names = new Set(module ? [...module.exports.keys(), ...module.types] : [])));
  return names;
}

export const gives = (piece: string, name: string): boolean => exportsOf(piece).has(name) || !!moduleOf(piece)?.open;
