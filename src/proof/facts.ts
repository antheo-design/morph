import type { Const, Prim, Term } from './term.js';
import { isBoolean, KIND, kindsOf, NIL } from './kinds.js';

/** What a value can still be on a path: each falsy value apart, and everything truthy as one. */
const UNDEFINED = 1, NULL = 2, FALSE = 4, ZERO = 8, EMPTY = 16, NAN = 32, BIG_ZERO = 64, TRUTHY = 128;
const FALSY = UNDEFINED | NULL | FALSE | ZERO | EMPTY | NAN | BIG_ZERO;
const NOTHING = UNDEFINED | NULL;
const ALL = FALSY | TRUTHY;

function classOf(v: Prim): number {
  if (v === undefined) return UNDEFINED;
  if (v === null) return NULL;
  if (v === false) return FALSE;
  if (v === 0) return ZERO;
  if (v === '') return EMPTY;
  if (typeof v === 'number' && Number.isNaN(v)) return NAN;
  if (v === 0n) return BIG_ZERO;
  return TRUTHY;
}

/** Which classes the kinds of a term leave possible at all. */
function classesOf(x: Term): number {
  if (x.t === 'const') return classOf(x.value);
  const kinds = kindsOf(x);
  let can = 0;
  if (kinds & KIND.undefined) can |= UNDEFINED;
  if (kinds & KIND.null) can |= NULL;
  if (kinds & KIND.boolean) can |= FALSE | TRUTHY;
  if (kinds & KIND.number) can |= ZERO | NAN | TRUTHY;
  if (kinds & KIND.string) can |= EMPTY | TRUTHY;
  if (kinds & KIND.bigint) can |= BIG_ZERO | TRUTHY;
  if (kinds & (KIND.object | KIND.function)) can |= TRUTHY;
  return can;
}

const TYPEOF: Record<string, number> = {
  undefined: UNDEFINED,
  boolean: FALSE | TRUTHY,
  number: ZERO | NAN | TRUTHY,
  string: EMPTY | TRUTHY,
  bigint: BIG_ZERO | TRUTHY,
  object: NULL | TRUTHY,
  function: TRUTHY,
  symbol: TRUTHY,
};

interface Known {
  can: number;
  /** the constant the value equals, when the path says so */
  equals: Const | null;
  /** truthy constants the path rules out */
  not: ReadonlySet<Prim>;
}

/** One thing a path takes for granted: `term` is truthy, or it is not. */
export interface Literal { term: Term; truth: boolean }

/**
 * What holds on one path through the code. Facts are never changed: `assume` gives new ones, or null when the new fact
 * cannot hold together with the old ones, which is how impossible paths disappear. It must only say null when that is
 * certain; anything it cannot work out stays possible.
 */
export class Facts {
  private constructor(
    private readonly known: ReadonlyMap<Term, Known>,
    readonly literals: readonly Literal[],
  ) {}

  static readonly none = new Facts(new Map(), []);

  private about(x: Term): Known {
    return this.known.get(x) ?? { can: classesOf(x), equals: null, not: new Set() };
  }

  /** Whether a term is truthy on this path, or null when the path does not say. */
  truth(x: Term): boolean | null {
    if (x.t === 'choice') {
      const test = this.truth(x.test);
      if (test !== null) return this.truth(test ? x.yes : x.no);
      const yes = this.truth(x.yes);
      return yes !== null && yes === this.truth(x.no) ? yes : null;
    }
    if (x.t === 'glue') {
      if (x.parts.some((p) => p.t === 'const' && p.value !== '')) return true;
    } else if (x.t === 'op' && x.op === 'nil') {
      const answer = this.nil(x.args[0]!);
      if (answer !== null) return answer;
    } else if (x.t === 'op' && x.op === '===') {
      const answer = this.same(x.args[0]!, x.args[1]!);
      if (answer !== null) return answer;
    }
    const { can } = this.about(x);
    return can & TRUTHY ? (can & FALSY ? null : true) : false;
  }

  /** Whether a term is null or undefined on this path. */
  nil(x: Term): boolean | null {
    if (x.t === 'choice') {
      const test = this.truth(x.test);
      if (test !== null) return this.nil(test ? x.yes : x.no);
      const yes = this.nil(x.yes);
      return yes !== null && yes === this.nil(x.no) ? yes : null;
    }
    const { can } = this.about(x);
    return can & NOTHING ? (can & ~NOTHING ? null : true) : false;
  }

