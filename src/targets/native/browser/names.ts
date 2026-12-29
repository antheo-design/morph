import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';

/** Names are told apart by what they are bound to: a prop called `document` or a local `location` is the author's own. */

const OBJECTS = new Set(['window', 'self', 'globalThis', 'global']);

export function isGlobal(path: NodePath, name: string): boolean {
  return !path.scope.hasBinding(name, true);
}

function skipTypes(node: t.Node): t.Node {
  let at = node;
  while (t.isTSNonNullExpression(at) || t.isTSAsExpression(at) || t.isTSSatisfiesExpression(at) || t.isParenthesizedExpression(at)) at = at.expression;
  return at;
}

/**
 * What an expression names in the browser, without the `window.` in front: `document.body.style` for
 * `window.document.body?.style`, `window` for the window itself. Null for anything that starts at a name of the file.
 */
export function browserName(path: NodePath, node: t.Node): string | null {
  const at = skipTypes(node);
  if (t.isIdentifier(at)) return isGlobal(path, at.name) ? (OBJECTS.has(at.name) ? 'window' : at.name) : null;
  if (!t.isMemberExpression(at) && !t.isOptionalMemberExpression(at)) return null;
  const property = !at.computed && t.isIdentifier(at.property) ? at.property.name : t.isStringLiteral(at.property) ? at.property.value : null;
  if (property === null) return null;
  const object = browserName(path, at.object);
  if (object === null) return null;
  return object === 'window' ? (OBJECTS.has(property) ? 'window' : property) : `${object}.${property}`;
}

/** Whether an identifier is read as a value here, not declared, not a key and not the name after a dot. */
export function isValueUse(path: NodePath): boolean {
  if (!path.isIdentifier()) return false;
  const { parent, key } = path;
  if (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) return key === 'object' || parent.computed;
  // the name of an argument in a type: `(location: string) => void`
  if (!t.isTSTypeQuery(parent) && (t.isTSType(parent) || t.isTSTypeElement(parent) || t.isTSDeclareFunction(parent) || t.isTSNamedTupleMember(parent))) return false;
  return path.isReferencedIdentifier();
}
