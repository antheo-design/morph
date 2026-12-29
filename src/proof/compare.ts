import type * as t from '@babel/types';
import { type Closure, madeAgain } from './closure.js';
import { Facts } from './facts.js';
import { type Kit, LIMITS, Undecided, Unfollowed, whyOpen } from './kit.js';
import { type Declared, KIND, NIL } from './kinds.js';
import type { Signature } from './types.js';
import { touchOf } from './reach.js';
import { isLocalKey, Runner } from './run.js';
import { type Code, sameCode } from './same-code.js';
import type { Scope } from './scope.js';
import { type Guard, type Loop, type Outcome, type Path, State } from './state.js';
import { everyPart, type Role, type Term } from './term.js';
import { type Difference, explain } from './explain.js';
import { type Example, Witness } from './witness.js';

/** One side of a comparison while two pieces of code are matched against each other. */
export interface Frame {
  scope: Scope;
  /** what its locals hold at the end of the run a closure was made in */
  vars: ReadonlyMap<number, Term>;
  changed: boolean;
  /** calls of this run whose callback is stopped before a watched value changes */
  stopped: ReadonlySet<number>;
  /** the values that cannot change before then */
  still: ReadonlySet<string>;
  /** the values for which only this side takes the callback away and makes a new one */
  renewed: ReadonlySet<string>;
  /** callbacks the cleanup stops wherever they are started, with the values of the run of the effect they belong to */
  bound: Bound | null;
  /** as in `State`, at the end of that run */
  guard: Guard | null;
  gave: State['gave'];
}

/** Callbacks that do not outlive the run of an effect (cleanup.ts); `all` of them for asking "what if". */
export interface Bound {
  callbacks: ReadonlySet<t.Node> | 'all';
  still: ReadonlySet<string>;
  renewed: ReadonlySet<string>;
}

/** What is known to belong together while two runs are compared. */
export interface Link {
  a: Frame;
  b: Frame;
  /** how deep the runs being compared are nested */
  depth: number;
  /** functions made on one side with the one on the other that plays its part */
  made: Map<number, Met>;
}

/** The function another one was met with, and what was taken for granted when they were found to do the same. */
interface Met {
  a: Closure;
  b: Closure;
  as: As;
  facts: Facts;
  still: [ReadonlySet<string>, ReadonlySet<string>];
}

/** Whether what a function gives back matters, and how. */
export type Ends =
  /** nobody looks at it (an event handler, a timer) */
  | 'ignored'
  | 'compared'
  /** it is the cleanup of an effect */
  | 'cleanup';

export type Answer = { same: true } | { same: false; why: Difference };

const SAME: Answer = { same: true };

/** Raised inside a comparison when its budget is used up. */
class OutOfBudget extends Unfollowed {}

/**
 * Decides whether two pieces of code do the same thing.
 *
 * Both have been run from one and the same starting state (run.ts), which gave every way through each. Whatever the
 * state really is, exactly one way of each side is taken. So the two sides are the same when every pair of ways that
 * can be taken together did the same things in the same order with the same values, and left the same state. A pair is
 * passed over only when the facts of its two ways contradict each other.
 *
 * This is one step of an argument over the whole life of the component. Both sides start with the same state. Every
 * handler, effect, timer and callback is one turn, and is shown to lead from equal states to equal states with the same
 * things done on the way. So the two stay the same turn after turn, for as long as they run.
 */
export class Comparer {
  readonly runner: Runner;
  /** state and refs nothing on the other side stands for: that they are written here only is said by their own part */
  alone: ReadonlySet<string> = new Set();
  /** props a proof took to be there because React requires them */
  readonly assumed = new Set<string>();
  /** other values it took to be there because React does not render without them (needed.ts) */
  readonly needed = new Set<Term>();
  /**
   * Functions a parent gave that the React side calls after another one in the same turn, as `first second`. The parent's
   * own proof needs to know: what the second one reads may have been changed by the first (handed.ts).
   */
  readonly together = new Set<string>();
  /** what hooks gave whose functions one side calls by themselves and the other one as members */
  readonly byItself = new Set<string>();
  /** where a function a hook gave comes from: `toggle` is `useOpen.toggle` */
  fromHooks: ReadonlyMap<string, string> = new Map();
  /**
   * What the types of the React file say of whoever calls a function that is handed over: by the number of the function,
   * or by its code when it stands in a context, where other code finds it at any time.
   */
  readonly typed = new Map<number | t.Node, Signature>();
  private signatureOf(f: Closure): Signature | null {
    return this.typed.get(f.id) ?? this.typed.get(f.node) ?? null;
  }
  private pairs = 0;
  private splits = 0;
  /** what went wrong in a function given as an argument, which says more than "the arguments differ" */
  private deeper: Difference | null = null;

