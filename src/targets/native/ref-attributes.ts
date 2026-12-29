import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { traverse } from '../../analyzer/parse.js';
import { bare } from './elements/file.js';
import { memberName } from './elements/nodes.js';

/**
 * An attribute written through a ref: `ref={(el) => { if (el) el.inert = !open; }}`. Before React 19 this was the way to
 * `inert`, which React did not know. A callback written on the element runs with every render, as an attribute is, so it
 * becomes the attribute, and what is known of that holds for it.
 */
const NAMES = new Set(['inert', 'hidden']);

/** The attributes a callback sets on its element, or null when it does anything else. */
function setBy(callback: t.Expression): Map<string, t.Expression> | null {
  if (!t.isArrowFunctionExpression(callback) || callback.async || callback.params.length !== 1) return null;
  const [element] = callback.params;
  if (!t.isIdentifier(element)) return null;
  const isElement = (node: t.Node): boolean => t.isIdentifier(node, { name: element.name });
  const found = new Map<string, t.Expression>();
  const reads = (statement: t.Statement | t.Expression): boolean => {
    if (t.isBlockStatement(statement)) return statement.body.every(reads);
    if (t.isExpressionStatement(statement)) return reads(statement.expression);
    if (t.isIfStatement(statement)) return !statement.alternate && isElement(statement.test) && reads(statement.consequent);
    if (t.isLogicalExpression(statement, { operator: '&&' })) return isElement(statement.left) && reads(statement.right);
    if (!t.isExpression(statement)) return false;
    const does = bare(statement);
    let [name, value]: [string | null, t.Node | undefined] = [null, undefined];
    if (t.isAssignmentExpression(does, { operator: '=' }) && t.isMemberExpression(does.left) && isElement(bare(does.left.object as t.Expression))) [name, value] = [memberName(does.left), does.right];
    else if ((t.isCallExpression(does) || t.isOptionalCallExpression(does)) && (t.isMemberExpression(does.callee) || t.isOptionalMemberExpression(does.callee)) && isElement(does.callee.object) && memberName(does.callee) === 'toggleAttribute') {
      const [which, on] = does.arguments;
      [name, value] = [t.isStringLiteral(which) ? which.value : null, on];
    }
    if (name === null || !NAMES.has(name) || found.has(name) || !t.isExpression(value)) return false;
    let asks = false;
    t.traverseFast(value, (n) => void (asks ||= isElement(n)));
    if (asks) return false;
    found.set(name, value);
    return true;
  };
  return reads(callback.body) && found.size ? found : null;
}

/** Writes such callbacks as attributes. */
export function placeRefAttributes(ast: t.File, code: string): void {
  if (![...NAMES].some((name) => code.includes(name))) return;
  traverse(ast, {
    JSXOpeningElement({ node }: NodePath<t.JSXOpeningElement>) {
      if (!t.isJSXIdentifier(node.name) || !/^[a-z]/.test(node.name.name)) return;
      const at = node.attributes.findIndex((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name, { name: 'ref' }));
      const ref = node.attributes[at];
      if (!t.isJSXAttribute(ref) || !t.isJSXExpressionContainer(ref.value) || t.isJSXEmptyExpression(ref.value.expression)) return;
      const set = setBy(ref.value.expression);
      // the callback has the last word over an attribute of the same name, wherever that is written
      if (!set || node.attributes.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && set.has(a.name.name))) return;
      node.attributes.splice(at, 1);
      node.attributes.push(...[...set].map(([name, value]) => ({ ...t.jsxAttribute(t.jsxIdentifier(name), t.jsxExpressionContainer(value)), loc: ref.loc ?? null })));
    },
  });
}
