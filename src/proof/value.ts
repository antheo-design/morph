import * as t from '@babel/types';
import { asNeutral } from '../form/calls.js';
import { isInPixels, isReactStyle } from '../form/live/style.js';
import { isUnread } from '../form/live/tree.js';
import { besideMarkup } from '../form/live/types.js';
import { asLatest, asMarkup } from '../form/names.js';
import { bare, isLatestCall, isWriteCall, walk } from './forms.js';
import { type Kit, Unfollowed } from './kit.js';
import { isText, KIND, kindsOf, neverNil } from './kinds.js';
import type { Closure, FunctionNode } from './closure.js';
import { isFromElsewhere } from './receivers.js';
import { asNewest } from './newest-refs.js';
import type { Env, Given, Named, Scope } from './scope.js';
import { AS_REACT, takesPixels } from './styles.js';
import { isMoving, type Kept, keptBy, NOTHING_KEPT, oneForGood, onlyValue, readsUntold, START } from './follow.js';
import type { Guard, State } from './state.js';
import { ASKS_WHICH, CALLBACK_METHODS, CHANGING_METHODS, DATA_ONLY_METHODS, EVENT_CONSTANTS, FRESH, FUNCTION_RESULTS, METHOD_RESULTS, MOVING_GLOBALS, READING_FUNCTIONS, READING_METHODS, ALWAYS_THERE, VALUE_CONSTRUCTORS, WINDOW_NAMES } from './standard.js';
import { isSpread, type Term } from './term.js';

/** Something the code needs to be there: a member of `object` is read, or `object` is called, when `guard` holds. */
export interface Need {
  guard: Term;
  object: Term;
  at: t.Node;
}

/** What evaluating a member chain gives: `skips` are the `?.` tests, in order; any of them ends the chain at undefined. */
interface Chain {
  value: Term;
  self: Term | null;
  skips: Term[];
}

/** Runs functions for the evaluator; run.ts implements it. */
export interface Caller {
  /** the value a function gives, or null when it does more than giving a value */
  callForValue(closure: Closure, args: Term[], state: State): Term | null;
}

/** Whether a global name always means the same function or object. */
export const FIXED = (name: string): boolean => FUNCTION_RESULTS.has(name) || WINDOW_NAMES.has(name) || ALWAYS_THERE.has(name);

/** The value of code that does nothing but give one. Whether code is like that is `pure`'s to say. */
export class Evaluator {
  private closures = 1;
  /** how many parts that may be skipped the value being worked out is inside of */
  private maybe = 0;
  private readonly known = new WeakMap<Scope, Map<string, Term>>();
  constructor(
    readonly kit: Kit,
    private readonly caller: Caller,
  ) {}

  // ---- names ----

  name(name: string, env: Env, st: State, at: t.Node): Term {
    const kit = this.kit;
    const local = env.find(name);
    if (local) {
      if (local.shared) return st.latest.get(local.shared) ?? kit.sym('local', local.shared, st.moment);
      const v = st.vars.get(local.id);
      if (!v) throw new Unfollowed(`\`${name}\` is used before it has a value`);
      return v;
    }
    if (name === 'undefined') return kit.undefined;
    if (name === 'NaN') return kit.const(NaN);
    if (name === 'Infinity') return kit.const(Infinity);
    if (name === 'arguments') throw new Unfollowed('it uses `arguments`');
    return this.named(env.scope.lookup(name), env.scope, st, at);
  }

  /** Writes down a read an effect would be run again for. */
  private followed(st: State, key: string, term: () => Term): void {
    if (st.follows && st.reads) st.reads.push({ key, term: term(), sure: this.maybe === 0 });
  }

  private sometimes<T>(work: () => T): T {
    this.maybe++;
    try {
      return work();
    } finally {
      this.maybe--;
    }
  }

