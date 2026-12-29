import * as t from '@babel/types';
import { capitalize } from '../../form/live/attributes.js';
import { unwrap } from '../../form/scope.js';
import { isFunc } from '../../form/live/tree.js';
import type { Files } from './files.js';
import { contextName } from './names.js';

/** What a context is found by, and what the form calls it. */
export interface ContextKey {
  name: string;
  /** the file whose constant is the key; null for a text, which any file can write */
  file: string | null;
}

/** `'tabs'`, a constant that holds a text, or a constant that holds a symbol or an object nobody else has. */
export function keyOfContext(node: t.Node, file: string, files: Files): ContextKey | null {
  const n = unwrap(node);
  if (t.isStringLiteral(n)) return { name: contextName(n.value), file: null };
  if (!t.isIdentifier(n)) return null;
  const found = files.find(file, n.name);
  if (found?.in !== 'files' || !('declared' in found) || !t.isVariableDeclarator(found.declared.node)) return null;
  const { id, init } = found.declared.node;
  if (!init || !t.isIdentifier(id)) return null;
  const value = unwrap(init);
  if (t.isStringLiteral(value)) return { name: contextName(value.value), file: null };
  return isOwnKey(value) ? { name: id.name, file: found.declared.file } : null;
}

/** A call that hands something to the components inside, or asks for it. */
export interface ContextCall {
  does: 'provide' | 'ask';
  /** null for a key that is worked out while the page runs */
  key: ContextKey | null;
  /** the key as it is written, for one that is */
  written: t.Node | null;
  value: t.Node | null;
  /** what is handed over is a function that gives the value, and whoever asks gets such a function (`contextOf`) */
  live?: true;
}

/** `setContext(key, value)`, `getContext(key)`, and the two functions `createContext()` gives. */
export function contextCall(call: t.CallExpression, file: string, files: Files, api: string | null): ContextCall | null {
  const [first, second] = call.arguments;
  if (api === 'setContext' || api === 'getContext') {
    return { does: api === 'setContext' ? 'provide' : 'ask', key: first ? keyOfContext(first, file, files) : null, written: first ?? null, value: second ?? null };
  }
  const made = t.isMemberExpression(call.callee) && !call.callee.computed && t.isIdentifier(call.callee.object) ? liveContext(call.callee.object.name, file, files) : null;
  if (made) {
    const does = t.isIdentifier((call.callee as t.MemberExpression).property, { name: 'set' }) ? 'provide' : 'ask';
    const given = first && unwrap(first);
    // `set(() => value)`; any other function says no value here
    const value = isFunc(given) && !given.params.length && t.isExpression(given.body) ? given.body : null;
    return { does, key: made, written: null, value, live: true };
  }
  const found = t.isIdentifier(call.callee) ? files.find(file, call.callee.name) : null;
  if (found?.in !== 'files' || !('part' in found)) return null;
  const pair = madeContext(found.part.node.id);
  const init = found.part.node.init && unwrap(found.part.node.init);
  if (!pair || !t.isCallExpression(init) || !t.isIdentifier(init.callee) || !isFromSvelte(init.callee.name, found.part.file, files)) return null;
  const imported = nameThere(file, (call.callee as t.Identifier).name, files);
  return { does: imported === pair.set ? 'provide' : 'ask', key: { name: pair.name, file: found.part.file }, written: null, value: first ?? null };
}

/** The context a constant of the files is, when it is made by a function that puts a fallback around Svelte's own. */
export function liveContext(name: string, file: string, files: Files): ContextKey | null {
  const found = files.find(file, name);
  if (found?.in !== 'files' || !('declared' in found) || !t.isVariableDeclarator(found.declared.node)) return null;
  const { id, init } = found.declared.node;
  return t.isIdentifier(id) && init && madeWithFallback(init, found.declared.file, files) ? { name: id.name, file: found.declared.file } : null;
}

/** `contextOf(fallback)`: the call, when the function is one of those. */
export function madeWithFallback(init: t.Node, file: string, files: Files): t.CallExpression | null {
  const call = unwrap(init);
  if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || call.arguments.length > 1) return null;
  const maker = files.find(file, call.callee.name);
  return maker?.in === 'files' && 'declared' in maker && isContextMaker(maker.declared.node, maker.declared.file, files) ? call : null;
}

