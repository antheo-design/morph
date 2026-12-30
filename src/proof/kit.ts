import type { Taken } from './held.js';
import type { Closure } from './closure.js';
import { type Call, type Entry, everyPart, type Prim, type Role, SPREAD, type Term, THROWS, is, isConst, isSpread, isThrows } from './term.js';
import { Facts, UNKNOWN } from './facts.js';
import { ANY, isBoolean, isMade, isText, isThere, kindsOf, KIND, NIL } from './kinds.js';
import { ASKS_WHICH, FUNCTION_RESULTS, METHOD_RESULTS } from './standard.js';
import type { RuleName } from './rules.js';

/** Thrown when a part of the code is more than the runner can follow; the part becomes open, with this as its reason. */
export class Unfollowed extends Error {}

/** Raised for code whose meaning is known and depends on the framework, so that the same words would prove nothing. */
export class Undecided extends Unfollowed {}

/** The reason such code leaves a row open, without a full stop. */
export const whyOpen = (e: Unfollowed): string => `${e instanceof Undecided ? 'whether both sides do the same cannot be told' : 'the checker cannot follow this code'}: ${e.message}`;

/** Code that asks for one very object: `x === y`, or whether `list` has `y`. */
export interface Asked {
  list: Term | null;
  x: Term;
  y: Term;
}

/** How much one comparison may do before it is left open. */
export const LIMITS = {
  /** expressions and statements run */
  steps: 40_000,
  /** ways through one piece of code */
  paths: 400,
  /** pairs of ways compared */
  pairs: 40_000,
  /** cases tried while showing two values equal */
  splits: 4_000,
  /** functions called inside each other */
  calls: 24,
} as const;

const OBJECT_MEMBERS = new Set(Object.getOwnPropertyNames(Object.prototype));

/**
 * Builds terms, and gives each its normal form while building it, so equal code ends as the same object. Each step that
 * is more than bookkeeping names its rule (`rules.ts`), which is how an obligation knows what it rests on.
 *
 * A normal form may never hide that evaluating a term throws: `a.b ? x : x` is `x` only when `a` cannot be missing.
 */
export class Kit {
  private readonly table = new Map<string, Term>();
  private next = 1;
  private readonly underFacts = new WeakMap<Facts, Map<Term, Term>>();
  /** rules used since the last `watch` */
  private used = new Set<RuleName>();

  /** props every parent gives, with the kinds their type allows (null when the type is not in the file) */
  readonly given = new Map<string, number | null>();
  /** props a parent may leave out, whose type allows a function or an object and nothing else that is there */
  readonly orNothing = new Map<string, number>();
  /** what a component hands to the markup it is given (a slot's own values): only its own file shows what is in it */
  readonly handedOver = new Set<Term>();
  /** state that always holds a set, by its type or by what it starts with */
  readonly sets = new Set<string>();
  /** props and arguments with a default on one side only, whose type leaves out null */
  readonly neverNull = new Set<string>();
  /** where code asks for one very object, what code of others is given, and what is put in state (stand-ins.ts) */
  readonly asked = new Map<string, Asked>();
  readonly handedOut = new Map<string, { to: Term; value: Term }>();
  readonly stored = new Map<string, Set<Term>>();
  /** what the loops go over whose items have this name */
  readonly over = new Map<string, Set<Term>>();
  private readonly lookedInto = new Set<Term>();
  /** what is taken for granted about code that is not at hand where a proof rests on it (held.ts) */
  readonly taken: Taken = { leavesAlone: new Set(), ownMethods: new Set(), notLookedAt: new Set() };
  /** those a proof took at their word */
  readonly atTheirWord = new Set<string>();
  /** values taken to be a text or a number because they are shown and no type says what they are: an example must not make them anything else */
  readonly textual = new Set<Term>();
  /** state written before code that may write it again: afterwards an example would have to know which of the two it holds */
  readonly unsettled = new Set<Term>();
  /** values React cannot render without: where one is missing it shows nothing at all, so there is nothing to compare */
  readonly there = new Set<Term>();
  /** the same, for what is only read when `guard` holds */
  readonly thereWhen: { guard: Term; object: Term }[] = [];
  /** told when a proof rests on one of those */
  assumeWhen: (guard: Term, object: Term) => void = () => {};
  /** constants of the file that hold an object, a list or a function written there */
  readonly solid = new Set<Term>();
  /** told whenever a proof rests on a prop a parent has to give, or on a value that has to be there */
  assume: (x: Term) => void = () => {};
  /** functions known to do nothing but give a value (a reducer) */
  readonly pure = new Set<Term>();

  by(rule: RuleName): void {
    this.used.add(rule);
  }