  private named(named: Named, scope: Scope, st: State, at: t.Node): Term {
    const kit = this.kit;
    const live = scope.file.live;
    if (['cell', 'prop', 'rest', 'context', 'hook'].includes(named.kind) && !(named.kind === 'cell' && onlyValue(named.name, scope))) this.followed(st, `${named.kind}:${named.name}`, () => kit.sym(named.kind as 'cell', named.name));
    // a callback React makes again whenever this changes has the value of the moment it runs in
    const renewed = live ? null : this.renewedAt(`${named.kind}:${named.name}`, st);
    // what a dependency list left out is seen as it was, whatever moment it is now
    const then = st.kept.get(`${named.kind}:${named.name}`) ?? renewed ?? undefined;
    switch (named.kind) {
      case 'cell': {
        const only = onlyValue(named.name, scope);
        if (only && oneForGood(only, scope)) return kit.by('function-of-a-hook-is-one'), this.inScope(only, scope, named.name, st);
        if (only) return kit.by('state-nobody-writes'), this.atStart(only, scope, st);
        return then !== undefined ? kit.sym('cell', named.name, then) : live ? this.cellNow(named.name, st, at) : kit.sym('cell', named.name);
      }
      case 'prop': {
        const given = scope.given && named.prop ? this.givenProp(scope, named.prop, scope.given.get(named.prop.name), st) : null;
        if (given) return given;
        // its own name would be read as the prop of the component around it
        if (scope.given) throw new Unfollowed(`\`${named.name}\` is read in a component that does not declare it`);
        const own = kit.sym('prop', named.name, then ?? this.outer(`prop:${named.name}`, live, st));
        const absent = scope.absent.get(named.name);
        return absent ? kit.choice(kit.equal(own, kit.undefined), this.value(absent, scope.root, pureState(st)), own) : own;
      }
      case 'rest':
        return kit.sym('rest', named.name, then ?? this.outer(`rest:${named.name}`, live, st));
      case 'context':
      case 'hook':
        return kit.sym(named.kind, named.name, then ?? (!live || (!st.moved.outside && this.wasStill(`${named.kind}:${named.name}`, st)) ? '' : st.beyond));
      case 'derived': {
        const kept = keptBy(named.step, scope);
        if (kept.size || st.kept.size) return this.keptValue(named, scope, st, kept);
        // React works it out with every render, a computed value when something it follows changes
        if (readsUntold(named.step.value, scope)) throw new Unfollowed(`\`${named.name}\` reads the clock, chance, a ref or the page while rendering, which each framework does at its own moment`);
        if (renewed !== null) {
          const now = st.fork();
          now.renewed = { names: EVERY, moment: renewed };
          return this.inScope(named.step.value, scope, named.name, now);
        }
        // a computed value tells its readers only when it comes out different
        if (live && named.step.memo && st.follows) {
          const apart = st.fork();
          apart.follows = false;
          this.followed(st, `derived:${named.name}`, () => this.value(named.step.value, scope.root, this.settled(apart)));
          return this.inScope(named.step.value, scope, named.name, apart);
        }
        return this.inScope(named.step.value, scope, named.name, st);
      }
      case 'taken':
        if (st.kept.size && !st.kept.has(`taken:${named.name}`)) {
          const fresh = st.fork();
          fresh.kept = NOTHING_KEPT;
          return this.taken(named, scope, fresh);
        }
        return this.taken(named, scope, st);
      case 'element':
      case 'box':
        this.refs.set(named.name, (this.refs.get(named.name) ?? named.kind) === named.kind ? named.kind : 'both');
        return kit.sym('ref', named.name);
      case 'id':
        return kit.sym('id', named.name);
      case 'function':
        return this.functionOf(named, scope);
      case 'dispatch':
        throw new Unfollowed(`\`${named.name}\`'s dispatch function is handed on as a value`);
      case 'module':
        // a constant written as a plain value is that value; anything bigger is compared once, by its name
        if (named.node && isPlain(named.node)) return kit.by('constant-by-value'), this.value(named.node as t.Expression, scope.root, st);
        return this.moduleValue(named, scope);
      case 'import':
        return kit.sym('import', named.name);
      case 'global':
        // a global that is no fixed function or object (`innerWidth`, a name set by a script) is read as it is now
        if (isUnread(at)) return this.unread(named.name, st);
        return kit.sym('global', named.name, FIXED(named.name) ? '' : st.epoch);
    }
  }

  /** A name whose declaration no reader could read: it may hold what the other side has, so no example may say that it does not. */
  private unread(name: string, st: State): Term {
    const it = this.kit.sym('global', `${name} (not read)`, st.epoch);
    this.kit.unsettled.add(it);
    return it;
  }

  /** What the component had when it was made: every name that can change is seen as it was then. */
  private atStart(code: t.Expression, scope: Scope, st: State): Term {
    const s = this.settled(st);
    s.kept = NOTHING_KEPT;
    s.follows = false;
    s.moment = s.outer = s.beyond = s.epoch = START;
    s.still = new Set();
    s.guard = null;
    if (!scope.file.live) s.renewed = { names: EVERY, moment: START };
    return this.value(code, scope.root, s);
  }

  /** What a ref holds that every render puts its value in: the value of the render before this turn (newest-refs.ts). */
  private newest(code: t.Expression, scope: Scope, st: State): Term {
    this.kit.by('ref-of-the-newest-render');
    const s = pureState(st);
    s.kept = NOTHING_KEPT;
    s.guard = null;
    s.renewed = { names: allBut((key) => this.wasStill(key, st)), moment: st.turn };
    return this.value(code, scope.root, s);
  }

  /** A value with a dependency list that leaves something out, or one read by code that has such a list. */
  private keptValue(named: Extract<Named, { kind: 'derived' }>, scope: Scope, st: State, own: Kept): Term {
    const { step } = named;
    if (own.size && isMoving(step.value, scope)) return this.kit.sym('hook', `${named.name} as first worked out`);
    if (own.size && step.deps === 'mount') return this.atStart(step.value, scope, st);
    if (own.size && scope.file.live) throw new Unfollowed(`\`${named.name}\` is kept until something in a list changes`);
    const s = st.fork();
    s.kept = keptWithin(`derived:${named.name}`, own, st.kept);
    return this.inScope(step.value, scope, named.name, s);
  }

  private outer(key: string, live: boolean, st: State): string {
    return !live || (!st.moved.props && this.wasStill(key, st)) ? '' : st.outer;
  }

  /** Whether something still had the value of the start when this turn began: nobody else could have changed it. */
  wasStill(key: string, st: State): boolean {
    return st.still.has(key) || !!this.notCleanedUp(st)?.still.has(key);
  }

  /** The moment a value that is read in a React callback is from, when the callback is made again for each new one. */
  private renewedAt(key: string, st: State): string | null {
    if (st.renewed?.names.has(key)) return st.renewed.moment;
    return this.notCleanedUp(st)?.renewed.has(key) ? st.turn : null;
  }

  /** What the flag of the effect says here, when this way through knows that the cleanup did not write it yet. */
  private notCleanedUp(st: State): Guard | null {
    const { guard } = st;
    if (!guard || guard.local === null || st.turn === '') return null;
    if (guard.local === true) return guard;
    const flag = st.latest.get(guard.local) ?? this.kit.sym('local', guard.local, st.moment);
    if (st.facts.truth(flag) !== guard.first) return null;
    this.kit.by('not-cleaned-up-yet');
    return guard;
  }

  /** The newest value of a cell, wherever it was written. */
  latest(cell: string, st: State): Term {
    this.followed(st, `cell:${cell}`, () => this.kit.sym('cell', cell));
    return st.latest.get(cell) ?? this.kit.sym('cell', cell, this.wasStill(`cell:${cell}`, st) ? '' : st.moment);
  }

  private cellNow(cell: string, st: State, at: t.Node): Term {
    const now = this.latest(cell, st);
    st.readLive = true;
    if (now !== this.kit.sym('cell', cell)) st.rereads.push({ cell, at });
    return now;
  }

