import * as t from '@babel/types';
import { bare } from '../../elements/file.js';
import { functionCalled, heldBy, keyOf, placeOf, returnsOf, type Place } from './place.js';

/** Something an expression can be, once names, tables, conditions and the project's own functions are followed. */
export interface Leaf {
  node: t.Expression;
  place: Place;
}

/**
 * Everything an expression can be, whenever that is. For questions about all of it (is each an icon, which classes can
 * come of it), where what decides between them does not matter.
 */
export function leavesOf(expression: t.Expression, place: Place): Leaf[] {
  return walk(expression, place, 0, new Map());
}

/** What was found for an expression where it stands, and the leaves of one that is being followed right now. */
type Followed = Map<t.Expression, { place: Place; leaves: Leaf[] }[]>;

const isSame = (a: Place, b: Place): boolean => a.scope === b.scope && a.given === b.given && a.called === b.called;

/**
 * An expression is followed once, however many ways lead to it: functions of a theme that call each other, each with a
 * few answers, are millions of ways to the same dozen of values.
 */
function walk(expression: t.Expression, place: Place, depth: number, followed: Followed): Leaf[] {
  const node = bare(expression);
  const end: Leaf[] = [{ node, place }];
  if (depth > 16) return end;
  const places = followed.get(node) ?? [];
  const known = places.find((f) => isSame(f.place, place));
  if (known) return known.leaves;
  const own = { place, leaves: end };
  followed.set(node, [...places, own]);
  const found = follow(node, place, end, (next, at = place) => walk(next, at, depth + 1, followed));
  const once: Leaf[] = [];
  for (const leaf of found) if (!once.some((l) => l.node === leaf.node && isSame(l.place, leaf.place))) once.push(leaf);
  return (own.leaves = once);
}

function follow(node: t.Expression, place: Place, end: Leaf[], on: (next: t.Expression, at?: Place) => Leaf[]): Leaf[] {
  if (t.isConditionalExpression(node)) return [...on(node.consequent), ...on(node.alternate)];
  if (t.isLogicalExpression(node)) return node.operator === '&&' ? on(node.right) : [...on(node.left), ...on(node.right)];
  if (t.isIdentifier(node)) {
    const held = heldBy(node.name, place);
    return held && t.isExpression(held.node) && !t.isFunction(held.node) ? on(held.node, held.place) : end;
  }
  if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && t.isExpression(node.object)) {
    const whole = !node.computed && t.isIdentifier(node.property) && t.isIdentifier(node.object) ? restOf(node.object.name, node.property.name, place) : null;
    const from = on(whole ?? node.object);
    const wanted = !node.computed && t.isIdentifier(node.property) ? node.property.name : t.isStringLiteral(node.property) ? node.property.value : null;
    const inside = from.map((leaf) => membersOf(leaf, wanted));
    return inside.every((list) => list !== null) ? inside.flat().flatMap((leaf) => on(leaf.node, leaf.place)) : end;
  }
  if (t.isCallExpression(node) && t.isExpression(node.callee)) {
    const [made] = node.arguments;
    if (t.isFunction(made) && t.isIdentifier(t.isMemberExpression(node.callee) ? node.callee.property : node.callee, { name: 'useMemo' })) return returnsOf(made).flatMap((v) => on(v));
    const called = functionCalled(node.callee, place);
    const returned = called ? returnsOf(called.fn).filter((v): v is t.Expression => t.isExpression(v)) : [];
    // its parameters stay unknown, and so does what comes of them
    return called && returned.length ? returned.flatMap((v) => on(v, called.place)) : end;
  }
  return end;
}

/** `const { picture, ...content } = kinds[kind]`: what `content` was a part of, for a name that was not taken out of it. */
function restOf(name: string, member: string, { scope }: Place): t.Expression | null {
  const binding = scope.getBinding(name);
  const declared = binding?.constant ? binding.path.node : null;
  if (!t.isVariableDeclarator(declared) || !t.isObjectPattern(declared.id) || !declared.init) return null;
  const isRest = declared.id.properties.some((p) => t.isRestElement(p) && p.argument === binding?.identifier);
  return isRest && declared.id.properties.every((p) => t.isRestElement(p) || (!p.computed && keyOf(p) !== member)) ? declared.init : null;
}

/** What stands in a table under a name, or under any when it is not known which. */
function membersOf({ node, place }: Leaf, wanted: string | null): Leaf[] | null {
  if (t.isArrayExpression(node)) return wanted === null && node.elements.every((e) => t.isExpression(e)) ? node.elements.flatMap((e) => (t.isExpression(e) ? [{ node: e, place }] : [])) : null;
  if (!t.isObjectExpression(node)) return null;
  const out: Leaf[] = [];
  for (const p of node.properties) {
    if (!t.isObjectProperty(p) || !t.isExpression(p.value)) return null;
    if (wanted === null || keyOf(p) === wanted) out.push({ node: p.value, place });
  }
  return out;
}

/** What stands in a list that is written out, or that a function makes one by one: `corners.map((c) => ({ x: c.x }))`. */
function inList({ node, place }: Leaf): Leaf[] | null {
  if (t.isArrayExpression(node)) return node.elements.every((e) => t.isExpression(e)) ? node.elements.flatMap((e) => (t.isExpression(e) ? [{ node: e, place }] : [])) : null;
  if (!t.isCallExpression(node) || !t.isMemberExpression(node.callee) || node.callee.computed || !t.isIdentifier(node.callee.property)) return null;
  const { object, property } = node.callee;
  const make = property.name === 'map' ? node.arguments[0] : property.name === 'from' && t.isIdentifier(object, { name: 'Array' }) && !place.scope.getBinding('Array') ? node.arguments[1] : null;
  return t.isArrowFunctionExpression(make) || t.isFunctionExpression(make) ? returnsOf(make).map((made) => ({ node: made, place })) : null;
}

/** `photo.src` and `{ icon: Icon }` of `photos.map((photo) => …)`: everything that is in the list, when it is written out. */
export function itemsOf(value: t.Expression, { view, scope }: Place): Leaf[] | null {
  const at = bare(value);
  const [name, wanted] = t.isIdentifier(at) ? [at.name, null] : t.isMemberExpression(at) && !at.computed && t.isIdentifier(at.object) && t.isIdentifier(at.property) ? [at.object.name, at.property.name] : [null, null];
  const binding = name === null ? undefined : scope.getBinding(name);
  if (binding?.kind !== 'param') return null;
  const fn = binding.scope.path;
  const call = fn.parentPath;
  if (!fn.isFunction() || !call?.isCallExpression() || fn.listKey !== 'arguments') return null;
  const { callee } = call.node;
  if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.property) || !/^(?:map|flatMap|forEach)$/.test(callee.property.name)) return null;
  const [param] = fn.node.params;
  let key = wanted;
  if (t.isObjectPattern(param) && wanted === null) {
    const taken = param.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && (t.isAssignmentPattern(p.value) ? p.value.left : p.value) === binding.identifier);
    if (!taken) return null;
    key = keyOf(taken);
  } else if (param !== binding.identifier) return null;
  const out: Leaf[] = [];
  for (const list of leavesOf(callee.object, placeOf(view, call.scope))) {
    const items = inList(list);
    if (!items) return null;
    for (const item of items) {
      if (key === null) out.push(...leavesOf(item.node, item.place));
      else for (const one of leavesOf(item.node, item.place)) if (t.isObjectExpression(one.node)) for (const p of one.node.properties) if (t.isObjectProperty(p) && keyOf(p) === key && t.isExpression(p.value)) out.push(...leavesOf(p.value, one.place));
    }
  }
  return out;
}
