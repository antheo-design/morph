import * as t from '@babel/types';
import { bare, isUse, walk } from './forms.js';
import { localValues } from './local-values.js';
import { isPageObject } from './receivers.js';
import type { Declaration, UnitScope } from './scope.js';
import { CALLBACK_METHODS, CHANGING_METHODS, DATA_ONLY_METHODS, FRESH, FUNCTION_RESULTS, METHOD_RESULTS, NEW_EACH_TIME, VALUE_CONSTRUCTORS } from './standard.js';

/**
 * Whether a helper of the project only works something out: `clamp(value, min, max)`. Calling one cannot lead back to
 * the parent or to a store, so nothing the component is given can be another value afterwards.
 *
 * This only knows what it can see for certain. Every call in the helper has to be a function of the language, a method
 * of a text, number or new list, or another helper of this kind, and it may write to its own names only. A function it
 * is given is never called by it, because that would be a call of a name that is none of these.
 */
export function onlyWorksOut(name: string, file: UnitScope, inside: ReadonlySet<t.Node> = new Set()): boolean {
  const helper = file.declaration(name);
  if (!helper?.node) return false;
  // one that calls itself does what the rest of it does
  if (inside.has(helper.node)) return true;
  const known = cache.get(helper.node);
  if (known !== undefined) return known;
  const works = check(helper, new Set([...inside, helper.node]));
  // inside a circle the answer still depends on the helpers around it
  if (!inside.size) cache.set(helper.node, works);
  return works;
}

const cache = new WeakMap<t.Node, boolean>();

function check({ node, home }: Declaration, inside: ReadonlySet<t.Node>): boolean {
  const code = bare(node!);
  if (!t.isFunction(code) || code.async || code.generator) return false;
  const scope = home.outside;
  const locals = localValues(code);
  const { own, held } = namesIn(code);
  const isGlobal = (name: string): boolean => !own.has(name) && scope.lookup(name).kind === 'global';
  const fullName = (at: t.Node): string | null => {
    const names: string[] = [];
    let from = bare(at);
    for (; t.isMemberExpression(from) && !from.computed && t.isIdentifier(from.property); from = bare(from.object)) names.unshift(from.property.name);
    return t.isIdentifier(from) && isGlobal(from.name) ? [from.name, ...names].join('.') : null;
  };
  /** what a method that asks a function calls: one written here, or one of the language */
  const isSeen = (given: t.Node): boolean => t.isLiteral(bare(given)) || t.isFunction(bare(given)) || FUNCTION_RESULTS.has(fullName(given) ?? '');
  /** a list the helper made itself, by writing it out or with a method that gives a new one */
  const isOwnList = (at: t.Node): boolean => {
    const value = bare(at);
    if (t.isArrayExpression(value)) return true;
    if (t.isIdentifier(value)) return held.has(value.name) && held.get(value.name)!.every((v) => !t.isIdentifier(bare(v)) && isOwnList(v));
    if (!t.isCallExpression(value)) return false;
    const callee = bare(value.callee);
    return ['Array.from', 'Array.of', 'Object.keys', 'Object.values', 'Object.entries'].includes(fullName(callee) ?? '') || (t.isMemberExpression(callee) && t.isIdentifier(callee.property) && FRESH.has(callee.property.name) && !callee.computed);
  };
  const isFine = (call: t.CallExpression | t.OptionalCallExpression | t.NewExpression): boolean => {
    const callee = bare(call.callee);
    const global = fullName(callee);
    if (t.isNewExpression(call)) return global !== null && (VALUE_CONSTRUCTORS.has(global) || global === 'Date');
    if (global !== null && (FUNCTION_RESULTS.has(global) || NEW_EACH_TIME.has(global))) return (global !== 'Array.from' && !global.startsWith('$')) || call.arguments.length < 2 || isSeen(call.arguments[1]!);
    if (t.isIdentifier(callee)) return !own.has(callee.name) && onlyWorksOut(callee.name, home, inside);
    if (!(t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property)) return false;
    const { name } = callee.property;
    if (CHANGING_METHODS.has(name)) return isOwnList(callee.object) && (name !== 'sort' || call.arguments.every(isSeen));
    // `api.get()` may be a function of its own, where `value.trim()` is one of the language
    if (!METHOD_RESULTS.has(name) || isPageObject(callee.object, scope, locals)) return false;
    return (!DATA_ONLY_METHODS.has(name) || isOwnList(callee.object)) && (!CALLBACK_METHODS.has(name) || call.arguments.every(isSeen));
  };
  let works = true;
  walk(code, (n, parent) => {
    if (!works) return false;
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n)) works = isFine(n);
    else if (t.isAssignmentExpression(n)) works = t.isIdentifier(n.left) && own.has(n.left.name);
    else if (t.isUpdateExpression(n)) works = t.isIdentifier(n.argument) && own.has(n.argument.name);
    else if (t.isUnaryExpression(n, { operator: 'delete' }) || t.isTaggedTemplateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isThisExpression(n) || t.isJSX(n)) works = false;
    else if (t.isForOfStatement(n) || t.isForInStatement(n)) works = t.isVariableDeclaration(n.left);
    else if (t.isIdentifier(n) && isUse(n, parent)) works = own.has(n.name) || scope.lookup(n.name).kind !== 'import' || onlyWorksOut(n.name, home, inside);
    return works;
  });
  return works;
}

/** The names a function declares, its parameters included, and what the plain variables among them are ever given. */
function namesIn(code: t.Node): { own: ReadonlySet<string>; held: ReadonlyMap<string, readonly t.Node[]> } {
  const own = new Set<string>();
  const held = new Map<string, t.Node[]>();
  const unsure = new Set<string>();
  const add = (pattern: t.Node): void => {
    for (const name of Object.keys(t.getBindingIdentifiers(pattern))) {
      // two variables with one name, a parameter, or a part of something: what it holds is not looked for
      unsure.add(name);
      own.add(name);
    }
  };
  walk(code, (n) => {
    if (t.isFunction(n)) n.params.forEach(add);
    if (t.isFunctionDeclaration(n) && n.id) add(n.id);
    if (t.isCatchClause(n) && n.param) add(n.param);
    if (t.isVariableDeclarator(n)) {
      if (!t.isIdentifier(n.id) || !n.init || own.has(n.id.name)) add(n.id);
      else held.set(n.id.name, [n.init]), own.add(n.id.name);
    }
    if (t.isAssignmentExpression(n) && t.isIdentifier(n.left)) {
      if (n.operator === '=' && held.has(n.left.name)) held.get(n.left.name)!.push(n.right);
      else unsure.add(n.left.name);
    }
  });
  for (const name of unsure) held.delete(name);
  return { own, held };
}