  /** the refs that were handed on as they are, with what each is; `both` when the two sides disagree */
  private readonly refs = new Map<string, 'element' | 'box' | 'both'>();

  /** The ref whose `current` this is, when code reaches it by another name: `const { hoverRef } = input`. */
  refBehind(object: Term, key: Term): { kind: 'element' | 'box'; name: string } | null {
    if (object.t !== 'sym' || object.role !== 'ref' || key.t !== 'const' || key.value !== 'current') return null;
    const kind = this.refs.get(object.name);
    return kind && kind !== 'both' ? { kind, name: object.name } : null;
  }

  /** What an element ref or box holds. */
  held(role: 'element' | 'box', name: string, st: State): Term {
    if (role === 'element') this.followed(st, `element:${name}`, () => this.kit.sym('element', name));
    const own = st.latest.get(name);
    if (own) return own;
    if (role === 'element' && st.cleaning) return this.kit.sym('element', name, `cleanup of ${st.cleaning}`);
    return this.kit.sym(role, name, st.moment);
  }

  /** Code of the component itself (a derived value): sees the component's names only. */
  private inScope(code: t.Expression, scope: Scope, name: string, st: State): Term {
    if (!scope.file.live) {
      // a value worked out while rendering stays what it was for all code of that render
      return this.value(code, scope.root, this.settled(st));
    }
    if (!this.wasStill(`derived:${name}`, st)) return this.value(code, scope.root, pureState(st));
    const now = this.value(code, scope.root, pureState(st));
    // it is worked out again when something it is made of was changed in this turn
    return now === this.value(code, scope.root, atTurnStart(st)) ? this.value(code, scope.root, this.settled(st)) : now;
  }

  /** The state at the start of the turn the first run began with: what React's render saw. */
  private settled(st: State): State {
    const s = pureState(st);
    s.latest = new Map();
    s.moment = '';
    s.outer = '';
    s.beyond = '';
    s.epoch = '';
    return s;
  }

  private taken(named: Extract<Named, { kind: 'taken' }>, scope: Scope, st: State): Term {
    const source = this.inScope(named.step.value, scope, named.name, st);
    const found = this.takeOut(named.step.pattern, source, named.own, scope.root, st);
    if (!found) throw new Unfollowed(`\`${named.own}\` is taken out of a value in a way the runner does not read`);
    return found;
  }

  private givenProp(scope: Scope, prop: { name: string; fallback: t.Expression | null }, given: Given | undefined, st: State): Term {
    const kit = this.kit;
    const fallback = prop.fallback ? this.value(prop.fallback, scope.root, pureState(st)) : kit.undefined;
    if (!given) return fallback;
    if (given.value === true) return kit.true;
    const inner = st.fork();
    inner.vars = new Map([...given.vars, ...inner.vars]);
    const v = this.value(given.value, given.env, inner);
    return prop.fallback ? kit.choice(kit.equal(v, kit.undefined), fallback, v) : v;
  }

  /** One of the component's functions, always the same value within a render. */
  functionOf(named: Extract<Named, { kind: 'function' }>, scope: Scope): Term {
    const mine = this.known.get(scope) ?? new Map<string, Term>();
    this.known.set(scope, mine);
    let f = mine.get(named.own);
    if (!f) {
      const step = scope.steps.find((s) => s.kind === 'function' && s.name === named.own);
      const kept = step?.kind === 'function' ? keptBy(step, scope) : NOTHING_KEPT;
      mine.set(named.own, (f = this.kit.closure({ id: this.closures++, node: named.node, env: scope.root, vars: new Map(), name: named.name, kept })));
    }
    return f;
  }

  /** A name of the file. A helper only one side has is its code; anything else is compared once, by its name. */
  private moduleValue(named: Extract<Named, { kind: 'module' }>, scope: Scope): Term {
    const { node, own } = named;
    const x = this.kit.sym('module', named.name);
    if (node && (t.isFunction(node) || t.isObjectExpression(bare(node)) || t.isArrayExpression(bare(node)) || t.isNewExpression(bare(node)))) this.kit.solid.add(x);
    const code = node && bare(node);
    if (!code || !(t.isFunctionDeclaration(code) || isFunctionNode(code)) || !scope.file.alone.has(named.name)) return x;
    const home = (scope.file.homes.get(own)?.file ?? scope.file).outside;
    const mine = this.known.get(home) ?? new Map<string, Term>();
    this.known.set(home, mine);
    const f = mine.get(named.name) ?? this.kit.closure({ id: this.closures++, node: code, env: home.root, vars: new Map(), name: named.name, kept: NOTHING_KEPT });
    mine.set(named.name, f);
    return f;
  }

  closure(node: FunctionNode, env: Env, st: State): Term {
    return this.kit.closure({ id: this.closures++, node, env, vars: st.vars, name: null, kept: st.kept });
  }

  // ---- values ----

  /** A length as React writes it: what comes out of it is worked out by the same rule as React's own (`propertyValue`). A text is as it is. */
  private pixels(value: Term): Term {
    if (!(kindsOf(value) & KIND.number)) return value;
    return this.kit.call(this.kit.sym('global', AS_REACT), null, [value]);
  }

  /** A style whose lengths are written as React writes them. An object from outside is not looked into. */
  private lengths(style: Term): Term {
    const { kit } = this;
    if (style.t === 'choice') return kit.choice(style.test, this.lengths(style.yes), this.lengths(style.no));
    if (style.t !== 'record') return style;
    return kit.record(style.entries.map((e) => (!e.key ? { key: null, value: this.lengths(e.value) } : e.key.t === 'const' && takesPixels(String(e.key.value)) ? { key: e.key, value: this.pixels(e.value) } : e)));
  }

