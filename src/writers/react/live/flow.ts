import * as t from '@babel/types';
import { isHarmless, RUNS_NOW, waitsOnce } from '../../../form/known-calls.js';
import { asLatest, asMarkup, asWrite } from '../../../form/names.js';
import { isTypeOnly, unwrap } from '../../../form/scope.js';
import type { FormEvent, FormNode, FormStep } from '../../../form/types.js';
import type { Facts } from './facts.js';
import { HeldFunctions, methodOf, rootOf, type Held } from './held.js';
import { elsewhere, FRESH, join, LATER, meet, outside, same, waited, written, type State } from './state.js';

export interface Read {
  node: t.Node;
  name: string;
  /** `$latest(name)`, which reads the newest value wherever React lets it */
  latest: boolean;
  state: State;
  owner: Owner;
  /** the writes whose value it is a part of, the innermost first */
  inside: readonly t.CallExpression[];
  /** it is only read to be called, or to call something in it */
  called: boolean;
}

export interface Write {
  node: t.CallExpression;
  cell: string;
  state: State;
  owner: Owner;
}

/** A function together with all that runs in one go with it (`forEach` callbacks, its own helpers): a local of it reaches there. */
export interface Owner {
  fn: t.Function | t.BlockStatement;
}

/** Calls that make the browser run handlers before they come back, with the events those hear. */
const DISPATCHES: Record<string, readonly string[]> = {
  click: ['click'], focus: ['focus', 'focusin', 'blur', 'focusout'], blur: ['blur', 'focusout'], submit: ['submit'], requestSubmit: ['submit'], reset: ['reset'], select: ['select'], close: ['close'], showModal: ['focus', 'focusin', 'toggle'], dispatchEvent: [],
};
/** No names: every handler of the view. */
const ANY_EVENT: readonly string[] = [];
/** Several of these can come before React renders again. After any other event it renders before the next one. */
const CONTINUOUS = new Set('drag dragenter dragleave dragover mousemove mouseout mouseover mouseenter mouseleave pointermove pointerout pointerover pointerenter pointerleave scroll touchmove wheel'.split(' '));

interface Local {
  fn: t.Function;
}

interface Context {
  owner: Owner;
  locals: ReadonlyMap<string, Local>;
  inside: readonly t.CallExpression[];
  /** states at every `return`, and at `break` and `continue` of the loops around */
  returns: State[];
  jumps: State[][];
  /** the cells written on the way, also by what is called */
  wrote: Set<string>;
  /** code that runs while rendering: a function it leaves somewhere is made anew by each render */
  rendering: boolean;
  /** it is part of the render or the setup itself, not of something that runs later: nothing is written on the way */
  drawing?: boolean;
  called?: boolean;
}

/**
 * Follows live code the way it runs and finds every read whose value may not be the one of the render the code belongs to. It
 * goes round until nothing new is found, since what a function starts with depends on who calls it, and what a caller goes on
 * with on what the function writes.
 */
export class Flow {
  readonly reads = new Map<t.Node, Read>();
  readonly writes = new Map<t.CallExpression, Write>();
  /** functions of the component that code hands to something that keeps them, or takes away again by the same function */
  readonly kept = new Set<string>();
  /** effects that follow what an earlier one of the same commit writes: React runs them once with the old value first */
  readonly again = new Map<FormStep, ReadonlySet<string>>();
  /** what the functions of the component start with, and those written inside other code that are called by it */
  private readonly entries = new Map<Held, State>();
  private readonly held: HeldFunctions;
  private readonly owners = new Map<t.Node, Owner>();
  /** what a function of the component or one in the view writes before it is over */
  private readonly writtenBy = new Map<Held | t.Node, Set<string>>();
  private readonly handlers: { event: string; writes: Set<string> }[] = [];
  private dispatched: State = FRESH;
  private readonly active = new Set<t.Node>();
  private changed = true;

  constructor(private readonly facts: Facts) {
    this.held = new HeldFunctions(facts);
    // every round can only add to what is known, and there is a last thing to know
    for (let round = 0; this.changed && round < 50; round++) {
      this.changed = false;
      this.round();
    }
  }