  /**
   * Whether a value is there because React needs it: a prop its file requires, with a type that leaves out null and
   * undefined, or something it reads from whenever it renders.
   */
  isGiven(x: Term): boolean {
    if (this.there.has(x)) return this.assume(x), true;
    if (x.t !== 'sym' || x.role !== 'prop') return false;
    const kinds = this.given.get(x.name);
    if (kinds === undefined || kinds === null || kinds & NIL) return false;
    this.assume(x);
    return true;
  }

  /** Whether React has read from the value already, under a condition that holds here, so it is there. */
  private isNeeded(x: Term, facts: Facts | undefined): boolean {
    const by = facts && this.thereWhen.find((w) => w.object === x && this.truth(this.under(w.guard, facts), facts) === true);
    if (by) this.assumeWhen(by.guard, x);
    return !!by;
  }

  /** Never null or undefined, by what it is and not by what is known on a path. */
  isThere(x: Term): boolean {
    return isThere(x) || this.solid.has(x);
  }

  /** Whether a value is truthy, by the facts, by what it is, or because a parent has to give a function or an object. */
  truth(x: Term, facts: Facts): boolean | null {
    const known = facts.truth(x);
    if (known !== null || x.t !== 'sym' || x.role !== 'prop') return known;
    const kinds = this.given.get(x.name);
    return kinds && !(kinds & ~(KIND.object | KIND.function)) && this.isGiven(x) ? true : null;
  }

  /** Runs `work` and gives its result with the rules it used. */
  watch<T>(work: () => T): { value: T; rules: RuleName[] } {
    const before = this.used;
    this.used = new Set();
    try {
      const value = work();
      return { value, rules: [...this.used] };
    } finally {
      for (const r of this.used) before.add(r);
      this.used = before;
    }
  }

  /** Runs `work` without keeping the rules it used: for attempts that may fail. */
  quietly<T>(work: () => T): { value: T; rules: RuleName[] } {
    const before = this.used;
    this.used = new Set();
    try {
      return { value: work(), rules: [...this.used] };
    } finally {
      this.used = before;
    }
  }

  private keep(key: string, make: (id: number) => Term): Term {
    let x = this.table.get(key);
    if (!x) this.table.set(key, (x = make(this.next++)));
    return x;
  }

  const(value: Prim): Term {
    const text = Object.is(value, -0) ? '-0' : String(value);
    return this.keep(`c:${typeof value}:${text}`, (id) => ({ t: 'const', id, value }));
  }
  readonly undefined = this.const(undefined);
  readonly true = this.const(true);
  readonly false = this.const(false);
  readonly throws = this.raw(THROWS, []);

  sym(role: Role, name: string, moment = ''): Term {
    return this.keep(`s:${role}:${moment}:${name}`, (id) => ({ t: 'sym', id, role, name, moment }));
  }

  closure(closure: Closure): Term {
    return this.keep(`f:${closure.id}`, (id) => ({ t: 'closure', id, closure }));
  }

  lambda(depth: number, params: number, body: Term): Term {
    return this.keep(`l:${depth}:${params}:${body.id}`, (id) => ({ t: 'lambda', id, depth, params, body }));
  }

  private raw(op: string, args: Term[]): Term {
    return this.keep(`o:${op}:${args.map((a) => a.id).join()}`, (id) => ({ t: 'op', id, op, args }));
  }

  spread(x: Term): Term {
    return isThrows(x) ? x : this.raw(SPREAD, [x]);
  }

  // ---- choices ----

  choice(test: Term, yes: Term, no: Term): Term {
    if (isThrows(test)) return test;
    const known = this.truthOf(test);
    if (known !== null && this.total(test)) return known ? yes : no;
    if (test.t === 'choice') {
      // `!!x`, `!x` and `x ? true : false` in a test ask the same as `x` or its opposite
      const a = this.truthOf(test.yes);
      const b = this.truthOf(test.no);
      if (a === true && b === false) return this.by('test-only-asks-truthy'), this.choice(test.test, yes, no);
      if (a === false && b === true) return this.by('test-only-asks-truthy'), this.choice(test.test, no, yes);
      this.by('and-or-as-choice');
      return this.choice(test.test, this.choice(test.yes, yes, no), this.choice(test.no, yes, no));
    }
    // inside a branch the answer of the test is known
    const yesFacts = Facts.none.assume(test, true);
    const noFacts = Facts.none.assume(test, false);
    if (yesFacts) yes = this.under(yes, yesFacts);
    if (noFacts) no = this.under(no, noFacts);
    if (yes === no && this.total(test)) return this.by('same-either-way'), yes;
    if (is(yes, true) && is(no, false) && isBoolean(test)) return test;
    return this.keep(`?:${test.id}:${yes.id}:${no.id}`, (id) => ({ t: 'choice', id, test, yes, no }));
  }