  /**
   * The value of an expression that has no effects. `needs` collects what must not be missing for it to have one; a
   * caller that passes none (the view) compares terms, in which a missing object is a value of its own (`throws`).
   */
  value(node: t.Node, env: Env, st: State, needs: Need[] | null = null, guard: Term = this.kit.true): Term {
    const kit = this.kit;
    node = bare(node);
    const go = (n: t.Node, g: Term = guard): Term => this.value(n, env, st, needs, g);
    if (isInPixels(node)) return this.pixels(go({ ...node, extra: undefined }));
    if (isReactStyle(node)) return this.lengths(go({ ...node, extra: undefined }));
    switch (node.type) {
      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
        return kit.const(node.value);
      case 'NullLiteral':
        return kit.const(null);
      case 'BigIntLiteral':
        return kit.const(BigInt(node.value));
      case 'RegExpLiteral':
        return kit.call(kit.sym('global', 'new RegExp'), null, [kit.const(node.pattern), kit.const(node.flags)]);
      case 'Identifier': {
        const local = env.find(node.name);
        // handing the value on: somebody else can see the list or object from here on
        if (local) st.owned.delete(local.id);
        return this.name(node.name, env, st, node);
      }
      case 'TemplateLiteral': {
        const parts: Term[] = [];
        node.quasis.forEach((q, i) => {
          parts.push(kit.const(q.value.cooked ?? q.value.raw));
          const e = node.expressions[i];
          if (e) parts.push(go(e));
        });
        if (node.expressions.length) kit.by('text-is-glued');
        return kit.glue(parts);
      }
      case 'UnaryExpression': {
        const x = go(node.argument);
        if (node.operator === 'typeof' && this.isMarkup(node.argument, env)) {
          return kit.by('markup-is-a-function'), kit.choice(x, kit.const(env.scope.file.unit.source === 'angular' ? 'object' : 'function'), kit.const('undefined'));
        }
        if (node.operator === '!') return kit.not(x);
        if (node.operator === '-') return kit.op('neg', [x]);
        if (node.operator === '+') return kit.op('plus', [x]);
        if (node.operator === '~' || node.operator === 'typeof' || node.operator === 'void') return kit.op(node.operator, [x]);
        break;
      }
      case 'BinaryExpression':
        if (t.isPrivateName(node.left)) break;
        return kit.op(node.operator, [go(node.left), go(node.right)]);
      case 'LogicalExpression': {
        const a = go(node.left);
        const nil = node.operator === '??';
        const test = nil ? kit.nil(a) : a;
        const b = this.sometimes(() => go(node.right, kit.choice(guard, node.operator === '||' ? kit.not(test) : test, kit.false)));
        return node.operator === '&&' ? kit.and(a, b) : nil ? kit.orNil(a, b) : kit.or(a, b);
      }
      case 'ConditionalExpression': {
        const test = go(node.test);
        return this.sometimes(() => kit.choice(test, go(node.consequent, kit.choice(guard, test, kit.false)), go(node.alternate, kit.choice(guard, kit.not(test), kit.false))));
      }
      case 'SequenceExpression':
        return node.expressions.map((e) => go(e)).at(-1)!;
      case 'ArrayExpression':
        return kit.list(node.elements.map((e) => (!e ? kit.undefined : t.isSpreadElement(e) ? this.spread(go(e.argument), needs, guard, e) : go(e))));
      case 'ObjectExpression':
        return kit.record(
          node.properties.map((p) => {
            if (t.isSpreadElement(p)) return { key: null, value: go(p.argument) };
            const key = !p.computed && t.isIdentifier(p.key) ? kit.const(p.key.name) : go(p.key);
            if (t.isObjectMethod(p)) {
              if (p.kind !== 'method') throw new Unfollowed('an object has a getter or setter');
              return { key, value: this.closure(p, env, st) };
            }
            return { key, value: go(p.value) };
          }),
        );
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        // whoever gets it calls it at some other time, when what it reads may be new
        return this.closure(node, env, st);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
      case 'CallExpression':
      case 'OptionalCallExpression': {
        const chain = this.chain(node, env, st, needs, guard);
        return this.endOf(chain);
      }
      case 'NewExpression': {
        const name = this.globalName(node.callee, env);
        if (!name || !(VALUE_CONSTRUCTORS.has(name) || name === 'Date')) {
          if (st.render) return kit.call(kit.op('new', [go(node.callee)]), null, this.args(node.arguments, env, st, needs, guard));
          break;
        }
        return kit.call(kit.sym('global', `new ${name}`), null, this.args(node.arguments, env, st, needs, guard));
      }
      case 'TaggedTemplateExpression':
        if (!st.render) break;
        return kit.call(go(node.tag), null, [kit.list(node.quasi.quasis.map((q) => kit.const(q.value.raw))), ...node.quasi.expressions.map((e) => go(e))]);
      default:
        break;
    }
    throw new Unfollowed(`${words(node)} is not read as a value here`);
  }

  /** Whether code names markup a parent gives, on a side where that is no node but a slot, a snippet or a template. */
  private isMarkup(raw: t.Node, env: Env): boolean {
    const node = bare(raw);
    if (!t.isIdentifier(node) || env.find(node.name) || !env.scope.file.live) return false;
    const named = env.scope.lookup(node.name);
    // one that may be a text as well (`Snippet | string`) is whatever the parent gave
    return named.kind === 'prop' && named.prop?.markup === true && !(named.prop.type && besideMarkup(named.prop.type).any);
  }

  private spread(x: Term, needs: Need[] | null, guard: Term, at: t.Node): Term {
    if (needs && !neverNil(x)) needs.push({ guard, object: x, at });
    return this.kit.spread(x);
  }

  /** `now`: a function among them is called before the call returns, and never again. */
  args(list: t.CallExpression['arguments'], env: Env, st: State, needs: Need[] | null, guard: Term = this.kit.true, now = false): Term[] {
    return list.map((a) => {
      const fn = now ? bare(a) : a;
      if (now && isFunctionNode(fn)) return this.function(fn, env, st);
      if (t.isSpreadElement(a)) return this.spread(this.value(a.argument, env, st, needs, guard), needs, guard, a);
      if (t.isArgumentPlaceholder(a) ) throw new Unfollowed('a call has a placeholder argument');
      return this.value(a, env, st, needs, guard);
    });
  }