  private round(): void {
    const { of } = this.facts;
    const before = this.handlers.splice(0);
    const heard = (events: readonly string[]): string[] => before.filter((h) => !events.length || events.includes(h.event)).flatMap((h) => [...h.writes]);
    this.heard = heard;
    let effects = new Set<string>();
    if ('props' in of) for (const p of of.props) if (p.fallback) this.render(p.fallback);
    for (const s of of.steps) {
      switch (s.kind) {
        case 'cell':
        case 'box':
          // what a function in a first value sees is the first render, for as long as the value is there
          if (s.init) this.render(s.init, true);
          break;
        case 'derived':
        case 'taken':
          this.render(s.value, s.kind === 'derived' && s.deps === 'mount');
          break;
        case 'function': {
          const entry = this.entries.get(s.name);
          if (entry) this.whole(s.node, entry, undefined, s.name);
          break;
        }
        case 'effect': {
          // effects of one commit run one after the other, and what the first writes the next one reads
          const before = s.when === 'render' ? [] : [...effects, ...this.fromRefs];
          // one that follows what was written runs again with the new value, so its reads are those of its own render
          const follows = new Set(Array.isArray(s.deps) ? s.deps.flatMap((d) => this.facts.readBy(d)).flatMap((n) => [n, ...this.facts.sources(n)]) : []);
          const again = before.filter((n) => follows.has(n));
          if (again.length) this.again.set(s, new Set(again));
          const context = this.context(s.body);
          this.block(s.body.body, elsewhere(before.filter((n) => !follows.has(n))), context);
          effects = new Set([...effects, ...context.wrote]);
          break;
        }
        case 'hook':
          this.hookCall(s.call);
          break;
        case 'provide':
          this.group([s.value]);
          break;
        case 'expose':
          this.group([s.members]);
          break;
        case 'run':
          // start.ts has made an effect of it
          break;
      }
    }
    if ('view' in of) this.view([of.view]);
    else if (of.returns) this.group([of.returns]);
  }

  /** cells that hold an element: React fills them in the same commit the effects belong to */
  private readonly fromRefs = new Set<string>();

  private heard: (events: readonly string[]) => string[] = () => [];

  /** Markup: its expressions are read by the render, its functions run later with the values of that render. */
  private view(nodes: readonly FormNode[]): void {
    const render = (e: t.Node | null | undefined | true): void => void (e && e !== true && this.render(e));
    for (const n of nodes) {
      switch (n.kind) {
        case 'element':
          n.attrs.forEach((a) => render(a.value));
          n.events.forEach((e) => this.handler(e));
          this.ref(n.ref);
          n.motion?.props.forEach((p) => render(p.value));
          this.view(n.children);
          break;
        case 'component': {
          render(n.picks);
          this.ref(n.ref);
          n.motion?.props.forEach((p) => render(p.value));
          this.group([...n.props.flatMap((p) => (p.value === true ? [] : [p.value])), ...n.events.map((e) => e.handler)]);
          n.slots.forEach((s) => this.view(s.children));
          break;
        }
        case 'value':
          render(n.expr);
          break;
        case 'when':
          for (const b of n.branches) {
            render(b.test);
            this.view(b.children);
          }
          break;
        case 'each':
          render(n.list);
          n.locals.forEach((d) => d.declarations.forEach((x) => render(x.init)));
          render(n.key);
          this.view(n.children);
          break;
        case 'slot':
          this.group(n.args);
          this.view(n.fallback);
          break;
        case 'group':
          n.locals?.forEach((d) => d.declarations.forEach((x) => render(x.init)));
          this.view(n.children);
          break;
        case 'keyed':
          render(n.key);
          this.view(n.children);
          break;
        case 'presence':
          n.attrs.forEach((a) => render(a.value));
          this.view(n.children);
          break;
        case 'portal':
          render(n.to);
          this.view(n.children);
          break;
        case 'html':
          render(n.value);
          break;
        case 'text':
          break;
      }
    }
  }

