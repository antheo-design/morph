import * as t from '@babel/types';
import type { At, FormComponent, FormNode, FormStep } from '../form/types.js';
import { type Bench, found, says } from './bench.js';
import { type Ended, endedBy } from './cleanup.js';
import type { Answer, Frame, Link } from './compare.js';
import { Facts } from './facts.js';
import { bare, eachViewCode, isUse, walk } from './forms.js';
import { Unfollowed } from './kit.js';
import { touchOf } from './reach.js';
import { different, fromOutside, isListener, newWhen, type Triggers } from './renewed.js';
import type { Code } from './same-code.js';
import { quote } from './say.js';
import { Env, type Scope, sharedLocals } from './scope.js';
import { shapeOf } from './shape.js';
import { differs, type Found, OK, open } from './sheet.js';
import { type Guard, INSIDE, type Path, type Read, type State } from './state.js';
import { everyPart, type Term } from './term.js';

type EffectStep = Extract<FormStep, { kind: 'effect' }>;

/** An effect of either side; plain code that runs while a component is set up counts as one that runs once. */
interface Effect {
  when: EffectStep['when'];
  deps: EffectStep['deps'];
  body: t.BlockStatement;
  given: t.Expression | null;
  at: At;
  scope: Scope;
}

const effectsOf = (scope: Scope): Effect[] =>
  scope.steps.flatMap((s): Effect[] => {
    if (s.kind === 'effect') return [{ when: s.when, deps: s.deps, body: s.body, given: s.given ?? null, at: s.at, scope }];
    if (s.kind === 'run') return [{ when: 'render', deps: 'mount', body: t.blockStatement(s.statements), given: null, at: s.at, scope }];
    return [];
  });

/**
 * Compares the effects of two components: which stands for which, when each runs, what it does and what its cleanup
 * does.
 *
 * An effect starts from the settled state of a render, so its body is run like a handler. What makes it run again is a
 * set of values. Functions it leaves behind (a listener, a timer) run later; when the cleanup takes one away on every
 * way, it cannot outlive a change of a value the effect runs again for, and so still sees that value as it was.
 */
export class EffectCheck {
  constructor(private readonly b: Bench) {}

  check(): void {
    const { link } = this.b;
    const [as, bs] = [effectsOf(link.a.scope), effectsOf(link.b.scope)];
    const pairs = this.match(as, bs);
    as.forEach((a, i) => {
      const j = pairs.get(i);
      if (j === undefined) this.alone(a, `effects/${i}`, true);
      else this.pair(a, bs[j]!, `effects/${i}`);
    });
    const met = new Set(pairs.values());
    bs.forEach((b, j) => {
      if (!met.has(j)) this.alone(b, `effects/output ${j}`, false);
    });
    this.order(as, bs, pairs);
    this.inOneCommit(as);
  }

  /** React runs all cleanups and effects of a commit before it renders again, so what they call is called in one go. */
  private inOneCommit(effects: Effect[]): void {
    const { together } = this.b.comparer;
    const called = effects.map((e) => [...touchOf(e.body, e.scope).given].filter((n) => n.startsWith('prop:')).map((n) => n.slice(5)));
    effects.forEach((e, i) => {
      const cleans = e.body.body.some((s) => t.isReturnStatement(s) && s.argument);
      called.forEach((names, j) => {
        if (i !== j || cleans) for (const first of called[i]!) for (const second of names) together.add(`${first} ${second}`);
      });
    });
  }

  // ---- which effect stands for which ----

