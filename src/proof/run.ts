import * as t from '@babel/types';
import { asLatest, asMarkup, asWrite } from '../form/names.js';
import { onlyGives } from './gives.js';
import { bare, isLatestCall, isWriteCall, walk, writtenBy } from './forms.js';
import { onlyWorksOut } from './helpers.js';
import { asNewest } from './newest-refs.js';
import { type Kit, LIMITS, Undecided, Unfollowed } from './kit.js';
import { isMade, neverNil } from './kinds.js';
import { changedIn, CHANGES_FIRST } from './changed.js';
import { isCall } from './given.js';
import { mayBeHeld, mayChangeHeld } from './held.js';
import { rootOf } from './local-values.js';
import { firedBy, reachOf, type Touch, touchOf } from './reach.js';
import { code, quote } from './say.js';
import type { Closure } from './closure.js';
import { Env, type Named, newVar, type Scope, sharedLocals, type Var } from './scope.js';
import { type End, INSIDE, type Outcome, type Path, type Seen, State } from './state.js';
import { CANCELS, CHANGING_METHODS, GIVES_NOTHING, MOVING_GLOBALS, NEW_EACH_TIME, OBSERVERS, PAGE_OBJECTS, QUIET_FUNCTIONS, QUIET_METHODS, READING_METHODS, SCHEDULERS, SCHEDULING_METHODS, SHARED_WORDS } from './standard.js';
import { everyPart, type Term } from './term.js';
import { type Caller, Evaluator, FIXED, isData, isFresh, isFunctionNode, keptWithin, type Need, words } from './value.js';
import { holdsPageObject } from './receivers.js';

/** What evaluating an expression gave on one path. `threw`: `value` is the error, and nothing after it runs. */
interface Out {
  st: State;
  value: Term;
  threw?: t.Node;
}

const NORMAL: End = { how: 'normal' };

/** What the clock, chance and the like give: a new value each time, with no other effect. */

/**
 * Runs code without values: every unknown stays a symbol, and where the code asks something the symbols do not answer,
 * the run goes both ways. The result is every way through the code (`Path`), each with what must hold for it, what it did
 * in order, and what it leaves in the state.
 *
 * The same runner works for both sides; the file a piece of code belongs to says how it reads state. In React a plain
 * read gives the value of the render the code was made in, so it never sees a write of the same turn. In Vue, Svelte and
 * Angular it gives the value at that moment. Nothing here compares anything: when the two disagree, the two runs differ.
 *
 * Code the runner cannot follow exactly throws `Unfollowed`. It never skips something and goes on.
 */
export class Runner implements Caller {
  readonly values: Evaluator;
  private steps = 0;
  private readonly calls: t.Node[] = [];

  constructor(readonly kit: Kit) {
    this.values = new Evaluator(kit, this);
  }

  /** Each comparison gets its own budget. */
  reset(): void {
    this.steps = 0;
    this.calls.length = 0;
  }

  /** calls whose result nobody uses */
  private readonly unused = new WeakSet<t.Node>();
  /** nobody looks at what the code gives, and nothing runs after it in the same turn */
  private isLast = false;
  /** the calls that code ends with */
  private ending: ReadonlySet<t.Node> = new Set();

  /**
   * Runs code that is the last thing of its turn and whose result nobody looks at. When it ends by starting an async
   * function (`() => save(a)`), nothing is left to run beside that one, so the function is followed like code in place.
   */
  asLast<T>(go: () => T): T {
    this.isLast = true;
    try {
      return go();
    } finally {
      this.isLast = false;
      this.ending = new Set();
    }
  }

  private markUnused(raw: t.Node): void {
    const node = bare(raw);
    this.unused.add(node);
    if (t.isConditionalExpression(node)) [node.consequent, node.alternate].forEach((n) => this.markUnused(n));
    if (t.isLogicalExpression(node)) this.markUnused(node.right);
    if (t.isSequenceExpression(node)) node.expressions.forEach((n) => this.markUnused(n));
  }

  private step(): void {
    if (++this.steps > LIMITS.steps) throw new Unfollowed('it takes more steps than the checker follows');
  }

  private bounded<T extends unknown[]>(paths: T): T {
    if (paths.length > LIMITS.paths) throw new Unfollowed(`it has more than ${LIMITS.paths} ways through`);
    return paths;
  }

  // ---- calling ----

  /** Every way through a function called with these arguments. */
  call(closure: Closure, args: Term[], st: State): Path[] {
    const fn = closure.node;
    if (fn.generator) throw new Unfollowed('it is a generator function');
    if (this.calls.includes(fn)) throw new Unfollowed('it is a function that calls itself');
    if (this.calls.length >= LIMITS.calls) throw new Unfollowed('its functions call each other too deeply');
    this.calls.push(fn);
    if (this.isLast && this.calls.length === 1) this.ending = new Set(lastCalls(fn.body));
    const around = st.kept;
    st.kept = closure.name ? keptWithin(`function:${closure.name}`, closure.kept, around) : closure.kept;
    try {
      const env = new Env(closure.env.scope, closure.env, sharedLocals(fn));
      // what the closure captured; what the state knows by now (a constant declared after the function) goes first
      for (const [id, value] of closure.vars) if (!st.vars.has(id)) st.vars.set(id, value);
      let starts: Out[] = [{ st, value: this.kit.undefined }];
      fn.params.forEach((param, i) => {
        starts = this.then(starts, (at) => {
          if (t.isRestElement(param)) return this.bind(param.argument, this.kit.list(args.slice(i)), env, at);
          return this.bind(param, args[i] ?? this.kit.undefined, env, at);
        });
      });
      return this.bounded(
        starts.flatMap((s): Path[] => {
          if (s.threw) return [{ state: s.st, end: { how: 'throw', value: s.value, at: s.threw } }];
          if (t.isBlockStatement(fn.body)) return this.block(fn.body.body, env, s.st).map((p) => (p.end.how === 'normal' ? { state: p.state, end: { how: 'return', value: this.kit.undefined, at: null } } : p));
          return this.evaluate(fn.body, env, s.st).map((o): Path => ({ state: o.st, end: { how: o.threw ? 'throw' : 'return', value: o.value, at: o.threw ?? fn.body } }));
        }),
      ).map((p) => {
        p.state.kept = around;
        return p;
      });
    } finally {
      this.calls.pop();
    }
  }

  callForValue(closure: Closure, args: Term[], state: State): Term | null {
    if (closure.node.async) return null;
    const st = state.fork();
    st.trace = [];
    const before = new Map(st.latest);
    const base = st.facts.literals.length;
    const known = state.reads?.length ?? 0;
    const paths = this.call(closure, args, st);
    this.gather(state, paths, known);
    for (const p of paths) {
      if (p.state.trace.length) return null;
      // its own locals may change; anything that was there before may not
      for (const [k, v] of p.state.latest) if (before.get(k) !== v && (before.has(k) || !isLocalKey(k))) return null;
    }
    return this.merge(paths, base);
  }

  /** Takes over what the ways through a piece of code read beyond the first `known` reads. */
  private gather(st: State, paths: readonly Path[], known: number, always = true): void {
    if (!st.reads) return;
    const each = paths.map((p) => p.state.reads?.slice(known) ?? []);
    for (const list of each) {
      for (const r of list) st.reads.push({ ...r, sure: always && r.sure && each.every((o) => o.some((x) => x.key === r.key && x.sure)) });
    }
  }

  /** The values of all paths as one: the questions the run asked become choices, in the order it asked them. */
  merge(paths: Path[], asked: number): Term {
    const [first] = paths;
    if (!first) throw new Unfollowed('no way through it is possible');
    if (paths.length === 1) return first.end.how === 'return' ? first.end.value : this.kit.throws;
    const { term } = first.state.facts.literals[asked]!;
    const side = (truth: boolean): Path[] => paths.filter((p) => p.state.facts.literals[asked]?.term === term && p.state.facts.literals[asked]!.truth === truth);
    const yes = side(true);
    const no = side(false);
    if (yes.length + no.length !== paths.length || !yes.length || !no.length) throw new Unfollowed('its ways through do not come from one question each');
    return this.kit.choice(term, this.merge(yes, asked + 1), this.merge(no, asked + 1));
  }

  // ---- names and patterns ----