  private ref(value: t.Expression | null): void {
    if (!value) return;
    if (!t.isCallExpression(value) || !t.isIdentifier(value.callee)) {
      for (const cell of this.start(value, FRESH)) this.fromRefs.add(cell);
      return;
    }
    // helpers of the writer: `allRefs(a, b)`, and `listen('wheel', …)`, after which React may take its time to render
    const listens = /^listen\d*$/.test(value.callee.name);
    for (const a of value.arguments as t.Expression[]) {
      if (!listens) this.ref(a);
      else this.handlers.push({ event: 'wheel', writes: this.start(a, elsewhere(this.heard([...CONTINUOUS]))) });
    }
  }

  /** A handler of the DOM starts with the values of the last render, unless one that came just before it wrote. */
  private handler(e: FormEvent): void {
    const before = CONTINUOUS.has(e.name) ? join(this.dispatched, elsewhere(this.heard([...CONTINUOUS]))) : this.dispatched;
    this.handlers.push({ event: e.name, writes: this.start(e.handler, before) });
  }

  /** Functions given to other code, which may call one after another, or one several times, before anything renders. */
  private group(values: readonly t.Expression[]): void {
    const functions = values.flatMap((v) => functionsIn(v, (name) => this.facts.functions.has(name)));
    const writes = functions.flatMap((f) => [...(this.writtenBy.get(t.isIdentifier(f) ? f.name : f) ?? [])]);
    functions.forEach((f) => this.start(f, elsewhere(writes)));
    values.forEach((v) => this.render(v));
  }

  /** Runs what is given as a function; anything else gives one by being read. Gives back what it writes. */
  private start(value: t.Expression | t.ObjectMethod, entry: State): Set<string> {
    const f = unwrap(value);
    if (t.isArrowFunctionExpression(f) || t.isFunctionExpression(f) || t.isObjectMethod(f)) return this.whole(f, entry);
    if (t.isIdentifier(f) && this.facts.functions.has(f.name)) {
      this.enter(f.name, entry);
      return this.writtenBy.get(f.name) ?? new Set();
    }
    this.render(value);
    return new Set();
  }

  private writesOf(of: string | t.Node, wrote: ReadonlySet<string>): Set<string> {
    const known = this.writtenBy.get(of) ?? new Set();
    this.writtenBy.set(of, known);
    for (const cell of wrote) {
      if (known.has(cell)) continue;
      known.add(cell);
      this.changed = true;
    }
    return known;
  }

  /** What a hook is given lives as long as the component: a function in it is the first render's. */
  private hookCall(call: t.CallExpression): void {
    for (const a of call.arguments) this.expression(a, FRESH, { ...this.context(call), rendering: false, drawing: true });
  }

  private render(e: t.Node, once = false): void {
    this.expression(e, FRESH, { ...this.context(e), rendering: !once, drawing: true });
  }

  private context(node: t.Node): Context {
    return { owner: this.owner(node), locals: new Map(), inside: [], returns: [], jumps: [], wrote: new Set(), rendering: false };
  }

  private owner(node: t.Node): Owner {
    let owner = this.owners.get(node);
    if (!owner) {
      owner = { fn: node as Owner['fn'] };
      this.owners.set(node, owner);
    }
    return owner;
  }

  /** A function of its own, from its first line to every way out. Gives back what it writes. */
  private whole(fn: t.Function, entry: State, around?: Context, name?: string): Set<string> {
    const c = { ...this.context(fn), locals: around?.locals ?? new Map<string, Local>() };
    this.body(fn, entry, c);
    return this.writesOf(name ?? fn, c.wrote);
  }

  private enter(fn: Held, entry: State): void {
    const known = this.entries.get(fn);
    const joined = known ? join(known, entry) : entry;
    if (known && same(known, joined)) return;
    this.entries.set(fn, joined);
    this.changed = true;
  }

  /** Where a function starts that a render makes: with the values of the render, and with what a caller of it has written. */
  private made(fn: t.Function): State {
    const called = this.entries.get(fn);
    return called ? join(FRESH, called) : FRESH;
  }