  /** Pairs effects by what they do, then by what they run for; ties go to the order they are written in. */
  private match(as: Effect[], bs: Effect[]): Map<number, number> {
    const out = new Map<number, number>();
    if (as.length === 1 && bs.length === 1) return out.set(0, 0);
    const scores = as.flatMap((a, i) => bs.map((b, j) => ({ i, j, score: this.alike(a, b) - Math.abs(i - j) / 100 })));
    const taken = new Set<number>();
    for (const { i, j, score } of scores.sort((p, q) => q.score - p.score)) {
      if (score <= 0.5 || out.has(i) || taken.has(j)) continue;
      out.set(i, j);
      taken.add(j);
    }
    // what is left over is most likely the changed form of what is left over on the other side
    const [left, right] = [as.map((_, i) => i).filter((i) => !out.has(i)), bs.map((_, j) => j).filter((j) => !taken.has(j))];
    if (left.length === right.length) left.forEach((i, n) => out.set(i, right[n]!));
    return out;
  }

  private alike(a: Effect, b: Effect): number {
    const { kit } = this.b;
    const same = (work: () => boolean): boolean => {
      try {
        return kit.quietly(work).value;
      } catch (e) {
        if (e instanceof Unfollowed) return false;
        throw e;
      }
    };
    let score = 0;
    if (same(() => this.does(a, b, this.triggers(a), this.triggers(b)).same)) score += 4;
    if (same(() => different(this.b, this.triggers(a), this.triggers(b)).length === 0)) score += 1;
    const names = (e: Effect) => (n: string): string => e.scope.common(n);
    if (shapeOf(a.body, names(a)) === shapeOf(b.body, names(b))) score += 2;
    const [ta, tb] = [touchOf(a.body, a.scope), touchOf(b.body, b.scope)];
    const all = (x: typeof ta): string[] => [...x.reads, ...x.latest, ...x.writes].map(String);
    const [na, nb] = [new Set(all(ta)), new Set(all(tb))];
    const shared = [...na].filter((n) => nb.has(n)).length;
    return score + (na.size || nb.size ? shared / Math.max(na.size, nb.size) : 0.6);
  }

  // ---- one pair ----

  private pair(a: Effect, b: Effect, id: string): void {
    const { sheet, kit } = this.b;
    const entry = { about: 'effects', react: a.at, output: b.at } as const;
    let own: [Triggers, Triggers] | null = null;
    const triggers = (): [Triggers, Triggers] => (own ??= [this.triggers(a), this.triggers(b)]);
    sheet.check({ ...entry, id: `${id}/moment`, what: 'the effect runs at the same moment of an update' }, () => this.moment(a, b));
    sheet.check({ ...entry, id, what: 'the effect does the same, and so does its cleanup' }, () => {
      const [ta, tb] = triggers();
      return found(this.does(a, b, ta, tb), () => 'the effects do not do the same', a.at, b.at);
    });
    sheet.check({ ...entry, id: `${id}/runs`, what: 'the effect runs again for the same changes' }, () => {
      const [ta, tb] = triggers();
      return this.runs(a, b, ta, tb, kit.watch(() => different(this.b, ta, tb)));
    });
    this.notices(a, b, triggers);
  }

  /** What was given to the component that starts the effect over when it is another one, unless nobody can tell. */
  private notices(a: Effect, b: Effect, triggers: () => [Triggers, Triggers]): void {
    const { notices, owner } = this.b;
    const looked = this.b.kit.quietly(() => {
      try {
        const [ta, tb] = triggers();
        const all = [...new Map([...tb.values, ...ta.values])].flatMap(([key, value]) => fromOutside(this.b, value).map((x) => ({ key, ...x })));
        if (!all.length || this.repeats(a, ta, b, tb)) return [];
        const shows = this.waysOf(a).some((p) => p.state.trace.some((o) => o.kind !== 'set'));
        return all.filter(({ key }) => !(this.renewsListeners(a, key) && this.renewsListeners(b, key))).map(({ role, name, path }) => ({ role, name, path, shows }));
      } catch (e) {
        // the rows above say what could not be followed
        if (e instanceof Unfollowed) return [];
        throw e;
      }
    }).value;
    for (const n of looked) notices.push({ ...n, at: a.at, who: owner.name });
  }

