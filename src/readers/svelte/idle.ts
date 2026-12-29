import * as t from '@babel/types';
import { idleArguments } from '../../form/live/idle.js';
import { isCall } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import type { Site } from './site.js';
import type { Use } from './uses.js';

/**
 * Whether nobody reads what a function gives back: it is only ever a listener, called as a statement, or handed to code
 * that ignores results. Then `() => (open = false)` is the write alone, and not also the value it wrote.
 */
export function resultUnused(uses: readonly Use[], s: Site): boolean {
  return uses.length > 0 && uses.every((u) => isIdle(u.node, u.above, u, s));
}

function isIdle(node: t.Node, above: readonly t.Node[], use: Use, s: Site): boolean {
  const [parent, ...rest] = above;
  // the whole code of `onclick={close}`
  if (!parent) return use.handler || (use.given !== null && s.project.ignoresResult(s.file, use.given.tag, use.given.prop));
  if (parent !== node && unwrap(parent) === unwrap(node)) return isIdle(parent, rest, use, s);
  if (t.isExpressionStatement(parent) || t.isUnaryExpression(parent, { operator: 'void' })) return true;
  if (t.isLogicalExpression(parent) && parent.right === node) return isIdle(parent, rest, use, s);
  if (t.isConditionalExpression(parent) && parent.test !== node) return isIdle(parent, rest, use, s);
  if (t.isArrowFunctionExpression(parent) && parent.body === node) return isIdle(parent, rest, use, s);
  if (!isCall(parent)) return false;
  // `close()`: what the call gives is read where the call stands
  if (parent.callee === node) return isIdle(parent, rest, use, s);
  if (idleArguments(parent).includes(node)) return true;
  if (!t.isIdentifier(parent.callee)) return false;
  return s.project.hook(s.file, parent.callee.name)?.params[parent.arguments.indexOf(node as t.Expression)]?.ignores === true;
}