  private body(fn: t.Function, entry: State, outer: Context): State {
    if (this.active.has(fn)) return entry;
    this.active.add(fn);
    const c: Context = { ...outer, returns: [], jumps: [], rendering: false, drawing: false };
    let s = entry;
    for (const p of fn.params) s = this.pattern(p, s, c);
    const end = t.isBlockStatement(fn.body) ? this.block(fn.body.body, s, c) : this.expression(fn.body, s, c);
    this.active.delete(fn);
    return meet([end, ...c.returns]) ?? s;
  }

  // Statements. Null: nothing after this is reached.

  private block(statements: readonly t.Statement[], entry: State, outer: Context): State | null {
    const c: Context = { ...outer, locals: new Map([...outer.locals, ...localFunctions(statements)]) };
    let s: State | null = entry;
    for (const x of statements) {
      if (!s) break;
      s = this.statement(x, s, c);
    }
    return s;
  }

  private statement(x: t.Statement, s: State, c: Context): State | null {
    const value = (e: t.Node | null | undefined, from = s): State => (e ? this.expression(e, from, c) : from);
    switch (x.type) {
      case 'ExpressionStatement':
        return value(x.expression);
      case 'VariableDeclaration':
        return x.declarations.reduce((at, d) => {
          const known = t.isIdentifier(d.id) && d.init && c.locals.get(d.id.name)?.fn === unwrap(d.init);
          return known ? at : this.pattern(d.id, value(d.init, at), c);
        }, s);
      case 'ReturnStatement':
        c.returns.push(value(x.argument));
        return null;
      case 'ThrowStatement':
        c.returns.push(value(x.argument));
        return null;
      case 'BlockStatement':
        return this.block(x.body, s, c);
      case 'IfStatement': {
        const test = value(x.test);
        return meet([this.statement(x.consequent, test, c), x.alternate ? this.statement(x.alternate, test, c) : test]);
      }
      case 'ForStatement': {
        const start = t.isVariableDeclaration(x.init) ? this.statement(x.init, s, c)! : value(x.init);
        return this.loop(value(x.test, start), (at) => {
          const after = this.statement(x.body, at, c);
          return after && value(x.test, value(x.update, after));
        }, c);
      }
      case 'ForOfStatement':
      case 'ForInStatement': {
        const list = value(x.right);
        const each = x.type === 'ForOfStatement' && x.await ? waited(list) : list;
        return this.loop(each, (at) => this.statement(x.body, at, c), c);
      }
      case 'WhileStatement':
        return this.loop(value(x.test), (at) => {
          const after = this.statement(x.body, at, c);
          return after && value(x.test, after);
        }, c);
      case 'DoWhileStatement':
        return this.loop(s, (at) => {
          const after = this.statement(x.body, at, c);
          return after && value(x.test, after);
        }, c);
      case 'SwitchStatement': {
        const jumps: State[] = [];
        const inner = { ...c, jumps: [...c.jumps, jumps] };
        let test = value(x.discriminant);
        let through: State | null = null;
        for (const k of x.cases) {
          test = value(k.test, test);
          through = this.block(k.consequent, through ? join(through, test) : test, inner);
        }
        return meet([through, ...jumps, ...(x.cases.some((k) => !k.test) ? [] : [test])]);
      }
      case 'LabeledStatement':
        return this.statement(x.body, s, c);
      case 'BreakStatement':
      case 'ContinueStatement':
        // with a label it may leave any loop around it
        for (const j of x.label ? c.jumps : c.jumps.slice(-1)) j.push(s);
        return null;
      case 'TryStatement': {
        const after = this.block(x.block.body, s, c);
        // it may stop at any point: everything it writes may be written, or not
        const stopped = join(s, this.anywhere(x.block, s, c));
        const caught = x.handler ? this.block(x.handler.body.body, stopped, c) : null;
        const end = meet([after, caught]);
        if (!x.finalizer) return end;
        const last = this.block(x.finalizer.body, join(end ?? stopped, stopped), c);
        return end && last;
      }
      default:
        return s;
    }
  }