/**
 * Whether a function makes a context with a fallback out of Svelte's `createContext`, by what its code does:
 *
 *   function contextOf<T>(fallback: T) {
 *     const [get, set, has] = createContext<() => T>();
 *     return { set, get: () => (has() ? get() : () => fallback) };
 *   }
 */
export function isContextMaker(node: t.Node, file: string, files: Files): boolean {
  const fn = t.isVariableDeclarator(node) ? node.init && unwrap(node.init) : node;
  if (!isFunc(fn) && !t.isFunctionDeclaration(fn)) return false;
  const [fallback] = fn.params;
  if (fn.async || fn.generator || fn.params.length !== 1 || !t.isIdentifier(fallback) || !t.isBlockStatement(fn.body) || fn.body.body.length !== 2) return false;
  const [first, last] = fn.body.body;
  const pair = t.isVariableDeclaration(first) && first.declarations.length === 1 ? first.declarations[0]! : null;
  const made = pair?.init && unwrap(pair.init);
  if (!t.isArrayPattern(pair?.id) || !t.isCallExpression(made) || made.arguments.length || !t.isIdentifier(made.callee) || !isFromSvelte(made.callee.name, file, files)) return false;
  const [get, set, has, more] = pair.id.elements;
  if (!t.isIdentifier(get) || !t.isIdentifier(set) || !t.isIdentifier(has) || more) return false;
  const given = t.isReturnStatement(last) && last.argument ? unwrap(last.argument) : null;
  if (!t.isObjectExpression(given) || given.properties.length !== 2) return false;
  const member = (name: string): t.Node | null => {
    const p = given.properties.find((x) => t.isObjectProperty(x) && !x.computed && t.isIdentifier(x.key, { name }));
    return t.isObjectProperty(p) ? unwrap(p.value) : null;
  };
  /** the body of `() => body` */
  const gives = (n: t.Node | null | undefined): t.Node | null => (t.isArrowFunctionExpression(n) && !n.async && !n.params.length && t.isExpression(n.body) ? unwrap(n.body) : null);
  const calls = (n: t.Node, name: string): boolean => t.isCallExpression(n) && !n.arguments.length && t.isIdentifier(n.callee, { name });
  const asks = gives(member('get'));
  if (!t.isIdentifier(member('set'), { name: set.name }) || !t.isConditionalExpression(asks)) return false;
  return calls(unwrap(asks.test), has.name) && calls(unwrap(asks.consequent), get.name) && t.isIdentifier(gives(unwrap(asks.alternate)), { name: fallback.name });
}

function isFromSvelte(name: string, file: string, files: Files): boolean {
  const found = files.find(file, name);
  return found?.in === 'package' && found.from === 'svelte' && found.imported === 'createContext';
}

/** The name something has in the file it is imported from. */
function nameThere(file: string, local: string, files: Files): string {
  for (const s of files.statements(file)) {
    if (!t.isImportDeclaration(s)) continue;
    for (const x of s.specifiers) if (x.local.name === local && t.isImportSpecifier(x)) return t.isIdentifier(x.imported) ? x.imported.name : x.imported.value;
  }
  return local;
}

/** `Symbol('tabs')`, `{}`: a key that is only this one constant. */
export function isOwnKey(value: t.Node): boolean {
  if (t.isCallExpression(value)) return t.isIdentifier(value.callee, { name: 'Symbol' });
  return t.isObjectExpression(value) && !value.properties.length;
}

/** `const [getTabs, setTabs] = createContext<Tabs>()`: the context both functions are for. */
export function madeContext(pattern: t.Node): { name: string; get: string; set: string } | null {
  if (!t.isArrayPattern(pattern) || pattern.elements.length !== 2) return null;
  const [get, set] = pattern.elements;
  if (!t.isIdentifier(get) || !t.isIdentifier(set)) return null;
  const what = get.name.replace(/^get(?=[A-Z])/, '');
  return { name: /Context$/.test(what) ? capitalize(what) : `${capitalize(what)}Context`, get: get.name, set: set.name };
}