  private declare(id: t.Identifier, value: Term, env: Env, st: State, owned = false): void {
    const { name } = id;
    value = this.asObject(id, value, env.scope, st);
    if (value.t === 'sym') owned = false;
    let v = env.vars.get(name);
    if (!v) {
      const shared = env.locals.shared.has(name) ? `${st.depth}.${st.names.count++}` : null;
      env.vars.set(name, (v = newVar(name, shared)));
      if (st.guard?.local === null && st.guard.within === env.locals && st.guard.name === name) st.guard = { ...st.guard, local: shared };
    }
    this.store(v, value, st);
    if (owned && !v.shared) st.owned.add(v.id);
    else st.owned.delete(v.id);
  }

  /** A list or object made here that is changed through another name later is kept as one object, not as what it was made with. */
  private asObject(name: t.Identifier, value: Term, scope: Scope, st: State): Term {
    if (!isMade(value) || !changedIn(scope).isShared(name)) return value;
    this.kit.by('a-changed-object-is-one-object');
    this.push({ kind: 'make', value, at: name }, st, false);
    return this.kit.sym('made', `${st.depth}.${st.trace.length - 1}`);
  }

  private store(v: Var, value: Term, st: State): void {
    if (v.shared) st.latest.set(v.shared, value);
    else st.vars.set(v.id, value);
  }

  /** Gives the names of a pattern their values, and fails where the pattern takes something out of nothing. */
  private bind(pattern: t.Node, value: Term, env: Env, st: State, owned = false): Out[] {
    if (t.isIdentifier(bare(pattern))) {
      this.declare(bare(pattern) as t.Identifier, value, env, st, owned);
      return [{ st, value }];
    }
    const needs: Need[] = [];
    const names = t.getBindingIdentifiers(pattern);
    // a default may use a name taken before it, so each is declared as it is found
    this.values.eachTaken(pattern, value, env, st, needs, (n, v) => this.declare(names[n]!, v, env, st));
    return this.meet(needs, value, st);
  }

  /** Goes on where everything the code needs is there, and throws where something is missing. */
  private meet(needs: Need[], value: Term, st: State): Out[] {
    const out: Out[] = [];
    let ahead = [st];
    for (const need of needs) {
      const missing = this.kit.choice(need.guard, this.kit.nil(need.object), this.kit.false);
      const next: State[] = [];
      for (const s of ahead) {
        for (const c of this.kit.cases(missing, s.facts)) {
          const to = s.given(c.facts);
          if (c.truth) out.push({ st: to, value: this.kit.sym('error', 'missing'), threw: need.at });
          else next.push(to);
        }
      }
      ahead = next;
    }
    return [...out, ...ahead.map((s) => ({ st: s, value }))];
  }

  private then(outs: Out[], go: (st: State, value: Term) => Out[]): Out[] {
    return this.bounded(outs.flatMap((o) => (o.threw ? [o] : go(o.st, o.value))));
  }

  // ---- expressions ----

  /** Every way an expression can go. */
  evaluate(raw: t.Node, env: Env, st: State): Out[] {
    this.step();
    const node = bare(raw);
    if (st.render && onlyGives(node)) return [{ st, value: this.values.value(node, env, st) }];
    if (!isFunctionNode(node) && this.values.pure(node, env, st)) {
      const needs: Need[] = [];
      const value = this.values.value(node, env, st, needs);
      return this.meet(needs, value, st);
    }
    const kit = this.kit;
    switch (node.type) {
      case 'ArrowFunctionExpression':
      case 'FunctionExpression': {
        // a list the function can see from now on belongs to more than this code
        walk(node, (n) => {
          const local = t.isIdentifier(n) ? env.find(n.name) : null;
          if (local) st.owned.delete(local.id);
        });
        return [{ st, value: this.values.closure(node, env, st) }];
      }
      case 'ConditionalExpression':
        return this.ask(node.test, env, st, (truth, s) => this.evaluate(truth ? node.consequent : node.alternate, env, s));
      case 'LogicalExpression':
        return this.then(this.evaluate(node.left, env, st), (s, left) => {
          const test = node.operator === '??' ? kit.nil(left) : left;
          return this.split(test, s, (truth, to) => (truth === (node.operator !== '||') ? this.evaluate(node.right, env, to) : [{ st: to, value: left }]));
        });
      case 'UnaryExpression': {
        if (node.operator === 'delete') return this.remove(node, env, st);
        if (node.operator === '!') return this.then(this.evaluate(node.argument, env, st), (s, x) => [{ st: s, value: kit.not(x) }]);
        const op = node.operator === '-' ? 'neg' : node.operator === '+' ? 'plus' : node.operator;
        return this.then(this.evaluate(node.argument, env, st), (s, x) => [{ st: s, value: kit.op(op, [x]) }]);
      }
      case 'BinaryExpression':
        return this.then(this.evaluate(node.left, env, st), (s, a) => this.then(this.evaluate(node.right, env, s), (s2, b) => [{ st: s2, value: kit.op(node.operator, [a, b]) }]));
      case 'SequenceExpression': {
        let outs: Out[] = [{ st, value: kit.undefined }];
        for (const e of node.expressions) outs = this.then(outs, (s) => this.evaluate(e, env, s));
        return outs;
      }
      case 'TemplateLiteral':
        return this.each(node.expressions, env, st, (s, parts) => {
          const glued = node.quasis.flatMap((q, i) => [kit.const(q.value.cooked ?? q.value.raw), ...(parts[i] ? [parts[i]!] : [])]);
          kit.by('text-is-glued');
          return [{ st: s, value: kit.glue(glued) }];
        });
      case 'ArrayExpression':
        return this.each(
          node.elements.map((e) => e ?? t.identifier('undefined')),
          env,
          st,
          (s, items) => [{ st: s, value: kit.list(items) }],
        );
      case 'ObjectExpression':
        return this.object(node, env, st);
      case 'AssignmentExpression':
        return this.assign(node, env, st);
      case 'UpdateExpression': {
        const by = node.operator === '++' ? '+' : '-';
        return this.then(this.evaluate(node.argument, env, st), (s, before) => {
          const number = kit.op('plus', [before]);
          const after = kit.op(by, [neverNil(before) && before.t !== 'sym' ? before : number, kit.const(1)]);
          return this.then(this.write(node.argument, after, env, s, node), (s2) => [{ st: s2, value: node.prefix ? after : number }]);
        });
      }
      case 'AwaitExpression':
        return this.wait(node, env, st);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.chain(node, env, st).map((o) => (o.skipped ? { st: o.st, value: kit.undefined } : o));
      case 'NewExpression':
        return this.build(node, env, st);
      case 'TaggedTemplateExpression':
        throw new Unfollowed('it uses a tagged template');
      default:
        throw new Unfollowed(`${words(node)} is more than the checker follows`);
    }
  }

  /** Evaluates expressions left to right; a spread becomes a spread term. */
  private each(nodes: readonly t.Node[], env: Env, st: State, done: (st: State, values: Term[]) => Out[]): Out[] {
    const next = (i: number, s: State, got: Term[]): Out[] => {
      const node = nodes[i];
      if (!node) return done(s, got);
      if (t.isArgumentPlaceholder(node)) throw new Unfollowed('a call has a placeholder argument');
      const inner = t.isSpreadElement(node) ? node.argument : node;
      return this.then(this.evaluate(inner, env, s), (s2, v) => {
        if (!t.isSpreadElement(node)) return next(i + 1, s2, [...got, v]);
        return this.then(this.meet(neverNil(v) ? [] : [{ guard: this.kit.true, object: v, at: node }], v, s2), (s3) => next(i + 1, s3, [...got, this.kit.spread(v)]));
      });
    };
    return next(0, st, []);
  }

  private object(node: t.ObjectExpression, env: Env, st: State): Out[] {
    const kit = this.kit;
    const parts: { key: t.Node | Term; value: t.Node }[] = node.properties.map((p) => {
      if (t.isSpreadElement(p)) return { key: kit.undefined, value: p.argument };
      const key = !p.computed && t.isIdentifier(p.key) ? kit.const(p.key.name) : p.key;
      if (t.isObjectMethod(p)) {
        if (p.kind !== 'method') throw new Unfollowed('an object has a getter or setter');
        return { key, value: t.functionExpression(null, p.params as t.Identifier[], p.body, p.generator, p.async) };
      }
      return { key, value: p.value };
    });
    const next = (i: number, s: State, got: { key: Term | null; value: Term }[]): Out[] => {
      const part = parts[i];
      if (!part) return [{ st: s, value: kit.record(got) }];
      const withKey = (s2: State, key: Term | null): Out[] => this.then(this.evaluate(part.value, env, s2), (s3, value) => next(i + 1, s3, [...got, { key, value }]));
      if (part.key === kit.undefined) return withKey(s, null);
      if ('id' in part.key && 't' in part.key) return withKey(s, part.key as Term);
      return this.then(this.evaluate(part.key as t.Node, env, s), withKey);
    };
    return next(0, st, []);
  }