  /** A body that may run any number of times: what one round leaves, the next one starts with. */
  private loop(entry: State, round: (at: State) => State | null, c: Context): State {
    let at = entry;
    for (;;) {
      const jumps: State[] = [];
      c.jumps.push(jumps);
      const after = round(at);
      c.jumps.pop();
      const next = meet([at, after, ...jumps])!;
      if (same(next, at)) return at;
      at = next;
    }
  }

  /** The state somewhere inside a block: what it writes directly or through functions, and whether it waits. */
  private anywhere(block: t.BlockStatement, s: State, c: Context): State {
    const end = this.block(block.body, s, { ...c, returns: [], jumps: c.jumps.map(() => []) });
    const inner: Context = { ...c, returns: [], jumps: c.jumps.map(() => []) };
    this.block(block.body, s, inner);
    let all = meet([end, ...inner.returns]) ?? s;
    t.traverseFast(block, (n) => {
      const write = asWrite(n);
      if (write && !all.pending.has(write.cell)) all = { ...all, pending: new Map([...all.pending, [write.cell, { by: new Set([n as t.CallExpression]), sure: false, waited: false }]]) };
      if (t.isAwaitExpression(n)) all = waited(all);
    });
    return all;
  }

  private pattern(p: t.Node, s: State, c: Context): State {
    if (t.isAssignmentPattern(p)) return this.pattern(p.left, join(s, this.expression(p.right, s, c)), c);
    if (t.isObjectPattern(p)) return p.properties.reduce((at, x) => (t.isRestElement(x) ? at : this.pattern(x.value, x.computed ? this.expression(x.key, at, c) : at, c)), s);
    if (t.isArrayPattern(p)) return p.elements.reduce((at, x) => (x ? this.pattern(x, at, c) : at), s);
    return s;
  }

  // Expressions, in the order they are worked out.

  private expression(node: t.Node, s: State, given: Context): State {
    if (isTypeOnly(node)) return s;
    const e = unwrap(node);
    if (t.isIdentifier(e)) return this.name(e, s, given);
    const c = given.called && !t.isMemberExpression(e) && !t.isOptionalMemberExpression(e) ? { ...given, called: false } : given;
    const value = (x: t.Node | null | undefined, from: State): State => (x ? this.expression(x, from, c) : from);
    const markup = asMarkup(e);
    if (markup) {
      this.view(markup);
      return s;
    }
    const write = asWrite(e);
    if (write) return this.write(e as t.CallExpression, write, s, c);
    const latest = asLatest(e);
    if (latest !== null) {
      this.read(e, latest, true, s, c);
      return s;
    }
    switch (e.type) {
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        // where it goes is not known here: a render makes it anew each time, anything else may keep it
        if (c.rendering) this.whole(e, this.made(e));
        else this.whole(e, LATER, c);
        return s;
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return e.computed ? this.expression(e.property, value(e.object, s), { ...c, called: false }) : value(e.object, s);
      case 'CallExpression':
      case 'OptionalCallExpression':
      case 'NewExpression':
        return this.call(e, s, c);
      case 'AwaitExpression':
      case 'YieldExpression':
        return waited(value(e.argument, s));
      case 'LogicalExpression': {
        const left = value(e.left, s);
        return join(left, value(e.right, left));
      }
      case 'ConditionalExpression': {
        const test = value(e.test, s);
        return join(value(e.consequent, test), value(e.alternate, test));
      }
      case 'AssignmentExpression': {
        const target = t.isMemberExpression(e.left) ? value(e.left, s) : this.pattern(e.left, s, c);
        return value(e.right, target);
      }
      case 'ObjectExpression':
        return e.properties.reduce((at, p) => {
          if (t.isSpreadElement(p)) return value(p.argument, at);
          const key = p.computed ? value(p.key, at) : at;
          if (!t.isObjectMethod(p)) return value(p.value, key);
          if (c.rendering) this.whole(p, this.made(p));
          else this.whole(p, LATER, c);
          return key;
        }, s);
      case 'ClassExpression':
        for (const m of e.body.body) if (t.isClassMethod(m)) this.whole(m, LATER, c);
        return s;
      default: {
        let at = s;
        for (const key of t.VISITOR_KEYS[e.type] ?? []) {
          const child = (e as unknown as Record<string, t.Node | (t.Node | null)[] | null>)[key];
          for (const x of Array.isArray(child) ? child : [child]) at = value(x, at);
        }
        return at;
      }
    }
  }

