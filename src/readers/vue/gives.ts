import * as t from '@babel/types';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import { has } from './elsewhere.js';
import { foreignTo } from './foreign.js';
import type { Cell, Meaning } from '../../form/live/meaning.js';
import { parts, type Shape, type Shapes } from '../../form/live/shapes.js';
import type { Site } from './site.js';
import { id, keyOf } from '../../form/live/tree.js';

/** What code gives to other code (a composable its result, a provider a context, a caller an argument): which parts are refs, and which are values and functions. */
export type Gives =
  /** `element`: a box with an element of the page in it. `page`: one is kept as state. `set`: what stands beside it there and sets it, made for others that write the ref (setters.ts) */
  | { is: 'ref'; element: boolean; shape: Shape; page?: true; set?: string }
  /** `vague`: why nothing says which parts of it are refs, when nothing does */
  | { is: 'value'; shape: Shape; vague?: string }
  | { is: 'object'; members: ReadonlyMap<string, Gives> }
  | { is: 'list'; items: Gives[] }
  | { is: 'nothing' };

/** Which parts of a result are refs, as text. */
export function kindOf(gives: Gives): unknown {
  if (gives.is === 'object') return Object.fromEntries([...gives.members].map(([key, inner]) => [key, kindOf(inner)]));
  if (gives.is === 'list') return gives.items.map(kindOf);
  if (gives.is === 'ref' && gives.set !== undefined) return `ref set by ${gives.set}`;
  return gives.is === 'ref' && gives.element ? 'element' : gives.is === 'value' && gives.vague !== undefined ? 'vague' : gives.is;
}

/**
 * What two places give under one name, when a ref in one is a ref in the other. `typed`: a type says which are refs, so
 * that where they differ (`MaybeRef<number>`) the type decides, and only what they agree on is said here.
 */
export function alike(a: Gives, b: Gives, typed = false): Gives | null {
  if (a.is === 'object' && b.is === 'object') {
    const members = new Map(a.members);
    for (const [key, given] of b.members) {
      const other = members.get(key);
      const both = other ? alike(other, given, typed) : given;
      if (!both && !typed) return null;
      if (both) members.set(key, both);
      else members.delete(key);
    }
    return { is: 'object', members };
  }
  if (a.is === 'ref' && b.is === 'ref') {
    const set = a.set !== undefined && a.set === b.set ? { set: a.set } : {};
    return a.element === b.element ? { is: 'ref', element: a.element, shape: { is: 'choice', of: [a.shape, b.shape] }, ...(a.page && b.page ? { page: true } : {}), ...set } : null;
  }
  if (a.is === 'value' && b.is === 'value') return { is: 'value', shape: { is: 'choice', of: [a.shape, b.shape] }, ...(a.vague ?? b.vague ? { vague: (a.vague ?? b.vague)! } : {}) };
  // `provide('menu', null)` beside a real one
  const [plain, other] = a.is === 'value' ? [a, b] : [b, a];
  return plain.is === 'value' && plain.shape.is === 'nothing' ? other : null;
}