  private endOf(chain: Chain): Term {
    let out = chain.value;
    if (chain.skips.length) this.kit.by('optional-chain-as-choice');
    for (const skip of chain.skips.toReversed()) out = this.kit.choice(skip, this.kit.undefined, out);
    return out;
  }

  private chain(raw: t.Node, env: Env, st: State, needs: Need[] | null, guard: Term): Chain {
    const kit = this.kit;
    // brackets end a chain: `(a?.b).c` reads `c` even when `a` is missing
    if (t.isParenthesizedExpression(raw)) return { value: this.value(raw, env, st, needs, guard), self: null, skips: [] };
    const node = bare(raw);
    const isCall = t.isCallExpression(node) || t.isOptionalCallExpression(node);
    const isMember = t.isMemberExpression(node) || t.isOptionalMemberExpression(node);
    if (!isCall && !isMember) {
      const local = t.isIdentifier(node) ? env.find(node.name) : null;
      // reading a member of a local list does not hand the list on
      return { value: local ? this.name(local.name, env, st, node) : this.value(node, env, st, needs, guard), self: null, skips: [] };
    }
    if (isCall && isLatestCall(node)) {
      kit.by('latest-value-chains');
      return { value: this.latest(env.scope.common(asLatest(node)!), st), self: null, skips: [] };
    }
    if (asMarkup(node)) throw new Unfollowed('markup is held as a value');
    const newest = asNewest(node);
    if (newest) return { value: this.newest(newest, env.scope, st), self: null, skips: [] };
    const first = asNeutral(node, 'initial');
    if (first) return { value: this.atStart(first[0]!, env.scope, st), self: null, skips: [] };
    if (asNeutral(node, 'cell')) throw new Unfollowed('the state itself is handed to other code, which can write it at any time');
    if (isCall && isWriteCall(node)) throw new Unfollowed('state is written while a value is worked out');
    if (isMember) {
      const box = this.boxOf(node, env);
      if (box) return { value: this.held(box.kind, box.name, st), self: null, skips: [] };
      const whole = this.globalName(node, env);
      if (whole && (FIXED(whole) || MOVING_GLOBALS.has(whole))) return { value: kit.sym('global', whole, FIXED(whole) ? '' : st.epoch), self: null, skips: [] };
    }
    const base = this.chain(isCall ? (node.callee as t.Node) : node.object, env, st, needs, guard);
    const skips = [...base.skips];
    const inside = (): Term => skips.reduce((g, s) => kit.choice(g, kit.not(s), kit.false), guard);
    if (node.optional) skips.push(kit.nil(base.value));
    else if (needs && !isCall && !kit.isThere(base.value)) needs.push({ guard: inside(), object: base.value, at: node });
    if (isMember) {
      const key = node.computed ? this.value(node.property, env, st, needs, inside()) : kit.const((node.property as t.Identifier).name);
      return { value: this.member(base.value, key, st), self: base.value, skips };
    }
    const callee = bare(node.callee as t.Node);
    const now = (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property) && (CALLBACK_METHODS.has(callee.property.name) || this.globalName(callee, env) === 'Array.from');
    const given = (): Term[] => this.args(node.arguments, env, st, needs, inside(), now);
    const args = skips.length ? this.sometimes(given) : given();
    return { value: this.callValue(base, args, st, node), self: null, skips };
  }

  /** `ref.current` of one of the component's own refs. */
  boxOf(node: t.Node, env: Env): { kind: 'element' | 'box'; name: string } | null {
    if (!(t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) || node.computed || !t.isIdentifier(node.property, { name: 'current' })) return null;
    const object = bare(node.object);
    if (!t.isIdentifier(object) || env.find(object.name)) return null;
    const named = env.scope.lookup(object.name);
    return named.kind === 'element' || named.kind === 'box' ? { kind: named.kind, name: named.name } : null;
  }

  member(object: Term, key: Term, st: State): Term {
    const kit = this.kit;
    const ref = this.refBehind(object, key);
    if (ref) return this.held(ref.kind, ref.name, st);
    if (object.t === 'sym' && object.role === 'event' && key.t === 'const') {
      // the handler's element cannot contain another, so the event hit the element itself
      if (key.value === 'currentTarget' && st.leaf) return kit.by('leaf-element-is-target'), this.member(object, kit.const('target'), st);
      if (key.value === 'nativeEvent') return kit.by('native-event-is-the-event'), object;
      if (EVENT_CONSTANTS.has(String(key.value))) return kit.get(object, key);
    }
    const found = kit.get(object, key, this.epochOf(object, st));
    return [...st.still, ...(st.guard?.still ?? [])].some((n) => n.startsWith('value:')) ? this.stillThere(found, st) : found;
  }

  /** A member that is listed as a dependency itself (`[toast.id]`) is what it was, also of an object that is another one by now. */
  private stillThere(found: Term, st: State): Term {
    const then = this.kit.replace(found, (p) => (p.t === 'sym' && p.moment === st.turn && ['cell', 'prop', 'rest', 'context', 'hook'].includes(p.role) ? this.kit.sym(p.role, p.name) : null));
    return this.wasStill(`value:${then.id}`, st) ? then : found;
  }

  /** The name of a global (`Math.max`, `window.setTimeout` as `setTimeout`), when the code names one. */
  globalName(node: t.Node, env: Env): string | null {
    node = bare(node);
    if (t.isIdentifier(node)) return !env.find(node.name) && env.scope.lookup(node.name).kind === 'global' ? node.name : null;
    if (!(t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) || node.computed || !t.isIdentifier(node.property)) return null;
    const object = this.globalName(node.object, env);
    if (!object) return null;
    if (object === 'window' || object === 'globalThis') {
      const name = node.property.name;
      return FIXED(name) || MOVING_GLOBALS.has(name) ? (this.kit.by('window-is-global'), name) : null;
    }
    return `${object}.${node.property.name}`;
  }

