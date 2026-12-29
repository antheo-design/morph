import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf } from '../../elements/file.js';
import { stringsOf, Unreadable } from './conditions.js';
import { heldBy, placeOf, type Place } from './place.js';
import type { LookElement } from './tree.js';

/** The prop of a component that an expression is: `className` taken out of the props, or `props.className`. */
export function propOf(code: t.Expression, fn: t.Function, place: Place): string | null {
  if (t.isClassMethod(fn)) return propOfClass(code, place);
  const [first] = fn.params;
  const pattern = t.isAssignmentPattern(first) ? first.left : first;
  if (t.isIdentifier(code)) {
    // `const { className } = props`
    const held = t.isIdentifier(pattern) ? heldBy(code.name, place) : null;
    if (held && t.isMemberExpression(held.node)) return propOf(held.node, fn, held.place);
    if (!t.isObjectPattern(pattern) || place.scope.getBinding(code.name)?.scope.block !== fn) return null;
    for (const p of pattern.properties) {
      const local = t.isObjectProperty(p) ? (t.isAssignmentPattern(p.value) ? p.value.left : p.value) : null;
      if (t.isObjectProperty(p) && t.isIdentifier(local, { name: code.name }) && t.isIdentifier(p.key)) return p.key.name;
    }
    return null;
  }
  if (!t.isMemberExpression(code) || code.computed || !t.isIdentifier(code.object) || !t.isIdentifier(code.property)) return null;
  const holder = code.object.name;
  const isProps = t.isIdentifier(pattern, { name: holder }) || (t.isObjectPattern(pattern) && pattern.properties.some((p) => t.isRestElement(p) && t.isIdentifier(p.argument, { name: holder })));
  return isProps ? code.property.name : null;
}

/** The same in the `render` of a class: `this.props.className`, `const { className } = this.props`. */
function propOfClass(code: t.Expression, place: Place): string | null {
  if (t.isIdentifier(code)) {
    const held = heldBy(code.name, place);
    // `const { className = '' } = this.props`
    const from = held && (t.isLogicalExpression(held.node, { operator: '??' }) && t.isLiteral(held.node.right) ? held.node.left : held.node);
    return held && t.isMemberExpression(from) ? propOfClass(from, held.place) : null;
  }
  if (!t.isMemberExpression(code) || code.computed || !t.isIdentifier(code.property)) return null;
  const from = t.isIdentifier(code.object) ? heldBy(code.object.name, place)?.node : code.object;
  return t.isMemberExpression(from) && t.isThisExpression(from.object) && t.isIdentifier(from.property, { name: 'props' }) ? code.property.name : null;
}

/** What a prop can be, when every use of its component says so in the source. */
export interface Texts {
  values: readonly string[];
  /** it is always one of them: no use leaves the prop out */
  isAlways: boolean;
}

/** With more of them the output would ask one question after the other. */
const MOST = 8;

/**
 * Every text that a component is handed for a prop, where nobody but its own file uses it and each use writes the text
 * out: `<Action className="btn wide"/>`. Such a prop is a choice between values that are known, like a variant.
 */
export function textsOf(code: t.Expression, place: Place): Texts | null {
  const root = t.isMemberExpression(code) ? code.object : code;
  const drawn = place.scope.path.findParent((p) => p.isClassMethod() && t.isIdentifier(p.node.key, { name: 'render' })) ?? (place.scope.path.isClassMethod() ? place.scope.path : null);
  const own = t.isIdentifier(root) ? place.scope.getBinding(root.name)?.scope.path : drawn;
  if (!own?.isFunction()) return null;
  const prop = propOf(code, own.node, place);
  const uses = prop === null ? null : own.isClassMethod() ? usesOfClass(own.parentPath.parentPath) : usesOf(own);
  if (prop === null || !uses?.length) return null;
  const values = new Set<string>();
  const usual = own.isClassMethod() ? takenAs(code, place) : defaultOf(own.node, prop);
  let isAlways = true;
  for (const use of uses) {
    if (use.node.attributes.some((a) => t.isJSXSpreadAttribute(a))) return null;
    const written = use.node.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && a.name.name === prop);
    const said = written ? saidBy(written, placeOf(place.view, use.scope)) : usual ? [usual.value] : [];
    if (!said) return null;
    if (!written && !usual) isAlways = false;
    for (const value of said) values.add(value);
  }
  return values.size && values.size <= MOST ? { values: [...values], isAlways } : null;
}

