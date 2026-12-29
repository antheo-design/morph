import { type Declared, KIND, kindOfValue } from './kinds.js';
import type { Path } from './state.js';
import { everyPart, isSpread, type Prim, type Sym, type Term } from './term.js';

/** An object of the page or of other code: only its identity is known, its members are made up as they are read. */
class Thing {
  constructor(readonly name: string) {}
}
class Missing extends Error {}

type Value = Prim | Thing | Value[] | { [key: string]: Value } | ((...args: Value[]) => Value);

/** How a term is used, which says what values are worth trying for it. */
interface Use {
  equals: Prim[];
  list: boolean;
  text: boolean;
  number: boolean;
  object: boolean;
}

/**
 * Whether two values, as text, are two values. A function written in place may do just what a function from outside does,
 * or nothing where there is none (`(v) => onChange?.(v)` for `onChange`), so an example cannot rest on that alone.
 */
function isAnother(x: string, y: string): boolean {
  if (!/ƒ/.test(x + y)) return x !== y;
  const plain = (s: string): string => s.replace(/<[^<>]*>|ƒ|\bundefined\b/g, '<>');
  return plain(x) !== plain(y);
}

const ROUNDS = 400;
/** The longest text or list an example is made of. */
const LONGEST = 200;

/** Which later values an example may make up. */
export type Freedom =
  /** state nobody is seen to change stays as it was; a parent may change props */
  | 'props'
  /** state that other code can reach may have changed as well */
  | 'everything';

/**
 * Looks for an example that shows two things to be different: values for everything unknown under which the two sides
 * give different results. Finding none proves nothing. It is what lets the checker say `differs` instead of `open`, and
 * it is why a difference is never claimed on the strength of a rule that is merely missing.
 */
export class Witness {
  private seed = 1;
  private readonly uses = new Map<Term, Use>();
  private readonly pool = new Set<Prim>([0, 1, 2, '', 'a', 'b']);
  private long: string[] = [];

  constructor(
    private readonly declared: Declared,
    private readonly freedom: Freedom,
    /** state and refs only one side has: their value shows no difference, and an example may not make one up (`pick`) */
    private readonly alone: ReadonlySet<string> = new Set(),
    /** state whose value after other code ran is not known, not even when that code left it alone (`Kit.unsettled`) */
    private readonly unsettled: ReadonlySet<Term> = new Set(),
    /**
     * What a call gives may be made up. That says enough where two pieces of code are asked to call the same things; it
     * does not where the example has to say what the call gives: `s.has(x)` is not free once `x` was added to `s`.
     */
    private readonly callsMadeUp = true,
  ) {}

  /** An example for two values, or null. */
  forValues(a: Term, b: Term, facts: readonly { term: Term; truth: boolean }[]): Example | null {
    this.learn([a, b, ...facts.map((f) => f.term)]);
    for (let i = 0; i < ROUNDS; i++) {
      const model = this.model(i);
      if (!facts.every((f) => model.holds(f.term, f.truth))) continue;
      const x = model.shows(a);
      const y = model.shows(b);
      if (x !== null && y !== null && isAnother(x, y)) return model.example([a, b, ...facts.map((f) => f.term)]);
    }
    return null;
  }

  /** An example for two pieces of code, or null. */
  forPaths(as: readonly Path[], bs: readonly Path[], ends: boolean): Example | null {
    const terms = [...as, ...bs].flatMap((p) => [...p.state.facts.literals.map((l) => l.term), ...termsOf(p)]);
    this.learn(terms);
    for (let i = 0; i < ROUNDS; i++) {
      const model = this.model(i);
      const a = as.filter((p) => p.state.facts.literals.every((l) => model.holds(l.term, l.truth)));
      const b = bs.filter((p) => p.state.facts.literals.every((l) => model.holds(l.term, l.truth)));
      if (a.length !== 1 || b.length !== 1) continue;
      const x = this.told(model, a[0]!, b[0]!, ends);
      const y = this.told(model, b[0]!, a[0]!, ends);
      if (x !== null && y !== null && isAnother(x, y)) return { ...model.example([...a[0]!.state.facts.literals, ...b[0]!.state.facts.literals].map((l) => l.term)), a: a[0]!, b: b[0]! };
    }
    return null;
  }

