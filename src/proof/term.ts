import type * as t from '@babel/types';
import type { Closure } from './closure.js';

/**
 * A term is what a piece of code gives, written so that two pieces that always give the same thing become the same
 * object. Terms never change and are shared (kit.ts builds them): `a === b` means "the same value whatever the
 * component's state is". They hold no evaluation order, because everything that has an effect is kept outside them, in
 * the ordered trace of a run (run.ts).
 */
export type Prim = string | number | boolean | bigint | null | undefined;

/** What an unknown value is. Two unknowns are the same value only when role, name and moment are all the same. */
export type Role =
  /** state, and the value a box or an element ref holds */
  | 'cell'
  | 'box'
  | 'element'
  /** a local variable a closure shares and somebody writes again */
  | 'local'
  | 'prop'
  | 'rest'
  | 'context'
  | 'hook'
  | 'id'
  /** the ref object itself, not what it holds */
  | 'ref'
  | 'function'
  | 'import'
  | 'module'
  | 'global'
  /** the event a handler is given */
  | 'event'
  /** an argument of a function that is looked at by itself */
  | 'arg'
  /** a parameter of a lambda term, named by depth and place */
  | 'bound'
  /** the item and index of a list in the view */
  | 'item'
  | 'index'
  /** what the n-th call of a trace gave back, whether it threw, and with what */
  | 'result'
  /** the list or object the n-th step of a trace made, which is changed through more than one name */
  | 'made'
  | 'fails'
  | 'error'
  /** how a loop ended when it did not just run out */
  | 'loop-end';

export interface Const { t: 'const'; id: number; value: Prim }
/** `moment` is '' for the value at the start of the turn, or names a later one (`later1`, `after0.2`, `loop0.1`). */
export interface Sym { t: 'sym'; id: number; role: Role; name: string; moment: string }
export interface Op { t: 'op'; id: number; op: string; args: Term[] }
/** Text glued from parts, each turned into text; neighbouring constants are one part. */
export interface Glue { t: 'glue'; id: number; parts: Term[] }
export interface Choice { t: 'choice'; id: number; test: Term; yes: Term; no: Term }
/** `epoch` is '' for data nobody changes, or says after which effect an object that can change was read. */
export interface Get { t: 'get'; id: number; object: Term; key: Term; epoch: string }
/** A call whose result depends on its arguments only (and on `epoch`, for one that reads the page). */
export interface Call { t: 'call'; id: number; fn: Term; self: Term | null; args: Term[]; epoch: string }
export interface List { t: 'list'; id: number; items: Term[] }
export interface RecordTerm { t: 'record'; id: number; entries: Entry[] }
/** A pure function: `body` over the bound symbols `depth.0` to `depth.(params - 1)`. */
export interface Lambda { t: 'lambda'; id: number; depth: number; params: number; body: Term }
/** A function that may do something, or whose identity matters; compared by running it (compare.ts). */
export interface ClosureTerm { t: 'closure'; id: number; closure: Closure }

/** `key: null` spreads `value`. */
export interface Entry { key: Term | null; value: Term }

export type Term = Const | Sym | Op | Glue | Choice | Get | Call | List | RecordTerm | Lambda | ClosureTerm;

/** The op that stands for spreading its argument inside a list or a call. */
export const SPREAD = '...' as const;
/** The op an expression becomes when evaluating it always throws. */
export const THROWS = 'throws';

export const isConst = (x: Term): x is Const => x.t === 'const';
export const is = (x: Term, value: Prim): boolean => x.t === 'const' && Object.is(x.value, value);

export const isSpread = (x: Term): x is Op & { op: typeof SPREAD } => x.t === 'op' && x.op === SPREAD;
export const isThrows = (x: Term): boolean => x.t === 'op' && x.op === THROWS;

/** The terms directly inside a term. */
export function partsOf(x: Term): readonly Term[] {
  switch (x.t) {
    case 'const':
    case 'sym':
    case 'closure':
      return [];
    case 'op':
      return x.args;
    case 'glue':
      return x.parts;
    case 'choice':
      return [x.test, x.yes, x.no];
    case 'get':
      return [x.object, x.key];
    case 'call':
      return x.self ? [x.fn, x.self, ...x.args] : [x.fn, ...x.args];
    case 'list':
      return x.items;
    case 'record':
      return x.entries.flatMap((e) => (e.key ? [e.key, e.value] : [e.value]));
    case 'lambda':
      return [x.body];
  }
}

/** Every term inside `x`, itself included, each once. */
export function everyPart(x: Term, visit: (part: Term) => void, seen = new Set<Term>()): void {
  if (seen.has(x)) return;
  seen.add(x);
  visit(x);
  for (const p of partsOf(x)) everyPart(p, visit, seen);
}

/** The node a term or an outcome came from, for places and sentences. */
export type From = t.Node | null;