  constructor(
    readonly kit: Kit,
    readonly declared: Declared = () => null,
  ) {
    this.runner = new Runner(kit);
  }

  private fresh(): void {
    this.pairs = 0;
    this.splits = 0;
    this.deeper = null;
    this.runner.reset();
  }

  frame(scope: Scope, vars: ReadonlyMap<number, Term> = new Map()): Frame {
    return { scope, vars, changed: false, stopped: new Set(), still: new Set(), renewed: new Set(), bound: null, guard: null, gave: new Map() };
  }

  link(a: Scope, b: Scope): Link {
    return { a: this.frame(a), b: this.frame(b), depth: 0, made: new Map() };
  }

  // ---- code ----

  /**
   * Runs both sides and compares them. `runA` and `runB` start from the state they are given, which is the same settled
   * state on both sides. `written` is their code, for when running it is more than the checker follows. `isLast` says that
   * nothing else runs after it in the same turn.
   */
  runs(runA: (st: State) => Path[], runB: (st: State) => Path[], link: Link, ends: Ends, facts = Facts.none, written?: [Code, Code], isLast = false): Answer {
    this.fresh();
    try {
      return this.both(() => [runA(settled(facts)), runB(settled(facts))], link, ends, isLast);
    } catch (e) {
      if (e instanceof Unfollowed && !(e instanceof Undecided) && written && sameCode(this.kit, ...written, true)) return this.kit.by('same-code'), SAME;
      if (e instanceof Unfollowed) return { same: false, why: { sure: false, reason: whyOpen(e), a: null, b: null, unfollowed: true } };
      throw e;
    }
  }

  /**
   * Compares two values on their own (an attribute, a dependency). The reason is empty when all there is to say is that
   * the values differ; the caller knows what they are for.
   */
  values(a: Term, b: Term, facts: Facts, link: Link, as: As = 'argument'): Answer {
    this.fresh();
    try {
      if (this.equal(a, b, facts, link, as)) return SAME;
    } catch (e) {
      if (e instanceof Unfollowed) return { same: false, why: { sure: false, reason: whyOpen(e), a: null, b: null, unfollowed: true } };
      throw e;
    }
    if (this.deeper) return { same: false, why: this.deeper };
    const example = new Witness(this.assumedKinds, 'props', this.alone, this.kit.unsettled).forValues(a, b, facts.literals);
    return { same: false, why: { sure: example !== null, reason: '', example, a: null, b: null } };
  }

  /** An example in which two values are not the same, with nothing in it that a call would have to give. */
  exampleFor(a: Term, b: Term, facts: Facts): Example | null {
    return new Witness(this.assumedKinds, 'props', this.alone, this.kit.unsettled, false).forValues(a, b, facts.literals);
  }

  /** What the values of an example may be: what the types say, and what the proof already takes for granted. */
  private readonly assumedKinds: Declared = (x) => (this.kit.textual.has(x) ? KIND.string | KIND.number | NIL : this.declared(x));

  /** Compares two runs; when they start async functions as the last thing they do, by what those do. */
  private both(run: () => [Path[], Path[]], link: Link, ends: Ends, isLast: boolean): Answer {
    const [a, b] = run();
    const first = this.ways(a, b, link, ends);
    if (first.same || !isLast || ends !== 'ignored' || ![...a, ...b].some((p) => p.state.trace.at(-1)?.kind === 'spawn')) return first;
    const [c, d] = this.runner.asLast(run);
    const then = this.ways(c, d, link, ends);
    if (then.same) this.kit.by('started-last-is-in-place');
    return then;
  }

  /** Every pair of ways that can be taken together. */
  ways(as: Path[], bs: Path[], link: Link, ends: Ends): Answer {
    for (const a of as) {
      for (const b of bs) {
        if (++this.pairs > LIMITS.pairs) throw new OutOfBudget('it has more ways through than the checker compares');
        const facts = this.kit.join(a.state.facts, b.state.facts);
        if (!facts) continue;
        const wrong = this.path(a, b, facts, link, ends);
        if (wrong) return { same: false, why: this.explained(wrong, as, bs, a, b, facts, link, ends) };
      }
    }
    return SAME;
  }

  private explained(wrong: Wrong, as: Path[], bs: Path[], a: Path, b: Path, facts: Facts, link: Link, ends: Ends): Difference {
    if (wrong.inner) return wrong.inner;
    const look = (freedom: 'props' | 'everything') => new Witness(this.assumedKinds, freedom, this.alone, this.kit.unsettled).forPaths(as, bs, ends === 'compared');
    const sure = look('props');
    const maybe = sure ? null : look('everything');
    // the example may take another pair of ways than the first one that failed; tell what differs there
    const found = sure ?? maybe;
    if (found?.a && found.b && (found.a !== a || found.b !== b)) {
      const joint = this.kit.join(found.a.state.facts, found.b.state.facts);
      const there = joint && this.kit.quietly(() => this.path(found.a!, found.b!, joint, link, ends)).value;
      if (there && !there.inner) [wrong, a, b, facts] = [there, found.a, found.b, joint];
    }
    return explain({ wrong, a, b, facts, link, example: found, sure: sure !== null, kit: this.kit });
  }

