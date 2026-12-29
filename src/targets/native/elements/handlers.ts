import type { Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { bare, type FileView } from './file.js';

/** What a handler does with its event, as far as the source shows. */
export interface HandlerFacts {
  /** it takes no event: it can be handed to React Native as it is */
  plain: boolean;
  /** it always stops the event from reaching the elements around */
  stops: boolean;
}

export function handlerFacts(view: FileView, handler: t.Expression, scope: Scope): HandlerFacts {
  const fn = functionIn(view, handler, scope);
  if (fn) return { plain: fn.params.length === 0, stops: alwaysStops(fn) };
  const node = bare(handler);
  // `disabled ? undefined : onSelect`, `onClick && (() => onClick(id))`
  const sides = t.isConditionalExpression(node) ? [node.consequent, node.alternate] : t.isLogicalExpression(node, { operator: '&&' }) ? [node.right] : t.isLogicalExpression(node) ? [node.left, node.right] : null;
  if (sides) return { plain: sides.every((side) => isNothing(side) || handlerFacts(view, side, scope).plain), stops: false };
  return { plain: isNothing(node) || takesNothing(view.ctx.oracle.typeOfExpression(view.ctx.file, node.loc)), stops: false };
}

const isNothing = (node: t.Expression): boolean => t.isNullLiteral(node) || t.isIdentifier(node, { name: 'undefined' });

/**
 * A handler without the calls that mean nothing here: a press never reaches the elements around by itself, and most
 * elements do nothing by themselves that could be prevented. With no other use of its event it takes none.
 */
export function withoutStops(handler: t.Expression, prevents: boolean): t.Expression {
  const fn = bare(handler);
  if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) return handler;
  const [event] = fn.params;
  if (fn.params.length !== 1 || !t.isIdentifier(event) || !t.isBlockStatement(fn.body)) return handler;
  const { body } = fn.body;
  const useless = (s: t.Statement): boolean => t.isExpressionStatement(s) && isCallOn(s.expression, event.name, prevents ? /^stop(?:Immediate)?Propagation$/ : /^(?:stop(?:Immediate)?Propagation|preventDefault)$/);
  const left = body.filter((s) => !useless(s));
  if (left.length === body.length) return handler;
  let used = false;
  for (const s of left) t.traverseFast(s, (n) => void (used ||= t.isIdentifier(n, { name: event.name })));
  if (used) return handler;
  fn.params = [];
  fn.body.body = left;
  const [only] = left;
  if (t.isArrowFunctionExpression(fn) && left.length === 1 && t.isExpressionStatement(only) && !only.leadingComments) fn.body = only.expression;
  return handler;
}

const isCallOn = (node: t.Node, name: string, method: RegExp): boolean =>
  t.isCallExpression(node) && t.isMemberExpression(node.callee) && t.isIdentifier(node.callee.object, { name }) && t.isIdentifier(node.callee.property) && method.test(node.callee.property.name);

/** The function a handler is: written there, held by a constant, or wrapped in `useCallback`. */
export function functionIn(view: FileView, handler: t.Expression, scope: Scope): t.Function | null {
  const node = bare(handler);
  if (t.isFunction(node)) return node;
  if (t.isCallExpression(node)) {
    const callee = t.isMemberExpression(node.callee) ? node.callee.property : node.callee;
    const [given] = node.arguments;
    return t.isIdentifier(callee, { name: 'useCallback' }) && t.isExpression(given) ? functionIn(view, given, scope) : null;
  }
  if (!t.isIdentifier(node)) return null;
  const held = view.valueOf(node.name, scope);
  return t.isFunction(held) ? held : t.isExpression(held) && !t.isIdentifier(held) ? functionIn(view, held, scope) : null;
}

/** Whether a type is only of functions without parameters: `(() => void) | undefined`. */
function takesNothing(type: t.TSType | null): boolean {
  if (!type) return false;
  if (t.isTSParenthesizedType(type)) return takesNothing(type.typeAnnotation);
  if (t.isTSUnionType(type)) return type.types.some((x) => !isNothingType(x)) && type.types.every((x) => isNothingType(x) || takesNothing(x));
  return t.isTSFunctionType(type) && type.parameters.length === 0;
}

const isNothingType = (type: t.TSType): boolean => t.isTSUndefinedKeyword(type) || t.isTSNullKeyword(type) || t.isTSVoidKeyword(type);

/** `e.stopPropagation()` among the statements that always run, before any return. */
function alwaysStops(fn: t.Function): boolean {
  const [event] = fn.params;
  if (!t.isIdentifier(event)) return false;
  const isStop = (node: t.Node): boolean => isCallOn(node, event.name, /^stop(?:Immediate)?Propagation$/);
  if (!t.isBlockStatement(fn.body)) return isStop(fn.body);
  for (const statement of fn.body.body) {
    if (t.isExpressionStatement(statement) && isStop(statement.expression)) return true;
    let leaves = false;
    t.traverseFast(statement, (n) => {
      if (t.isReturnStatement(n) || t.isThrowStatement(n)) leaves = true;
    });
    if (leaves) return false;
  }
  return false;
}