/** What the returned expression is made of, by the meanings its names have. */
export function givesOf(node: t.Expression, s: Site): Gives {
  const n = unwrap(node);
  const m = s.code.meaning(n, { world: 'script' });
  if (m) return ofMeaning(m, s);
  if (t.isObjectExpression(n)) {
    const members = new Map<string, Gives>();
    for (const p of n.properties) {
      if (t.isSpreadElement(p)) {
        const inner = givesOf(p.argument, s);
        if (inner.is === 'object') for (const [k, v] of inner.members) members.set(k, v);
        continue;
      }
      const key = keyOf(p);
      if (key !== null) members.set(key, t.isObjectProperty(p) ? givesOf(p.value as t.Expression, s) : { is: 'value', shape: { is: 'unknown' } });
    }
    return { is: 'object', members };
  }
  if (t.isConditionalExpression(n) || t.isLogicalExpression(n)) {
    const parts = t.isConditionalExpression(n) ? [n.consequent, n.alternate] : [n.left, n.right];
    const both = alike(givesOf(parts[0]!, s), givesOf(parts[1]!, s));
    if (both) return both;
  }
  if (t.isArrayExpression(n) && n.elements.every((e) => t.isExpression(e))) return { is: 'list', items: n.elements.map((e) => givesOf(e as t.Expression, s)) };
  if (t.isCallExpression(n)) {
    const vue = s.vue(n.callee);
    if (vue === 'computed' || vue === 'ref' || vue === 'shallowRef' || vue === 'toRef') return { is: 'ref', element: false, shape: { is: 'unknown' } };
    const [first] = n.arguments;
    if ((vue === 'readonly' || vue === 'toRefs' || vue === 'shallowReadonly') && t.isExpression(first)) {
      const inner = givesOf(first, s);
      if (vue !== 'toRefs' || inner.is !== 'object') return inner;
      return { is: 'object', members: new Map([...inner.members].map(([k, g]): [string, Gives] => [k, { is: 'ref', element: false, shape: shapeOfGives(g) }])) };
    }
  }
  const shape = s.shapes.of(s.code.rewrite(copy(n), { world: 'script' }));
  return { is: 'value', shape, ...(parts(shape).every((x) => x.is !== 'unknown') ? {} : { vague: 'Nothing here says what this holds' }) };
}

/** `within`: as part of the object it was found in, so that what sets it is still beside it. */
function ofMeaning(m: Meaning, s: Site, within = false): Gives {
  switch (m.is) {
    case 'ref': {
      const { cell, path } = m;
      const set = within && cell.write.by === 'member' ? { set: cell.write.name } : {};
      return { is: 'ref', element: cell.kind === 'element', shape: path?.length || cell.within ? { is: 'unknown' } : (s.table.shapes.get(cell.name) ?? { is: 'unknown' }), ...(cell.element === undefined ? {} : { page: true }), ...set };
    }
    case 'object':
      return { is: 'object', members: new Map([...m.members].map(([k, v]): [string, Gives] => [k, ofMeaning(v, s, true)])) };
    default: {
      const value = s.code.read(m, id('value'));
      const from = m.is === 'plain' ? foreignTo(m.name, s) : null;
      const vague = m.is === 'place' ? m.cell.vague : from !== null ? `${(m as { name: string }).name} comes from ${from}, whose code is not here` : undefined;
      return { is: 'value', shape: value ? s.shapes.of(value) : { is: 'unknown' }, ...(vague === undefined ? {} : { vague }) };
    }
  }
}

/** What kind of value a caller has under a name. */
export function shapeOfGives(gives: Gives): Shape {
  switch (gives.is) {
    case 'value':
    case 'ref':
      return gives.shape;
    case 'object':
      return { is: 'object', members: new Map([...gives.members].map(([k, g]): [string, Shape] => [k, shapeOfGives(g)])) };
    default:
      return { is: 'unknown' };
  }
}

/** What a caller has under a name, from what the composable gives. `setter`: the name the caller has for what sets it. */
export function meaningOfGives(gives: Gives, name: string, from: string, setter: string | null = null): Meaning {
  const why = `it belongs to ${from}, and the form has no write from outside; let ${from} give a function that sets it`;
  return heldIn({ name, kind: 'hook', write: setter ? { by: 'call', name: setter } : { by: 'nobody', why }, deep: false }, gives);
}

/** The meaning of a value of another component or composable, by what that one gives. */
export function heldIn(cell: Cell, gives: Gives, path: string[] = []): Meaning {
  switch (gives.is) {
    case 'ref': {
      if (gives.element) return { is: 'ref', cell: { ...cell, kind: 'element', ...(path.length ? { within: path } : {}) }, path: [] };
      const kept: Cell = gives.page ? { ...cell, element: path.length } : cell;
      return { is: 'ref', cell: gives.set !== undefined && path.length ? { ...kept, write: { by: 'member', at: path, name: gives.set } } : kept, path };
    }
    case 'object':
      return { is: 'object', what: cell.name, ...(path.length ? {} : { whole: cell.name }), members: new Map([...gives.members].map(([k, v]): [string, Meaning] => [k, heldIn(cell, v, [...path, k])])) };
    default:
      return { is: 'place', cell: gives.is === 'value' && gives.vague !== undefined ? { ...cell, vague: gives.vague } : cell, path };
  }
}