  /** What a path does, with the values of the example, as text. Null when it cannot be told. */
  private told(model: Model, p: Path, other: Path, ends: boolean): string | null {
    const lines: string[] = [];
    for (const o of p.state.trace) {
      // nobody sees an object being made; what one holds after changes through several names, no example can show (`pick`)
      if (o.kind === 'make') continue;
      const values = o.kind === 'call' ? [o.fn, ...(o.self ? [o.self] : []), ...o.args] : o.kind === 'set' ? [o.object, o.key, ...(o.value ? [o.value] : [])] : o.kind === 'await' ? [o.value] : o.kind === 'loop' ? [...(o.over ? [o.over] : [])] : o.args;
      const shown = values.map((v) => model.shows(v));
      if (shown.includes(null)) return null;
      lines.push(`${o.kind}(${shown.join()})`);
    }
    const keys = [...new Set([...p.state.latest.keys(), ...other.state.latest.keys()])].filter((k) => !/^\d|^slot /.test(k) && !this.alone.has(k)).sort();
    for (const k of keys) {
      const own = p.state.latest.get(k);
      const role = roleIn(other.state.latest.get(k)) ?? 'cell';
      const v = own ? model.shows(own) : model.shown(model.unknown({ t: 'sym', id: 0, role, name: k, moment: p.state.moment }));
      if (v === null) return null;
      lines.push(`${k}=${v}`);
    }
    if (p.end.how === 'throw') lines.push('throws');
    else if (ends && p.end.how === 'return') {
      const v = model.shows(p.end.value);
      if (v === null) return null;
      lines.push(`returns ${v}`);
    }
    return lines.join('\n');
  }

  private learn(terms: readonly Term[]): void {
    const seen = new Set<Term>();
    const use = (x: Term): Use => {
      let u = this.uses.get(x);
      if (!u) this.uses.set(x, (u = { equals: [], list: false, text: false, number: false, object: false }));
      return u;
    };
    for (const term of terms) {
      everyPart(
        term,
        (x) => {
          if (x.t === 'const' && (typeof x.value === 'string' ? x.value.length < 40 : true)) this.pool.add(x.value);
          if (x.t === 'op') {
            const [a, b] = x.args;
            if (x.op === '===' && a && b) {
              if (b.t === 'const') use(a).equals.push(b.value);
              if (a.t === 'const') use(b).equals.push(a.value);
            }
            if (['-', '*', '/', '%', '<', '<=', 'neg'].includes(x.op)) for (const p of x.args) use(p).number = true;
            if (isSpread(x)) use(a!).list = true;
          }
          if (x.t === 'glue') for (const p of x.parts) use(p).text = true;
          if (x.t === 'get') {
            const u = use(x.object);
            if (x.key.t === 'const' && x.key.value === 'length') u.list = true;
            else u.object = true;
          }
          if (x.t === 'call' && x.self && x.fn.t === 'const') {
            const name = String(x.fn.value);
            if (/^(trim|to\w*Case|split|replace|startsWith|endsWith|pad|charAt)/.test(name)) use(x.self).text = true;
            else if (/^toFixed|^toPrecision/.test(name)) use(x.self).number = true;
            // texts and lists both have these
            else if (/^(slice|includes|indexOf|lastIndexOf|at|concat)$/.test(name)) use(x.self).list = use(x.self).text = true;
            else use(x.self).list = true;
          }
        },
        seen,
      );
    }
    // something long enough for every length and place the code asks about
    const reach = Math.max(2, ...[...this.pool].filter((p): p is number => typeof p === 'number' && p < LONGEST));
    this.long = Array.from({ length: Math.ceil(reach) + 2 }, (_, i) => String.fromCharCode(97 + (i % 26)));
    this.pool.add(this.long.join(''));
  }

  private model(round: number): Model {
    this.seed = round * 7919 + 17;
    return new Model(this.declared, this.uses, [...this.pool], this.long, this.freedom, this.alone, this.unsettled, this.callsMadeUp, () => {
      this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
      return this.seed / 0x80000000;
    });
  }
}

export interface Example {
  /** the values of the example that the code asks about, for the sentence */
  given: { term: Term; value: string }[];
  a?: Path;
  b?: Path;
}

function roleIn(x: Term | undefined): Sym['role'] | null {
  return x?.t === 'sym' && (x.role === 'cell' || x.role === 'box' || x.role === 'element') ? x.role : null;
}

