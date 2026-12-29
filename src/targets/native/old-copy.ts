import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import { bare } from './elements/file.js';
import { memberName } from './elements/nodes.js';

/**
 * Copying as it was done before there was `navigator.clipboard`: a field nobody sees is put on the page, selected, and
 * `document.execCommand('copy')` copies what is selected. Code still has it for pages without https. A phone has none of
 * it, so the field goes and its text is copied as every other text is.
 */

/** What is done to the field on the way, which only matters to a page. */
const CARE = /^(?:setAttribute|removeAttribute|select|setSelectionRange|focus|blur|remove)$/;
const PLACES = /^(?:append|appendChild|prepend|removeChild)$/;

const isDocument = (node: t.Node | null | undefined, name: string): boolean => t.isMemberExpression(node) && t.isIdentifier(node.object, { name: 'document' }) && memberName(node) === name;

/** Whether nothing is lost when an expression is not worked out. */
function isQuiet(node: t.Node): boolean {
  let quiet = true;
  t.traverseFast(node, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isTaggedTemplateExpression(n)) quiet = false;
  });
  return quiet;
}

interface Field {
  made: NodePath<t.VariableDeclarator>;
  /** the statements that ready it, show it and take it away */
  around: NodePath[];
  text: { value: t.Expression; at: NodePath };
}

/** The field a variable holds, when it is there for nothing but the copy. */
function fieldOf(made: NodePath<t.VariableDeclarator>): Field | null {
  const { id, init } = made.node;
  if (!t.isIdentifier(id) || !init) return null;
  const from = bare(init);
  if (!t.isCallExpression(from) || !isDocument(from.callee, 'createElement') || !t.isStringLiteral(from.arguments[0]) || !/^(?:textarea|input)$/i.test(from.arguments[0].value)) return null;
  const binding = made.scope.getBinding(id.name);
  if (!binding?.constant) return null;
  const around = new Set<NodePath>();
  let text: Field['text'] | null = null;
  const isField = (node: t.Node | null | undefined): boolean => t.isIdentifier(node, { name: id.name });
  for (const use of binding.referencePaths) {
    const at = use.getStatementParent();
    if (!at?.isExpressionStatement() || at.getFunctionParent() !== made.getFunctionParent()) return null;
    const does = bare(at.node.expression);
    if (t.isAssignmentExpression(does, { operator: '=' }) && t.isMemberExpression(does.left)) {
      const { object } = does.left;
      const name = memberName(does.left);
      if (isField(object) && name === 'value') {
        if (text) return null;
        text = { value: does.right, at };
      } else if (!(isField(object) || (t.isMemberExpression(object) && isField(object.object) && memberName(object) === 'style')) || !isQuiet(does.right)) return null;
    } else if (t.isCallExpression(does) && t.isMemberExpression(does.callee)) {
      const { object } = does.callee;
      const name = memberName(does.callee) ?? '';
      const given = does.arguments;
      const isStyled = t.isIdentifier(object, { name: 'Object' }) && name === 'assign' && t.isMemberExpression(given[0]) && isField(given[0].object) && memberName(given[0]) === 'style' && given.slice(1).every(isQuiet);
      const isPlaced = PLACES.test(name) && given.length === 1 && isField(given[0]) && isQuiet(object);
      if (!isStyled && !isPlaced && !(isField(object) && CARE.test(name) && given.every(isQuiet))) return null;
    } else return null;
    around.add(at);
  }
  return text && { made, around: [...around], text };
}

/** Rewrites every such copy, and gives the places where one stood. */
export function readOldCopies(ast: t.File, code: string): t.Node[] {
  const found: t.Node[] = [];
  if (!code.includes('execCommand')) return found;
  traverse(ast, {
    CallExpression(copy: NodePath<t.CallExpression>) {
      const [what] = copy.node.arguments;
      if (!isDocument(copy.node.callee, 'execCommand') || !t.isStringLiteral(what) || what.value.toLowerCase() !== 'copy' || copy.scope.hasBinding('navigator', true)) return;
      const fn = copy.getFunctionParent();
      if (!fn) return;
      const fields: Field[] = [];
      let others = 0;
      fn.traverse({
        VariableDeclarator(made) {
          const field = made.getFunctionParent() === fn ? fieldOf(made) : null;
          if (field) fields.push(field);
        },
        // two copies in one function: which field is selected for which is not told
        CallExpression: (call) => void (others += isDocument(call.node.callee, 'execCommand') ? 1 : 0),
      });
      const [field] = fields;
      if (!field || fields.length > 1 || others > 1) return;
      const { made, around, text } = field;
      if (!copy.findParent((p) => p === text.at.parentPath)) return;

      let value = bare(text.value);
      const isPlain = isQuiet(value);
      if (!isPlain) {
        const name = copy.scope.generateUidIdentifier('text').name.replace(/^_/, '');
        const own = copy.scope.hasBinding(name) ? copy.scope.generateUidIdentifier('text').name : name;
        text.at.replaceWith(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(own), text.value)]));
        value = t.identifier(own);
      }
      const write = t.callExpression(t.memberExpression(t.memberExpression(t.identifier('navigator'), t.identifier('clipboard')), t.identifier('writeText')), [t.cloneNode(value)]);
      found.push(copy.node);
      if (fn.node.async) copy.replaceWith(t.awaitExpression(write));
      else if (copy.parentPath.isExpressionStatement()) copy.replaceWith(t.unaryExpression('void', write));
      // the old way says at once whether it copied, and a phone always does
      else copy.replaceWith(t.sequenceExpression([t.unaryExpression('void', write), t.booleanLiteral(true)]));
      copy.skip();
      for (const statement of around) if (statement !== text.at || isPlain) leave(statement);
      made.remove();
    },
  });
  return found;
}

/** Takes a statement out, and the `finally` it stood alone in. */
function leave(statement: NodePath): void {
  const block = statement.parentPath;
  statement.remove();
  const tried = block?.parentPath;
  if (!block?.isBlockStatement() || block.node.body.length || block.key !== 'finalizer' || !tried?.isTryStatement()) return;
  if (tried.node.handler) tried.node.finalizer = null;
  else tried.replaceWith(tried.node.block);
}