  not(x: Term): Term {
    return this.choice(x, this.false, this.true);
  }
  /** `Boolean(x)` */
  truthy(x: Term): Term {
    return this.choice(x, this.true, this.false);
  }
  and(a: Term, b: Term): Term {
    this.by('and-or-as-choice');
    return this.choice(a, b, a);
  }
  or(a: Term, b: Term): Term {
    this.by('and-or-as-choice');
    return this.choice(a, a, b);
  }
  orNil(a: Term, b: Term): Term {
    this.by('and-or-as-choice');
    return this.choice(this.nil(a), b, a);
  }

  /** Whether a term is always truthy or always falsy, when that can be read off it. */
  truthOf(x: Term): boolean | null {
    return this.truth(x, Facts.none);
  }

  /** `x == null` */
  nil(x: Term): Term {
    if (isThrows(x)) return x;
    if (x.t === 'choice') return this.choice(x.test, this.nil(x.yes), this.nil(x.no));
    if (this.isOrNothing(x)) return this.not(x);
    const kinds = kindsOf(x);
    if (!(kinds & NIL) && this.total(x)) return this.false;
    if (this.isGiven(x)) return this.false;
    if (!(kinds & ~NIL) && this.total(x)) return this.true;
    if (this.isNeverNull(x)) return this.equal(x, this.undefined);
    return this.raw('nil', [x]);
  }

  /**
   * Whether a prop is a function or an object, or missing, by its type. It is truthy exactly when it is there, so
   * `if (onChange) onChange(v)` asks what `onChange?.(v)` asks. `never`: a kind its type has to rule out as well.
   */
  private isOrNothing(x: Term, never = 0): boolean {
    const kinds = x.t === 'sym' && x.role === 'prop' ? this.orNothing.get(x.name) : undefined;
    if (kinds === undefined || kinds & never) return false;
    this.atTheirWord.add((x as { name: string }).name);
    this.by('declared-type');
    return true;
  }

  /** `x ?? 'a'` and the default `x = 'a'` differ for null only, so a type without null makes them the same. */
  private isNeverNull(x: Term): boolean {
    if (x.t !== 'sym' || x.role !== 'prop' || !this.neverNull.has(x.name)) return false;
    this.atTheirWord.add(x.name);
    this.by('declared-type');
    return true;
  }

  /** `typeof x === 'function'` */
  isA(kind: string, x: Term): Term {
    return this.equal(this.op('typeof', [x]), this.const(kind));
  }

  equal(a: Term, b: Term): Term {
    if (isThrows(a) || isThrows(b)) return this.throws;
    if (isConst(a) && isConst(b)) return this.const(a.value === b.value);
    for (const [c, x] of [[a, b], [b, a]] as const) {
      if (isConst(c) && c.value === null && this.isNeverNull(x)) return this.false;
      if (isConst(c) && (c.value === undefined || c.value === null) && this.isOrNothing(x, c.value === null ? KIND.undefined : KIND.null)) return this.not(x);
    }
    // against a constant, a choice is asked branch by branch
    if (a.t === 'choice' && isConst(b)) return this.choice(a.test, this.equal(a.yes, b), this.equal(a.no, b));
    if (b.t === 'choice' && isConst(a)) return this.choice(b.test, this.equal(a, b.yes), this.equal(a, b.no));
    const [k, x] = isConst(a) ? [a, b] : [b, a];
    if (isConst(k)) {
      if (Number.isNaN(k.value)) return this.total(x) ? this.false : this.raw('===', [x, k]);
      if (this.total(x)) {
        if (!(kindsOf(x) & kindsOf(k))) return this.false;
        if (k.value === true && isBoolean(x)) return x;
        if (k.value === false && isBoolean(x)) return this.not(x);
      }
      // `typeof x === 'undefined'` asks whether x is undefined
      if (x.t === 'op' && x.op === 'typeof' && k.value === 'undefined') return this.by('typeof-undefined'), this.equal(x.args[0]!, this.undefined);
      return this.raw('===', [x, k]);
    }
    if (a === b && !(kindsOf(a) & KIND.number) && this.total(a)) return this.true;
    if (a.id > b.id) this.by('equality-has-no-order');
    return this.raw('===', a.id <= b.id ? [a, b] : [b, a]);
  }

  // ---- operators ----

  op(op: string, args: Term[]): Term {
    if (args.some(isThrows)) return this.throws;
    if (args.every(isConst)) {
      const folded = foldOp(op, args.map((a) => a.value));
      if (folded !== UNKNOWN) return args.length && this.by('constants-worked-out'), this.const(folded);
    }
    const [a, b] = args as [Term, Term];
    switch (op) {
      case '===':
        return this.sameOne(a, b), this.equal(a, b);
      case '!==':
        return this.sameOne(a, b), this.not(this.equal(a, b));
      case '==':
      case '!=': {
        const nil = is(a, null) || is(a, undefined) ? this.nil(b) : is(b, null) || is(b, undefined) ? this.nil(a) : null;
        const eq = nil ?? (sameSingleKind(a, b) ? this.equal(a, b) : this.raw('==', a.id <= b.id ? [a, b] : [b, a]));
        return op === '==' ? eq : this.not(eq);
      }
      case '>':
        return this.by('greater-is-less-turned'), this.raw('<', [b, a]);
      case '>=':
        return this.by('greater-is-less-turned'), this.raw('<=', [b, a]);
      case '+':
        if (isText(a) || isText(b)) return this.by('text-is-glued'), this.glue([a, b]);
        return this.raw('+', args);
      case 'typeof':
        return this.typeOf(a);
      case 'void':
        return this.total(a) ? this.undefined : this.raw('void', args);
      default:
        return this.raw(op, args);
    }
  }