  /** '' for data the component treats as unchanging, or the effect after which the object was read. */
  epochOf(object: Term, st: State): string {
    return isData(object) && !st.changed ? '' : st.epoch;
  }

  private callValue(callee: Chain, args: Term[], st: State, at: t.CallExpression | t.OptionalCallExpression): Term {
    const kit = this.kit;
    const fn = callee.value;
    if (callee.self && fn.t === 'get' && fn.key.t === 'const' && typeof fn.key.value === 'string') {
      const name = fn.key.value;
      if (METHOD_RESULTS.has(name) || CHANGING_METHODS.has(name)) {
        const changes = CHANGING_METHODS.has(name);
        if (ASKS_WHICH.has(name) && args[0]) kit.sameOne(args[0]);
        return kit.call(changes ? kit.const(`${name}!`) : fn.key, callee.self, args, isData(callee.self) && !st.changed ? '' : st.epoch);
      }
      if (READING_METHODS.has(name)) return kit.call(fn.key, callee.self, args, st.epoch || '0');
      if (st.render) return kit.call(fn.key, callee.self, args, this.epochOf(callee.self, st));
    }
    if (fn.t === 'choice') {
      const each = (f: Term): Term => (f.t === 'const' ? kit.throws : this.callValue({ ...callee, value: f, self: null }, args, st, at));
      return kit.choice(fn.test, each(fn.yes), each(fn.no));
    }
    if (fn.t === 'closure') {
      const v = this.caller.callForValue(fn.closure, args, st);
      if (v) return v;
      // it builds its value step by step, in a loop: the value is whatever this code gives, and is compared by running it
      if (st.render && !readsUntold(fn.closure.node, fn.closure.env.scope)) return kit.call(fn, null, args);
      throw new Unfollowed('a function called for its value does more than that');
    }
    if (fn.t === 'lambda') return kit.apply(fn, args);
    if (fn.t === 'sym' && fn.role === 'global' && FUNCTION_RESULTS.has(fn.name)) return kit.call(fn, null, args);
    if (fn.t === 'sym' && fn.role === 'global' && READING_FUNCTIONS.has(fn.name)) return kit.call(fn, null, args, st.epoch || '0');
    if (st.render) return kit.call(fn, null, args);
    throw new Unfollowed(`${words(at)} calls something whose effects are not known`);
  }

  /** A function as a value: a lambda when all it does is give one, else a closure. */
  function(node: FunctionNode, env: Env, st: State): Term {
    const closure: Closure = { id: this.closures++, node, env, vars: st.vars, name: null, kept: st.kept };
    if (!node.async && !node.generator && node.params.every((p) => !t.isRestElement(p))) {
      const depth = st.lambdas + 1;
      const inner = st.fork();
      inner.lambdas = depth;
      const args = node.params.map((_, i) => this.kit.sym('bound', `${depth}.${i}`));
      const attempt = this.kit.quietly(() => {
        try {
          return this.caller.callForValue(closure, args, inner);
        } catch (e) {
          if (e instanceof Unfollowed) return null;
          throw e;
        }
      });
      if (attempt.value) {
        attempt.rules.forEach((r) => this.kit.by(r));
        return this.kit.lambda(depth, node.params.length, attempt.value);
      }
    }
    return this.kit.closure(closure);
  }

  // ---- taking values apart ----

  /** The value a pattern gives one of its names, or null when the pattern does not have it. */
  takeOut(pattern: t.Node, source: Term, name: string, env: Env, st: State): Term | null {
    let found: Term | null = null;
    this.eachTaken(pattern, source, env, st, null, (n, v) => {
      if (n === name) found = v;
    });
    return found;
  }

  /** Every name of a pattern with its value. */
  eachTaken(pattern: t.Node, source: Term, env: Env, st: State, needs: Need[] | null, visit: (name: string, value: Term) => void): void {
    const kit = this.kit;
    const p = bare(pattern);
    if (t.isIdentifier(p)) return visit(p.name, source);
    if (t.isAssignmentPattern(p)) {
      const missing = kit.equal(source, kit.undefined);
      return this.eachTaken(p.left, kit.choice(missing, this.value(p.right, env, st, needs, missing), source), env, st, needs, visit);
    }
    if (needs && (t.isObjectPattern(p) || t.isArrayPattern(p)) && !kit.isThere(source)) needs.push({ guard: kit.true, object: source, at: p });
    if (t.isObjectPattern(p)) {
      kit.by('taken-apart');
      const keys: Term[] = [];
      for (const prop of p.properties) {
        if (t.isRestElement(prop)) {
          this.eachTaken(prop.argument, kit.without(source, keys), env, st, needs, visit);
          continue;
        }
        const key = !prop.computed && t.isIdentifier(prop.key) ? kit.const(prop.key.name) : this.value(prop.key, env, st, needs);
        keys.push(key);
        this.eachTaken(prop.value, this.member(source, key, st), env, st, needs, visit);
      }
      return;
    }
    if (t.isArrayPattern(p)) {
      kit.by('taken-apart');
      p.elements.forEach((e, i) => {
        if (!e) return;
        if (t.isRestElement(e)) this.eachTaken(e.argument, kit.call(kit.const('slice'), kit.call(kit.sym('global', 'Array.from'), null, [source]), [kit.const(i)]), env, st, needs, visit);
        else this.eachTaken(e, kit.nth(source, i, this.epochOf(source, st)), env, st, needs, visit);
      });
      return;
    }
    throw new Unfollowed(`${words(p)} is not read as a pattern`);
  }

  // ---- which code only gives a value ----