function saidBy({ value }: t.JSXAttribute, place: Place): string[] | null {
  if (t.isStringLiteral(value)) return [value.value];
  if (!t.isJSXExpressionContainer(value) || !t.isExpression(value.expression)) return null;
  try {
    return stringsOf(value.expression, place)?.map((choice) => choice.value) ?? null;
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

/** The text a prop has where it is left out: `{ className = 'btn' }`. */
function defaultOf({ params: [first] }: t.Function, prop: string): t.StringLiteral | null {
  if (!t.isObjectPattern(first)) return null;
  for (const p of first.properties) if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: prop })) return t.isAssignmentPattern(p.value) && t.isStringLiteral(p.value.right) ? p.value.right : null;
  return null;
}

/** The same in a class: `const { className = 'btn' } = this.props`. */
function takenAs(code: t.Expression, place: Place): t.StringLiteral | null {
  const held = t.isIdentifier(code) ? heldBy(code.name, place)?.node : null;
  return t.isLogicalExpression(held, { operator: '??' }) && t.isStringLiteral(held.right) ? held.right : null;
}

/** The tags a class is used by. What it says for props it is not given (`defaultProps`) is in no use. */
function usesOfClass(of: NodePath | null): NodePath<t.JSXOpeningElement>[] | null {
  if (!of?.isClass() || of.node.body.body.some((one) => t.isClassProperty(one) && t.isIdentifier(one.key, { name: 'defaultProps' }))) return null;
  const { node, parent, parentPath } = of;
  const name = t.isClassDeclaration(node) ? node.id?.name : t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) ? parent.id.name : undefined;
  return tagsBy(name, t.isClassDeclaration(node) ? parentPath : (parentPath?.parentPath?.parentPath ?? null), parentPath);
}

/** The tags a component is used by; null when it is exported or handed on, so that others may use it too. */
function usesOf(fn: NodePath<t.Function>): NodePath<t.JSXOpeningElement>[] | null {
  const { node, parent, parentPath } = fn;
  const name = t.isFunctionDeclaration(node) ? node.id?.name : t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) ? parent.id.name : undefined;
  return tagsBy(name, t.isFunctionDeclaration(node) ? parentPath : (parentPath?.parentPath?.parentPath ?? null), parentPath);
}

function tagsBy(name: string | undefined, around: NodePath | null, parentPath: NodePath | null): NodePath<t.JSXOpeningElement>[] | null {
  const binding = name === undefined ? undefined : parentPath?.scope.getBinding(name);
  if (!binding?.constant || around?.isExportDeclaration()) return null;
  const uses: NodePath<t.JSXOpeningElement>[] = [];
  for (const { parentPath: tag } of binding.referencePaths) {
    if (tag?.isJSXOpeningElement()) uses.push(tag);
    else if (!tag?.isJSXClosingElement()) return null;
  }
  return uses;
}

/** `<div {...props} />`: whether what stands in an element comes with the props of its component. */
export function bringsChildren({ source, place }: LookElement): boolean {
  if (!source || !place || source.node.children.length || attributeOf(source.node, 'children')) return false;
  const spread = source.node.openingElement.attributes.findLast((one) => t.isJSXSpreadAttribute(one));
  if (!t.isIdentifier(spread?.argument)) return false;
  const binding = source.scope.getBinding(spread.argument.name);
  const from = binding?.path.node;
  if (binding?.kind !== 'param' && !(t.isVariableDeclarator(from) && t.isObjectPattern(from.id))) return false;
  const pattern = t.isVariableDeclarator(from) ? from.id : from;
  // `({ children, ...props })`: the rest has none
  return !t.isObjectPattern(pattern) || !pattern.properties.some((one) => t.isObjectProperty(one) && t.isIdentifier(one.key, { name: 'children' }));
}