  /** What two ways taken together do differently, or null. */
  private path(a: Path, b: Path, facts: Facts, outer: Link, ends: Ends): Wrong | null {
    const link: Link = { ...outer, a: { ...outer.a, vars: a.state.vars, changed: a.state.changed, guard: a.state.guard, gave: a.state.gave }, b: { ...outer.b, vars: b.state.vars, changed: b.state.changed, guard: b.state.guard, gave: b.state.gave }, made: new Map(outer.made) };
    const ta = a.state.trace;
    const tb = b.state.trace;
    if (ends === 'cleanup') [link.a, link.b] = [this.withStopped(link.a, a, link), this.withStopped(link.b, b, link)];
    for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
      const x = ta[i];
      const y = tb[i];
      if (!x || !y) return { kind: x ? 'missing' : 'extra', at: i, a: x ?? null, b: y ?? null };
      const wrong = this.outcome(x, y, i, facts, link);
      if (wrong) return { ...wrong, at: i, a: x, b: y };
    }
    const end = this.ending(a, b, facts, link, ends);
    if (end) return end;
    const left = this.left(a.state.moment, b.state.moment, a.state.latest, b.state.latest, facts, link);
    if (left) return left;
    this.note(a, b);
    return null;
  }

  /** Names the rules about turns that this pair rests on. */
  private note(a: Path, b: Path): void {
    inOneGo(calledFrom(a.state.trace, this.fromHooks), this.together);
    const written = (p: Path): number => [...p.state.latest.keys()].filter((k) => !isLocalKey(k) && !k.startsWith('slot ')).length;
    if (written(a) + written(b) > 2 || (written(a) && a.state.trace.length)) this.kit.by('last-write-counts');
    if ((a.state.readLive || b.state.readLive) && (written(b) || b.state.trace.length)) this.kit.by('nothing-newer-was-read');
  }

  /** Which callbacks of a run its cleanup stops, on every way through the cleanup. */
  private withStopped(frame: Frame, p: Path, link: Link): Frame {
    // a run that gave no cleanup leaves behind what it started
    if ((!frame.still.size && !frame.renewed.size) || p.end.how !== 'return' || p.end.value.t === 'const') return { ...frame, bound: null, guard: null };
    const ways = this.cleanupOf(p, frame, link, p.state.facts);
    const all: Set<number>[] = [];
    for (const w of ways) {
      const here = new Set<number>();
      p.state.trace.forEach((o, i) => {
        if (o.kind === 'call' && w.state.trace.some((c) => c.kind === 'call' && this.stops(c, o, `${link.depth}.${i}`))) here.add(i);
      });
      all.push(here);
    }
    const [first = new Set<number>(), ...rest] = all;
    const stopped = new Set([...first].filter((i) => rest.every((s) => s.has(i))));
    if (stopped.size) this.kit.by('stopped-before-a-change');
    return { ...frame, stopped };
  }

  /** Whether what a call starts is stopped by the cleanup, wherever in the effect's code the call is. */
  private ends(bound: Bound | null, start: Outcome & { kind: 'call' }): boolean {
    if (!bound || bound.callbacks === 'all') return !!bound;
    const callback = start.args[0];
    if (callback?.t !== 'closure' || !bound.callbacks.has(callback.closure.node)) return false;
    this.kit.by('one-at-a-time');
    return true;
  }

  /** Whether one call takes away the callback another one left. */
  private stops(cancel: Outcome & { kind: 'call' }, start: Outcome & { kind: 'call' }, result: string): boolean {
    const isResult = (x: Term | null | undefined): boolean => x?.t === 'sym' && x.role === 'result' && x.name === result;
    if (cancel.fn.t === 'const' && cancel.self) {
      const name = cancel.fn.value;
      if (name === 'removeEventListener') return start.fn.t === 'const' && start.fn.value === 'addEventListener' && start.self === cancel.self && start.args[0] === cancel.args[0] && start.args[1] === cancel.args[1];
      if (['disconnect', 'unsubscribe', 'remove', 'destroy', 'stop', 'cancel', 'abort', 'close'].includes(String(name))) return isResult(cancel.self);
    }
    // clearTimeout(id), or the function a subscription gave back
    return isResult(cancel.fn) || (cancel.fn.t === 'sym' && cancel.fn.role === 'global' && /^(clear|cancel)/.test(cancel.fn.name) && isResult(cancel.args[0]));
  }

  private outcome(x: Outcome, y: Outcome, i: number, facts: Facts, link: Link): Part | null {
    if (x.kind !== y.kind) return { kind: 'other' };
    if (x.kind === 'call' && y.kind === 'call') {
      if (x.built !== y.built || !this.sameCallee(x, y, facts, link)) return { kind: 'other' };
      if (x.args.length !== y.args.length) return { kind: 'arguments' };
      const until = (f: Frame, o: Outcome & { kind: 'call' }): Frame => (f.stopped.has(i) ? f : this.ends(f.bound, o) ? { ...f, still: f.bound!.still, renewed: f.bound!.renewed } : { ...f, ...UNKNOWN_TIME });
      const inside: Link = { ...link, a: until(link.a, x), b: until(link.b, y) };
      const as: As = x.fn.t === 'const' && x.fn.value === 'addEventListener' ? 'event' : x.fn.t === 'const' && x.fn.value === 'removeEventListener' ? 'identity' : x.keeps && !(x.fn.t === 'const' && /^(then|catch|finally)$/.test(String(x.fn.value))) ? 'callback' : 'argument';
      for (let k = 0; k < x.args.length; k++) {
        this.deeper = null;
        if (!this.equal(x.args[k]!, y.args[k]!, facts, inside, as)) return this.deeper ? { kind: 'arguments', inner: this.deeper } : { kind: 'arguments', part: k };
      }
      const cells = new Set([...x.seen, ...y.seen].map((s) => s.cell));
      for (const cell of cells) {
        const [sx, sy] = [x.seen.find((s) => s.cell === cell), y.seen.find((s) => s.cell === cell)];
        // read by a function only one side gives away: that function's own obligation says so
        if (!sx || !sy || this.equal(sx.value, sy.value, facts, link)) continue;
        if (sx.shown && sy.shown) this.kit.taken.notLookedAt.add(cell);
        else return { kind: 'seen', cell: cell.replace(' (newest)', '') };
      }
      return null;
    }
    if (x.kind === 'set' && y.kind === 'set') {
      if (!this.equal(x.object, y.object, facts, link) || !this.equal(x.key, y.key, facts, link)) return { kind: 'other' };
      return this.equalOrBothNull(x.value, y.value, facts, link) ? null : { kind: 'value' };
    }
    if (x.kind === 'make' && y.kind === 'make') return this.equal(x.value, y.value, facts, link) ? null : { kind: 'value' };
    if (x.kind === 'await' && y.kind === 'await') {
      if (!this.equal(x.value, y.value, facts, link)) return { kind: 'value' };
      return this.left(x.moment, y.moment, x.left, y.left, facts, link);
    }
    if (x.kind === 'spawn' && y.kind === 'spawn') {
      const depth = link.depth + 1;
      const go = (o: typeof x, { guard }: Frame): Path[] => {
        const st = o.from.fork();
        st.guard = guard;
        st.facts = facts;
        st.depth = depth;
        st.trace = [];
        st.names = { count: 0 };
        return this.runner.call(o.closure, o.args, st);
      };
      const r = this.ways(go(x, link.a), go(y, link.b), { ...link, depth }, 'ignored');
      return r.same ? null : { kind: 'arguments', inner: r.why };
    }
    if (x.kind === 'loop' && y.kind === 'loop') return this.loops(x, y, facts, link);
    return { kind: 'other' };
  }

  /** Whether two calls run the same function on the same object. */
  private sameCallee(x: Call, y: Call, facts: Facts, link: Link): boolean {
    if (this.equalOrBothNull(x.self, y.self, facts, link) && this.equal(x.fn, y.fn, facts, link)) return true;
    // `toggle()` taken out of what a hook gave, and `o.toggle()`
    const [p, q] = [memberCalled(x), memberCalled(y)];
    if (!p || !q || !!x.self === !!y.self || p.object.t !== 'sym' || p.object.role !== 'hook') return false;
    if (!this.equal(p.object, q.object, facts, link) || !this.equal(p.key, q.key, facts, link)) return false;
    this.kit.by('hook-function-by-itself');
    this.byItself.add(p.object.name);
    return true;
  }

  private loops(x: Loop, y: Loop, facts: Facts, link: Link): Part | null {
    if (!this.equalOrBothNull(x.over, y.over, facts, link)) return { kind: 'value' };
    if (x.slots.length !== y.slots.length) return { kind: 'other' };
    for (let i = 0; i < x.slots.length; i++) {
      const [sx, sy] = [x.slots[i]!, y.slots[i]!];
      if (sx.name !== sy.name || !this.equal(sx.from, sy.from, facts, link)) return { kind: 'other' };
    }
    this.kit.by('one-round-of-a-loop');
    const r = this.ways(x.round, y.round, { ...link, depth: link.depth + 1 }, 'compared');
    return r.same ? null : { kind: 'other', inner: r.why };
  }

  private ending(a: Path, b: Path, facts: Facts, link: Link, ends: Ends): Wrong | null {
    const how = (p: Path): string => (p.end.how === 'normal' ? 'return' : p.end.how);
    const wrong = (kind: Wrong['kind'], inner?: Difference): Wrong => ({ kind, at: -1, a: null, b: null, ...(inner && { inner }) });
    if (how(a) !== how(b)) return wrong('end');
    if (a.end.how === 'throw' && b.end.how === 'throw') return this.equal(a.end.value, b.end.value, facts, link) ? null : wrong('end');
    if ((a.end.how === 'break' || a.end.how === 'continue') && (b.end.how === 'break' || b.end.how === 'continue')) return a.end.label === b.end.label ? null : wrong('end');
    if (ends === 'ignored') return null;
    if (ends === 'cleanup') {
      const r = this.ways(this.cleanupOf(a, link.a, link, facts), this.cleanupOf(b, link.b, link, facts), { ...link, depth: link.depth + 1, a: { ...link.a, ...UNKNOWN_TIME }, b: { ...link.b, ...UNKNOWN_TIME } }, 'ignored');
      return r.same ? null : wrong('cleanup', r.why);
    }
    const value = (p: Path): Term => (p.end.how === 'return' ? p.end.value : this.kit.undefined);
    this.deeper = null;
    if (this.equal(value(a), value(b), facts, link)) return null;
    return wrong('returns', this.deeper ?? undefined);
  }

  /** What the cleanup an effect's run gave does, when it runs some time later. */
  private cleanupOf(p: Path, frame: Frame, link: Link, facts: Facts): Path[] {
    const st = this.later({ ...frame, vars: p.state.vars, changed: p.state.changed, ...UNKNOWN_TIME }, link.depth + 1, facts);
    st.cleaning = frame.scope.file.unit.source;
    const value = p.end.how === 'return' ? p.end.value : this.kit.undefined;
    if (value.t === 'const') return [{ state: st, end: { how: 'normal' } }];
    const out: Path[] = [];
    for (const c of this.kit.cases(value, st.facts)) {
      const to = st.given(c.facts);
      if (!c.truth) {
        out.push({ state: to, end: { how: 'normal' } });
        continue;
      }
      for (const o of this.runner.callValue(this.kit.under(value, c.facts), null, [], to, placeless, frame.scope)) {
        out.push({ state: o.st, end: o.threw ? { how: 'throw', value: o.value, at: o.threw } : { how: 'normal' } });
      }
    }
    return out;
  }

  /** What a turn (or the part before a wait) leaves in the state. */
  private left(a: string, b: string, la: ReadonlyMap<string, Term>, lb: ReadonlyMap<string, Term>, facts: Facts, link: Link): Wrong | null {
    for (const key of new Set([...la.keys(), ...lb.keys()])) {
      const [xa, xb] = [la.get(key), lb.get(key)];
      // a local only matters to the functions that share it, and those are compared where they are used
      if ((isLocalKey(key) || key.startsWith('slot ')) && (!xa || !xb)) continue;
      const base = (moment: string): Term => this.kit.sym(this.roleOf(key, link), key, moment);
      this.deeper = null;
      if (!this.equal(xa ?? base(a), xb ?? base(b), facts, link)) {
        const inner: Difference | null = this.deeper;
        return { kind: 'left', at: -1, a: null, b: null, cell: key, values: [xa ?? base(a), xb ?? base(b)], ...(inner ? { inner } : {}) };
      }
    }
    return null;
  }

  private roleOf(key: string, link: Link): Role {
    if (isLocalKey(key) || key.startsWith('slot ')) return 'local';
    for (const scope of [link.a.scope, link.b.scope]) {
      for (const s of scope.steps) {
        if ((s.kind === 'cell' || s.kind === 'reducer' || s.kind === 'box' || s.kind === 'element') && scope.common(s.name) === key) return s.kind === 'reducer' ? 'cell' : s.kind;
      }
    }
    return 'cell';
  }

  // ---- values ----

  private equalOrBothNull(a: Term | null, b: Term | null, facts: Facts, link: Link): boolean {
    return a && b ? this.equal(a, b, facts, link) : a === b;
  }

  /** Whether two values are the same whatever the state is, as long as the facts hold. */
  equal(a: Term, b: Term, facts: Facts, link: Link, as: As = 'argument'): boolean {
    if (a === b && !hasClosure(a)) return true;
    if (++this.splits > LIMITS.splits) throw new OutOfBudget('it asks more questions than the checker follows');
    const kit = this.kit;
    const x = kit.under(a, facts);
    const y = kit.under(b, facts);
    if ((x !== a || y !== b) && x === y) kit.by('known-on-this-path');
    if (x === y && !hasClosure(x)) return true;
    if (this.sameShape(x, y, facts, link, as)) return true;
    const aligned = this.aligned(x, y, facts, link);
    if (aligned) return this.equal(x, aligned, facts, link, as);
    // ask what one of them asks, and look again on each side of the answer
    const test = firstQuestion(x) ?? firstQuestion(y);
    if (!test) return false;
    let ask: Term = test;
    if (!kit.total(test, facts)) {
      // both sides ask it first, so if asking throws it throws on both
      const both = x.t === 'choice' && y.t === 'choice' && x.test === y.test;
      if (!both) {
        const missing = kit.missing(test, facts);
        if (!missing) return false;
        ask = missing;
      }
    }
    const cases = [...kit.cases(ask, facts)];
    if (cases.length === 1 && cases[0]!.facts === facts) return false;
    kit.by('case-by-case');
    return cases.every((c) => this.equal(x, y, c.facts, link, as));
  }

  private sameShape(x: Term, y: Term, facts: Facts, link: Link, as: As): boolean {
    const all = (p: readonly Term[], q: readonly Term[]): boolean => p.length === q.length && p.every((v, i) => this.equal(v, q[i]!, facts, link));
    if (x.t === 'closure' && y.t === 'closure') return this.closures(x.closure, y.closure, facts, link, as);
    if ((x.t === 'closure' && y.t === 'lambda') || (x.t === 'lambda' && y.t === 'closure')) return false;
    if (x.t === 'op' && y.t === 'op') return x.op === y.op && all(x.args, y.args);
    if (x.t === 'glue' && y.t === 'glue') return all(x.parts, y.parts);
    if (x.t === 'get' && y.t === 'get') return x.epoch === y.epoch && all([x.object, x.key], [y.object, y.key]);
    if (x.t === 'call' && y.t === 'call' && x.fn.t === 'closure' && y.fn.t === 'closure') return this.worked(x.fn.closure, x.args, y.fn.closure, y.args, facts, link);
    if (x.t === 'call' && y.t === 'call') return x.epoch === y.epoch && this.equalOrBothNull(x.self, y.self, facts, link) && all([x.fn, ...x.args], [y.fn, ...y.args]);
    if (x.t === 'list' && y.t === 'list') return all(x.items, y.items);
    if (x.t === 'lambda' && y.t === 'lambda') return x.depth === y.depth && this.equal(x.body, y.body, this.kit.withoutBound(facts, x.depth), link);
    if (x.t === 'record' && y.t === 'record') {
      if (x.entries.length !== y.entries.length) return false;
      return x.entries.every((e, i) => {
        const o = y.entries[i]!;
        return (e.key === null) === (o.key === null) && (!e.key || this.equal(e.key, o.key!, facts, link)) && this.equal(e.value, o.value, facts, link);
      });
    }
    return false;
  }

  /**
   * Two functions handed to other code: the same when they do the same whenever they are called later, with whatever
   * arguments. A function met before must be the one that was met with it before, since code can tell functions apart
   * (`removeEventListener` only removes the very one that was added).
   */
  private closures(a: Closure, b: Closure, facts: Facts, link: Link, as: As): boolean {
    if (as === 'argument' && this.signatureOf(a)?.silent && this.signatureOf(b)?.silent) {
      this.kit.by('void-is-not-used');
      as = 'callback';
    }
    const met = link.made.get(a.id);
    if (met && met.b.id !== b.id) return false;
    if (met && as === 'identity') return true;
    if (!met && [...link.made.values()].some((m) => m.b.id === b.id)) return false;
    // found the same before, or being compared right now (a function that starts itself again, or makes one from the same
    // code again): holds as long as what was taken for granted then holds here, and what it gives back was looked at when
    // that matters now
    const within = (small: ReadonlySet<string>, big: ReadonlySet<string>): boolean => [...small].every((k) => big.has(k));
    const still = [new Set([...link.a.still, ...link.a.renewed]), new Set([...link.b.still, ...link.b.renewed])] as [Set<string>, Set<string>];
    const known = (m: Met): boolean =>
      (m.as === as || (m.as === 'argument' && as === 'callback')) && m.facts.literals.every((l) => facts.truth(l.term) === l.truth) && within(m.still[0], still[0]) && within(m.still[1], still[1]);
    if (met && known(met)) return true;
    if (!met && [...link.made.values()].some((m) => madeAgain(m.a, a) && madeAgain(m.b, b) && known(m))) {
      this.kit.by('starts-itself-again');
      link.made.set(a.id, { a, b, as, facts, still });
      return true;
    }
    link.made.set(a.id, { a, b, as, facts, still });
    let same = false;
    try {
      const r = this.functions(a, b, facts, link, as);
      same = r.same;
      if (!r.same) this.deeper ??= r.why;
      return same;
    } finally {
      // also when the code could not be followed: what was only taken for granted must not look like something found
      if (!same && met) link.made.set(a.id, met);
      else if (!same) link.made.delete(a.id);
    }
  }

  /**
   * Values worked out by code of their own, inside of larger ones: `y` with each one that is the same as one of `x` put
   * in as that one, so that both sides ask their questions about the same thing. Null when there is nothing to put in.
   */
  private aligned(x: Term, y: Term, facts: Facts, link: Link): Term | null {
    if (!hasClosure(x) || !hasClosure(y)) return null;
    const worked = (of: Term): (Term & { t: 'call' })[] => {
      const out: (Term & { t: 'call' })[] = [];
      everyPart(of, (p) => void (p.t === 'call' && p.fn.t === 'closure' && out.push(p)));
      return out;
    };
    const mine = worked(x);
    const same = new Map<Term, Term>();
    for (const q of worked(y)) {
      const p = mine.find((m) => m !== q && this.sameShape(m, q, facts, link, 'argument'));
      if (p) same.set(q, p);
    }
    return same.size ? this.kit.replace(y, (p) => same.get(p) ?? null) : null;
  }

  /** Two values worked out while rendering by code with loops: the same when the code, run now, gives the same. */
  private worked(a: Closure, as: Term[], b: Closure, bs: Term[], facts: Facts, link: Link): boolean {
    const depth = link.depth + 1;
    const now = (f: Frame): State => {
      const st = settled(facts);
      st.vars = new Map(f.vars);
      st.gave = f.gave;
      st.depth = depth;
      st.render = true;
      return st;
    };
    const r = this.ways(this.runner.call(a, as, now(link.a)), this.runner.call(b, bs, now(link.b)), { ...link, depth }, 'compared');
    if (!r.same) this.deeper ??= r.why;
    return r.same;
  }

  functions(a: Closure, b: Closure, facts: Facts, link: Link, as: As): Answer {
    const depth = link.depth + 1;
    // an async function gives a promise, which matters to whoever looks at the result
    if (!!a.node.async !== !!b.node.async && as === 'argument') return { same: false, why: { sure: false, reason: 'one side hands over an async function and the other one does not.', a: a.node, b: b.node } };
    // other code may pass more than a function names, which only one that gathers the rest can tell
    const gathers = [a, b].some((f) => f.node.params.some((p) => p.type === 'RestElement'));
    const count = Math.max(a.node.params.length, b.node.params.length) + (gathers ? 2 : 0);
    const args = as === 'event' ? [this.kit.sym('event', `${depth}`)] : Array.from({ length: count }, (_, i) => this.kit.sym('arg', `${depth}.${i}`));
    facts = this.asTyped(args, this.signatureOf(a), facts);
    const inside: Link = { ...link, depth, a: { ...link.a, ...UNKNOWN_TIME }, b: { ...link.b, ...UNKNOWN_TIME } };
    try {
      const run = (): [Path[], Path[]] => [this.runner.call(a, args, this.later(link.a, depth, facts)), this.runner.call(b, args, this.later(link.b, depth, facts))];
      return this.both(run, inside, as === 'argument' ? 'compared' : 'ignored', true);
    } catch (e) {
      if (!(e instanceof Unfollowed) || e instanceof Undecided || a.kept.size || b.kept.size || !sameCode(this.kit, a, b, false, link.b.still)) throw e;
      return this.kit.by('same-code'), SAME;
    }
  }

  /** An argument whose type leaves out functions is none, so a setter that takes both a value and a function takes the value. */
  private asTyped(args: Term[], says: Signature | null, facts: Facts): Facts {
    const { kit } = this;
    return args.reduce((known, arg, i) => {
      const kinds = says?.given[i] ?? null;
      if (kinds === null || kinds & KIND.function) return known;
      kit.by('declared-type');
      return known.assume(kit.op('===', [kit.op('typeof', [arg]), kit.const('function')]), false) ?? known;
    }, facts);
  }

  /** The state some time later, about which only the facts and what cannot have changed are known. */
  private later(frame: Frame, depth: number, facts: Facts): State {
    const st = new State();
    st.facts = facts;
    st.vars = new Map(frame.vars);
    st.depth = depth;
    st.within = frame.scope;
    st.moment = st.outer = st.beyond = st.turn = st.epoch = `later${depth}`;
    st.still = frame.still;
    st.guard = frame.guard;
    st.gave = frame.gave;
    if (frame.renewed.size) st.renewed = { names: frame.renewed, moment: st.turn };
    st.changed = frame.changed;
    return st;
  }
}

