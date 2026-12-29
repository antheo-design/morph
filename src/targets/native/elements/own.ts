import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeName, attributeOf, bare, isQuiet, valueOfAttribute, type FileView } from './file.js';
import { memberName, outOfTypes } from './nodes.js';

/** An expression that reads what is written on the element itself, and the value it reads. */
export interface OwnRead {
  whole: NodePath;
  value: t.Expression;
}

/**
 * `onClick={(event) => open(event.currentTarget.dataset.id)}` on `<button data-id={item.id}>`: an element of a phone keeps
 * no attributes, but the handler stands beside the one it asks for and can use its value. Null when it is not there.
 */
export function ownAttribute(view: FileView, member: NodePath): OwnRead | null {
  const { node } = member;
  if ((!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node)) || !t.isExpression(node.object)) return null;
  const asked = attributeAsked(member);
  if (!asked) return null;
  const element = elementOfHandler(member, node.object);
  const found = element && view.element(element.node);
  if (!found?.tag) return null;
  const { attributes } = found.node.openingElement;
  const attribute = attributeOf(found.node, asked.name);
  if (!attribute || attributes.slice(attributes.indexOf(attribute)).some((a) => t.isJSXSpreadAttribute(a))) return null;
  const value = bare(valueOfAttribute(attribute));
  let sameNames = true;
  t.traverseFast(value, (n) => {
    if (t.isIdentifier(n) && member.scope.getBinding(n.name) !== found.scope.getBinding(n.name)) sameNames = false;
  });
  if (!sameNames || !isQuiet(value)) return null;
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, value.loc);
  const isString = t.isStringLiteral(value) || t.isTemplateLiteral(value) || t.isTSStringKeyword(type);
  return { whole: asked.whole, value: isString ? t.cloneNode(value) : t.callExpression(t.identifier('String'), [t.cloneNode(value)]) };
}

/** The attribute a read is for: `.dataset.itemId`, `.value`, `.getAttribute('data-item-id')`. */
function attributeAsked(member: NodePath): { name: string; whole: NodePath } | null {
  const name = memberName(member.node);
  const { path, parent } = outOfTypes(member);
  if (name === 'dataset') {
    const key = parent && path.key === 'object' ? memberName(parent.node) : null;
    if (key === null || !parent || isWritten(parent)) return null;
    return { name: `data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, whole: parent };
  }
  if (name === 'getAttribute') {
    const call = parent && path.key === 'callee' ? parent.node : null;
    const [first] = t.isCallExpression(call) || t.isOptionalCallExpression(call) ? call.arguments : [];
    return parent && t.isStringLiteral(first) ? { name: first.value, whole: parent } : null;
  }
  return name !== null && /^(?:value|name|title|href)$/.test(name) && !isWritten(member) ? { name, whole: member } : null;
}

function isWritten(member: NodePath): boolean {
  const { path, parent } = outOfTypes(member);
  return !!parent && ((parent.isAssignmentExpression() && path.key === 'left') || parent.isUpdateExpression() || parent.isUnaryExpression({ operator: 'delete' }));
}

/** The element whose handler is the function an `event.currentTarget` belongs to. */
function elementOfHandler(path: NodePath, value: t.Expression): NodePath<t.JSXElement> | null {
  const node = bare(value);
  if (memberName(node) !== 'currentTarget' || (!t.isMemberExpression(node) && !t.isOptionalMemberExpression(node))) return null;
  const event = t.isExpression(node.object) ? bare(node.object) : null;
  if (!t.isIdentifier(event)) return null;
  const binding = path.scope.getBinding(event.name);
  const fn = binding?.kind === 'param' ? binding.scope.path : null;
  if (!fn?.isFunction() || !t.isIdentifier(fn.node.params[0], { name: event.name })) return null;
  let at: NodePath = fn;
  // `onClick={disabled ? undefined : (event) => …}`
  while (at.parentPath && (at.parentPath.isConditionalExpression() || at.parentPath.isLogicalExpression() || outOfTypes(at).path !== at)) at = outOfTypes(at).path === at ? at.parentPath : outOfTypes(at).path;
  const attribute = at.parentPath?.isJSXExpressionContainer() ? at.parentPath.parentPath : null;
  if (!attribute?.isJSXAttribute() || !/^on[A-Z]/.test(attributeName(attribute.node))) return null;
  const element = attribute.parentPath.parentPath;
  return element?.isJSXElement() ? element : null;
}
