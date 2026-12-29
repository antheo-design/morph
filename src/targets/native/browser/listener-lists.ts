import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../../analyzer/parse.js';
import { bare } from '../elements/file.js';
import { memberName } from '../elements/nodes.js';
import { listenerOf } from './listeners.js';

/** Listeners put on for a list of events in one go: `['scroll', 'wheel'].forEach((e) => window.addEventListener(e, hear))`. */

/** The names in a list that is written out and that nothing changes. */
function wordsOf(path: NodePath, list: t.Expression): string[] | null {
  const written = bare(list);
  if (t.isIdentifier(written)) {
    const binding = path.scope.getBinding(written.name);
    const made = binding?.path.node;
    if (!binding?.constant || !t.isVariableDeclarator(made) || !t.isIdentifier(made.id) || !made.init || t.isIdentifier(bare(made.init))) return null;
    // it is only gone through: a list that something is added to has other events later on
    const isRead = binding.referencePaths.every(({ node, parent, parentPath }) => (t.isForOfStatement(parent) && parent.right === node) || (t.isMemberExpression(parent) && parent.object === node && memberName(parent) === 'forEach' && t.isCallExpression(parentPath?.parent)));
    return isRead ? wordsOf(path, made.init) : null;
  }
  if (!t.isArrayExpression(written)) return null;
  const words = written.elements.map((one) => (t.isStringLiteral(one) ? one.value : null));
  return words.every((word) => word !== null) ? words : null;
}

/** The name each event has inside the loop, and what is done with it. */
function loopOf(path: NodePath): { list: t.Expression; name: t.Identifier; body: t.Statement } | null {
  if (path.isForOfStatement()) {
    const { left, right, body } = path.node;
    const name = t.isVariableDeclaration(left) ? left.declarations[0]?.id : null;
    return t.isIdentifier(name) ? { list: right, name, body } : null;
  }
  if (!path.isCallExpression() || memberName(path.node.callee) !== 'forEach' || !t.isMemberExpression(path.node.callee)) return null;
  const [each] = path.node.arguments;
  if (!t.isArrowFunctionExpression(each) || each.async || each.params.length !== 1 || !t.isIdentifier(each.params[0])) return null;
  const { body } = each;
  return { list: path.node.callee.object, name: each.params[0], body: t.isExpression(body) ? t.expressionStatement(body) : body };
}

/** Where the statements of a loop go: in its own place, or as the body of the function that is nothing else. */
const placeOf = (path: NodePath): NodePath | null => (path.isForOfStatement() ? path : path.parentPath?.isExpressionStatement() ? path.parentPath : path.key === 'body' && path.parentPath?.isArrowFunctionExpression() ? path : null);

/** Writes such a loop as one listener for each event, so that each goes to what tells it on a phone. */
export function unrollListeners(ast: t.File): void {
  traverse(ast, {
    'ForOfStatement|CallExpression'(path: NodePath) {
      const loop = loopOf(path);
      const place = loop && placeOf(path);
      if (!loop || !place) return;
      const { name, body } = loop;
      let listens = false;
      let isPlain = true;
      path.traverse({
        CallExpression(call) {
          const [type] = call.node.arguments;
          listens ||= listenerOf(call) !== null && t.isIdentifier(type, { name: name.name });
        },
        // these belong to the loop, or name something in it
        'BreakStatement|ContinueStatement|ReturnStatement|AwaitExpression|YieldExpression|Declaration'(inner: NodePath) {
          if (inner.parentPath?.node !== path.node || inner.key !== 'left') isPlain = false;
        },
      });
      const words = listens && isPlain ? wordsOf(path, loop.list) : null;
      if (!words) return;
      const statements = t.isBlockStatement(body) ? body.body : [body];
      const written = words.flatMap((word) =>
        statements.map((statement) => {
          const copy = t.file(t.program([t.cloneNode(statement)]));
          traverse(copy, {
            Identifier(id) {
              if (id.node.name === name.name && id.isReferencedIdentifier()) id.replaceWith(t.stringLiteral(word));
            },
          });
          return copy.program.body[0] as t.Statement;
        }),
      );
      if (place === path && !path.isForOfStatement()) path.replaceWith(t.blockStatement(written));
      else place.replaceWithMultiple(written);
      place.scope.crawl();
    },
  });
}
