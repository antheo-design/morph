import * as t from '@babel/types';
import { copy } from '../rename.js';
import { namesOf, unwrap } from '../scope.js';
import { only, type Shape } from './shapes.js';
import type { LiveSite } from './site.js';
import { isStill, keyOf } from './tree.js';

/** Questions about the first values and the declarations in a component's script, which every reader of live code asks. */

/** The type written beside a name. */
export function typeOf(node: t.Node): t.TSType | null {
  return t.isIdentifier(node) && t.isTSTypeAnnotation(node.typeAnnotation) ? node.typeAnnotation.typeAnnotation : null;
}

export function withoutNull(type: t.TSType): t.TSType {
  if (!t.isTSUnionType(type)) return type;
  const some = type.types.filter((x) => !t.isTSNullKeyword(x) && !t.isTSUndefinedKeyword(x));
  return some.length === 1 ? some[0]! : type;
}

/** The shape of a cell that starts without a value. */
export function withMissing(shape: Shape, missing: boolean): Shape {
  return missing ? { is: 'choice', of: [...(shape.is === 'choice' ? shape.of : [shape]), { is: 'nothing' }] } : shape;
}

/** What a cell can hold later, told from its first value: a null or an empty list says nothing about what comes. */
export function widened(shape: Shape): Shape {
  return only(shape, 'nothing') ? { is: 'unknown' } : shape;
}

/** A first value that costs nothing to write again on each render: names, plain values, and lists and objects of them. */
export function isCheap(node: t.Expression): boolean {
  const n = unwrap(node);
  if (t.isArrayExpression(n)) return n.elements.every((e) => t.isExpression(e) && isCheap(e));
  if (t.isObjectExpression(n)) return n.properties.every((p) => t.isObjectProperty(p) && t.isExpression(p.value) && isCheap(p.value));
  if (t.isLogicalExpression(n)) return isCheap(n.left) && isCheap(n.right);
  if (t.isConditionalExpression(n)) return isCheap(n.test) && isCheap(n.consequent) && isCheap(n.alternate);
  return isStill(n);
}

/** Whether working a value out does nothing but give it. */
export function isPure(node: t.Expression): boolean {
  let pure = true;
  t.traverseFast(node, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n)) pure = false;
  });
  return pure;
}

/** Gives the names of a pattern others, keeping the keys they are taken by. */
export function renamed<N extends t.Node>(pattern: N, names: ReadonlyMap<string, string>): N {
  const visit = (node: t.Node | null): void => {
    if (!node) return;
    if (t.isIdentifier(node)) node.name = names.get(node.name) ?? node.name;
    else if (t.isObjectPattern(node)) {
      for (const p of node.properties) {
        if (t.isRestElement(p)) visit(p.argument);
        else {
          p.shorthand = false;
          // `{ a }` is one node for the key and the name in some copies
          if (p.key === p.value) p.key = copy(p.key);
          visit(p.value);
          p.shorthand = t.isIdentifier(p.key) && namesOf(p.value)[0] === p.key.name && !p.computed;
        }
      }
    } else if (t.isArrayPattern(node)) node.elements.forEach(visit);
    else if (t.isAssignmentPattern(node)) visit(node.left);
    else if (t.isRestElement(node)) visit(node.argument);
  };
  visit(pattern);
  return pattern;
}

/** Writes down what each name taken out of a value by a pattern can hold. */
export function shapesOf(pattern: t.LVal, shape: Shape, s: Pick<LiveSite, 'shapes' | 'table'>): void {
  const into = new Map<string, Shape>();
  const visit = (node: t.Node | null, sh: Shape): void => {
    if (t.isIdentifier(node)) into.set(node.name, sh);
    else if (t.isObjectPattern(node)) for (const p of node.properties) visit(t.isRestElement(p) ? p.argument : p.value, t.isRestElement(p) ? { is: 'object', members: null } : s.shapes.member(sh, keyOf(p)));
    else if (t.isArrayPattern(node)) node.elements.forEach((e, i) => visit(e, s.shapes.member(sh, String(i))));
    else if (t.isAssignmentPattern(node)) visit(node.left, sh);
  };
  visit(pattern, shape);
  for (const [name, sh] of into) s.table.shapes.set(name, sh);
}

/** The one member of `{ current: value }`, or null for any other object. */
export function onlyCurrent(node: t.Expression): t.ObjectProperty | null {
  const [only] = t.isObjectExpression(node) && node.properties.length === 1 ? node.properties : [];
  return t.isObjectProperty(only) && !only.computed && keyOf(only) === 'current' && t.isExpression(only.value) ? only : null;
}