  private same(a: Term, b: Term): boolean | null {
    const ka = this.about(a);
    const kb = this.about(b);
    if (!(ka.can & kb.can)) return false;
    const ca = a.t === 'const' ? a : ka.equals;
    const cb = b.t === 'const' ? b : kb.equals;
    if (ca && cb) return ca.value === cb.value;
    if (cb && ka.not.has(cb.value)) return false;
    if (ca && kb.not.has(ca.value)) return false;
    // both sides can be one falsy value only, and it is the same one (NaN is not equal to itself)
    if (ka.can === kb.can && ka.can !== NAN && !(ka.can & TRUTHY) && !(ka.can & (ka.can - 1))) return true;
    return null;
  }

  /**
   * The constant a term equals on this path. Zero is left out: the path knows `x === 0`, which also holds for -0, and
   * the two can still be told apart.
   */
  constant(x: Term): Prim | typeof UNKNOWN {
    const k = this.known.get(x);
    if (!k) return UNKNOWN;
    if (k.equals) return k.equals.value === 0 ? UNKNOWN : k.equals.value;
    if (k.can === UNDEFINED) return undefined;
    if (k.can === NULL) return null;
    if (k.can === FALSE) return false;
    if (k.can === EMPTY) return '';
    if (k.can === TRUTHY && isBoolean(x)) return true;
    return UNKNOWN;
  }

  /** Whether a term is 0 or -0 on this path. */
  zero(x: Term): boolean {
    return this.known.get(x)?.equals?.value === 0;
  }

  /** The facts with one more: `x` is truthy, or it is not. Null when that cannot be. `x` must not be a choice. */
  assume(x: Term, truth: boolean): Facts | null {
    const now = this.truth(x);
    if (now === truth) return this;
    if (now !== null) return null;
    const changes = this.follow(x, truth);
    if (!changes) return null;
    const known = new Map(this.known);
    for (const [term, k] of changes) known.set(term, k);
    return new Facts(known, [...this.literals, { term: x, truth }]);
  }

  /** `assume`, or these facts as they are when the term is a choice and so more than one fact. */
  assumeIfAtom(x: Term, truth: boolean): Facts | null {
    return x.t === 'choice' ? (this.truth(x) === !truth ? null : this) : this.assume(x, truth);
  }

  /** What `x` being truthy (or not) says about it and about the values inside it. */
  private follow(x: Term, truth: boolean): [Term, Known][] | null {
    const own = this.narrow(x, truth ? TRUTHY : FALSY);
    if (!own) return null;
    const out: [Term, Known][] = [[x, own]];
    if (x.t !== 'op') return out;
    if (x.op === 'nil') {
      const inner = this.narrow(x.args[0]!, truth ? NOTHING : ALL & ~NOTHING);
      return inner ? [...out, [x.args[0]!, inner]] : null;
    }
    if (x.op !== '===') return out;
    for (const [side, other] of [[x.args[0]!, x.args[1]!], [x.args[1]!, x.args[0]!]] as const) {
      if (other.t !== 'const' || side.t === 'const') continue;
      const cls = classOf(other.value);
      if (truth) {
        const k = this.narrow(side, cls);
        if (!k) return null;
        out.push([side, { ...k, equals: other }]);
        if (side.t === 'op' && side.op === 'typeof' && typeof other.value === 'string') {
          const inner = this.narrow(side.args[0]!, TYPEOF[other.value] ?? ALL);
          if (!inner) return null;
          out.push([side.args[0]!, inner]);
        }
      } else if (cls === TRUTHY) {
        const k = this.about(side);
        out.push([side, { ...k, not: new Set([...k.not, other.value]) }]);
      } else {
        const k = this.narrow(side, ALL & ~cls);
        if (!k) return null;
        out.push([side, k]);
      }
    }
    return out;
  }

  private narrow(x: Term, to: number): Known | null {
    const k = this.about(x);
    const can = k.can & to;
    return can ? { ...k, can } : null;
  }
}

export const UNKNOWN: unique symbol = Symbol('unknown');
export { NIL };