  /** Goes both ways on a question, unless the path already knows the answer. */
  private split(test: Term, st: State, go: (truth: boolean, st: State) => Out[]): Out[] {
    const cases = [...this.kit.cases(test, st.facts)];
    return this.bounded(cases.flatMap((c) => go(c.truth, st.given(c.facts))));
  }

  /** Goes on for a call that worked and for one that threw; what goes well comes first, also in what is said of it. */
  private fails(call: string, st: State, go: (threw: boolean, st: State) => Out[]): Out[] {
    const cases = [...this.kit.cases(this.kit.sym('fails', call), st.facts)].sort((a, b) => Number(a.truth) - Number(b.truth));
    return this.bounded(cases.flatMap((c) => go(c.truth, st.given(c.facts))));
  }

  private ask(test: t.Node, env: Env, st: State, go: (truth: boolean, st: State) => Out[]): Out[] {
    return this.then(this.evaluate(test, env, st), (s, x) => this.split(x, s, go));
  }

  // ---- writing ----

  private assign(node: t.AssignmentExpression, env: Env, st: State): Out[] {
    const kit = this.kit;
    const op = node.operator;
    if (op === '=') {
      const target = bare(node.left);
      if (t.isObjectPattern(target) || t.isArrayPattern(target)) {
        return this.then(this.evaluate(node.right, env, st), (s, value) => {
          const needs: Need[] = [];
          const found: [string, Term][] = [];
          this.values.eachTaken(target, value, env, s, needs, (n, v) => found.push([n, v]));
          return this.then(this.meet(needs, value, s), (s2) => {
            for (const [n, v] of found) this.writeName(t.getBindingIdentifiers(target)[n]!, v, env, s2);
            return [{ st: s2, value }];
          });
        });
      }
      return this.then(this.evaluate(node.right, env, st), (s, value) => this.then(this.write(target, value, env, s, node), (s2) => [{ st: s2, value }]));
    }
    return this.then(this.evaluate(node.left, env, st), (s, before) => {
      if (op === '&&=' || op === '||=' || op === '??=') {
        const test = op === '??=' ? kit.nil(before) : before;
        return this.split(test, s, (truth, to) => {
          if (truth !== (op !== '||=')) return [{ st: to, value: before }];
          return this.then(this.evaluate(node.right, env, to), (s2, value) => this.then(this.write(node.left, value, env, s2, node), (s3) => [{ st: s3, value }]));
        });
      }
      return this.then(this.evaluate(node.right, env, s), (s2, by) => {
        const value = kit.op(op.slice(0, -1), [before, by]);
        return this.then(this.write(node.left, value, env, s2, node), (s3) => [{ st: s3, value }]);
      });
    });
  }

  private writeName(id: t.Identifier, value: Term, env: Env, st: State): void {
    const v = env.find(id.name);
    if (!v) throw new Unfollowed(`\`${id.name}\` is written from outside the functions the checker sees`);
    st.owned.delete(v.id);
    this.store(v, this.asObject(id, value, env.scope, st), st);
  }

  /** Writes to a name, a ref, or a member of an object. */
  private write(raw: t.Node, value: Term, env: Env, st: State, at: t.Node): Out[] {
    const kit = this.kit;
    const target = bare(raw);
    if (t.isIdentifier(target)) {
      this.writeName(target, value, env, st);
      return [{ st, value }];
    }
    if (!t.isMemberExpression(target)) throw new Unfollowed(`${words(target)} is written to`);
    const box = this.values.boxOf(target, env);
    if (box) {
      st.latest.set(box.name, this.asObject(bare(target.object) as t.Identifier, value, env.scope, st));
      st.wrote.set(box.name, at);
      return [{ st, value }];
    }
    // a member of a local object nobody else has: the local now holds an object with that member
    this.notHeld(target, env);
    const base = bare(target.object);
    const local = t.isIdentifier(base) ? env.find(base.name) : null;
    if (local && st.owned.has(local.id)) {
      const key = !target.computed && t.isIdentifier(target.property) ? kit.const(target.property.name) : this.values.value(target.property, env, st);
      const object = st.vars.get(local.id)!;
      if (object.t !== 'list') {
        kit.by('own-copy-changed-in-place');
        st.vars.set(local.id, kit.record([{ key: null, value: object }, { key, value }]));
        return [{ st, value }];
      }
      throw new Unfollowed('an item of a local list is written in place');
    }
    return this.then(this.memberParts(target, env, st), (s, pair) => {
      const [object, key] = (pair as Term & { t: 'list' }).items as [Term, Term];
      const ref = this.values.refBehind(object, key);
      if (ref) {
        if (isMade(value)) throw new Unfollowed(`${words(target)} is another name of a ref, and a list or object is put there`);
        s.latest.set(ref.name, value);
        s.wrote.set(ref.name, at);
        return [{ st: s, value }];
      }
      this.changes(object, s, () => mayBeHeld(target.object, env.scope, kit.taken));
      this.push({ kind: 'set', object, key, value, at }, s, true);
      return [{ st: s, value }];
    });
  }

  private remove(node: t.UnaryExpression, env: Env, st: State): Out[] {
    const target = bare(node.argument);
    if (!t.isMemberExpression(target)) throw new Unfollowed('`delete` is used on something other than a member');
    this.notHeld(target, env);
    const base = bare(target.object);
    const local = t.isIdentifier(base) ? env.find(base.name) : null;
    return this.then(this.memberParts(target, env, st), (s, pair) => {
      const [object, key] = (pair as Term & { t: 'list' }).items as [Term, Term];
      if (local && s.owned.has(local.id)) {
        this.kit.by('own-copy-changed-in-place');
        s.vars.set(local.id, this.kit.without(object, [key]));
      } else {
        this.changes(object, s, () => mayBeHeld(target.object, env.scope, this.kit.taken));
        this.push({ kind: 'set', object, key, value: null, at: node }, s, true);
      }
      return [{ st: s, value: this.kit.true }];
    });
  }

  /** The object and key of a member that is written, as a list of two; throws where the object is missing. */
  private memberParts(target: t.MemberExpression, env: Env, st: State): Out[] {
    const kit = this.kit;
    const object = t.isIdentifier(bare(target.object)) ? this.readKeeping(target.object, env, st) : this.evaluate(target.object, env, st);
    return this.then(object, (s, o) =>
      this.then(!target.computed && t.isIdentifier(target.property) ? [{ st: s, value: kit.const(target.property.name) }] : this.evaluate(target.property, env, s), (s2, key) =>
        this.meet(neverNil(o) ? [] : [{ guard: kit.true, object: o, at: target }], kit.list([o, key]), s2),
      ),
    );
  }

  /** Reads a name without handing its list on. */
  private readKeeping(node: t.Node, env: Env, st: State): Out[] {
    const id = bare(node) as t.Identifier;
    return [{ st, value: this.values.name(id.name, env, st, id) }];
  }

  /** Fails for a change inside a value the component names: its state, a prop, or what it worked out from them. */
  private notHeld(member: t.MemberExpression, env: Env): void {
    const start = rootOf(member);
    if (!t.isIdentifier(start) || env.find(start.name)) return;
    const { kind, name } = env.scope.lookup(start.name);
    if (kind === 'cell' || kind === 'prop' || kind === 'rest' || kind === 'derived' || kind === 'taken') throw changedInPlace(name);
  }

  /** An object is changed in place: from here on a member of data is only what it was when read. `mayBeHeld` says whether the component may hold it. */
  private changes(object: Term, st: State, mayBeHeld: () => boolean): void {
    if (isPageObject(object, st)) return;
    if (mayBeHeld()) throw changedInPlace(object);
    if (isPartOfMade(object)) throw new Unfollowed(`${quote(object)} is changed in place after other code was given it`);
    if (isData(object)) st.changed = true;
  }