  /** The body from the settled state of a render, as the comparer runs it. */
  private body(e: Effect, { follows = false, guard = null }: { follows?: boolean; guard?: Guard | null } = {}): (st: State) => Path[] {
    const { comparer, kit } = this.b;
    return (st) => {
      if (follows) [st.reads, st.follows] = [[], true];
      st.guard = guard;
      // functions the body leaves behind share its variables
      const root = new Env(e.scope, e.scope.root, sharedLocals(e.body));
      const go = (s: State): Path[] => comparer.runner.block(e.body.body, root, s);
      if (!e.given) return go(st);
      return comparer.runner.evaluate(e.given, root, st).flatMap((o): Path[] => {
        if (o.threw) return [{ state: o.st, end: { how: 'throw', value: o.value, at: o.threw } }];
        return [...kit.cases(o.value, o.st.facts)].flatMap((c) => (c.truth ? go(o.st.given(c.facts)) : [{ state: o.st.given(c.facts), end: { how: 'normal' } }]));
      });
    };
  }

  private does(a: Effect, b: Effect, ta: Triggers, tb: Triggers): Answer {
    const { comparer, link } = this.b;
    const both = new Set([...ta.values.keys()].filter((k) => tb.values.has(k) && !tb.maybe.has(k)));
    const only = new Set([...ta.values.keys()].filter((k) => !both.has(k)));
    const again = b.scope.file.live ? new Set<string>() : new Set([...tb.values.keys()].filter((k) => !both.has(k)));
    const side = (frame: Frame, renewed: ReadonlySet<string>, ended: Ended | 'all'): Frame => ({ ...frame, still: both, renewed, bound: { callbacks: ended === 'all' ? ended : ended.callbacks, still: both, renewed } });
    const guard = (e: Effect, renewed: ReadonlySet<string>, ended: Ended | 'all'): Guard | null => {
      const { name, first } = (ended === 'all' ? null : ended.flag) ?? { name: '', first: true };
      return ended === 'all' || ended.flag ? { within: sharedLocals(e.body), name, first, local: ended === 'all' || null, still: both, renewed } : null;
    };
    const code = (e: Effect): Code => ({ node: e.body, env: e.scope.root, vars: new Map() });
    // what a cleanup finds in a ref to an element is not the same everywhere, and nothing may be known of `given`
    const plain = ![a, b].some((e) => e.given || (looksAtPage(e) && e.body.body.some((s) => t.isReturnStatement(s))));
    const run = (endA: Ended | 'all', endB: Ended | 'all'): Answer => {
      const own: Link = { ...link, a: side(link.a, only, endA), b: side(link.b, again, endB) };
      return comparer.runs(this.body(a, { guard: guard(a, only, endA) }), this.body(b, { guard: guard(b, again, endB) }), own, 'cleanup', Facts.none, plain ? [code(a), code(b)] : undefined);
    };
    const answer = run(endedBy(a.body, a.scope), endedBy(b.body, b.scope));
    if (answer.same || !answer.why.sure || !this.b.kit.quietly(() => run('all', 'all')).value.same) return answer;
    // the difference only shows in code that outlives a change the effect runs again for, and the cleanup may prevent that
    return { same: false, why: { ...answer.why, sure: false, reason: `the checker cannot tell whether the cleanup of this effect always stops what the effect started. If something is left running after a change: ${answer.why.reason}` } };
  }

  // ---- when it runs ----

