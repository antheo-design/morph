import * as t from '@babel/types';
import { asNeutral } from '../calls.js';
import { asLatest } from '../names.js';
import { declaringScope, unwrap, type Scope } from '../scope.js';
import type { NameKind } from '../types.js';
import { isCall, isFunc, isMember, keyOf, memberKey } from './tree.js';

/**
 * Where a value comes from: whether it is an object of the component's state, and which one. Vue code changes such
 * objects through any name it has for them (`const item = items.value.find(…); item.done = true`), so to read the change
 * one has to know that `item` is an entry of `items`.
 */
export type Origin = Part | Own | { is: 'unclear' };

/** An object that is part of a value the component keeps. */
export interface Part {
  is: 'part';
  /** the name of the form that keeps it: a cell, a prop, what a composable gave */
  cell: string;
  hops: Hop[];
  /** a new list with the same entries (`filter`, `[...list]`): the list is nobody's, the entries are the state's */
  copied: boolean;
}

/** Made by the code that has it. `holds`: objects of the state inside it, and where. */
export interface Own {
  is: 'own';
  holds: Held[];
}

export interface Held {
  at: Hop[];
  part: Part;
}

/** A step into a value: a member by name, any member (`*`), or one entry of a list. */
export type Hop = string | Entry;

export interface Entry {
  /** the local name that holds the entry, or something inside it; null while it has none */
  name: Binding | null;
  /** how that named value is reached from the entry (`tags` for `const tags = items[i].tags`) */
  under: string[];
}

/** A local name, from its declaration on. */
export interface Binding {
  name: string;
  origin: Origin;
  /** the function it is declared in; null for a name of the view */
  fn: t.Node | null;
  /** the loops around its declaration */
  loops: number;
  /** when it was declared, counted in the order the code is written */
  order: number;
}

export const OWN: Own = { is: 'own', holds: [] };
export const UNCLEAR: Origin = { is: 'unclear' };
export const ANY = '*';

const entry = (): Entry => ({ name: null, under: [] });

/** Methods that give one entry of the list they are called on. */
const ONE = new Set(['find', 'findLast', 'at', 'pop', 'shift']);
/** Methods that give a list with entries of the one they are called on. */
const SOME = new Set(['filter', 'slice', 'toSorted', 'toReversed', 'toSpliced', 'splice', 'values']);
/** Methods that change the list and give it back. */
const SAME = new Set(['sort', 'reverse', 'fill', 'copyWithin']);
/** Methods that call a function with each entry, and the place of the entry among what the function is given. */
const EACH: Record<string, number[]> = { forEach: [0], map: [0], filter: [0], find: [0], findLast: [0], findIndex: [0], findLastIndex: [0], some: [0], every: [0], flatMap: [0], sort: [0, 1], toSorted: [0, 1], reduce: [1], reduceRight: [1] };

/** One entry of a value that is gone through. */
export function entryOf(o: Origin): Origin {
  if (o.is === 'part') return { ...o, hops: [...o.hops, entry()], copied: false };
  return o.is === 'own' ? inside(o, entry()) : o;
}

/** A member of a value. */
export function memberOfOrigin(o: Origin, key: string | null): Origin {
  if (o.is === 'part') {
    // a place in a list is one of its entries
    if (key === null || /^\d+$/.test(key)) return entryOf(o);
    return o.copied ? OWN : { ...o, hops: [...o.hops, key] };
  }
  return o.is === 'own' ? inside(o, key === null || /^\d+$/.test(key) ? entry() : key) : o;
}

function inside(o: Own, hop: Hop): Origin {
  const found = o.holds.filter((h) => sameHop(h.at[0]!, hop));
  return either(found.map((h): Origin => (h.at.length === 1 ? h.part : { is: 'own', holds: [{ at: h.at.slice(1), part: h.part }] })));
}

/** The same value under a name: an entry on the way to it can be told from the others by that name now. */
export function named(o: Origin, binding: Binding): Origin {
  if (o.is !== 'part') return o;
  const open = o.hops.flatMap((h, i) => (typeof h !== 'string' && !h.name ? [i] : []));
  const [at] = open;
  if (open.length !== 1 || at === undefined || o.copied) return o;
  const under = o.hops.slice(at + 1);
  if (!under.every((h): h is string => typeof h === 'string')) return o;
  return { ...o, hops: o.hops.map((h, i): Hop => (i === at ? { name: binding, under } : h)) };
}