  private name(e: t.Identifier, s: State, c: Context): State {
    const local = c.locals.get(e.name);
    if (local) {
      this.whole(local.fn, LATER, c);
      return s;
    }
    if (this.facts.functions.has(e.name)) {
      this.enter(e.name, c.rendering ? FRESH : LATER);
      return s;
    }
    this.read(e, e.name, false, s, c);
    return s;
  }

  private read(node: t.Node, name: string, latest: boolean, s: State, c: Context): void {
    if (!this.facts.changes(name)) return;
    const known = this.reads.get(node);
    const state = known ? join(known.state, s) : s;
    if (known && same(known.state, state)) return;
    this.reads.set(node, { node, name, latest, state, owner: known?.owner ?? c.owner, inside: c.inside, called: c.called === true });
    this.changed = true;
    // to work a derived value out again, the functions it calls are called again
    const step = this.facts.derived.get(name);
    if (step && (state.later || this.facts.sources(name).some((x) => state.pending.has(x)))) {
      t.traverseFast(step.value, (n) => void (t.isIdentifier(n) && this.facts.functions.has(n.name) && this.enter(n.name, outside(state))));
    }
  }

  private write(node: t.CallExpression, { cell, value }: { cell: string; value: t.Expression }, s: State, c: Context): State {
    const known = this.writes.get(node);
    const before = known ? join(known.state, s) : s;
    if (!known || !same(known.state, before)) {
      this.writes.set(node, { node, cell, state: before, owner: known?.owner ?? c.owner });
      this.changed = true;
    }
    c.wrote.add(cell);
    const after = this.expression(value, s, { ...c, inside: [node, ...c.inside] });
    return { ...after, pending: new Map([...after.pending, [cell, { by: new Set([node]), sure: true, waited: false }]]) };
  }

  private call(e: t.CallExpression | t.OptionalCallExpression | t.NewExpression, s: State, c: Context): State {
    const callee = unwrap(e.callee);
    const member = t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? callee : null;
    const method = methodOf(callee);
    const isFunction = t.isArrowFunctionExpression(callee) || t.isFunctionExpression(callee);
    const own = t.isIdentifier(callee) ? (c.locals.get(callee.name) ?? null) : null;
    const step = t.isIdentifier(callee) && !own ? (this.facts.functions.get(callee.name) ?? null) : null;
    let at = isFunction || own || step ? s : this.expression(callee, s, { ...c, called: t.isIdentifier(callee) || t.isIdentifier(member?.object) });
    // what it is given is ready before it runs
    const now = (method !== null && RUNS_NOW.has(method)) || (t.isNewExpression(e) && t.isIdentifier(callee, { name: 'Promise' }));
    const run: t.Function[] = [];
    for (const a of e.arguments) {
      const given = unwrap(a);
      const local = t.isIdentifier(given) ? c.locals.get(given.name)?.fn : undefined;
      const passed = t.isIdentifier(given) ? this.facts.functions.get(given.name)?.node : undefined;
      if (now && (t.isArrowFunctionExpression(given) || t.isFunctionExpression(given))) run.push(given);
      else if (now && local) run.push(local);
      else if (now && passed) at = join(at, this.callStep((given as t.Identifier).name, at, c));
      else {
        if (passed && !waitsOnce(callee)) this.kept.add((given as t.Identifier).name);
        at = this.expression(a, at, passed ? { ...c, rendering: false } : c);
      }
    }
    for (const fn of run) at = this.loop(at, (x) => this.body(fn, x, c), c);
    if (isFunction) return this.body(callee, at, c);
    if (own) return this.body(own.fn, at, c);
    if (step) return this.callStep(step.name, at, c);
    at = this.unseen(e, callee, at, c);
    const together = t.isIdentifier(rootOf(callee)) ? this.facts.together.get((rootOf(callee) as t.Identifier).name) : undefined;
    // what a hook gave back may write what else it gave
    if (together) at = writes(at, together, c);
    if (method !== null && Object.hasOwn(DISPATCHES, method)) {
      at = this.dispatches(DISPATCHES[method]!, at, c);
    }
    return at;
  }