/**
 * The meaning a type gives, set right by what is really handed over. A type says that a ref holds an element, and not
 * whether its owner keeps it in a box or as state the view follows; and it does not say what sets a ref.
 */
export function settled(m: Meaning, gives: Gives | null): Meaning {
  if (m.is === 'object' && gives?.is === 'object') return { ...m, members: new Map([...m.members].map(([key, inner]) => [key, settled(inner, gives.members.get(key) ?? null)])) };
  if (m.is !== 'ref' || !gives) return m;
  const { within, ...cell } = m.cell;
  const at = within ?? (m.path ?? []).filter((k): k is string => typeof k === 'string');
  // a function given for `MaybeRefOrGetter` is no value yet: `toValue` calls it, and `toRef` follows it
  const plain = gives.is !== 'value' || (gives.vague === undefined && parts(gives.shape).every((x) => x.is !== 'function' && x.is !== 'unknown'));
  if (gives.is !== 'ref') return m.cell.either && plain ? { is: 'place', cell: { ...cell, kind: gives.is === 'value' ? 'hook' : cell.kind }, path: [...at] } : m;
  if (gives.element) return { is: 'ref', cell: { ...cell, kind: 'element', ...(at.length ? { within: at } : {}) }, path: [] };
  const kept: Cell = { ...cell, ...(cell.kind === 'element' ? { kind: 'hook' as const } : {}), ...(cell.kind === 'element' || gives.page ? { element: at.length } : {}) };
  return { is: 'ref', cell: gives.set !== undefined && at.length ? { ...kept, write: { by: 'member', at, name: gives.set } } : kept, path: [...at] };
}

/**
 * Whether a default beside this ref (`{ size = 1 } = options`) would also stand where a ref is given. Vue takes the
 * default when no ref is given; the form has the value alone, and there an undefined inside a ref looks the same.
 */
export function mistakenForNothing(m: Meaning, shapes: Shapes): boolean {
  if (m.is !== 'ref' || m.cell.kind === 'element') return false;
  return !m.cell.holding || parts(shapes.ofType(m.cell.holding)).some((x) => x.is === 'nothing' || x.is === 'unknown');
}

export const REF_OR_DEFAULT = 'Vue takes the default here when no ref is given. The form has the value alone, so the default would also stand where a ref is given that holds undefined.';

/** What has to be given for a value of this meaning, where nobody in the files hands it over: an element that is followed comes as state. */
export function asFollowed(m: Meaning | null, followed: ReadonlySet<string>): Gives | null {
  const one = (inner: Meaning, key: string): Gives | null => (inner.is === 'ref' && inner.cell.kind === 'element' && has(followed, key) ? { is: 'ref', element: false, page: true, shape: { is: 'unknown' } } : null);
  if (m?.is !== 'object') return m && one(m, '');
  const members = [...m.members].flatMap(([key, inner]): [string, Gives][] => {
    const given = one(inner, key);
    return given ? [[key, given]] : [];
  });
  return members.length ? { is: 'object', members: new Map(members) } : null;
}

/** The same without the functions that were put beside its refs. Who is given it asks for the ones it needs, by the same names. */
export function withoutSetters(gives: Gives): Gives {
  if (gives.is === 'ref') {
    const { set: _, ...ref } = gives;
    return ref;
  }
  if (gives.is !== 'object') return gives;
  const setters = new Set([...gives.members.values()].flatMap((g) => (g.is === 'ref' && g.set !== undefined ? [g.set] : [])));
  return { is: 'object', members: new Map([...gives.members].flatMap(([key, g]): [string, Gives][] => (setters.has(key) ? [] : [[key, withoutSetters(g)]]))) };
}

/** Whether a function that sets one of its refs was put beside it. */
export function hasSetter(gives: Gives): boolean {
  return gives.is === 'object' ? [...gives.members.values()].some(hasSetter) : gives.is === 'list' ? gives.items.some(hasSetter) : gives.is === 'ref' && gives.set !== undefined;
}
