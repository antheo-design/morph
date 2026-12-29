import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { isQuiet } from './file.js';
import { memberName } from './nodes.js';

/** Taking code out so that nothing is left behind that only stood there for it. */

/** Whether what a path stands for is still part of the file: a branch that was taken out of its `if` has moved. */
export function isInTree(path: NodePath): boolean {
  for (let at = path; at.parentPath; at = at.parentPath) {
    const held: unknown = Array.isArray(at.container) ? at.container.includes(at.node) : !!at.container && Reflect.get(at.container, at.key ?? '') === at.node;
    if (at.removed || !held || at.parent !== at.parentPath.node) return false;
  }
  return true;
}

/** Removes a statement, and what is around it when that does nothing without it: an `if`, an effect, its clean-up. */
export function removeStatement(statement: NodePath): void {
  const block = statement.parentPath;
  if (!block?.isBlockStatement() || block.node.body.length > 1) {
    if (block?.isIfStatement() && statement.key === 'consequent' && !block.node.alternate) return isQuiet(block.node.test) ? removeStatement(block) : void statement.replaceWith(t.blockStatement([]));
    return void statement.remove();
  }
  const around = block.parentPath;
  if (around?.isIfStatement() && isQuiet(around.node.test)) {
    if (block.key === 'consequent' && !around.node.alternate) return removeStatement(around);
    if (block.key === 'alternate') {
      around.node.alternate = null;
      return;
    }
  }
  if (around?.isArrowFunctionExpression() || around?.isFunctionExpression()) {
    const given = around.parentPath;
    if (given?.isCallExpression() && around.key === 0 && isEffect(given) && given.parentPath?.isExpressionStatement()) return removeStatement(given.parentPath);
    // the clean-up of an effect
    if (given?.isReturnStatement() && given.parentPath?.parentPath?.isFunction() && given.parentPath.parentPath.parentPath?.isCallExpression() && isEffect(given.parentPath.parentPath.parentPath)) return removeStatement(given);
  }
  statement.remove();
}

export const isEffect = (call: NodePath<t.CallExpression>): boolean => {
  const { callee } = call.node;
  return /^use(?:Layout|Insertion)?Effect$/.test(t.isIdentifier(callee) ? callee.name : (memberName(callee) ?? ''));
};

/** Whether running code changes nothing: it only looks things up, and leaves early or not. */
export function doesNothing(node: t.Node): boolean {
  if (t.isBlockStatement(node)) return node.body.every(doesNothing);
  if (t.isEmptyStatement(node)) return true;
  if (t.isVariableDeclaration(node)) return node.declarations.every((d) => !d.init || isQuiet(d.init));
  if (t.isIfStatement(node)) return isQuiet(node.test) && doesNothing(node.consequent) && (!node.alternate || doesNothing(node.alternate));
  if (!t.isReturnStatement(node)) return false;
  // the clean-up of an effect
  return !node.argument || ((t.isArrowFunctionExpression(node.argument) || t.isFunctionExpression(node.argument)) && doesNothing(node.argument.body)) || t.isIdentifier(node.argument, { name: 'undefined' });
}