  private push(outcome: Outcome, st: State, touchesPage: boolean): Term {
    st.trace.push(outcome);
    const at = `${st.depth}.${st.trace.length - 1}`;
    if (touchesPage) st.epoch = at;
    const giver = outcome.kind !== 'call' ? null : outcome.self ? (isPageObject(outcome.self, st) ? 'page' : isOfPage(outcome.self, st) ? 'language' : null) : isBrowserFunction(outcome.fn) ? 'language' : null;
    if (giver) st.gave = new Map([...st.gave, [at, giver]]);
    return this.kit.sym('result', at);
  }


  // ---- member chains and calls ----

  private chain(raw: t.Node, env: Env, st: State, awaited = false): (Out & { self?: Term | null; skipped?: true })[] {
    this.step();
    type Link = Out & { self?: Term | null; skipped?: true };
    const kit = this.kit;
    if (t.isParenthesizedExpression(raw)) return this.evaluate(raw, env, st);
    const node = bare(raw);
    const isCall = t.isCallExpression(node) || t.isOptionalCallExpression(node);
    const isMember = t.isMemberExpression(node) || t.isOptionalMemberExpression(node);
    if (!isCall && !isMember) return t.isIdentifier(node) && env.find(node.name) ? this.readKeeping(node, env, st) : this.evaluate(node, env, st);
    if (isCall && isLatestCall(node)) return [{ st, value: this.values.latest(env.scope.common(asLatest(node)!), st) }];
    if (isCall && asNewest(node)) return [{ st, value: this.values.value(node, env, st) }];
    if (isCall && isWriteCall(node)) return this.writeCell(node, env, st);
    if (asMarkup(node)) throw new Unfollowed('markup is held as a value');
    if (isMember) {
      const box = this.values.boxOf(node, env);
      if (box) return [{ st, value: this.values.held(box.kind, box.name, st) }];
      const whole = this.values.globalName(node, env);
      // a method of `document` still needs to know what it is called on
      if (whole && (FIXED(whole) || MOVING_GLOBALS.has(whole)) && this.values.pure(node, env, st)) return this.evaluate(node, env, st);
    }
    if (isCall) {
      const local = this.localChange(node, env, st);
      if (local) return local;
      const whole = this.values.globalName(node.callee, env);
      if (whole && (!whole.includes('.') || QUIET_FUNCTIONS.has(whole) || NEW_EACH_TIME.has(whole))) return this.each(node.arguments, env, st, (s, args) => this.unknown(kit.sym('global', whole), null, args, s, node, env.scope));
      const named = t.isIdentifier(bare(node.callee)) && !env.find((bare(node.callee) as t.Identifier).name) ? env.scope.lookup((bare(node.callee) as t.Identifier).name) : null;
      if (named?.kind === 'dispatch') return this.dispatch(named, node, env, st);
    }
    const base = this.chain(isCall ? (node.callee as t.Node) : node.object, env, st);
    return this.bounded(
      base.flatMap((b): Link[] => {
        if (b.threw || b.skipped) return [b];
        const go = (s: State): Link[] => {
          if (!isMember) return this.each(node.arguments, env, s, (s2, args) => this.callValue(b.value, b.self ?? null, args, s2, node, env.scope, awaited || this.ending.has(node)));
          const withKey = (s2: State, key: Term): Out[] => this.meet(kit.isThere(b.value) ? [] : [{ guard: kit.true, object: b.value, at: node }], this.values.member(b.value, key, s2), s2);
          const outs = node.computed ? this.then(this.evaluate(node.property, env, s), withKey) : withKey(s, kit.const((node.property as t.Identifier).name));
          return outs.map((o): Link => ({ ...o, self: b.value }));
        };
        if (!node.optional) return go(b.st);
        return [...kit.cases(kit.nil(b.value), b.st.facts)].flatMap((c): Link[] => {
          const s = b.st.given(c.facts);
          return c.truth ? [{ st: s, value: kit.undefined, skipped: true }] : go(s);
        });
      }),
    );
  }

  private writeCell(node: t.CallExpression, env: Env, st: State): Out[] {
    const write = asWrite(node);
    if (!write) throw new Unfollowed('a write of state is not of the form the checker reads');
    const named = env.scope.lookup(write.cell);
    if (named.kind !== 'cell') throw new Unfollowed(`\`${write.cell}\` is written like state, and it is not state`);
    return this.then(this.evaluate(write.value, env, st), (s, value) => {
      if (s.wrote.has(named.name)) this.kit.by('last-write-counts');
      if (env.scope.file.live) this.kit.stored.set(named.name, (this.kit.stored.get(named.name) ?? new Set()).add(value));
      s.latest.set(named.name, value);
      s.wrote.set(named.name, node);
      return [{ st: s, value: this.kit.undefined }];
    });
  }

  /** `dispatch(action)`: the state becomes what the reducer makes of the newest state and the action. */
  private dispatch(named: Extract<Named, { kind: 'dispatch' }>, node: t.CallExpression | t.OptionalCallExpression, env: Env, st: State): Out[] {
    const kit = this.kit;
    kit.by('dispatch-runs-the-reducer');
    return this.each(node.arguments, env, st, (s, args) => {
      const reduce = this.values.value(named.step.reduce, env.scope.root, s);
      const now = this.values.latest(named.name, s);
      const quiet = s.fork();
      quiet.render = true;
      const next =
        reduce.t === 'closure' ? this.callForValue(reduce.closure, [now, ...args], quiet) : reduce.t === 'lambda' ? kit.apply(reduce, [now, ...args]) : kit.call(reduce, null, [now, ...args]);
      if (!next) throw new Unfollowed('the reducer does more than give the next state');
      s.latest.set(named.name, next);
      s.wrote.set(named.name, node);
      return [{ st: s, value: kit.undefined }];
    });
  }