  /** Two lists or objects made alike are one term here, and yet not the same object: code that asks cannot be followed. */
  sameOne(a: Term, b: Term = a): void {
    if (a !== b) this.asks(null, a, b);
    if (a === b && isMade(a)) throw new Unfollowed(`it asks whether two objects are the same one, and both are made as ${a.t === 'list' ? 'a list' : 'an object'} here`);
  }

  /** Notes a question for one very object. One about the items of a list is noted where the list is known (`asksOfItems`). */
  private asks(list: Term | null, x: Term, y: Term): void {
    if (isConst(x) || isConst(y) || [list, x, y].some((p) => p && this.mentions(p, (z) => z.t === 'sym' && z.role === 'bound'))) return;
    this.asked.set(`${list?.id}:${x.id}:${y.id}`, { list, x, y });
  }

  /** What a function that `list.filter(f)` calls for each item asks, with an item of that list in the place of its argument. */
  private asksOfItems(call: Call): void {
    const { self, fn, args } = call;
    if (!self || !isConst(fn) || this.lookedInto.has(call)) return;
    this.lookedInto.add(call);
    if (ASKS_WHICH.has(String(fn.value).replace(/!$/, '')) && args[0]) this.asks(self, self, args[0]);
    const [f] = args;
    if (f?.t !== 'lambda') return;
    const item = this.get(self, this.const(0));
    // `reduce` has the value so far first, and `sort` two items
    const given = String(fn.value).startsWith('reduce') ? [this.sym('result', `so far ${call.id}`), item] : /^(sort|toSorted)/.test(String(fn.value)) ? [item, item] : [item, this.const(0), self];
    everyPart(this.apply(f, given), (p) => {
      if (p.t === 'op' && (p.op === '===' || p.op === '==')) this.asks(null, p.args[0]!, p.args[1]!);
      if (p.t === 'call') this.asksOfItems(p);
    });
  }

  private typeOf(x: Term): Term {
    if (x.t === 'choice') return this.choice(x.test, this.typeOf(x.yes), this.typeOf(x.no));
    if (this.total(x)) {
      const kinds = kindsOf(x);
      if (kinds === KIND.boolean) return this.const('boolean');
      if (kinds === KIND.number) return this.const('number');
      if (kinds === KIND.string) return this.const('string');
      if (kinds === KIND.function) return this.const('function');
      if (x.t === 'list' || x.t === 'record') return this.const('object');
    }
    return this.raw('typeof', [x]);
  }

  /** Text made of parts, each turned into text as a template string does. */
  glue(parts: Term[]): Term {
    const flat: Term[] = [];
    let text: string | null = null;
    const flush = (): void => {
      if (text !== null && text !== '') flat.push(this.const(text));
      text = null;
    };
    for (const p of parts.flatMap((x) => (x.t === 'glue' ? x.parts : x.t === 'choice' ? [this.textOf(x)] : [x])).flatMap((x) => (x.t === 'glue' ? x.parts : [x]))) {
      if (isThrows(p)) return p;
      if (isConst(p)) text = (text ?? '') + String(p.value);
      else flush(), flat.push(p);
    }
    flush();
    if (!flat.length) return this.const('');
    if (flat.length === 1 && isText(flat[0]!)) return flat[0]!;
    return this.keep(`g:${flat.map((f) => f.id).join()}`, (id) => ({ t: 'glue', id, parts: flat }));
  }

  /** What a value is as a part of a text: `${x}`. A choice is made into text branch by branch, so it reads the same wherever it is glued. */
  textOf(x: Term): Term {
    if (x.t === 'choice') return this.choice(x.test, this.textOf(x.yes), this.textOf(x.no));
    return isThrows(x) || isText(x) ? x : this.glue([x]);
  }

  // ---- lists, objects, members ----

  list(items: Term[]): Term {
    if (items.some(isThrows)) return this.throws;
    const flat = items.flatMap((x) => {
      if (isSpread(x) && x.args[0]!.t === 'list') return this.by('spread-of-a-literal'), x.args[0]!.items;
      return [x];
    });
    return this.keep(`a:${flat.map((f) => f.id).join()}`, (id) => ({ t: 'list', id, items: flat }));
  }