  /** The browser runs handlers and listeners before the call comes back. */
  private dispatches(events: readonly string[], at: State, c: Context): State {
    const next = join(this.dispatched, outside({ ...at, later: false }));
    if (!same(next, this.dispatched)) {
      this.dispatched = next;
      this.changed = true;
    }
    return this.mayRun(this.held.listeners, writes(at, this.heard(events), c), c);
  }

  /**
   * A call of something whose code is not at hand: a helper of another file, a function out of a table or a parameter, a prop. It
   * may run any function it is given, is itself, or was given to code outside before, so what those write may be written now.
   */
  private unseen(e: t.CallExpression | t.OptionalCallExpression | t.NewExpression, callee: t.Node, at: State, c: Context): State {
    if (c.drawing || isHarmless(callee)) return at;
    const method = methodOf(callee);
    const now = method !== null && RUNS_NOW.has(method);
    let after = this.mayRun(this.held.in(callee, ...(now ? [] : e.arguments)), at, c);
    // what an element does by itself is known, see DISPATCHES
    if (now || (method !== null && Object.hasOwn(DISPATCHES, method) && this.facts.holdsElement(callee))) return after;
    after = this.mayRun(this.held.outside, after, c);
    // a helper that is given an element may focus it, click it or send it an event
    return e.arguments.some((a) => this.facts.holdsElement(a)) ? this.dispatches(ANY_EVENT, after, c) : after;
  }

  private mayRun(functions: ReadonlySet<Held>, s: State, c: Context): State {
    if (!functions.size) return s;
    const start = outside(s);
    for (const f of functions) this.enter(f, start);
    return writes(s, [...functions].flatMap((f) => [...(this.writtenBy.get(f) ?? [])]), c);
  }

  private callStep(name: string, s: State, c: Context): State {
    this.enter(name, outside(s));
    return writes(s, this.writtenBy.get(name) ?? [], c);
  }
}

/** The function literals and the component's own functions that a value hands on: itself, or in an object or list. */
function functionsIn(value: t.Expression, own: (name: string) => boolean): (t.ArrowFunctionExpression | t.FunctionExpression | t.ObjectMethod | t.Identifier)[] {
  const e = unwrap(value);
  if (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) return [e];
  if (t.isIdentifier(e)) return own(e.name) ? [e] : [];
  if (t.isObjectExpression(e)) return e.properties.flatMap((p) => (t.isObjectMethod(p) ? [p] : t.isObjectProperty(p) && t.isExpression(p.value) ? functionsIn(p.value, own) : []));
  if (t.isArrayExpression(e)) return e.elements.flatMap((x) => (t.isExpression(x) ? functionsIn(x, own) : []));
  return [];
}

/** Functions a block declares for itself: `const tick = () => …`, `function tick() {}`. */
function localFunctions(statements: readonly t.Statement[]): [string, Local][] {
  return statements.flatMap((s): [string, Local][] => {
    if (t.isFunctionDeclaration(s) && s.id) return [[s.id.name, { fn: s }]];
    if (!t.isVariableDeclaration(s, { kind: 'const' })) return [];
    return s.declarations.flatMap((d): [string, Local][] => {
      const init = d.init && unwrap(d.init);
      return t.isIdentifier(d.id) && (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) ? [[d.id.name, { fn: init }]] : [];
    });
  });
}

/** What somebody else writes on the way of some code. */
function writes(s: State, cells: Iterable<string>, c: Context): State {
  const all = [...cells];
  all.forEach((cell) => c.wrote.add(cell));
  return written(s, all);
}
