import * as t from '@babel/types';
import { unwrap } from '../scope.js';
import { isCall, isMember, memberKey } from './tree.js';

/** Functions of the platform that call what they are given and look at nothing it returns. */
const CALLS_BACK = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask']);
/** Methods that do, wherever the callback stands among the arguments. */
const METHODS = new Set(['addEventListener', 'removeEventListener', 'forEach', 'observe']);

/** The arguments of a call whose result nobody reads: `setTimeout(() => (open = false), 300)`. */
export function idleArguments(call: t.CallExpression | t.OptionalCallExpression | t.NewExpression): t.Node[] {
  const callee = unwrap(call.callee as t.Expression);
  const name = t.isIdentifier(callee) ? callee.name : isMember(callee) && t.isIdentifier(callee.object) && /^(?:window|globalThis|self)$/.test(callee.object.name) ? memberKey(callee) : null;
  if (name && CALLS_BACK.has(name)) return call.arguments.slice(0, 1);
  if (t.isNewExpression(call)) return name && /^(?:Resize|Intersection|Mutation|Performance)Observer$/.test(name) ? call.arguments.slice(0, 1) : [];
  if (isMember(callee) && METHODS.has(memberKey(callee) ?? '')) return call.arguments.filter((a) => t.isFunction(a) || t.isIdentifier(a));
  return [];
}

/** Which parts of a node give back something nobody reads. */
export function spreadIdle(node: t.Node, idle: WeakSet<t.Node>): void {
  const add = (...nodes: (t.Node | null | undefined)[]): void => nodes.forEach((n) => n && idle.add(n));
  if (isCall(node) || t.isNewExpression(node)) add(...idleArguments(node));
  if (t.isExpressionStatement(node)) add(node.expression);
  else if (t.isForStatement(node)) add(node.update, t.isExpression(node.init) ? node.init : null);
  else if (t.isUnaryExpression(node, { operator: 'void' })) add(node.argument);
  else if (t.isSequenceExpression(node)) add(...node.expressions.slice(0, idle.has(node) ? undefined : -1));
  else if (idle.has(node)) {
    if (t.isLogicalExpression(node)) add(node.right);
    else if (t.isConditionalExpression(node)) add(node.consequent, node.alternate);
    else if (unwrap(node) !== node) add((node as t.TSNonNullExpression).expression);
    // a function nobody reads the result of: an event's handler, an effect
    else if (t.isArrowFunctionExpression(node) && !t.isBlockStatement(node.body)) add(node.body);
  }
}