  private moment(a: Effect, b: Effect): Found {
    const { kit, sheet } = this.b;
    const { react, output } = says(this.b);
    if (a.when === b.when) return OK;
    const early = (e: Effect): boolean => e.when === 'before-update' || e.when === 'render';
    // code that sees nothing of the page cannot tell whether the page was updated yet
    if (early(a) || early(b)) {
      const looks = [a, b].find((e) => looksAtPage(e));
      if (looks) return open(`${early(b) ? output : react} runs this before the page shows the change and ${early(b) ? react : output} after it, and it looks at the page.`);
      for (const name of early(a) === early(b) ? [] : new Set([a, b].flatMap(callsOutside))) sheet.outside.add(`${quote(name)} does not look at the page while it runs: ${early(b) ? output : react} calls it before the page shows the change and ${early(b) ? react : output} after it.`);
      return kit.by('sees-nothing-of-the-page'), OK;
    }
    if (a.when === 'after-paint') return kit.by('effect-may-run-before-paint'), OK;
    return differs(`${react} runs this effect before the page is painted, ${output} after it, so the page shows for a moment without it.`);
  }

  /** What an effect runs again for, by name. */
  private triggers(e: Effect): Triggers {
    const { kit, comparer, items, link } = this.b;
    const out: Triggers = { every: e.deps === 'every', values: new Map(), maybe: new Set() };
    if (typeof e.deps !== 'string') return newWhen(this.b, e.deps, items.start(e.scope));
    if (e.deps !== 'tracked') return out;
    kit.by('tracked-reads-are-dependencies');
    const st = items.start(e.scope).st;
    st.render = false;
    comparer.runner.reset();
    const paths = this.body(e, { follows: true })(st);
    const always = (r: Read): boolean => paths.every((p) => idle(p) || p.state.reads!.some((x) => x.key === r.key && x.sure));
    const maybe = new Set<string>();
    const inside = new Set<Term>();
    for (const p of paths) {
      for (const r of p.state.reads!) {
        if (r.key === INSIDE) {
          inside.add(r.term);
          continue;
        }
        if (r.key.startsWith('element:') && alwaysThere(r.key.slice(8), link.b.scope)) continue;
        out.values.set(r.key, r.term);
        if (!always(r)) maybe.add(r.key);
      }
    }
    return { ...out, maybe, inside: [...inside] };
  }

  private runs(a: Effect, b: Effect, ta: Triggers, tb: Triggers, compared: { value: ReturnType<typeof different> }): Found {
    const { kit, sheet } = this.b;
    const { react, output } = says(this.b);
    if (tb.inside?.length && !ta.inside?.length) {
      return open(`${output} calls ${list([...tb.inside])} while it follows what the effect reads, so the effect also runs again for whatever state is read in there; ${react} runs it for its dependencies only.`);
    }
    if (ta.every === tb.every && !compared.value.length) return OK;
    if (this.repeats(a, ta, b, tb)) return kit.by('repeat-changes-nothing'), OK;
    if (ta.every !== tb.every) {
      return open(`${ta.every ? react : output} runs this effect after every render, ${ta.every ? output : react} only when ${list([...(ta.every ? tb : ta).values.values()])} changes.`);
    }
    if (compared.value.every((d) => this.renewsListeners(a, d.key) && this.renewsListeners(b, d.key))) return kit.by('listener-renewed'), OK;
    const listened = compared.value.filter((d) => d.onlyReact && isListener(d.term, b.scope));
    const [first] = compared.value.filter((d) => !listened.includes(d));
    if (!first) {
      for (const { term } of listened) sheet.outside.add(`Parents keep one ${quote(term)}: ${react} runs the effect again for another function (${a.at.file}:${a.at.line}), and ${output} never does, because which function listens is not seen there.`);
      return kit.by('listener-is-not-seen'), OK;
    }
    const [does, not] = first.onlyReact ? [react, output] : [output, react];
    const reason = `${does} runs this effect again when ${quote(first.term)} changes; ${not} does not.`;
    const acts = this.waysOf(first.onlyReact ? a : b).some((p) => !idle(p));
    return acts && !tb.maybe.has(first.key) ? differs(reason) : open(reason);
  }

  private waysOf(e: Effect): Path[] {
    const { comparer, items, kit } = this.b;
    const st = items.start(e.scope).st;
    st.render = false;
    comparer.runner.reset();
    return kit.quietly(() => this.body(e)(st)).value;
  }