const NOTHING: ReadonlySet<string> = new Set();
/** A callback that can run at any time, about which nothing is known to be still the same. */
const UNKNOWN_TIME = { still: NOTHING, renewed: NOTHING, stopped: new Set<number>() };
const placeless = { type: 'NullLiteral' } as t.Node;

/** What is different between two ways, before it is put into words. */
export interface Wrong {
  kind: 'missing' | 'extra' | 'other' | 'arguments' | 'value' | 'seen' | 'end' | 'returns' | 'cleanup' | 'left';
  /** place in the trace, -1 for the end */
  at: number;
  a: Outcome | null;
  b: Outcome | null;
  part?: number;
  cell?: string;
  values?: [Term, Term];
  /** a difference inside a function that was handed over */
  inner?: Difference;
}

type Part = Omit<Wrong, 'at' | 'a' | 'b'>;

/** Who will call a function that is handed over, and so what it is given and whether its result matters. */
type As =
  | 'event'
  | 'callback'
  | 'argument'
  /** it is never called, only looked up (`removeEventListener`) */
  | 'identity';

/** The state every turn starts from: whatever the state is, both sides have the same. */
export function settled(facts = Facts.none): State {
  const st = new State();
  st.facts = facts;
  return st;
}

type Call = Outcome & { kind: 'call' };

