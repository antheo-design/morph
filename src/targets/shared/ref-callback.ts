import * as t from '@babel/types';
import type { FunctionIR } from '../../ir/model.js';
import { reactiveDeps } from './script.js';

/**
 * React calls a callback ref written inline (a new function every render) again after every render of its component:
 * with null for the old function, then with the element for the new one. A target that runs the converted callback
 * once when the element mounts (and again only when something it read changes, or with null when the element goes)
 * ends in the same state as React when a null call followed by an element call leaves everything as the element call
 * alone does. That holds for the forms below, and is not claimed for any other body (a counter, a write in the null
 * branch the element branch does not undo, a call):
 *
 * - `target = el`, `holder.current = el`, `list[i] = el` (the element, or null, stored in one place);
 * - `if (el) map.set(key, el); else map.delete(key)` (the same map and key), with or without the else;
 * - `if (el) el.prop = value` (writes to the element itself, read again from current values).
 *
 * Shared by the targets (moved from the Svelte target, where it began).
 */
export function settlesLikeReact(fn: t.ArrowFunctionExpression | t.FunctionExpression): boolean {
  const [param] = fn.params;
  if (fn.params.length !== 1 || !t.isIdentifier(param) || fn.async || fn.generator) return false;
  const el = param.name;
  const body = t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)];
  return body.every((s) => statementSettles(s, el));
}

/**
 * What a callback ref depends on when React calls it again only for that: `useCallback(take, [loading])` gives another
 * function when `loading` is another, so React hands the old one null and the new one the element. Null for a function
 * that is made some other way, and for one whose further calls come to nothing.
 */
export function callbackRefDeps(ref: t.Expression, ir: FunctionIR): t.Expression[] | null {
  // `measure.ref`, `const { ref } = useMeasure()`: a function a hook made that never is another
  if (t.isMemberExpression(ref) && !ref.computed && t.isIdentifier(ref.object) && t.isIdentifier(ref.property)) return ir.bindings.get(ir.refs.get(ref.object) ?? ref.object.name)?.hookFixedFunctions?.includes(ref.property.name) ? [] : null;
  const name = t.isIdentifier(ref) ? (ir.refs.get(ref) ?? ref.name) : null;
  const binding = name ? ir.bindings.get(name) : undefined;
  if (binding?.hookFunction) return binding.deps ? [] : null;
  const item = ir.items.find((i) => i.kind === 'function' && i.name === name);
  const deps = binding?.deps;
  if (item?.kind !== 'function' || !deps || t.isFunctionDeclaration(item.node) || settlesLikeReact(item.node)) return null;
  // (the ref a parent gives is filled by the target itself, and never is another one)
  return reactiveDeps(deps, ir).filter((dep) => !(t.isIdentifier(dep) && 'forwardRef' in ir && dep.name === ir.forwardRef));
}

function statementSettles(s: t.Statement, el: string): boolean {
  if (t.isExpressionStatement(s)) return storesElement(s.expression, el);
  if (t.isIfStatement(s) && t.isIdentifier(s.test, { name: el })) {
    const yes = single(s.consequent);
    const no = s.alternate ? single(s.alternate) : null;
    if (!yes) return false;
    // `if (el) map.set(k, el); else map.delete(k)`
    const set = mapCall(yes, 'set');
    if (set && t.isIdentifier(set.args[1], { name: el }) && !mentions(set.target, el) && !mentions(set.args[0], el)) {
      if (!s.alternate) return true;
      const del = no ? mapCall(no, 'delete') : null;
      return !!del && del.args.length === 1 && sameExpression(del.target, set.target) && sameExpression(del.args[0], set.args[0]);
    }
    // `if (el) el.inert = !on`: the element's own properties, from current values
    if (!s.alternate && t.isExpressionStatement(yes)) return writesOwnProperty(yes.expression, el);
  }
  return false;
}

function single(s: t.Statement): t.Statement | null {
  if (t.isBlockStatement(s)) return s.body.length === 1 ? (s.body[0] ?? null) : null;
  return s;
}

/** `target = el` with a target that does not read el or call anything. */
function storesElement(e: t.Expression, el: string): boolean {
  // `void (paths.current[i] = el)`: the same store, its value discarded
  if (t.isUnaryExpression(e, { operator: 'void' })) return storesElement(t.isParenthesizedExpression(e.argument) ? e.argument.expression : e.argument, el);
  if (t.isParenthesizedExpression(e)) return storesElement(e.expression, el);
  // (`el as SVGCircleElement | null`: the same value, typed)
  let right: t.Expression = t.isAssignmentExpression(e) ? e.right : e;
  while (t.isTSAsExpression(right) || t.isTSTypeAssertion(right) || t.isTSNonNullExpression(right) || t.isTSSatisfiesExpression(right) || t.isParenthesizedExpression(right)) right = right.expression;
  if (!t.isAssignmentExpression(e) || e.operator !== '=' || !t.isIdentifier(right, { name: el })) return false;
  const left = e.left;
  return (t.isIdentifier(left) && left.name !== el) || (t.isMemberExpression(left) && plainPath(left) && !mentions(left, el));
}

function writesOwnProperty(e: t.Expression, el: string): boolean {
  if (!t.isAssignmentExpression(e) || e.operator !== '=' || !t.isMemberExpression(e.left) || e.left.computed) return false;
  return t.isIdentifier(e.left.object, { name: el }) && !hasCall(e.right) && !mentions(e.right, el);
}

function mapCall(s: t.Statement, method: 'set' | 'delete'): { target: t.Expression; args: t.Expression[] } | null {
  if (!t.isExpressionStatement(s) || !t.isCallExpression(s.expression)) return null;
  const callee = s.expression.callee;
  if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property, { name: method }) || !plainPath(callee.object)) return null;
  const args = s.expression.arguments;
  if (!args.every((a): a is t.Expression => t.isExpression(a)) || args.some((a) => hasCall(a))) return null;
  return { target: callee.object, args };
}

/** identifiers, `.name` and `[key]` steps with no call in them */
function plainPath(e: t.Node): boolean {
  if (t.isIdentifier(e)) return true;
  if (t.isMemberExpression(e)) return plainPath(e.object) && (!e.computed || (t.isExpression(e.property) && !hasCall(e.property)));
  return false;
}

function hasCall(n: t.Node): boolean {
  let found = false;
  t.traverseFast(n, (x) => {
    if (t.isCallExpression(x) || t.isNewExpression(x) || t.isOptionalCallExpression(x) || t.isUpdateExpression(x) || t.isAssignmentExpression(x) || t.isFunction(x)) found = true;
  });
  return found;
}

function mentions(n: t.Node | undefined, name: string): boolean {
  if (!n) return false;
  let found = false;
  t.traverseFast(n, (x) => {
    if (t.isIdentifier(x, { name })) found = true;
  });
  return found;
}

function sameExpression(a: t.Node | undefined, b: t.Node | undefined): boolean {
  if (!a || !b) return false;
  const strip = (n: t.Node): unknown => JSON.parse(JSON.stringify(n, (k, v: unknown) => (['start', 'end', 'loc', 'range', 'extra', 'leadingComments', 'trailingComments', 'innerComments'].includes(k) ? undefined : v)));
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}