  record(entries: Entry[]): Term {
    if (entries.some((e) => isThrows(e.value) || (e.key && isThrows(e.key)))) return this.throws;
    const out: Entry[] = [];
    const add = (e: Entry): void => {
      if (!e.key) {
        const v = e.value;
        if (v.t === 'record') return this.by('spread-of-a-literal'), v.entries.forEach(add);
        // spreading nothing (`...(x && {…})` with x false) adds nothing
        if (isConst(v) && typeof v.value !== 'string') return;
        out.push(e);
        return;
      }
      if (isConst(e.key)) {
        // written again before any spread: the later value stands, in the first one's place
        for (let i = out.length - 1; i >= 0 && out[i]!.key && isConst(out[i]!.key!); i--) {
          const at = out[i]!;
          if (String((at.key as { value: Prim }).value) === String(e.key.value) && this.total(at.value)) {
            out[i] = { key: at.key, value: e.value };
            return;
          }
        }
      }
      out.push(e);
    };
    entries.forEach(add);
    return this.keep(`r:${out.map((e) => `${e.key?.id ?? '*'}=${e.value.id}`).join()}`, (id) => ({ t: 'record', id, entries: out }));
  }

  get(object: Term, key: Term, epoch = ''): Term {
    if (isThrows(object) || isThrows(key)) return this.throws;
    if (isConst(object) && (object.value === null || object.value === undefined)) return this.throws;
    if (object.t === 'choice' && [object.yes, object.no].some((b) => isConst(b) || b.t === 'list' || b.t === 'record')) {
      return this.choice(object.test, this.get(object.yes, key, epoch), this.get(object.no, key, epoch));
    }
    if (key.t === 'choice') return this.choice(key.test, this.get(object, key.yes, epoch), this.get(object, key.no, epoch));
    const literal = isConst(key) ? this.memberOfLiteral(object, key.value) : null;
    if (literal) return this.by('member-of-a-literal'), literal;
    // data written in the code itself never changes
    if (object.t === 'list' || object.t === 'record' || isText(object)) epoch = '';
    return this.keep(`m:${object.id}:${key.id}:${epoch}`, (id) => ({ t: 'get', id, object, key, epoch }));
  }