/** The object whose member a call runs, whether it is called on it (`o.toggle()`) or was taken out of it first. */
function memberCalled(o: Call): { object: Term; key: Term } | null {
  if (o.self) return { object: o.self, key: o.fn };
  return o.fn.t === 'get' ? { object: o.fn.object, key: o.fn.key } : null;
}

/** The functions of a parent or of a hook that a run calls, in order, by the name they were given under. */
function calledFrom(trace: readonly Outcome[], fromHooks: ReadonlyMap<string, string>): string[] {
  return trace.flatMap((o): string[] => {
    if (o.kind === 'call') {
      const called = memberCalled(o);
      const given = called?.object ?? o.fn;
      const member = called?.key.t === 'const' ? String(called.key.value) : null;
      if (given.t === 'sym' && given.role === 'hook') return [`${fromHooks.get(given.name) ?? given.name}${member === null ? '' : `.${member}`}`];
      if (given.t !== 'sym' || (given.role !== 'prop' && given.role !== 'rest')) return [];
      return [member === null ? given.name : given.role === 'rest' ? member : `${given.name}.${member}`];
    }
    // what runs inside is not in this trace, so all it could call counts
    if (o.kind === 'spawn') return [...touchOf(o.closure.node, o.closure.env.scope).given].filter((n) => n.startsWith('prop:')).map((n) => n.slice(5));
    if (o.kind !== 'loop') return [];
    const round = o.round.flatMap((p) => calledFrom(p.state.trace, fromHooks));
    return [...round, ...round];
  });
}