/** What a value can be when it is one of several. */
export function either(all: Origin[]): Origin {
  const parts = all.filter((o) => !(o.is === 'own' && !o.holds.length));
  const [first] = parts;
  if (!first) return OWN;
  if (parts.length === 1) return first;
  if (parts.every((p): p is Part => p.is === 'part' && first.is === 'part' && samePlace(p, first))) return { ...(first as Part), copied: parts.every((p) => (p as Part).copied) };
  if (parts.every((p): p is Own => p.is === 'own')) return { is: 'own', holds: parts.flatMap((p) => p.holds) };
  return UNCLEAR;
}

function samePlace(a: Part, b: Part): boolean {
  return a.cell === b.cell && a.hops.length === b.hops.length && a.hops.every((h, i) => sameHop(h, b.hops[i]!));
}

function sameHop(a: Hop, b: Hop): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a === b || a === ANY || b === ANY;
  return typeof a === typeof b;
}

/** Whether changing the object at `changed` in place shows in the value `p`, which holds it or is it. */
export function shows(p: Part, cell: string, changed: Hop[]): boolean {
  return p.cell === cell && leads(p.hops, changed) && !(p.copied && p.hops.length === changed.length);
}

/** Whether one place is another or holds it. */
export function leads(to: Hop[], place: Hop[]): boolean {
  return to.length <= place.length && to.every((h, i) => sameHop(h, place[i]!));
}

/** What the surroundings of a piece of code know about names. */
export interface Known {
  kind(name: string): NameKind | undefined;
  binding(name: string, scope: Scope): Binding | null;
  /** what a derived value, or the box of that name, holds */
  value(name: string): Origin;
  /** what calling a function of the component, or one written in place, gives */
  result(fn: string | t.Node): Origin;
  /** whether a value is text, a number or a yes or no, which nobody can change from inside */
  plain(node: t.Expression, scope: Scope): boolean;
}

/** Where the value of an expression of the form comes from. */
export function originOf(node: t.Node, scope: Scope, k: Known): Origin {
  const n = unwrap(node);
  const of = (x: t.Node | null | undefined): Origin => (x ? originOf(x, scope, k) : OWN);
  if (t.isIdentifier(n)) {
    if (declaringScope(scope, n.name)) {
      const b = k.binding(n.name, scope);
      if (b) return b.origin;
      if (!k.kind(n.name)) return OWN;
    }
    switch (k.kind(n.name)) {
      case 'cell':
      case 'prop':
      case 'context':
      case 'hook':
      case 'rest':
        return { is: 'part', cell: n.name, hops: [], copied: false };
      case 'derived':
        return k.value(n.name);
      default:
        return OWN;
    }
  }
  const latest = asLatest(n);
  if (latest) return { is: 'part', cell: latest, hops: [], copied: false };
  const initial = asNeutral(n, 'initial');
  if (initial) return of(initial[0]);
  if (isMember(n)) {
    if (memberKey(n) === 'current' && t.isIdentifier(n.object)) {
      const kind = k.kind(n.object.name);
      if (kind === 'element') return OWN;
      if (kind === 'box') return k.value(n.object.name);
    }
    return memberOfOrigin(of(n.object), memberKey(n));
  }
  if (isCall(n)) return ofCall(n, scope, k);
  if (t.isConditionalExpression(n)) return either([of(n.consequent), of(n.alternate)]);
  if (t.isLogicalExpression(n)) return n.operator === '&&' ? of(n.right) : either([of(n.left), of(n.right)]);
  if (t.isAssignmentExpression(n) && n.operator === '=') return of(n.right);
  if (t.isSequenceExpression(n)) return of(n.expressions.at(-1));
  if (t.isAwaitExpression(n)) return of(n.argument).is === 'own' ? OWN : UNCLEAR;
  if (t.isArrayExpression(n)) {
    const [only] = n.elements;
    if (n.elements.length === 1 && t.isSpreadElement(only)) {
      const from = of(only.argument);
      return from.is === 'part' ? { ...from, copied: true } : from;
    }
    return { is: 'own', holds: n.elements.flatMap((e) => (t.isSpreadElement(e) ? within(entryOf(of(e.argument)), [entry()]) : e ? held(e, [entry()], scope, k) : [])) };
  }
  if (t.isObjectExpression(n)) {
    return {
      is: 'own',
      holds: n.properties.flatMap((p) => {
        if (t.isSpreadElement(p)) return within(othersOf(of(p.argument)), []);
        return t.isObjectProperty(p) && t.isExpression(p.value) ? held(p.value, [keyOf(p) ?? ANY], scope, k) : [];
      }),
    };
  }
  return OWN;
}