  private memberOfLiteral(object: Term, key: Prim): Term | null {
    if (object.t === 'record') {
      const name = String(key);
      for (let i = object.entries.length - 1; i >= 0; i--) {
        const e = object.entries[i]!;
        if (!e.key || !isConst(e.key)) return null;
        if (String(e.key.value) === name) return object.entries.every((o, j) => j === i || this.total(o.value)) ? e.value : null;
      }
      return OBJECT_MEMBERS.has(name) || !object.entries.every((e) => this.total(e.value)) ? null : this.undefined;
    }
    if (object.t === 'list') {
      const spread = object.items.findIndex(isSpread);
      if (key === 'length') return spread < 0 && object.items.every((x) => this.total(x)) ? this.const(object.items.length) : null;
      const n = typeof key === 'number' ? key : typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) ? Number(key) : -1;
      if (n < 0 || !Number.isInteger(n) || (spread >= 0 && n >= spread)) return null;
      if (!object.items.every((x, i) => i === n || this.total(x))) return null;
      return object.items[n] ?? this.undefined;
    }
    if (isConst(object) && typeof object.value === 'string') {
      if (key === 'length') return this.const(object.value.length);
      if (typeof key === 'number' && Number.isInteger(key) && key >= 0) return this.const(object.value[key]);
    }
    return null;
  }

  /** `iterable[Symbol.iterator]` read to its n-th value, as `const [a, b] = x` does. */
  nth(object: Term, n: number, epoch = ''): Term {
    if (object.t === 'list') {
      const literal = this.memberOfLiteral(object, n);
      if (literal) return this.by('member-of-a-literal'), literal;
    }
    return this.call(this.sym('global', '[nth]'), null, [object, this.const(n)], epoch);
  }

  /** The members of `object` left when some are taken out (`const { a, ...rest } = object`). */
  without(object: Term, names: Term[]): Term {
    if (object.t === 'record' && names.every(isConst) && object.entries.every((e) => e.key && isConst(e.key) && this.total(e.value))) {
      const out = new Set(names.map((n) => String((n as { value: Prim }).value)));
      return this.record(object.entries.filter((e) => !out.has(String((e.key as { value: Prim }).value))));
    }
    return this.raw('without', [object, ...names]);
  }

  call(fn: Term, self: Term | null, args: Term[], epoch = ''): Term {
    if (isThrows(fn) || (self && isThrows(self)) || args.some(isThrows)) return this.throws;
    if (fn.t === 'sym' && fn.role === 'global' && !self) {
      const [a] = args;
      if (fn.name === 'Boolean' && args.length === 1 && !isSpread(a!)) return this.by('test-only-asks-truthy'), this.truthy(a!);
      if (fn.name === 'String' && args.length === 1 && !isSpread(a!)) return this.by('text-is-glued'), this.glue([a!]);
      if (fn.name === 'Array.of') return this.list(args);
    }
    if (self && fn.t === 'const' && fn.value === 'has' && args.length === 1) {
      const known = this.inSet(self, args[0]!);
      if (known) return this.by('set-has-what-was-added'), known;
    }
    const folded = this.foldCall(fn, self, args);
    if (folded) return this.by('constants-worked-out'), folded;
    const made = this.keep(`k:${fn.id}:${self?.id ?? ''}:${args.map((a) => a.id).join()}:${epoch}`, (id) => ({ t: 'call', id, fn, self, args, epoch })) as Call;
    this.asksOfItems(made);
    return made;
  }

  /** The answer of `set.has(x)` by what was last done to the set, or null when that does not tell. */
  private inSet(set: Term, x: Term): Term | null {
    if (set.t !== 'call' || !this.isSet(set)) return null;
    const [y] = set.args;
    if (!set.self) return y && !isSpread(y) && this.isSet(y) ? this.call(this.const('has'), y, [x]) : null;
    return y === x && this.total(x) ? this.const((set.fn as Term & { value: Prim }).value === 'add!') : null;
  }

  private isSet(x: Term): boolean {
    if (x.t === 'sym') return x.role === 'cell' && this.sets.has(x.name);
    if (x.t !== 'call') return false;
    if (!x.self) return x.fn.t === 'sym' && x.fn.role === 'global' && x.fn.name === 'new Set';
    return x.fn.t === 'const' && (x.fn.value === 'add!' || x.fn.value === 'delete!') && this.isSet(x.self);
  }

  private foldCall(fn: Term, self: Term | null, args: Term[]): Term | null {
    if (!args.every(isConst)) return null;
    const values = args.map((a) => a.value);
    if (self && isConst(self) && isConst(fn)) {
      const name = String(fn.value);
      if (typeof self.value === 'string' && /^(trim|trimStart|trimEnd|toLowerCase|toUpperCase|repeat|charAt|startsWith|endsWith|includes|indexOf|slice|padStart|padEnd)$/.test(name)) {
        return this.const((''[name as 'slice'] as (...a: Prim[]) => Prim).apply(self.value, values));
      }
      if (typeof self.value === 'number' && name === 'toFixed' && values.every((v) => v === undefined || (typeof v === 'number' && v >= 0 && v <= 20))) {
        return this.const(self.value.toFixed(values[0] as number | undefined));
      }
      return null;
    }
    if (fn.t === 'sym' && fn.role === 'global' && values.every((v) => typeof v === 'number' || typeof v === 'string')) {
      if (/^Math\.(abs|ceil|floor|round|trunc|max|min|sign|sqrt|pow)$/.test(fn.name)) {
        return this.const((Math[fn.name.slice(5) as 'max'] as (...n: number[]) => number)(...values.map(Number)));
      }
      if (fn.name === 'Number' && values.length === 1) return this.const(Number(values[0]));
    }
    return null;
  }

  // ---- what is known ----

  /** True when evaluating the term cannot throw, so it may be left out where nothing needs its value. */
  total(x: Term, facts?: Facts): boolean {
    switch (x.t) {
      case 'const':
      case 'sym':
      case 'closure':
      case 'lambda':
        return true;
      case 'op':
        if (x.op === THROWS || x.op === 'in' || x.op === 'instanceof') return false;
        return x.args.every((a) => this.total(a, facts));
      case 'glue':
        return x.parts.every((a) => this.total(a, facts));
      case 'choice': {
        if (!this.total(x.test, facts)) return false;
        // each branch only runs when the test came out that way
        const yes = (facts ?? Facts.none).assumeIfAtom(x.test, true);
        const no = (facts ?? Facts.none).assumeIfAtom(x.test, false);
        return (!yes || this.total(x.yes, yes)) && (!no || this.total(x.no, no));
      }
      case 'list':
        return x.items.every((a) => (isSpread(a) ? false : this.total(a, facts)));
      case 'record':
        return x.entries.every((e) => (!e.key || this.total(e.key, facts)) && this.total(e.value, facts));
      case 'get':
        return this.total(x.object, facts) && this.total(x.key, facts) && (this.isThere(x.object) || facts?.nil(x.object) === false || this.isGiven(x.object) || this.isNeeded(x.object, facts));
      case 'call': {
        const safe = x.self
          ? x.fn.t === 'const' && METHOD_RESULTS.has(String(x.fn.value)) && (this.isThere(x.self) || facts?.nil(x.self) === false || this.isGiven(x.self))
          : x.fn.t === 'sym' && x.fn.role === 'global' && FUNCTION_RESULTS.has(x.fn.name) && !/^(JSON|decode|encode|BigInt|Object|Array)/.test(x.fn.name);
        return safe && (!x.self || this.total(x.self, facts)) && x.args.every((a) => a.t !== 'lambda' && a.t !== 'closure' && this.total(a, facts));
      }
    }
  }

  /** The term with everything the facts settle put in. */
  under(x: Term, facts: Facts): Term {
    if (!facts.literals.length) return x;
    let memo = this.underFacts.get(facts);
    if (!memo) this.underFacts.set(facts, (memo = new Map()));
    const known = memo.get(x);
    if (known) return known;
    const out = this.underOnce(x, facts);
    memo.set(x, out);
    return out;
  }

  private underOnce(x: Term, facts: Facts): Term {
    if (x.t === 'const' || x.t === 'closure' || x.t === 'lambda') return x;
    const value = facts.constant(x);
    if (value !== UNKNOWN) return this.const(value);
    const go = (p: Term): Term => this.under(p, facts);
    switch (x.t) {
      case 'sym':
        return x;
      case 'choice': {
        const truth = facts.truth(x.test);
        if (truth !== null) return go(truth ? x.yes : x.no);
        const [test, yes, no] = [go(x.test), go(x.yes), go(x.no)];
        if (yes === no && this.total(test, facts)) return yes;
        return test === x.test && yes === x.yes && no === x.no ? x : this.choice(test, yes, no);
      }
      case 'op': {
        if (x.op === 'nil' || x.op === '===') {
          const truth = facts.truth(x);
          if (truth !== null) return this.const(truth);
        }
        const args = x.args.map(go);
        return args.every((a, i) => a === x.args[i]) ? x : isSpread(x) ? this.spread(args[0]!) : x.op === 'nil' ? this.nil(args[0]!) : this.op(x.op, args);
      }
      case 'glue': {
        const parts = x.parts.map(go);
        return parts.every((a, i) => a === x.parts[i]) ? x : this.glue(parts);
      }
      case 'get': {
        const object = go(x.object);
        const key = go(x.key);
        if (facts.nil(object)) return this.throws;
        return object === x.object && key === x.key ? x : this.get(object, key, x.epoch);
      }
      case 'call': {
        const fn = go(x.fn);
        const self = x.self && go(x.self);
        const args = x.args.map(go);
        return fn === x.fn && self === x.self && args.every((a, i) => a === x.args[i]) ? x : this.call(fn, self, args, x.epoch);
      }
      case 'list': {
        const items = x.items.map(go);
        return items.every((a, i) => a === x.items[i]) ? x : this.list(items);
      }
      case 'record': {
        const entries = x.entries.map((e) => ({ key: e.key && go(e.key), value: go(e.value) }));
        return entries.every((e, i) => e.key === x.entries[i]!.key && e.value === x.entries[i]!.value) ? x : this.record(entries);
      }
    }
  }

  /** The term with some of its unknowns replaced. */
  replace(x: Term, by: (part: Term) => Term | null, memo = new Map<Term, Term>()): Term {
    const hit = memo.get(x);
    if (hit) return hit;
    const go = (p: Term): Term => this.replace(p, by, memo);
    const own = by(x);
    let out: Term;
    if (own) out = own;
    else {
      switch (x.t) {
        case 'const':
        case 'sym':
        case 'closure':
          out = x;
          break;
        case 'op':
          out = isSpread(x) ? this.spread(go(x.args[0]!)) : x.op === 'nil' ? this.nil(go(x.args[0]!)) : x.op === THROWS ? x : this.op(x.op, x.args.map(go));
          break;
        case 'glue':
          out = this.glue(x.parts.map(go));
          break;
        case 'choice':
          out = this.choice(go(x.test), go(x.yes), go(x.no));
          break;
        case 'get':
          out = this.get(go(x.object), go(x.key), x.epoch);
          break;
        case 'call':
          out = this.call(go(x.fn), x.self && go(x.self), x.args.map(go), x.epoch);
          break;
        case 'list':
          out = this.list(x.items.map(go));
          break;
        case 'record':
          out = this.record(x.entries.map((e) => ({ key: e.key && go(e.key), value: go(e.value) })));
          break;
        case 'lambda':
          out = this.lambda(x.depth, x.params, go(x.body));
          break;
      }
    }
    memo.set(x, out);
    return out;
  }

  /** What a pure function gives for these arguments. */
  apply(fn: Term & { t: 'lambda' }, args: Term[]): Term {
    const bound = new Map(Array.from({ length: fn.params }, (_, i) => [this.sym('bound', `${fn.depth}.${i}`), args[i] ?? this.undefined]));
    // a function inside with the same depth came from outside this one, and its parameters are its own
    return this.replace(fn.body, (p) => (p.t === 'lambda' && p.depth === fn.depth ? p : (bound.get(p) ?? null)));
  }

  /**
   * The facts of two paths together, or null when they cannot both hold. Each fact is looked at again under the others,
   * so `status === 'done'` on one side meets `isDone(status)` spelled out on the other.
   */
  join(a: Facts, b: Facts): Facts | null {
    let out: Facts = a;
    for (const { term, truth } of b.literals) {
      const next = out.assume(term, truth);
      if (!next) return null;
      out = next;
    }
    for (const { term, truth } of out.literals) {
      const now = this.under(term, out);
      if (now === term) continue;
      const settled = out.truth(now);
      if (settled !== null && settled !== truth && !isThrows(now)) return null;
    }
    return out;
  }

  /** The facts that say nothing about the parameters of functions at this depth. */
  withoutBound(facts: Facts, depth: number): Facts {
    const about = (x: Term): boolean => this.mentions(x, (p) => p.t === 'sym' && p.role === 'bound' && p.name.startsWith(`${depth}.`));
    if (!facts.literals.some((l) => about(l.term))) return facts;
    let out = Facts.none;
    for (const l of facts.literals) if (!about(l.term)) out = out.assume(l.term, l.truth) ?? out;
    return out;
  }

  /** The question whether something the term reads from is there at all, or null when the facts leave none open. */
  missing(x: Term, facts: Facts): Term | null {
    if (x.t === 'get' || (x.t === 'call' && x.self)) {
      const object = x.t === 'get' ? x.object : x.self!;
      const inner = this.missing(object, facts);
      if (inner) return inner;
      const nil = this.nil(object);
      return nil.t !== 'const' && facts.truth(nil) === null ? nil : null;
    }
    if (x.t === 'op' || x.t === 'glue') {
      for (const p of x.t === 'op' ? x.args : x.parts) {
        const inner = this.missing(p, facts);
        if (inner) return inner;
      }
    }
    return null;
  }

  /** What has to be known first to answer a condition: whether what it reads from is there, or its first part. */
  question(test: Term, facts: Facts): Term {
    let at = test;
    while (at.t === 'choice') at = at.test;
    return this.missing(at, facts) ?? at;
  }

  /** All the ways a term can be truthy or not, as facts that together cover every case. */
  *cases(x: Term, facts: Facts): Generator<{ facts: Facts; truth: boolean }> {
    const known = this.truth(x, facts);
    if (known !== null) return yield { facts, truth: known };
    if (x.t === 'choice') {
      for (const c of this.cases(x.test, facts)) yield* this.cases(c.truth ? x.yes : x.no, c.facts);
      return;
    }
    for (const truth of [true, false]) {
      const next = facts.assume(x, truth);
      if (next) yield { facts: next, truth };
    }
  }

  /** Whether a term holds a value from a later moment than the start of the turn. */
  mentions(x: Term, test: (part: Term) => boolean): boolean {
    let found = false;
    everyPart(x, (p) => (found ||= test(p)));
    return found;
  }
}