  /** `next.push(x)` on a list this code made and nobody else has: the local holds a new list. */
  private localChange(node: t.CallExpression | t.OptionalCallExpression, env: Env, st: State): Out[] | null {
    const kit = this.kit;
    const callee = bare(node.callee);
    if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property) || !CHANGING_METHODS.has(callee.property.name)) return null;
    const method = callee.property.name;
    this.notHeld(callee, env);
    const base = bare(callee.object);
    const local = t.isIdentifier(base) ? env.find(base.name) : null;
    if (!local || !st.owned.has(local.id)) {
      if (local && this.wasFresh(local, st)) throw new Unfollowed('a list is changed in place after it was handed on');
      return null;
    }
    // `sort` asks its function at once, so one that only gives a value is that value
    const [asks] = node.arguments;
    const order = method === 'sort' && asks && isFunctionNode(bare(asks)) ? this.values.function(bare(asks) as t.ArrowFunctionExpression, env, st) : null;
    return this.each(order?.t === 'lambda' ? [] : node.arguments, env, st, (s, given) => {
      const args = order?.t === 'lambda' ? [order] : given;
      kit.by('own-copy-changed-in-place');
      const before = s.vars.get(local.id)!;
      const spread = before.t === 'list' ? before.items : [kit.spread(before)];
      const self = kit.const(`${method}!`);
      const after = method === 'push' ? kit.list([...spread, ...args]) : method === 'unshift' ? kit.list([...args, ...spread]) : kit.call(self, before, args);
      s.vars.set(local.id, after);
      if (method === 'push' || method === 'unshift') return [{ st: s, value: kit.get(after, kit.const('length')) }];
      if (!['add', 'set', 'sort', 'reverse', 'fill', 'copyWithin'].includes(method)) return [{ st: s, value: kit.call(kit.const(`${method}=`), before, args) }];
      // these give the list itself back, which hands it on when somebody uses that
      if (!this.unused.has(node)) s.owned.delete(local.id);
      return [{ st: s, value: after }];
    });
  }

  private wasFresh(local: Var, st: State): boolean {
    const v = st.vars.get(local.id);
    return !!v && (v.t === 'list' || v.t === 'record' || (v.t === 'call' && (v.self !== null || (v.fn.t === 'sym' && v.fn.name.startsWith('new ')))));
  }

  /** Calls a value: runs it when it is a function of the component, and records the call otherwise. */
  callValue(fn: Term, self: Term | null, args: Term[], st: State, at: t.Node, scope: Scope, awaited = false): Out[] {
    const kit = this.kit;
    if (fn.t === 'choice') return this.split(fn.test, st, (truth, s) => this.callValue(truth ? fn.yes : fn.no, self, args, s, at, scope, awaited));
    if (fn.t === 'const') return [{ st, value: kit.sym('error', 'missing'), threw: at }];
    if (fn.t === 'lambda') return [{ st, value: kit.apply(fn, args) }];
    if (fn.t === 'closure') {
      if (fn.closure.name) kit.by('called-in-place');
      st.within = runsFor(scope, st);
      if (fn.closure.node.async && !awaited) return this.spawn(fn.closure, args, st, at);
      return this.call(fn.closure, args, st).map((p): Out => {
        if (p.end.how === 'throw') return { st: p.state, value: p.end.value, threw: p.end.at ?? at };
        return { st: p.state, value: p.end.how === 'return' ? p.end.value : kit.undefined };
      });
    }
    // reading the page is a value, wherever it stands
    if (self && fn.t === 'get' && READING_METHODS.has(String(fn.key.t === 'const' && fn.key.value)) && isOfPage(self, st)) return [{ st, value: kit.call(fn.key, self, args, st.epoch || '0') }];
    const from = fn.t === 'get' ? fn.object : fn;
    const known = from.t === 'sym' && (from.role === 'hook' || (from === fn && ['import', 'module', 'global'].includes(from.role)));
    return this.then(this.meet(known || self ? [] : [{ guard: kit.true, object: fn, at }], fn, st), (s) => this.unknown(fn, self, args, s, at, scope));
  }

  /** An async function nobody waits for: what it does up to its first wait happens now, the rest later. */
  private spawn(closure: Closure, args: Term[], st: State, at: t.Node): Out[] {
    // what it reads before its first wait is followed as well, and nobody here sees it
    if (st.follows) st.reads?.push({ key: 'spawn', term: this.kit.undefined, sure: false });
    const from = st.fork();
    from.follows = false;
    const touch = touchOf(closure.node, closure.env.scope);
    const gives = this.push({ kind: 'spawn', closure, args, from, at }, st, true);
    this.unknownNow(touch, st, `${st.depth}.${st.trace.length - 1}`);
    return [{ st, value: gives }];
  }

  /** A call of code the checker does not see: it is recorded, may throw, and may change what it can reach. */
  private unknown(fn: Term, self: Term | null, args: Term[], st: State, at: t.Node, scope: Scope): Out[] {
    const kit = this.kit;
    if (scope.file.live) [fn, self] = [this.ofThisTurn(fn, st), self && this.ofThisTurn(self, st, true)];
    const method = self && fn.t === 'get' && fn.key.t === 'const' ? String(fn.key.value) : null;
    const global = fn.t === 'sym' && fn.role === 'global' ? fn.name : null;
    if (kit.pure.has(fn)) return kit.by('reducers-only-give'), [{ st, value: kit.call(fn, null, args) }];
    const reach = reachOf(runsFor(scope, st));
    if (method === 'forEach' && args[0] && (args[0].t === 'closure' || args[0].t === 'lambda')) return this.forEach(self!, args[0], st, at);
    if (args.some((a) => a.t === 'closure') && method && !SCHEDULING_METHODS.has(method) && isData(self!)) {
      throw new Unfollowed(`a function with effects is run for each item by \`${method}\``);
    }
    if (method && self?.t === 'sym' && self.role === 'global' && CHANGES_FIRST.has(`${self.name}.${method}`) && args[0]) {
      const first = t.isCallExpression(at) || t.isOptionalCallExpression(at) ? bare(at.arguments[0]!) : null;
      // `Object.assign({}, a)`: nobody else has the object
      if (!t.isObjectExpression(first) && !t.isArrayExpression(first)) this.changes(args[0], st, () => first === null || mayBeHeld(first, scope, kit.taken));
    }
    if (method && CHANGING_METHODS.has(method)) {
      const callee = t.isCallExpression(at) || t.isOptionalCallExpression(at) ? bare(at.callee) : null;
      this.changes(self!, st, () => !(t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) || mayChangeHeld(callee, scope, kit.taken));
    }
    // a word the browser shares with other code is the browser's on an object of the page
    const browsers = method !== null && (!SHARED_WORDS.has(method) || isOfPage(self!, st) || (self?.t === 'sym' && self.role === 'box' && holdsPageObject(self.name, scope)));
    const keeps = (global !== null && (SCHEDULERS.has(global) || OBSERVERS.has(global.replace(/^new /, '')))) || (browsers && (SCHEDULING_METHODS.has(method) || SCHEDULERS.has(method)));
    if (global === 'setTimeout' && args.length === 1) {
      kit.by('no-delay-is-zero');
      args = [...args, kit.const(0)];
    }
    // the handle of a component runs that component's code, whatever the method is called
    const handle = self !== null && heldBy(self) !== null && reach.handles.has(heldBy(self)!);
    const quiet = keeps || (global !== null && (QUIET_FUNCTIONS.has(global) || NEW_EACH_TIME.has(global))) || (browsers && QUIET_METHODS.has(method));
    const fired = method ? firedBy(method, reach) : null;
    const known = !handle && (quiet || (browsers && fired !== null));
    const works = !known && fn.t === 'sym' && fn.role === 'module' && this.isHelper(fn, at, scope);
    if (works) kit.by('helper-only-works-out');
    if (!known && !keeps) this.trustWithObjects(fn, self, args, at, scope);
    // what other code could do and see while this runs
    const touched: Touch[] = [...(known || works ? [] : [reach.outside]), ...(handle ? [reach.children] : []), ...(fired ? [fired] : [])];
    if (!known && !works && global === null && !(self && (isPageObject(self, st) || isOfPage(self, st)))) {
      const to = method && self && fn.t === 'get' ? fn : (self ?? fn);
      if (st.follows) st.reads?.push({ key: INSIDE, term: to, sure: false });
      for (const value of scope.file.live ? args : []) kit.handedOut.set(`${to.id}:${value.id}`, { to, value });
    }
    const seen = this.seenBy(touched, known || works ? new Set() : reach.shown, st, scope);
    const result = this.push(
      { kind: 'call', fn: method && self ? fn.t === 'get' ? fn.key : fn : fn, self, args, built: false, keeps, seen, at },
      st,
      !keeps && !(global !== null && (NEW_EACH_TIME.has(global) || global.startsWith('console.'))),
    );
    const nothing = global !== null ? CANCELS.has(global) || global.startsWith('console.') : method !== null && GIVES_NOTHING.has(method) && !handle && isOfThePage(self!);
    const gives = nothing ? kit.undefined : result;
    const moment = `${st.depth}.${st.trace.length - 1}`;
    for (const touch of touched) this.unknownNow(touch, st, moment);
    // the parent, or a store behind a context or hook, may have changed at once
    if (known) return [{ st, value: gives }];
    if (!works) this.outsideMoved(st, scope, `after${moment}`);
    return this.fails(moment, st, (threw, s) => (threw ? [{ st: s, value: kit.sym('error', moment), threw: at }] : [{ st: s, value: gives }]));
  }

  /** Whether a call runs a helper of the project that only works something out: by the name it has where it is called. */
  private isHelper(fn: Term, at: t.Node, scope: Scope): boolean {
    const callee = isCall(at) ? bare(at.callee) : null;
    if (!t.isIdentifier(callee)) return false;
    const named = scope.lookup(callee.name);
    return named.kind === 'module' && this.kit.sym('module', named.name) === fn && onlyWorksOut(callee.name, scope.file);
  }

  /** Code from outside may change an object it is given. When this code looks at that object again, the proof rests on it not doing so. */
  private trustWithObjects(fn: Term, self: Term | null, args: Term[], at: t.Node, scope: Scope): void {
    const nodes = isCall(at) ? at.arguments : [];
    args.forEach((arg, i) => {
      let holds = false;
      everyPart(arg, (p) => void (holds ||= isMade(p)));
      const node = nodes.length === args.length ? nodes[i]! : null;
      if (holds && (node === null || changedIn(scope).isUsedAfter(node, at))) this.kit.taken.leavesAlone.add(self ? `${code(self)}.${fn.t === 'const' ? String(fn.value) : fn.t === 'get' && fn.key.t === 'const' ? String(fn.key.value) : code(fn)}` : code(fn));
    });
  }

  /**
   * Any call of outside code may lead to the store behind a context or a hook, and in Svelte to the parent's own state,
   * which its props read. React hands all of these over with the next render, so its code keeps what it has.
   */
  private outsideMoved(st: State, scope: Scope, moment: string): void {
    if (!scope.file.live) return;
    st.beyond = moment;
    if (scope.file.propsFollowParent) st.outer = moment;
    st.moved = { props: st.moved.props || scope.file.propsFollowParent, outside: true };
  }

  /**
   * A function a parent, a hook or a context gives is called as the one it was at the start of the turn, although the
   * store behind it may have given a newer one since. React calls that one for sure. Elsewhere it is one function for
   * good, or a newer one that differs only in the state it holds, which its owner's own proof looks at (handed.ts).
   */
  private ofThisTurn(fn: Term, st: State, isObject = false): Term {
    if (fn.t === 'get' && fn.key.t === 'const') {
      const object = this.ofThisTurn(fn.object, st, true);
      return object === fn.object ? fn : this.kit.get(object, fn.key, fn.epoch);
    }
    if (fn.t !== 'sym' || !(fn.role === 'hook' || fn.role === 'context' || (fn.role === 'prop' && !isObject))) return fn;
    const then = this.values.wasStill(`${fn.role}:${fn.name}`, st) ? '' : st.turn;
    if (fn.moment === then || fn.moment === '') return fn;
    this.kit.by('made-in-the-newest-render');
    return this.kit.sym(fn.role, fn.name, then);
  }

  private seenBy(touched: Touch[], shown: ReadonlySet<string>, st: State, scope: Scope): Seen[] {
    const out = new Map<string, Term>();
    // React runs the function its last render made, which holds that render's value
    const plainly = (cell: string): Term => (scope.file.live ? this.values.latest(cell, st) : this.kit.sym('cell', cell, this.values.wasStill(`cell:${cell}`, st) ? '' : st.turn));
    for (const touch of touched) {
      for (const cell of touch.latest) out.set(`${cell} (newest)`, this.values.latest(cell, st));
      for (const cell of touch.reads) out.set(cell, plainly(cell));
    }
    const values = [...shown].filter((cell) => !out.has(cell)).map((cell): Seen => ({ cell, value: plainly(cell), shown: true }));
    return [...[...out].map(([cell, value]): Seen => ({ cell, value })), ...values].sort((a, b) => (a.cell < b.cell ? -1 : 1));
  }

  /** After code that may write them, the newest values of these cells are unknown. */
  private unknownNow(touch: Touch, st: State, moment: string): void {
    for (const cell of touch.writes) {
      const now = this.kit.sym('cell', cell, `after${moment}`);
      if (st.latest.has(cell)) this.kit.unsettled.add(now);
      st.latest.set(cell, now);
    }
  }

  private build(node: t.NewExpression, env: Env, st: State): Out[] {
    const kit = this.kit;
    const whole = this.values.globalName(node.callee, env);
    const callee = whole ? [{ st, value: kit.sym('global', `new ${whole}`) }] : this.evaluate(node.callee, env, st);
    return this.then(callee, (s, fn) =>
      this.each(node.arguments, env, s, (s2, args) => {
        const outs = this.unknown(fn, null, args, s2, node, env.scope);
        for (const o of outs) {
          const last = o.st.trace.at(-1);
          if (last?.kind === 'call' && last.at === node) o.st.trace[o.st.trace.length - 1] = { ...last, built: true };
        }
        return outs;
      }),
    );
  }

  // ---- waiting ----

  /** `await x`: the turn ends, other turns may run, and a new one goes on with the value or the error. */
  private wait(node: t.AwaitExpression, env: Env, st: State): Out[] {
    const kit = this.kit;
    const inner = bare(node.argument);
    const own = t.isCallExpression(inner) || t.isOptionalCallExpression(inner);
    const outs: Out[] = own && !this.values.pure(inner, env, st) ? this.chain(inner, env, st, true).map((o) => (o.skipped ? { st: o.st, value: kit.undefined } : o)) : this.evaluate(inner, env, st);
    return this.then(outs, (s, value) => {
      const left = new Map(s.latest);
      const gives = this.push({ kind: 'await', value, left, moment: s.moment, at: node }, s, true);
      const moment = `after${s.depth}.${s.trace.length - 1}`;
      s.latest = new Map();
      s.moment = moment;
      s.outer = moment;
      s.beyond = moment;
      s.turn = moment;
      s.still = new Set();
      s.moved = { props: false, outside: false };
      s.follows = false;
      const name = `${s.depth}.${s.trace.length - 1}`;
      return this.fails(name, s, (threw, to) => (threw ? [{ st: to, value: kit.sym('error', name), threw: node }] : [{ st: to, value: gives }]));
    });
  }

  // ---- statements ----

  block(statements: readonly t.Statement[], outer: Env, st: State): Path[] {
    const env = new Env(outer.scope, outer);
    // functions are there from the start of their block
    for (const s of statements) if (t.isFunctionDeclaration(s) && s.id) this.declare(s.id, this.values.closure(s, env, st), env, st);
    let paths: Path[] = [{ state: st, end: NORMAL }];
    for (const s of statements) {
      if (t.isFunctionDeclaration(s)) continue;
      paths = this.bounded(paths.flatMap((p) => (p.end.how === 'normal' ? this.statement(s, env, p.state) : [p])));
    }
    return paths;
  }

  private toPaths(outs: Out[], go: (st: State, value: Term) => Path[]): Path[] {
    return this.bounded(outs.flatMap((o): Path[] => (o.threw ? [{ state: o.st, end: { how: 'throw', value: o.value, at: o.threw } }] : go(o.st, o.value))));
  }

  statement(s: t.Statement, env: Env, st: State): Path[] {
    this.step();
    const normal = (state: State): Path[] => [{ state, end: NORMAL }];
    switch (s.type) {
      case 'ExpressionStatement': {
        if (st.render && onlyGives(s.expression) && !this.kit.total(this.values.value(s.expression, env, st.fork()))) throw new Unfollowed('a call is made for its effect while a value is worked out');
        this.markUnused(s.expression);
        return this.toPaths(this.evaluate(s.expression, env, st), normal);
      }
      case 'VariableDeclaration': {
        let paths: Path[] = normal(st);
        for (const d of s.declarations) {
          paths = paths.flatMap((p): Path[] => {
            if (p.end.how !== 'normal') return [p];
            if (!d.init) {
              for (const n of Object.values(t.getBindingIdentifiers(d.id))) this.declare(n, this.kit.undefined, env, p.state);
              return [p];
            }
            const owned = isFresh(d.init);
            return this.toPaths(this.evaluate(d.init, env, p.state), (to, value) => this.toPaths(this.bind(d.id, value, env, to, owned), normal));
          });
        }
        return this.bounded(paths);
      }
      case 'IfStatement':
        return this.toPaths(this.evaluate(s.test, env, st), (at, x) =>
          [...this.kit.cases(x, at.facts)].flatMap((c) => {
            const to = at.given(c.facts);
            const next = c.truth ? s.consequent : s.alternate;
            return next ? this.statement(next, env, to) : normal(to);
          }),
        );
      case 'BlockStatement':
        return this.block(s.body, env, st);
      case 'ReturnStatement':
        if (!s.argument) return [{ state: st, end: { how: 'return', value: this.kit.undefined, at: s } }];
        return this.toPaths(this.evaluate(s.argument, env, st), (state, value) => [{ state, end: { how: 'return', value, at: s } }]);
      case 'ThrowStatement':
        return this.toPaths(this.evaluate(s.argument, env, st), (state, value) => [{ state, end: { how: 'throw', value, at: s } }]);
      case 'EmptyStatement':
        return normal(st);
      case 'BreakStatement':
      case 'ContinueStatement':
        return [{ state: st, end: { how: s.type === 'BreakStatement' ? 'break' : 'continue', label: s.label?.name ?? null } }];
      case 'TryStatement':
        return this.tryCatch(s, env, st);
      case 'SwitchStatement':
        return this.switch(s, env, st);
      case 'ForOfStatement':
        if (s.await) throw new Unfollowed('it loops with `for await`');
        return this.toPaths(this.evaluate(s.right, env, st), (to, over) => this.toPaths(this.meet(neverNil(over) ? [] : [{ guard: this.kit.true, object: over, at: s }], over, to), (there) => this.loopOver(over, s, env, there)));
      case 'ForInStatement':
        return this.toPaths(this.evaluate(s.right, env, st), (to, over) => this.loopOver(this.kit.call(this.kit.sym('global', '[for in]'), null, [over]), s, env, to));
      case 'ForStatement': {
        const inner = new Env(env.scope, env);
        const start: Path[] = !s.init ? normal(st) : t.isVariableDeclaration(s.init) ? this.statement(s.init, inner, st) : this.toPaths(this.evaluate(s.init, inner, st), normal);
        return this.bounded(start.flatMap((p) => (p.end.how === 'normal' ? this.loopWhile(s, s.test ?? null, s.body, s.update ?? null, false, inner, p.state) : [p])));
      }
      case 'WhileStatement':
        return this.loopWhile(s, s.test, s.body, null, false, env, st);
      case 'DoWhileStatement':
        return this.loopWhile(s, s.test, s.body, null, true, env, st);
      case 'TSTypeAliasDeclaration':
      case 'TSInterfaceDeclaration':
        return normal(st);
      default:
        throw new Unfollowed(`${s.type === 'LabeledStatement' ? 'a labelled loop' : words(s)} is more than the checker follows`);
    }
  }

  private tryCatch(s: t.TryStatement, env: Env, st: State): Path[] {
    let paths = this.block(s.block.body, env, st);
    if (s.handler) {
      const handler = s.handler;
      paths = paths.flatMap((p): Path[] => {
        if (p.end.how !== 'throw') return [p];
        const inner = new Env(env.scope, env);
        const bound: Out[] = handler.param ? this.bind(handler.param, p.end.value, inner, p.state) : [{ st: p.state, value: p.end.value }];
        return this.toPaths(bound, (to) => this.block(handler.body.body, inner, to));
      });
    }
    if (s.finalizer) {
      const last = s.finalizer;
      paths = paths.flatMap((p) => this.block(last.body, env, p.state).map((f) => (f.end.how === 'normal' ? { state: f.state, end: p.end } : f)));
    }
    return this.bounded(paths);
  }

  private switch(s: t.SwitchStatement, env: Env, st: State): Path[] {
    const kit = this.kit;
    return this.toPaths(this.evaluate(s.discriminant, env, st), (start, subject) => {
      const inner = new Env(env.scope, env);
      // from the case that matches on, the cases run one after the other until a break
      const from = (i: number, state: State): Path[] =>
        this.block(
          s.cases.slice(i).flatMap((c) => c.consequent),
          inner,
          state,
        ).map((p) => (p.end.how === 'break' && !p.end.label ? { state: p.state, end: NORMAL } : p));
      const next = (i: number, state: State): Path[] => {
        const c = s.cases[i];
        if (!c) {
          const other = s.cases.findIndex((x) => !x.test);
          return other < 0 ? [{ state, end: NORMAL }] : from(other, state);
        }
        if (!c.test) return next(i + 1, state);
        return this.toPaths(this.evaluate(c.test, inner, state), (at, value) => [...kit.cases(kit.equal(subject, value), at.facts)].flatMap((k) => (k.truth ? from(i, at.given(k.facts)) : next(i + 1, at.given(k.facts)))));
      };
      return next(0, start);
    });
  }

  // ---- loops ----

  /** The variables and cells a loop's code writes. */
  private slotsOf(nodes: t.Node[], env: Env, st: State): { vars: Var[]; touch: Pick<Touch, 'writes'> } {
    const names = new Set<string>();
    /** locals whose object is changed in place: the local then holds another value here when nobody else has the object */
    const changed = new Set<string>();
    const touch: Pick<Touch, 'writes'> = { writes: new Set() };
    for (const node of nodes) {
      walk(node, (n) => {
        for (const at of writtenBy(n)) {
          const start = t.isIdentifier(at) ? at : rootOf(at);
          if (t.isIdentifier(start)) (start === at ? names : changed).add(start.name);
        }
        const callee = t.isCallExpression(n) || t.isOptionalCallExpression(n) ? bare(n.callee) : null;
        if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property) || !CHANGING_METHODS.has(callee.property.name)) return;
        const start = rootOf(callee);
        if (t.isIdentifier(start)) changed.add(start.name);
      });
      const inner = touchOf(node, env.scope);
      for (const w of inner.writes) touch.writes.add(w);
    }
    const vars = new Set([...names, ...changed].map((n) => env.find(n)).filter((v): v is Var => v !== null && (v.shared !== null || st.vars.has(v.id)) && (names.has(v.name) || st.owned.has(v.id))));
    return { vars: [...vars].sort((a, b) => a.id - b.id), touch };
  }

  /**
   * One round of a loop from any state it can be in: everything the loop changes starts as an unknown of that round.
   * After the loop those are unknown again. Two loops that agree on the start and on the round agree on the end.
   */
  private loop(over: Term | null, nodes: t.Node[], at: t.Node, env: Env, st: State, round: (st: State, env: Env) => Path[], through: readonly string[] = []): Path[] {
    const kit = this.kit;
    const { vars: own, touch } = this.slotsOf(nodes, env, st);
    const vars = [...own, ...through.map((key) => newVar('', key))];
    const name = `${st.depth}.${st.trace.length}`;
    const cells = [...touch.writes].sort();
    const slots = [
      ...vars.map((v, i) => ({ name: `slot ${i}`, from: !v.shared ? st.vars.get(v.id)! : v.name ? this.values.name(v.name, env, st, at) : st.latest.get(v.shared)! })),
      ...cells.map((c) => ({ name: c, from: this.values.latest(c, st) })),
    ];
    const inner = st.fork();
    inner.depth = st.depth + 1;
    inner.trace = [];
    inner.rereads = [];
    inner.epoch = `loop${name}`;
    inner.names = { count: 0 };
    const calls = nodes.some(hasCall);
    const reach = reachOf(runsFor(env.scope, st));
    const elsewhere = calls ? [reach.outside, reach.children, ...reach.events.values()].flatMap((x) => [...x.writes]) : [];
    const put = (to: State, when: string): void => {
      vars.forEach((v, i) => this.store(v, kit.sym('local', `slot ${i}`, `${when}${name}`), to));
      for (const c of [...cells, ...elsewhere]) to.latest.set(c, kit.sym('cell', c, `${when}${name}`));
      if (calls) this.outsideMoved(to, env.scope, `${when}${name}`);
    };
    put(inner, 'loop');
    const once = (from: State): Path[] => {
      const vs = new Map(vars.map((v, i) => [v, i]));
      return round(from, new Env(env.scope, env)).map((p): Path => {
        // what the round leaves in the locals is part of what it did
        for (const [v, i] of vs) p.state.latest.set(`slot ${i}`, (v.shared ? p.state.latest.get(v.shared) : p.state.vars.get(v.id)) ?? kit.sym('local', `slot ${i}`, p.state.moment));
        // `continue` is one of the ways a round comes to its end
        return p.end.how === 'continue' && !p.end.label ? { state: p.state, end: NORMAL } : p;
      });
    };
    let paths = once(inner.fork());
    // a local that only a function called by the round writes needs a slot as well
    const counted = new Set([...cells, ...elsewhere, ...vars.map((v) => v.shared)]);
    const missed = new Set(paths.flatMap((p) => [...p.state.latest].filter(([key, value]) => !counted.has(key) && inner.latest.get(key) !== value).map(([key]) => key)));
    const locals = [...missed].filter((key) => isSharedLocal(key) && inner.latest.has(key));
    if ([...missed].some((key) => !isSharedLocal(key) && !key.startsWith('slot '))) throw new Unfollowed('a loop changes a ref under another name');
    if (locals.length) return this.loop(over, nodes, at, env, st, round, [...through, ...locals].sort());
    if (!inner.changed && paths.some((p) => p.state.changed)) {
      // a round changes data in place, so the next one may not read it as unchanged
      inner.changed = st.changed = true;
      paths = once(inner.fork());
    }
    // what no round changes that another one follows on (`{ setA(n); break; }`) is at the start of each what it was before
    const goesOn = paths.filter((p) => p.end.how === 'normal' || p.end.how === 'continue');
    const still = [...new Set([...cells, ...elsewhere])].filter((c) => goesOn.every((p) => p.state.latest.get(c) === inner.latest.get(c)));
    if (still.length) {
      for (const c of still) inner.latest.set(c, this.values.latest(c, st));
      paths = once(inner.fork());
    }
    this.push({ kind: 'loop', over, slots, round: paths, at }, st, true);
    put(st, 'after');
    st.rereads.push(...paths.flatMap((p) => p.state.rereads));
    this.gather(st, paths, inner.reads?.length ?? 0, false);
    if (paths.some((p) => p.end.how === 'break' || p.end.how === 'continue' ? p.end.label !== null : false)) throw new Unfollowed('a labelled loop is more than the checker follows');
    let out: Path[] = [{ state: st, end: NORMAL }];
    for (const how of ['return', 'throw'] as const) {
      if (!paths.some((p) => p.end.how === how)) continue;
      const value = kit.sym('result', `${name} ${how}`);
      out = out.flatMap((p): Path[] =>
        p.end.how !== 'normal' ? [p] : [...kit.cases(kit.sym('loop-end', `${name} ${how}`), p.state.facts)].map((c) => ({ state: p.state.given(c.facts), end: c.truth ? { how, value, at } : NORMAL })),
      );
    }
    return out;
  }

  private loopOver(over: Term, s: t.ForOfStatement | t.ForInStatement, env: Env, st: State): Path[] {
    return this.loop(over, [s.body, ...(t.isVariableDeclaration(s.left) ? [] : [t.assignmentExpression('=', s.left as t.LVal, t.identifier('undefined'))])], s, env, st, (inner, own) => {
      const item = this.itemOf(over, inner);
      if (t.isVariableDeclaration(s.left)) return this.toPaths(this.bind(s.left.declarations[0]!.id, item, own, inner), (to) => this.statement(s.body, own, to));
      return this.toPaths(this.write(s.left, item, own, inner, s), (to) => this.statement(s.body, own, to));
    });
  }

  /** The item of one round, with a note of the list it comes from. */
  private itemOf(over: Term, { depth }: State): Term {
    const { kit } = this;
    kit.over.set(`${depth}`, (kit.over.get(`${depth}`) ?? new Set()).add(over));
    return kit.sym('item', `${depth}`);
  }

  private forEach(over: Term, fn: Term, st: State, at: t.Node): Out[] {
    if (fn.t === 'lambda') return [{ st, value: this.kit.undefined }];
    const closure = (fn as Term & { t: 'closure' }).closure;
    this.kit.by('for-each-is-a-loop');
    const paths = this.loop(over, [closure.node], at, closure.env, st, (inner) =>
      this.call(closure, [this.itemOf(over, inner), this.kit.sym('index', `${inner.depth}`), over], inner).map((p) => (p.end.how === 'return' ? { state: p.state, end: NORMAL } : p)),
    );
    return paths.map((p): Out => (p.end.how === 'throw' ? { st: p.state, value: p.end.value, threw: at } : { st: p.state, value: this.kit.undefined }));
  }

  private loopWhile(s: t.Statement, test: t.Expression | null, body: t.Statement, update: t.Expression | null, bodyFirst: boolean, env: Env, st: State): Path[] {
    const nodes = [test, body, update].filter((n): n is t.Expression | t.Statement => n !== null);
    return this.loop(null, nodes, s, env, st, (inner, own) => {
      const asks = (state: State, go: (st: State) => Path[]): Path[] => {
        if (!test) return go(state);
        return this.toPaths(this.evaluate(test, own, state), (to, x) =>
          [...this.kit.cases(x, to.facts)].flatMap((c): Path[] => (c.truth ? go(to.given(c.facts)) : [{ state: to.given(c.facts), end: { how: 'break', label: null } }])),
        );
      };
      const runs = (state: State, after: (st: State) => Path[]): Path[] =>
        this.statement(body, own, state).flatMap((p) => (p.end.how === 'normal' || (p.end.how === 'continue' && !p.end.label) ? after(p.state) : [p]));
      const steps = (state: State): Path[] => (update ? this.toPaths(this.evaluate(update, own, state), (to) => [{ state: to, end: NORMAL }]) : [{ state, end: NORMAL }]);
      return bodyFirst ? runs(inner, (to) => asks(to, steps)) : asks(inner, (to) => runs(to, steps));
    });
  }
}