function termsOf(p: Path): Term[] {
  const out: Term[] = [...p.state.latest.values()];
  for (const o of p.state.trace) {
    if (o.kind === 'call') out.push(o.fn, ...(o.self ? [o.self] : []), ...o.args);
    if (o.kind === 'set') out.push(o.object, o.key, ...(o.value ? [o.value] : []));
    if (o.kind === 'await') out.push(o.value);
  }
  if (p.end.how === 'return') out.push(p.end.value);
  return out;
}

/** One choice of values for everything unknown. */
class Model {
  private readonly values = new Map<string, Value>();
  private bound = new Map<string, Value>();
  private things = 0;

  constructor(
    private readonly declared: Declared,
    private readonly uses: ReadonlyMap<Term, Use>,
    private readonly pool: Prim[],
    private readonly long: string[],
    private readonly freedom: Freedom,
    private readonly alone: ReadonlySet<string>,
    private readonly unsettled: ReadonlySet<Term>,
    private readonly callsMadeUp: boolean,
    private readonly random: () => number,
  ) {}

  holds(x: Term, truth: boolean): boolean {
    try {
      return !!this.of(x) === truth;
    } catch {
      return false;
    }
  }

  shows(x: Term): string | null {
    try {
      return this.shown(this.of(x));
    } catch (e) {
      return e instanceof Missing ? 'throws' : null;
    }
  }

