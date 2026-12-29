/**
 * The state of a running component, packed so that it can go on somewhere else: in the same component written for another
 * framework, in the next version of it after an edit, or on a phone.
 *
 * Names are the neutral form's (src/form), so a capsule does not know which framework it came from. It is data and nothing
 * else: opening one runs no code, and one that arrives from outside is checked whole (check.ts) before any of it is used.
 *
 * These files run inside pages and phone apps as well as in Node: they import nothing outside this folder.
 */

export const CAPSULE_FORMAT = 'antheo-capsule';
export const CAPSULE_VERSION = 1;

/**
 * A value in a capsule. Text, true, false, null and ordinary numbers are written as they are. Everything else is a short
 * list, which no plain value is:
 *
 *   [7]                 thing number 7 of the capsule's `things`
 *   ['undefined'], ['NaN'], ['Infinity'], ['-Infinity'], ['-0']
 *   ['bigint', '12']
 *   ['symbol', 'x']     Symbol.for('x'), the one kind of symbol that is the same everywhere
 */
export type Packed = string | number | boolean | null | [number] | [PlainWord] | ['bigint' | 'symbol', string];
export type PlainWord = 'undefined' | 'NaN' | 'Infinity' | '-Infinity' | '-0';

/**
 * Something with an identity. All things of a capsule stand in one list, so `selected === items[2]` is still true after
 * the journey, also when the two are in different cells or different components, and a thing may hold itself.
 */
export type Thing = (
  | { is: 'object'; entries: [string, Packed][]; bare?: true }
  /** `holes`: places of the list that were never filled, which is not the same as undefined */
  | { is: 'array'; items: Packed[]; holes?: number[] }
  | { is: 'map'; entries: [Packed, Packed][] }
  | { is: 'set'; items: Packed[] }
  | { is: 'date'; time: number | null }
  /** `last`: where a search that goes on (`g`, `y`) had got to */
  | { is: 'regexp'; source: string; flags: string; last?: number }
  | { is: 'url'; href: string }
  | { is: 'error'; name: ErrorName; message: string }
  /** a buffer of bytes, as base64; the lists of numbers over it point to it */
  | { is: 'bytes'; data: string }
  | { is: 'numbers'; kind: NumbersKind; bytes: [number]; offset: number; length: number }
) & { frozen?: true };

export type ErrorName = 'Error' | 'TypeError' | 'RangeError' | 'SyntaxError' | 'ReferenceError' | 'EvalError' | 'URIError';
export type NumbersKind =
  | 'Int8Array' | 'Uint8Array' | 'Uint8ClampedArray' | 'Int16Array' | 'Uint16Array' | 'Int32Array' | 'Uint32Array'
  | 'Float32Array' | 'Float64Array' | 'BigInt64Array' | 'BigUint64Array' | 'DataView';

/**
 * Where an instance stands: from the root down, which component and how many of that name came before it under the same
 * parent. Every framework makes children in the order of the tree, so the same instance has the same place in all of them.
 * The root's place is empty.
 */
export type Place = [component: string, before: number][];

export interface CapsuleInstance {
  place: Place;
  component: string;
  /** cells, reducer states and value refs, by the form's names */
  cells: [string, Packed][];
}

/**
 * What the page holds and the code does not: what is typed in a field nobody controls, what is ticked, where a box is
 * scrolled to. `tag` and `nth` find the element: the nth `input`, say, in the order of the page. Elements that a framework
 * adds for itself have tags of their own (Angular's hosts), so they do not change the count.
 */
export interface CapsuleElement {
  tag: string;
  nth: number;
  text?: string;
  checked?: boolean;
  /** a checkbox that shows neither yes nor no */
  mixed?: true;
  /** the chosen places of a select */
  chosen?: number[];
  scroll?: [x: number, y: number];
  open?: true;
  /** an open dialog that keeps the rest of the page from being used */
  modal?: true;
  media?: { time: number; playing: boolean; volume: number; muted: boolean; rate: number };
  focused?: true;
  selection?: [start: number, end: number, direction: 'forward' | 'backward' | 'none'];
}

/** Something that stayed behind, said by name. */
export interface CapsuleLeft {
  /** the instance it belongs to; null for something of the page */
  place: Place | null;
  /** the cell, or the element as `input 2` when it is something of the page */
  name: string;
  /** where inside the value: `items[2].onClick`; empty for the value itself */
  at: string;
  /** one plain sentence */
  why: string;
}

export interface Capsule {
  format: typeof CAPSULE_FORMAT;
  version: typeof CAPSULE_VERSION;
  /** when it was packed, in milliseconds since 1970 */
  time: number;
  /** the root component, by the name its file exports it under */
  root: string;
  instances: CapsuleInstance[];
  elements: CapsuleElement[];
  things: Thing[];
  left: CapsuleLeft[];
}