  /** Whether evaluating the code does nothing but give its value (it may still throw). */
  pure(raw: t.Node, env: Env, st: State): boolean {
    const node = bare(raw);
    const go = (n: t.Node | null | undefined): boolean => !n || this.pure(n, env, st);
    switch (node.type) {
      case 'StringLiteral':
      case 'NumericLiteral':
      case 'BooleanLiteral':
      case 'NullLiteral':
      case 'BigIntLiteral':
      case 'RegExpLiteral':
      case 'Identifier':
        return true;
      case 'TemplateLiteral':
        return node.expressions.every(go);
      case 'UnaryExpression':
        return node.operator !== 'delete' && node.operator !== 'throw' && go(node.argument);
      case 'BinaryExpression':
        return !t.isPrivateName(node.left) && go(node.left) && go(node.right);
      case 'LogicalExpression':
        return go(node.left) && go(node.right);
      case 'ConditionalExpression':
        return go(node.test) && go(node.consequent) && go(node.alternate);
      case 'SequenceExpression':
        return node.expressions.every(go);
      case 'ArrayExpression':
        return node.elements.every((e) => !e || go(t.isSpreadElement(e) ? e.argument : e));
      case 'ObjectExpression':
        return node.properties.every((p) => (t.isSpreadElement(p) ? go(p.argument) : t.isObjectProperty(p) && (!p.computed || go(p.key)) && go(p.value)));
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return go(node.object) && (!node.computed || go(node.property)) && !t.isSuper(node.object);
      case 'NewExpression': {
        const name = this.globalName(node.callee, env);
        return !!name && (VALUE_CONSTRUCTORS.has(name) || (name === 'Date' && node.arguments.length > 0)) && node.arguments.every((a) => go(t.isSpreadElement(a) ? a.argument : a));
      }
      case 'CallExpression':
      case 'OptionalCallExpression':
        return this.pureCall(node, env, st);
      default:
        return false;
    }
  }

  private pureCall(node: t.CallExpression | t.OptionalCallExpression, env: Env, st: State): boolean {
    if (isLatestCall(node) || asNewest(node)) return true;
    if (isWriteCall(node)) return false;
    const callee = bare(node.callee);
    const plain = (skip: number): boolean => node.arguments.every((a, i) => i === skip || (t.isSpreadElement(a) ? this.pure(a.argument, env, st) : !isFunctionNode(a) && this.pure(a, env, st)));
    const whole = this.globalName(callee, env);
    if (whole && FUNCTION_RESULTS.has(whole)) {
      const second = node.arguments[1];
      if (whole === 'Array.from' && second) return plain(1) && this.pureFunction(second, env, st);
      return plain(-1);
    }
    if (whole && READING_FUNCTIONS.has(whole)) return plain(-1);
    if (!(t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) || callee.computed || !t.isIdentifier(callee.property)) return false;
    const name = callee.property.name;
    if (!this.pure(callee.object, env, st)) return false;
    if (READING_METHODS.has(name)) return !isFromElsewhere(callee.object, env.scope) && plain(-1);
    if ((name === 'sort' || name === 'reverse' || name === 'fill') && isFresh(bare(callee.object))) return node.arguments.length ? this.pureFunction(node.arguments[0]!, env, st) || plain(-1) : true;
    if (!METHOD_RESULTS.has(name)) return false;
    if (name === 'test') {
      const re = bare(callee.object);
      return t.isRegExpLiteral(re) && !/[gy]/.test(re.flags) && plain(-1);
    }
    if (DATA_ONLY_METHODS.has(name)) {
      const probe = this.kit.quietly(() => this.value(callee.object, env, st.fork()));
      if (!isData(probe.value) && !isList(probe.value)) return false;
    }
    if (CALLBACK_METHODS.has(name)) {
      const at = name.startsWith('replace') ? 1 : 0;
      const given = node.arguments[at];
      if (given && (isFunctionNode(bare(given)) || (t.isIdentifier(bare(given)) && !name.startsWith('replace')))) return plain(at) && this.pureFunction(given, env, st);
    }
    return plain(-1);
  }

  private readonly pureKnown = new WeakMap<t.Node, boolean>();

  /** Whether a function given to `map` and the like does nothing but give a value for each item. */
  private pureFunction(raw: t.Node, env: Env, st: State): boolean {
    const node = bare(raw);
    if (t.isIdentifier(node)) {
      if (env.find(node.name)) {
        const v = this.name(node.name, env, st, node);
        return v.t === 'closure' ? this.pureFunction(v.closure.node, v.closure.env, st) : v.t === 'lambda';
      }
      const named = env.scope.lookup(node.name);
      if (named.kind === 'function') return this.pureFunction(named.node, env.scope.root, st);
      return named.kind === 'global' && FUNCTION_RESULTS.has(named.name);
    }
    if (!isFunctionNode(node) || node.async || node.generator) return false;
    const known = this.pureKnown.get(node);
    if (known !== undefined) return known;
    this.pureKnown.set(node, false); // one that calls itself is not
    // its own locals are not in `env`, so ask by shape: only calls the tables know, and nothing written
    let ok = true;
    walk(node.body, (n) => {
      if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n) || t.isThrowStatement(n) || t.isLoop(n) || t.isTryStatement(n) || t.isTaggedTemplateExpression(n) || t.isThisExpression(n) || isWriteCall(n)) ok = false;
      if (t.isNewExpression(n)) ok &&= this.pure({ ...n, arguments: [] }, env, st) || (t.isIdentifier(n.callee, { name: 'Date' }) && n.arguments.length > 0);
      if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && !isLatestCall(n) && !asNewest(n)) {
        const callee = bare(n.callee);
        const whole = this.globalName(callee, env);
        if (whole) ok &&= FUNCTION_RESULTS.has(whole);
        else if ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property)) ok &&= METHOD_RESULTS.has(callee.property.name) && !startsOutside(callee.object, env);
        else if (t.isIdentifier(callee) && env.scope.lookup(callee.name).kind === 'function') ok &&= this.pureFunction(callee, env, st);
        else ok = false;
      }
      return ok;
    });
    this.pureKnown.set(node, ok);
    return ok;
  }
}

/**
 * What a kept function or value sees when it is used by code that is kept itself. Reached under the older list, it is the
 * one of that moment, with everything it had left out itself. Otherwise only its own list counts.
 */
