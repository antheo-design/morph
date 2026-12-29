import type * as t from '@babel/types';
import type { Prim, Term } from './term.js';
import { ALWAYS_THERE, FRESH, FUNCTION_RESULTS, METHOD_RESULTS } from './standard.js';

/** What a value can be, as a set of bits. The names follow `typeof`, with null and undefined apart. */
export const KIND = {
  undefined: 1,
  null: 2,
  boolean: 4,
  number: 8,
  string: 16,
  object: 32,
  function: 64,
  bigint: 128,
} as const;
export const ANY = 255;
export const NIL = KIND.undefined | KIND.null;

export function kindOfValue(v: Prim): number {
  if (v === undefined) return KIND.undefined;
  if (v === null) return KIND.null;
  return KIND[typeof v as 'boolean' | 'number' | 'string' | 'bigint'];
}

/** What the reader of a term knows about an unknown value (its declared type), or null. */
export interface Declared {
  (x: Term): number | null;
  /** the type itself, where the file has one written out */
  type?(x: Term): t.TSType | null;
}

const COMPARES = new Set(['===', '==', '<', '<=', 'in', 'instanceof', 'nil']);
const COUNTS = new Set(['-', '*', '/', '%', '**', '|', '&', '^', '<<', '>>', '>>>', 'neg', '~', 'inc']);

/**
 * The kinds of value a term can give. Without `declared` only the code itself is trusted (a comparison gives a boolean,
 * glued text a string). With it, a declared type narrows unknown values too; only rules that say so use that.
 */
export function kindsOf(x: Term, declared?: Declared): number {
  switch (x.t) {
    case 'const':
      return kindOfValue(x.value);
    case 'glue':
      return KIND.string;
    case 'choice': {
      const yes = kindsOf(x.yes, declared);
      const no = kindsOf(x.no, declared);
      // `a && b` is `a ? b : a`: on the no side `a` is falsy, so it is no object and no function
      return yes | (x.no === x.test ? no & ~(KIND.object | KIND.function) : no);
    }
    case 'list':
    case 'record':
      return KIND.object;
    case 'lambda':
    case 'closure':
      return KIND.function;
    case 'op':
      if (COMPARES.has(x.op)) return KIND.boolean;
      if (x.op === 'typeof' || x.op === 'string') return KIND.string;
      if (x.op === 'number' || x.op === 'plus') return KIND.number;
      // a bigint stays a bigint in arithmetic, so both stay possible until an operand rules one out
      if (COUNTS.has(x.op)) return arithmetic(x.args, declared);
      if (x.op === '+') {
        const [a, b] = x.args.map((p) => kindsOf(p, declared));
        const adds = KIND.number | KIND.boolean | NIL;
        return a !== undefined && b !== undefined && !(a & ~adds) && !(b & ~adds) ? KIND.number : KIND.number | KIND.string | KIND.bigint;
      }
      return ANY;
    case 'call': {
      if (x.fn.t === 'sym' && x.fn.role === 'global') return FUNCTION_RESULTS.get(x.fn.name) ?? (x.fn.name.startsWith('new ') ? KIND.object : ANY);
      // `push!`: the list after a push (run.ts); it is still a list
      if (x.self && x.fn.t === 'const' && typeof x.fn.value === 'string') return x.fn.value.endsWith('!') ? KIND.object : (METHOD_RESULTS.get(x.fn.value) ?? ANY);
      return declared?.(x) ?? ANY;
    }
    case 'get':
    case 'sym':
      if (x.t === 'sym' && (x.role === 'function' || x.role === 'import')) return x.role === 'function' ? KIND.function : ANY;
      if (x.t === 'sym' && (x.role === 'event' || x.role === 'ref' || x.role === 'made')) return KIND.object;
      if (x.t === 'sym' && x.role === 'index') return KIND.number;
      if (x.t === 'sym' && x.role === 'id') return KIND.string;
      if (x.t === 'sym' && (x.role === 'fails' || x.role === 'loop-end')) return KIND.boolean;
      return declared?.(x) ?? ANY;
  }
}

function arithmetic(args: Term[], declared?: Declared): number {
  const sure = args.some((a) => !(kindsOf(a, declared) & KIND.bigint));
  return sure ? KIND.number : KIND.number | KIND.bigint;
}

export const isBoolean = (x: Term): boolean => kindsOf(x) === KIND.boolean;
export const isText = (x: Term): boolean => kindsOf(x) === KIND.string;
/** True when the value can be neither null nor undefined. */
export const neverNil = (x: Term): boolean => !(kindsOf(x) & NIL);

/** Never null or undefined, by what it is: an import, the gathered props and the browser's own objects are there too. */
export function isThere(x: Term): boolean {
  return neverNil(x) || (x.t === 'sym' && (x.role === 'import' || x.role === 'rest' || (x.role === 'global' && ALWAYS_THERE.has(x.name))));
}

/** Functions of the language that give a new list or object, by the name they are called by. */
const MAKES = /^(new .*|Array(\.from|\.of)?|Object\.(keys|values|entries|fromEntries))$/;

/** Whether a value may be a list or object the code made itself, written out or by a method that gives a new one. */
export function isMade(x: Term): boolean {
  if (x.t === 'record' || x.t === 'list') return true;
  if (x.t === 'choice') return isMade(x.yes) || isMade(x.no);
  if (x.t !== 'call') return false;
  if (!x.self) return x.fn.t === 'sym' && x.fn.role === 'global' && MAKES.test(x.fn.name);
  // `sort!` is what a list is after it was sorted in place
  return x.fn.t === 'const' && (FRESH.has(String(x.fn.value)) || (String(x.fn.value).endsWith('!') && isMade(x.self)));
}
