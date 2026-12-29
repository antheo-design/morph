import * as t from '@babel/types';
import { unwrap } from '../../ir/lower.js';
import type { ComponentIR } from '../../ir/model.js';

/**
 * Angular calls `preventDefault()` on an event whose template listener gives `false`, which React never does:
 * `(keydown)="$event.key === 'Enter' && go()"` would keep every other key from working in the field. So the last step of
 * a listener on an element is written so that it cannot be `false`.
 */
export interface Results {
  comp: ComponentIR;
  /** the type React's checker gives an expression of the source */
  typeOf: (e: t.Expression) => t.TSType | null;
  /** whether a name is a setter or a callback prop that became an output: calling one gives nothing */
  givesNothing: (name: string) => boolean;
}

/** The step with nothing in place of a `false`, or null when that cannot be written into it. */
export function neverFalse(e: t.Expression, r: Results): t.Expression | null {
  const x = unwrap(e);
  if (!mayBeFalse(x, r)) return e;
  if (t.isLogicalExpression(x, { operator: '&&' })) {
    const right = neverFalse(x.right, r);
    return right && t.conditionalExpression(x.left, right, t.nullLiteral());
  }
  if (t.isConditionalExpression(x)) {
    const [yes, no] = [neverFalse(x.consequent, r), neverFalse(x.alternate, r)];
    return yes && no && t.conditionalExpression(x.test, yes, no);
  }
  return null;
}

/** Whether a handler named or written in place may give `false` when it is called. */
export function handlerMayBeFalse(handler: t.Expression, r: Results): boolean {
  const fn = unwrap(handler);
  return t.isIdentifier(fn) || t.isMemberExpression(fn) ? callMayBeFalse(fn, null, r, new Set()) : t.isFunction(fn) && t.isBlockStatement(fn.body) && functionMayBeFalse(fn, r, new Set());
}

export function mayBeFalse(e: t.Expression, r: Results, seen = new Set<string>()): boolean {
  const x = unwrap(e);
  if (t.isBooleanLiteral(x)) return !x.value;
  if (t.isUnaryExpression(x)) return x.operator === '!' || x.operator === 'delete';
  if (t.isBinaryExpression(x)) return /^(?:[!=]==?|[<>]=?|in|instanceof)$/.test(x.operator);
  if (t.isLogicalExpression(x)) return x.operator !== '||' ? mayBeFalse(x.left, r, seen) || mayBeFalse(x.right, r, seen) : mayBeFalse(x.right, r, seen);
  if (t.isConditionalExpression(x)) return mayBeFalse(x.consequent, r, seen) || mayBeFalse(x.alternate, r, seen);
  if (t.isAssignmentExpression(x)) return mayBeFalse(x.right, r, seen);
  if (t.isSequenceExpression(x)) return mayBeFalse(x.expressions.at(-1)!, r, seen);
  if (t.isCallExpression(x) || t.isOptionalCallExpression(x)) return t.isExpression(x.callee) && callMayBeFalse(unwrap(x.callee), x, r, seen);
  if (t.isIdentifier(x) || t.isMemberExpression(x) || t.isOptionalMemberExpression(x)) return !t.isIdentifier(x, { name: 'undefined' }) && typeMayBeFalse(r.typeOf(x), true);
  return false;
}

function callMayBeFalse(callee: t.Expression, call: t.Expression | null, r: Results, seen: Set<string>): boolean {
  if (t.isIdentifier(callee)) {
    const name = r.comp.refs.get(callee) ?? callee.name;
    if (seen.has(name) || r.givesNothing(name)) return false;
    const item = r.comp.items.find((i) => i.kind === 'function' && i.name === name);
    if (item?.kind === 'function') return functionMayBeFalse(item.node, r, new Set(seen).add(name));
  }
  if (call) return typeMayBeFalse(r.typeOf(call), false);
  const type = r.typeOf(callee);
  return t.isTSFunctionType(type) && !!type.typeAnnotation && typeMayBeFalse(type.typeAnnotation.typeAnnotation, false);
}

function functionMayBeFalse(fn: t.Function, r: Results, seen: Set<string>): boolean {
  if (fn.async || fn.generator) return false;
  if (t.isExpression(fn.body)) return mayBeFalse(fn.body, r, seen);
  let found = false;
  const visit = (n: t.Node): void => {
    if (found || t.isFunction(n)) return;
    if (t.isReturnStatement(n)) found = !!n.argument && mayBeFalse(n.argument, r, seen);
    else for (const key of t.VISITOR_KEYS[n.type] ?? []) for (const child of [Reflect.get(n, key) as unknown].flat()) if (t.isNode(child)) visit(child);
  };
  visit(fn.body);
  return found;
}

/** `unknown`: what to say of a type nobody knows. A function typed `void` is taken at its word. */
function typeMayBeFalse(type: t.TSType | null, unknown: boolean): boolean {
  if (!type) return unknown;
  if (t.isTSUnionType(type)) return type.types.some((x) => typeMayBeFalse(x, unknown));
  if (t.isTSParenthesizedType(type)) return typeMayBeFalse(type.typeAnnotation, unknown);
  if (t.isTSLiteralType(type)) return t.isBooleanLiteral(type.literal, { value: false });
  return t.isTSBooleanKeyword(type) || t.isTSAnyKeyword(type) || t.isTSUnknownKeyword(type) || t.isTSTypeReference(type);
}