  /**
   * Whether running the effect once more than needed cannot be noticed: it does nothing but store values worked out from
   * state, and a second run right after the first stores the same. Then all that counts is that each side runs it
   * whenever something it reads is new.
   */
  private repeats(a: Effect, ta: Triggers, b: Effect, tb: Triggers): boolean {
    const { kit, comparer, link } = this.b;
    if (!b.scope.file.live) return false;
    const quiet = (p: Path): boolean => !p.state.trace.length && (p.end.how === 'normal' || (p.end.how === 'return' && p.end.value === kit.undefined));
    const ways = this.waysOf(b);
    if (!ways.every(quiet) || !this.waysOf(a).every(quiet)) return false;
    for (const p of ways) {
      const again = p.state.fork();
      for (const q of this.body(b)(again)) {
        if (!quiet(q)) return false;
        for (const [cell, value] of q.state.latest) if (!comparer.values(value, p.state.latest.get(cell) ?? kit.sym('cell', cell), q.state.facts, link).same) return false;
      }
    }
    // each side runs again for everything the stored values and the questions on the way are made of
    const written = new Set(ways.flatMap((p) => [...p.state.latest.keys()]));
    const reads = new Set<Term>();
    for (const p of ways) {
      const note = (x: Term): void => everyPart(x, (y) => void (y.t === 'sym' && ['cell', 'prop', 'context', 'hook', 'rest', 'box', 'element'].includes(y.role) && !written.has(y.name) && reads.add(y)));
      p.state.latest.forEach(note);
      p.state.facts.literals.forEach((l) => note(l.term));
    }
    const follows = (all: Triggers): boolean => all.every || [...reads].every((r) => [...all.values].some(([k, v]) => v === r && !all.maybe.has(k)));
    if (![...reads].every((r) => r.t === 'sym' && r.role !== 'box' && r.role !== 'element')) return false;
    return follows(ta) && follows(tb);
  }

  /** Whether all a run does on account of this value is to take listeners away and add ones that do the same. */
  private renewsListeners(e: Effect, key: string): boolean {
    const { kit } = this.b;
    const name = key.slice(key.indexOf(':') + 1);
    const about = (x: Term): boolean => x.t !== 'closure' && kit.mentions(x, (y) => (y.t === 'sym' && (y.name === name || y.moment !== '' || ['box', 'element'].includes(y.role))) || y.t === 'closure');
    return this.waysOf(e).every((p) => {
      if (idle(p)) return !p.state.facts.literals.some((l) => about(l.term));
      return (
        !p.state.latest.size &&
        !p.state.facts.literals.some((l) => about(l.term)) &&
        p.end.how === 'return' &&
        p.state.trace.every((o) => o.kind === 'call' && o.fn.t === 'const' && o.fn.value === 'addEventListener' && !!o.self && !about(o.self) && o.args.every((x) => !about(x)))
      );
    });
  }

  // ---- what is left over ----

  private alone(e: Effect, id: string, isReact: boolean): void {
    const { react, output } = says(this.b);
    const [does, not] = isReact ? [react, output] : [output, react];
    this.b.sheet.check({ id, about: 'effects', what: 'the effect is on both sides', react: isReact ? e.at : null, output: isReact ? null : e.at }, () => {
      const ways = this.waysOf(e);
      if (ways.every(idle)) return this.b.kit.by('idle-run'), OK;
      const reason = `${does} runs an effect here that ${not} does not have.`;
      // state may be kept in step in another way; a call or a change of the page has to come from somewhere
      return ways.some((p) => p.state.trace.length) ? differs(reason) : open(reason);
    });
  }

