import * as t from '@babel/types';
import type { ComponentIR, FunctionIR, HookIR, ModuleIR, ScriptItem } from './model.js';
import { cloneWithRefs, transform } from './rewrite.js';
import { childAt } from './walk.js';
import { templateExpressions } from '../targets/shared/inline.js';

/**
 * React's "latest value" ref: `const onChangeRef = useRef(onChange); onChangeRef.current = onChange;`, read later as
 * `onChangeRef.current` in a callback, so the callback sees the value of the last render without being re-created.
 * A Vue or Svelte callback reads props and live arguments as they are now, so the ref says nothing there: each
 * `onChangeRef.current` reads `onChange` itself, and the ref and the watcher that kept it in step go.
 *
 * Only a ref written in that one render statement, from a plain read (`onChange`, `options.onChange`), and otherwise
 * only read through `.current`.
 */
export function inlineLatestRefs(mod: ModuleIR): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of [...fn.items]) {
      if (item.kind !== 'effect' || item.body.body.length !== 1) continue;
      const stmt = item.body.body[0];
      if (!t.isExpressionStatement(stmt) || !t.isAssignmentExpression(stmt.expression, { operator: '=' })) continue;
      const { left, right } = stmt.expression;
      if (!t.isMemberExpression(left) || left.computed || !t.isIdentifier(left.object) || !t.isIdentifier(left.property, { name: 'current' }) || !plainRead(right)) continue;
      const name = fn.refs.get(left.object);
      const binding = name ? fn.bindings.get(name) : undefined;
      if (!name || binding?.kind !== 'ref' || binding.refKind !== 'value' || binding.escapes) continue;
      // written in render, or by an effect of every render (`useLayoutEffect(() => { live.current = o; })`): then only a
      // read after that effect (in a callback, or a later effect) sees the same value the plain read gives
      if (item.phase !== 'render' && (item.deps !== null || !readAfterCommit(fn, name, item))) continue;
      // what it holds is the same everywhere it is read: a name of the function itself (a prop, a parameter), not a
      // local of a callback
      if (!readsOnlyOwn(fn, right)) continue;
      const others = fn.items.filter((i) => i !== item);
      // the hook's result is read like an item (`return { onDown: () => live.current.x }`)
      const result = fn.type === 'hook' && fn.returns ? [fn.returns] : [];
      if (inMarkup(fn, name) || writes(fn, name, [...rootsOf(others), ...result])) continue;
      replaceReads(fn, name, right, others);
      if (fn.type === 'hook' && fn.returns) fn.returns = swapReads(fn, name, right, fn.returns);
      fn.items = fn.items.filter((i) => i !== item && !(i.kind === 'ref' && i.name === name));
      fn.bindings.delete(name);
      fn.diagnostics = fn.diagnostics.filter((d) => !(d.code === 'render-ref' && d.message.startsWith(`${name} is written`)));
    }
  }
}

/**
 * `onChange`, `options.onChange`: a read with no call, no computation; or the read of a live argument (`options()`, the
 * getter ir/live-args made of a hook's value parameter), which is the caller's current value as the plain read was.
 */
function plainRead(e: t.Node): e is t.Identifier | t.MemberExpression | t.CallExpression {
  if (t.isIdentifier(e)) return true;
  if (t.isCallExpression(e)) return !e.arguments.length && t.isIdentifier(e.callee);
  return t.isMemberExpression(e) && !e.computed && t.isIdentifier(e.property) && plainRead(e.object);
}

function rootOf(e: t.Identifier | t.MemberExpression | t.CallExpression): { id: t.Identifier; getter: boolean } {
  let cur: t.Expression = e;
  while (t.isMemberExpression(cur)) cur = cur.object;
  if (t.isCallExpression(cur) && t.isIdentifier(cur.callee)) return { id: cur.callee, getter: true };
  return { id: t.isIdentifier(cur) ? cur : t.identifier(''), getter: false };
}

function readsOnlyOwn(fn: FunctionIR, e: t.Identifier | t.MemberExpression | t.CallExpression): boolean {
  const root = rootOf(e);
  const name = fn.refs.get(root.id);
  const binding = name ? fn.bindings.get(name) : undefined;
  // a call is a live argument's getter only: a parameter ir/live-args made reactive
  if (root.getter) return binding?.kind === 'param' && binding.reactive;
  return binding?.kind === 'prop' || binding?.kind === 'param' || binding?.kind === 'propsObject';
}