  shown(v: Value, depth = 0): string {
    if (depth > 6) return '…';
    if (v instanceof Thing) return `<${v.name}>`;
    if (typeof v === 'function') return 'ƒ';
    if (Array.isArray(v)) return `[${v.map((x) => this.shown(x, depth + 1)).join(', ')}]`;
    if (v !== null && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${k}: ${this.shown(x, depth + 1)}`).join(', ')} }`;
    if (typeof v === 'string') return JSON.stringify(v);
    return Object.is(v, -0) ? '0' : String(v);
  }

  example(terms: Term[]): Example {
    const given = new Map<Term, string>();
    for (const x of terms) {
      everyPart(x, (p) => {
        if (p.t !== 'sym' || !['prop', 'cell', 'item', 'arg'].includes(p.role) || given.has(p)) return;
        const v = this.values.get(this.key(p));
        if (v !== undefined || this.values.has(this.key(p))) given.set(p, this.shown(v as Value));
      });
    }
    return { given: [...given].map(([term, value]) => ({ term, value })) };
  }

  private key(x: Sym): string {
    // state keeps its value over time in an example that may not change it
    const still = this.freedom === 'props' && x.moment !== '' && ['cell', 'box', 'element', 'local', 'context', 'hook'].includes(x.role) && !x.moment.startsWith('loop');
    return `${x.role}:${x.name}:${still ? '' : x.moment}`;
  }

  unknown(x: Sym): Value {
    if (this.freedom === 'props' && this.unsettled.has(x)) throw new Error('it holds what was written before, or what other code wrote since');
    const key = this.key(x);
    if (!this.values.has(key)) this.values.set(key, this.pick(x, `${x.name}`));
    return this.values.get(key)!;
  }

  private one<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)]!;
  }

  /** A value worth trying for an unknown term. */
  private pick(x: Term, name: string): Value {
    const use = this.uses.get(x);
    if (x.t === 'sym' && x.role === 'made') throw new Error('what a changed object holds is not worked out');
    // the code may always keep it equal to something both sides have, as a ref that holds the newest value of a prop is
    if (x.t === 'sym' && ['cell', 'box', 'element'].includes(x.role) && this.alone.has(x.name)) throw new Error('what only one side has can hold anything');
    // what is imported on one side may be the very helper the other side has in a file of its own
    const called = x.t === 'call' ? x.fn : x;
    if (called.t === 'sym' && called.role === 'import' && this.alone.has(`import ${called.name}`)) throw new Error('nobody can say what a function that was not handed in does');
    if (x.t === 'sym' && x.role === 'event') return new Thing('event');
    if (x.t === 'sym' && (x.role === 'fails' || x.role === 'loop-end')) return this.random() < 0.15;
    if (x.t === 'sym' && ['import', 'module', 'global', 'ref', 'error', 'function'].includes(x.role)) return new Thing(name);
    if (x.t === 'sym' && x.role === 'index') return this.one([0, 1, 2]);
    if (x.t === 'sym' && x.role === 'id') return `:${name}:`;
    const kinds = this.declared(x) ?? 255;
    if (use?.equals.length && this.random() < 0.5) {
      const v = this.one(use.equals);
      if (kindOfValue(v) & kinds) return v;
    }
    const options: Value[] = [];
    if (kinds & KIND.undefined) options.push(undefined);
    if (kinds & KIND.null) options.push(null);
    if (kinds & KIND.boolean) options.push(true, false);
    if (kinds & KIND.number) options.push(0, 1, 2, 3, ...this.pool.filter((p) => typeof p === 'number'));
    if (kinds & KIND.string) options.push(...this.pool.filter((p) => typeof p === 'string'));
    if (kinds & KIND.function) options.push(new Thing(name), new Thing(name));
    if (kinds & KIND.object) options.push(...(use?.list ? [[], ['a'], ['a', 'b'], this.long] : []), new Thing(name));
    // used in one way only, so values of other kinds would only make both sides fail
    if (kinds === 255 && use) {
      if (use.list) return this.one<Value>([[], ['a'], ['b', 'a'], ['a', 'b'], this.long, ...(use.text ? ['', 'a', this.long.join('')] : [])]);
      if (use.object) return this.one<Value>([new Thing(name), new Thing(name), undefined]);
      if (use.number) return this.one([0, 1, 2, 5]);
      if (use.text) return this.one(this.pool.filter((p) => typeof p === 'string' || typeof p === 'number'));
    }
    return this.one(options.length ? options : [undefined]);
  }

  /** The value of a term, worked out as JavaScript would. */
  of(x: Term): Value {
    switch (x.t) {
      case 'const':
        return x.value;
      case 'sym':
        return x.role === 'bound' ? this.bound.get(x.name) : this.unknown(x);
      case 'glue':
        return x.parts.map((p) => this.asText(this.of(p))).join('');
      case 'choice':
        return this.of(this.of(x.test) ? x.yes : x.no);
      case 'list':
        return x.items.flatMap((i) => (isSpread(i) ? this.asList(this.of(i.args[0]!)) : [this.of(i)]));
      case 'record': {
        const out: { [key: string]: Value } = {};
        for (const e of x.entries) {
          const v = this.of(e.value);
          if (e.key) out[this.asText(this.of(e.key))] = v;
          else if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Thing)) Object.assign(out, v);
          else if (v instanceof Thing) out[`…${v.name}`] = v;
        }
        return out;
      }
      case 'lambda': {
        const before = this.bound;
        return (...args) => {
          const saved = this.bound;
          this.bound = new Map(before);
          for (let i = 0; i < x.params; i++) this.bound.set(`${x.depth}.${i}`, args[i]);
          try {
            return this.of(x.body);
          } finally {
            this.bound = saved;
          }
        };
      }
      case 'closure':
        return new Thing('ƒ');
      case 'get':
        return this.member(this.of(x.object), this.of(x.key), x);
      case 'call':
        return this.called(x);
      case 'op':
        return this.operator(x.op, x.args);
    }
  }

  private member(object: Value, key: Value, x: Term & { t: 'get' }): Value {
    if (object === null || object === undefined) throw new Missing();
    if (object instanceof Thing) return this.remember(`${object.name}.${this.shown(key)}@${this.epoch(x.epoch)}`, x);
    if (typeof object === 'function') return this.remember(`ƒ.${this.shown(key)}`, x);
    if (typeof object === 'string' || Array.isArray(object)) {
      if (key === 'length') return object.length;
      if (typeof key === 'number') return object[key];
      return this.remember(`${this.shown(object)}.${this.shown(key)}`, x);
    }
    if (typeof object === 'object') return (object as { [key: string]: Value })[this.asText(key)];
    return undefined;
  }

  /** An object of somebody else is only taken to change under the reader when the example may make up later values. */
  private epoch(own: string): string {
    return this.freedom === 'props' ? '' : own;
  }

  private remember(key: string, x: Term): Value {
    if (!this.callsMadeUp && x.t !== 'get') throw new Error('what a call gives is not worked out');
    if (!this.values.has(key)) this.values.set(key, this.pick(x, `${key}#${this.things++}`));
    return this.values.get(key)!;
  }

  private called(x: Term & { t: 'call' }): Value {
    const args = x.args.flatMap((a) => (isSpread(a) ? this.asList(this.of(a.args[0]!)) : [this.of(a)]));
    if (x.self) {
      const self = this.of(x.self);
      if (self === null || self === undefined) throw new Missing();
      const name = this.asText(this.of(x.fn)).replace(/!$/, '');
      if ((typeof self === 'string' || typeof self === 'number' || Array.isArray(self)) && typeof (self as unknown as Record<string, unknown>)[name] === 'function' && !/[Ll]ocale/.test(name)) {
        const on = Array.isArray(self) ? [...self] : self;
        return (on as unknown as Record<string, (...a: Value[]) => Value>)[name]!(...args);
      }
      return this.remember(`${this.shown(self)}.${name}(${args.map((a) => this.shown(a)).join()})@${this.epoch(x.epoch)}`, x);
    }
    const fn = x.fn;
    if (fn.t === 'sym' && fn.role === 'global') {
      const [ns, method] = fn.name.split('.');
      if (ns === 'Math' && method && args.every((a) => typeof a !== 'object' || a === null)) return (Math[method as 'max'] as (...n: number[]) => number)(...args.map(Number));
      if (fn.name === 'Number' && !(args[0] instanceof Thing)) return Number(args[0]);
      if (fn.name === 'Array.isArray') return Array.isArray(args[0]);
      if (fn.name === 'Array.from' && Array.isArray(args[0])) return typeof args[1] === 'function' ? args[0].map((v, i) => (args[1] as (...a: Value[]) => Value)(v, i)) : [...args[0]];
      // how each framework writes an object as text is no value JavaScript works out
      if (fn.name === '[React children]' || fn.name === '[object as text]') throw new Error('the text of an object is not worked out');
      if (fn.name === '[nth]') return this.asList(args[0]!)[Number(args[1])];
    }
    return this.remember(`${this.shown(this.of(fn))}(${args.map((a) => this.shown(a)).join()})@${this.epoch(x.epoch)}`, x);
  }

  private asText(v: Value): string {
    if (v instanceof Thing || typeof v === 'function') return this.shown(v);
    if (Array.isArray(v)) return v.map((x) => (x === null || x === undefined ? '' : this.asText(x))).join();
    return v !== null && typeof v === 'object' ? '[object Object]' : String(v);
  }

  private asList(v: Value): Value[] {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return [...v];
    if (v === null || v === undefined) throw new Missing();
    return [v];
  }

  private asNumber(v: Value): number {
    return v instanceof Thing || typeof v === 'function' ? NaN : Number(v as Prim);
  }

  private operator(op: string, args: Term[]): Value {
    const [a, b] = args.map((x) => this.of(x)) as [Value, Value];
    switch (op) {
      case 'nil':
        return a === null || a === undefined;
      case '===':
        return a === b;
      case '==':
        // eslint-disable-next-line eqeqeq
        return a == b;
      case '+':
        return typeof a === 'number' && typeof b === 'number' ? a + b : typeof a === 'string' || typeof b === 'string' || typeof a === 'object' || typeof b === 'object' ? this.asText(a) + this.asText(b) : this.asNumber(a) + this.asNumber(b);
      case '-':
        return this.asNumber(a) - this.asNumber(b);
      case '*':
        return this.asNumber(a) * this.asNumber(b);
      case '/':
        return this.asNumber(a) / this.asNumber(b);
      case '%':
        return this.asNumber(a) % this.asNumber(b);
      case '**':
        return this.asNumber(a) ** this.asNumber(b);
      case '<':
        return typeof a === 'string' && typeof b === 'string' ? a < b : this.asNumber(a) < this.asNumber(b);
      case '<=':
        return typeof a === 'string' && typeof b === 'string' ? a <= b : this.asNumber(a) <= this.asNumber(b);
      case 'neg':
        return -this.asNumber(a);
      case 'plus':
        return this.asNumber(a);
      case 'typeof':
        return a instanceof Thing ? 'object' : typeof a;
      case 'void':
        return undefined;
      case 'throws':
        throw new Missing();
      default:
        return this.remember(`${op}(${args.map((_, i) => this.shown(i ? b : a)).join()})`, { t: 'op', id: 0, op, args });
    }
  }
}