function sameSingleKind(a: Term, b: Term): boolean {
  const k = kindsOf(a);
  return k !== ANY && k === kindsOf(b) && !(k & (k - 1));
}

const BINARY: Record<string, (a: never, b: never) => Prim> = {
  '+': (a: number, b: number) => a + b,
  '-': (a: number, b: number) => a - b,
  '*': (a: number, b: number) => a * b,
  '/': (a: number, b: number) => a / b,
  '%': (a: number, b: number) => a % b,
  '**': (a: number, b: number) => a ** b,
  '<': (a: number, b: number) => a < b,
  '<=': (a: number, b: number) => a <= b,
  '>': (a: number, b: number) => a > b,
  '>=': (a: number, b: number) => a >= b,
  '&': (a: number, b: number) => a & b,
  '|': (a: number, b: number) => a | b,
  '^': (a: number, b: number) => a ^ b,
  '<<': (a: number, b: number) => a << b,
  '>>': (a: number, b: number) => a >> b,
  '>>>': (a: number, b: number) => a >>> b,
};

function foldOp(op: string, values: Prim[]): Prim | typeof UNKNOWN {
  if (values.some((v) => typeof v === 'bigint')) return UNKNOWN;
  if (values.length === 2) {
    const [a, b] = values;
    // eslint-disable-next-line eqeqeq
    if (op === '==') return a == b;
    if (op === '!=') return a != b;
    if (op === '===') return a === b;
    if (op === '!==') return a !== b;
    const work = BINARY[op];
    return work ? work(a as never, b as never) : UNKNOWN;
  }
  const [x] = values;
  switch (op) {
    case 'neg':
      return -(x as number);
    case 'plus':
      return +(x as number);
    case '~':
      return ~(x as number);
    case 'typeof':
      return typeof x;
    case 'void':
      return undefined;
    default:
      return UNKNOWN;
  }
}