/** Shared locals are kept beside cells and refs, under a number no name can be. */
export const isLocalKey = (key: string): boolean => /^\d/.test(key);

/** The calls a function ends with: after one of them it does nothing more. */
function lastCalls(node: t.Node | null | undefined): t.Node[] {
  if (!node) return [];
  if (t.isBlockStatement(node)) {
    const last = node.body.at(-1);
    return lastCalls(t.isReturnStatement(last) && !last.argument ? node.body.at(-2) : last);
  }
  if (t.isIfStatement(node)) return [...lastCalls(node.consequent), ...lastCalls(node.alternate)];
  if (t.isExpressionStatement(node)) return lastCalls(node.expression);
  if (t.isReturnStatement(node)) return lastCalls(node.argument);
  if (t.isUnaryExpression(node, { operator: 'void' })) return lastCalls(node.argument);
  const value = t.isExpression(node) ? bare(node) : node;
  if (t.isConditionalExpression(value)) return [...lastCalls(value.consequent), ...lastCalls(value.alternate)];
  if (t.isLogicalExpression(value)) return lastCalls(value.right);
  return t.isCallExpression(value) || t.isOptionalCallExpression(value) ? [value] : [];
}

function hasCall(node: t.Node): boolean {
  let found = false;
  walk(node, (n) => {
    if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && !isWriteCall(n) && !isLatestCall(n) && !asNewest(n)) found = true;
    return !found;
  });
  return found;
}