  private order(as: Effect[], bs: Effect[], pairs: ReadonlyMap<number, number>): void {
    const turned: [number, number][] = [];
    for (const [i, j] of pairs) for (const [k, l] of pairs) if (i < k && j > l && as[i]!.when === as[k]!.when) turned.push([i, k]);
    if (!turned.length) return;
    this.b.sheet.check({ id: 'effects/order', about: 'effects', what: 'the effects run in the same order', react: as[turned[0]![0]]!.at, output: bs[pairs.get(turned[0]![0])!]!.at }, () => {
      for (const [i, k] of turned) {
        const [x, y] = [touchOf(as[i]!.body, as[i]!.scope), touchOf(as[k]!.body, as[k]!.scope)];
        const meets = [...x.writes].some((w) => y.writes.has(w) || y.reads.has(w) || y.latest.has(w)) || [...y.writes].some((w) => x.reads.has(w) || x.latest.has(w));
        const both = [i, k].every((n) => this.waysOf(as[n]!).some((p) => p.state.trace.length));
        if (meets || both) return open('two effects run in the other order on the two sides, and one can see what the other one did.');
      }
      return this.b.kit.by('order-of-strangers'), OK;
    });
  }
}

const list = (terms: Term[]): string => (terms.length ? terms.map((x) => quote(x)).join(' or ') : 'nothing');

/** A way through an effect that did nothing and left nothing behind. */
function idle(p: Path): boolean {
  return !p.state.trace.length && !p.state.latest.size && (p.end.how === 'normal' || (p.end.how === 'return' && p.end.value.t === 'const'));
}

/** Whether code reads something of the page: an element, the document, a size. */
function looksAtPage(e: Effect): boolean {
  const { view } = e.scope.of as Partial<FormComponent>;
  // a ref function of the view may keep elements in a list of its own
  const keeps = (name: string): boolean => {
    let found = false;
    if (view) eachViewCode([view], (code, use) => void (use.kind === 'ref' && walk(code, (n) => void (found ||= t.isIdentifier(n, { name })))));
    return found;
  };
  let looks = false;
  const seen = new Set<string>();
  const visit = (root: t.Node): void =>
    walk(root, (n, parent) => {
      if (!t.isIdentifier(n) || !isUse(n, parent)) return !looks;
      const isRef = t.isMemberExpression(parent) && parent.object === n && t.isIdentifier(parent.property, { name: 'current' });
      if (seen.has(n.name) && !isRef) return !looks;
      seen.add(n.name);
      const named = e.scope.lookup(n.name);
      // a ref that was handed in may hold an element
      if (isRef && (named.kind === 'box' ? keeps(n.name) : named.kind !== 'cell')) looks = true;
      if (named.kind === 'element' || (named.kind === 'global' && /^(document|window|getComputedStyle|innerWidth|innerHeight|scrollX|scrollY)$/.test(n.name))) looks = true;
      if (named.kind === 'function') visit(named.node);
      if (named.kind === 'derived' || named.kind === 'taken') visit(named.step.value);
      return !looks;
    });
  visit(e.body);
  return looks;
}

/** The functions from outside an effect calls, by name: what they do is not in sight. */
function callsOutside(e: Effect): string[] {
  const out: string[] = [];
  walk(e.body, (n) => {
    if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n)) return;
    let from = bare(n.callee);
    while (t.isMemberExpression(from) || t.isOptionalMemberExpression(from)) from = bare(from.object);
    if (t.isIdentifier(from) && ['prop', 'import', 'hook', 'context', 'rest'].includes(e.scope.lookup(from.name).kind)) out.push(from.name);
  });
  return out;
}

/** Whether the element of a ref is on the page for as long as the component is, so its ref is set once. */
function alwaysThere(name: string, scope: Scope): boolean {
  const holds = (nodes: readonly FormNode[]): boolean =>
    nodes.some((n) => {
      if (n.kind === 'element') return (t.isIdentifier(bare(n.ref ?? t.nullLiteral())) && scope.common((bare(n.ref!) as t.Identifier).name) === name) || holds(n.children);
      return n.kind === 'group' && holds(n.children);
    });
  return 'view' in scope.of && holds([scope.of.view]);
}