/** `...rest` of an object taken apart: a new object with the same values. */
export function othersOf(o: Origin): Origin {
  return o.is === 'part' ? { is: 'own', holds: [{ at: [ANY], part: { ...o, hops: [...o.hops, ANY] } }] } : o;
}

function held(node: t.Expression, at: Hop[], scope: Scope, k: Known): Held[] {
  return k.plain(node, scope) ? [] : within(originOf(node, scope, k), at);
}

/** What a value holds when it is itself put at a place of another one. */
function within(o: Origin, at: Hop[]): Held[] {
  return o.is === 'part' ? [{ at, part: o }] : o.is === 'own' ? o.holds.map((h) => ({ at: [...at, ...h.at], part: h.part })) : [];
}

function ofCall(n: t.CallExpression | t.OptionalCallExpression, scope: Scope, k: Known): Origin {
  const callee = unwrap(n.callee as t.Expression);
  const args = n.arguments.map((a) => originOf(t.isSpreadElement(a) ? a.argument : a, scope, k));
  if (isFunc(callee)) return k.result(callee);
  if (t.isIdentifier(callee)) {
    if (!declaringScope(scope, callee.name) || k.kind(callee.name)) {
      const kind = k.kind(callee.name);
      if (kind === 'function') return k.result(callee.name);
      if (kind) return UNCLEAR;
    }
    if (callee.name === 'structuredClone') return OWN;
  }
  if (isMember(callee)) {
    const method = memberKey(callee);
    if (t.isIdentifier(callee.object) && !declaringScope(scope, callee.object.name)) {
      const [first] = args;
      if (callee.object.name === 'JSON') return OWN;
      if (first && callee.object.name === 'Array' && method === 'from' && n.arguments.length === 1) return first.is === 'part' ? { ...first, copied: true } : first;
      if (first && callee.object.name === 'Object') {
        if (method === 'values' && first.is === 'part') return { ...first, copied: true };
        if (method === 'freeze' || method === 'assign') return first;
      }
    }
    const object = originOf(callee.object, scope, k);
    if (method && object.is === 'part') {
      if (ONE.has(method)) return entryOf(object);
      if (SOME.has(method)) return { ...object, copied: true };
      if (SAME.has(method)) return object;
      if (method === 'get') return entryOf(object);
      if (method === 'concat') return args.every((a) => a.is === 'own' && !a.holds.length) ? { ...object, copied: true } : { is: 'own', holds: within(entryOf(object), [entry()]) };
      if (method === 'map' || method === 'flatMap') {
        const [fn] = n.arguments;
        const made = isFunc(fn) ? k.result(fn) : UNCLEAR;
        return made.is === 'unclear' ? made : { is: 'own', holds: within(made, [entry()]) };
      }
      return OWN;
    }
    if (object.is === 'own' && object.holds.length && method && (ONE.has(method) || SOME.has(method) || SAME.has(method))) return ONE.has(method) ? entryOf(object) : object;
    if (object.is === 'own' && object.holds.length && method && EACH[method]) return OWN;
    if (object.is === 'unclear') return UNCLEAR;
  }
  // a function that is given part of the state may give part of it back
  return args.some((a) => a.is !== 'own' || a.holds.length) ? UNCLEAR : OWN;
}

/** What the functions among the arguments of a call are given, by argument and parameter. */
export function givenTo(n: t.CallExpression | t.OptionalCallExpression, scope: Scope, k: Known): { fn: t.Node; given: Origin[]; each: boolean }[] {
  const callee = unwrap(n.callee as t.Expression);
  const functions = n.arguments.filter((a) => isFunc(a) || (t.isIdentifier(a) && k.kind(a.name) === 'function'));
  if (!functions.length) return [];
  const object = isMember(callee) ? originOf(callee.object, scope, k) : OWN;
  const method = isMember(callee) ? memberKey(callee) : null;
  const places = method ? EACH[method] : undefined;
  if (places) return functions.map((fn) => ({ fn, given: Array.from({ length: Math.max(...places) + 1 }, (_, i) => (places.includes(i) ? entryOf(object) : OWN)), each: true }));
  const others = n.arguments.filter((a) => !functions.includes(a)).map((a) => originOf(t.isSpreadElement(a) ? a.argument : a, scope, k));
  const foreign = t.isIdentifier(callee) && ['prop', 'hook', 'context'].includes(k.kind(callee.name) ?? '');
  const known = !foreign && [object, ...others].every((o) => o.is === 'own' && !o.holds.length);
  return functions.map((fn) => ({ fn, given: known ? [] : [UNCLEAR, UNCLEAR, UNCLEAR], each: false }));
}