/** React does not hear of a change inside an object it holds; a framework that follows the object may show it at once. */
const changedInPlace = (x: Term | string): Undecided => new Undecided(`${quote(x)} is changed in place, which React does not show until it renders for another reason`);

/** Whether reading a member of an object may give what it was written out with. */
const isPartOfMade = (x: Term): boolean => isMade(x) || (x.t === 'get' && isPartOfMade(x.object));

/** Whether an object is one of the page: an element, an event, the document, or what one of these gave. No state lives in it. */
function isPageObject(x: Term, st: State): boolean {
  if (x.t === 'sym') return x.role === 'element' || x.role === 'event' || (x.role === 'global' && PAGE_OBJECTS.has(x.name)) || (x.role === 'result' && st.gave.get(x.name) === 'page');
  if (x.t === 'get') return isPageObject(x.object, st);
  if (x.t === 'call') return x.self !== null && isPageObject(x.self, st);
  if (x.t === 'choice') return isPageObject(x.yes, st) && isPageObject(x.no, st);
  return x.t === 'const';
}

/** Whether what runs under a method's name is the browser's or the language's own for certain: on an element in a ref, an event, or something one of them gave. */
function isOfPage(x: Term, st: State): boolean {
  switch (x.t) {
    case 'sym':
      return x.role === 'element' || x.role === 'event' || isBrowserFunction(x) || (x.role === 'result' && st.gave.has(x.name));
    case 'get':
      return isOfPage(x.object, st);
    case 'call':
      return x.self ? isOfPage(x.self, st) : isBrowserFunction(x.fn);
    case 'choice':
      return isOfPage(x.yes, st) && isOfPage(x.no, st);
    // `el?.closest(x)`: a call on nothing never happens
    case 'const':
      return x.value === null || x.value === undefined;
    default:
      return false;
  }
}

const isBrowserFunction = (x: Term): boolean => x.t === 'sym' && x.role === 'global' && FIXED(x.name.replace(/^new /, '').replace(/\..*/, ''));

/** An element the component holds in a ref, an event or the window: what their methods give is the browser's to say. */
const isOfThePage = (x: Term): boolean => x.t === 'sym' && (x.role === 'element' || x.role === 'event' || (x.role === 'global' && (x.name === 'window' || x.name === 'document')));

/** Whether a name in `State.latest` is that of a local which functions share, and not a cell's. */
const isSharedLocal = (key: string): boolean => /^\d/.test(key);

/** The component or hook that code runs for: a helper of the file runs for the one that called it. */
const runsFor = (scope: Scope, st: State): Scope => (scope.owner === scope.file.outside ? (st.within ?? scope.owner) : scope.owner);

/** The ref an object was reached through, if it was. */
function heldBy(x: Term): string | null {
  let at = x;
  while (at.t === 'get') at = at.object;
  return at.t === 'sym' && (at.role === 'element' || at.role === 'box') ? at.name : null;
}