/** Writes down which names come after which. */
export function inOneGo(names: readonly string[], into: Set<string>): void {
  names.forEach((second, i) => names.slice(0, i).forEach((first) => into.add(`${first} ${second}`)));
}

const closureIn = new WeakMap<Term, boolean>();
function hasClosure(x: Term): boolean {
  if (x.t === 'closure') return true;
  if (x.t === 'const' || x.t === 'sym') return false;
  const known = closureIn.get(x);
  if (known !== undefined) return known;
  const parts = x.t === 'list' ? x.items : x.t === 'op' ? x.args : x.t === 'glue' ? x.parts : x.t === 'choice' ? [x.test, x.yes, x.no] : x.t === 'get' ? [x.object, x.key] : x.t === 'call' ? [x.fn, ...(x.self ? [x.self] : []), ...x.args] : x.t === 'lambda' ? [x.body] : x.entries.flatMap((e) => (e.key ? [e.key, e.value] : [e.value]));
  const has = parts.some(hasClosure);
  closureIn.set(x, has);
  return has;
}

/** The first condition a value asks, from the outside in. */
function firstQuestion(x: Term): Term | null {
  if (x.t === 'choice') return x.test;
  const parts = x.t === 'list' ? x.items : x.t === 'op' ? x.args : x.t === 'glue' ? x.parts : x.t === 'get' ? [x.object, x.key] : x.t === 'call' ? [x.fn, ...(x.self ? [x.self] : []), ...x.args] : x.t === 'record' ? x.entries.flatMap((e) => (e.key ? [e.key, e.value] : [e.value])) : [];
  for (const p of parts) {
    const q = firstQuestion(p);
    if (q) return q;
  }
  return null;
}