/**
 * Whether every read of the ref happens once the effect that writes it has run: inside a function (a callback, a
 * listener), or in an effect declared after it (the same commit runs it later). A read while rendering (a value, the
 * markup, the hook's result) would see the value of the render before.
 */
function readAfterCommit(fn: ComponentIR | HookIR, name: string, writer: ScriptItem): boolean {
  const at = fn.items.indexOf(writer);
  let ok = true;
  const visit = (n: t.Node, inFunction: boolean): void => {
    if (!ok) return;
    if (t.isIdentifier(n) && fn.refs.get(n) === name && !inFunction) ok = false;
    const inner = inFunction || t.isFunction(n);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value = childAt(n, key);
      if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) visit(v, inner);
      if (t.isNode(value)) visit(value, inner);
    }
  };
  fn.items.forEach((item, i) => {
    if (item === writer) return;
    // an effect body runs after commit; one declared after the writer runs after it
    const later = item.kind === 'effect' && i > at;
    for (const root of rootsOf([item])) visit(root, later);
  });
  // the hook's result is read while rendering (the functions it holds, after)
  if (fn.type === 'hook' && fn.returns) visit(fn.returns, false);
  return ok;
}

/** Whether the component's markup names the ref (its reads there are not rewritten: the ref then stays). */
function inMarkup(fn: ComponentIR | HookIR, name: string): boolean {
  if (fn.type !== 'component') return false;
  return templateExpressions(fn.template).some((root) => {
    let found = false;
    t.traverseFast(root, (n) => {
      if (t.isIdentifier(n) && fn.refs.get(n) === name) found = true;
    });
    return found;
  });
}

/** Every Babel node an item holds (its expressions, statements and lists of them). */
function rootsOf(items: ScriptItem[]): t.Node[] {
  const roots: t.Node[] = [];
  for (const item of items) {
    for (const value of Object.values(item)) {
      if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) roots.push(v);
      if (t.isNode(value)) roots.push(value);
    }
  }
  return roots;
}

/** Whether anything but `name.current` reads the ref, or something writes it. */
function writes(fn: FunctionIR, name: string, roots: t.Node[]): boolean {
  let found = false;
  for (const root of roots) {
    transform(root, (n, parent) => {
      if (!t.isIdentifier(n) || fn.refs.get(n) !== name) return null;
      const current = parent && t.isMemberExpression(parent) && parent.object === n && !parent.computed && t.isIdentifier(parent.property, { name: 'current' });
      if (!current) found = true;
      return null;
    });
    transform(root, (n) => {
      const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
      if (target && t.isMemberExpression(target) && t.isIdentifier(target.object) && fn.refs.get(target.object) === name) found = true;
      return null;
    });
  }
  return found;
}

/** The reads written here in place of `name.current`: they give the newest value even in code that belongs to an older render. */
export const LATEST_READS = new WeakSet<t.Node>();

/** Each `name.current` under the items reads `value` instead. */
function swap(fn: FunctionIR, name: string, value: t.Expression, node: t.Node): t.Node {
  return transform(node, (n) => {
    if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object) && fn.refs.get(n.object) === name && t.isIdentifier(n.property, { name: 'current' })) {
      const read = cloneWithRefs(value, fn);
      LATEST_READS.add(read);
      return read;
    }
    return null;
  });
}

/** The hook's result with each `name.current` reading `value`. */
function swapReads(fn: FunctionIR, name: string, value: t.Expression, result: t.Expression): t.Expression {
  const out = swap(fn, name, value, result);
  return t.isExpression(out) ? out : result;
}

function replaceReads(fn: FunctionIR, name: string, value: t.Expression, items: ScriptItem[]): void {
  for (const item of items) {
    for (const [key, v] of Object.entries(item)) {
      if (Array.isArray(v)) Reflect.set(item, key, v.map((x: unknown) => (t.isNode(x) ? swap(fn, name, value, x) : x)));
      else if (t.isNode(v)) Reflect.set(item, key, swap(fn, name, value, v));
    }
  }
}