export function keptWithin(key: string, own: Kept, around: Kept): Kept {
  const since = around.get(key);
  if (since === undefined) return own;
  const out = new Map(around);
  for (const [name, moment] of own) out.set(name, `${moment} (${since})`);
  return out;
}

/** Stands for every name but some. */
const allBut = (but: (name: string) => boolean): ReadonlySet<string> => Object.assign(new Set<string>(), { has: (name: string) => !but(name) });
const EVERY = allBut(() => false);

/** A copy to work a value out in: reading for a value must not count as a read of the turn. */
function pureState(st: State): State {
  const s = st.fork();
  s.rereads = st.rereads;
  s.reads = st.reads;
  st.readLive = true;
  return s;
}

/** The state as it was when the current turn began. */
function atTurnStart(st: State): State {
  const s = pureState(st);
  s.latest = new Map();
  s.moment = s.outer = s.beyond = s.epoch = st.turn;
  s.moved = { props: false, outside: false };
  return s;
}

export function isFunctionNode(node: t.Node): node is t.ArrowFunctionExpression | t.FunctionExpression {
  return t.isArrowFunctionExpression(node) || t.isFunctionExpression(node);
}

/** Whether the leftmost name of a member chain is an import, a hook's result or a global object. */
function startsOutside(node: t.Node, env: Env): boolean {
  let at = bare(node);
  for (;;) {
    if (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) at = bare(at.object);
    else if (t.isCallExpression(at) || t.isOptionalCallExpression(at)) at = bare(at.callee);
    else break;
  }
  if (!t.isIdentifier(at) || env.find(at.name)) return false;
  const kind = env.scope.lookup(at.name).kind;
  return kind === 'import' || kind === 'hook' || kind === 'context';
}

/** Whether an expression makes a list or object nobody else holds yet. */
export function isFresh(raw: t.Node): boolean {
  const node = bare(raw);
  if (t.isArrayExpression(node) || t.isObjectExpression(node)) return true;
  if (t.isNewExpression(node)) return t.isIdentifier(node.callee) && ['Set', 'Map', 'Array'].includes(node.callee.name);
  if (!t.isCallExpression(node)) return false;
  const callee = bare(node.callee);
  if (!t.isMemberExpression(callee) || callee.computed || !t.isIdentifier(callee.property)) return false;
  if (t.isIdentifier(callee.object, { name: 'Array' })) return true;
  if (t.isIdentifier(callee.object, { name: 'Object' })) return ['keys', 'values', 'entries', 'fromEntries'].includes(callee.property.name);
  if (callee.property.name === 'sort' || callee.property.name === 'reverse') return isFresh(callee.object);
  return FRESH.has(callee.property.name);
}

/**
 * Whether a value is data: state, props and what is worked out from them. React's own rule is that nobody changes such a
 * value in place, so a member of it reads the same at every moment. Everything else (an element, what a ref holds, an
 * object from a call) can change under the reader.
 */
export function isData(x: Term): boolean {
  switch (x.t) {
    case 'const':
    case 'glue':
    case 'list':
    case 'record':
    case 'lambda':
      return true;
    case 'sym':
      return ['cell', 'prop', 'rest', 'item', 'index', 'bound', 'module', 'id'].includes(x.role);
    case 'get':
      return x.epoch === '' && isData(x.object);
    case 'choice':
      return isData(x.yes) && isData(x.no);
    case 'call':
      return x.self ? x.epoch === '' && isData(x.self) : x.fn.t === 'sym' && x.fn.role === 'global' && x.args.every((a) => isSpread(a) || isData(a) || a.t === 'closure');
    case 'op':
      return x.args.every(isData);
    case 'closure':
      return false;
  }
}

/**
 * Whether a value is a list for certain, so that `filter` on it is the method every list has. What is in the list may
 * still be anything (`Array.from(event.dataTransfer.files)`).
 */
export function isList(x: Term): boolean {
  if (x.t === 'list') return true;
  if (x.t === 'choice') return isList(x.yes) && isList(x.no);
  if (x.t !== 'call') return false;
  if (!x.self) return x.fn.t === 'sym' && x.fn.role === 'global' && LISTS.has(x.fn.name);
  return x.fn.t === 'const' && (LIST_TO_LIST.has(String(x.fn.value)) ? isList(x.self) : x.fn.value === 'split' && isText(x.self));
}
const LISTS = new Set(['Array.from', 'Array.of', 'Object.keys', 'Object.values', 'Object.entries']);
const LIST_TO_LIST = new Set('map filter slice concat flat flatMap toSorted toReversed toSpliced with sort! reverse!'.split(' '));

/** A constant that can stand for its name: a string, a number, a template of them. */
function isPlain(node: t.Node): boolean {
  const n = bare(node);
  if (t.isUnaryExpression(n)) return n.operator === '-' && isPlain(n.argument);
  if (t.isTemplateLiteral(n)) return n.expressions.length === 0;
  return t.isStringLiteral(n) || t.isNumericLiteral(n) || t.isBooleanLiteral(n) || t.isNullLiteral(n);
}

const WORDS: Record<string, string> = {
  AwaitExpression: 'an `await`',
  YieldExpression: 'a `yield`',
  JSXElement: 'markup held as a value',
  JSXFragment: 'markup held as a value',
  ThisExpression: '`this`',
  ClassExpression: 'a class',
  AssignmentExpression: 'an assignment',
  UpdateExpression: 'an assignment',
  TaggedTemplateExpression: 'a tagged template',
  Import: 'a dynamic import',
  MetaProperty: '`import.meta`',
  CallExpression: 'a call',
  OptionalCallExpression: 'a call',
  NewExpression: 'an object built with `new`',
  RestElement: 'the rest of a pattern',
};

/** What a kind of code is called in a sentence. */
export function words(node: t.Node): string {
  return WORDS[node.type] ?? `code of the kind ${node.type}`;
}
