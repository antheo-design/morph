import * as t from '@babel/types';
import { print } from '../analyzer/parse.js';
import type { Diagnostic, WebTarget } from '../types.js';
import { LATEST_READS } from './latest-refs.js';
import type { ComponentIR, HookIR, ModuleIR, ScriptItem, TNode } from './model.js';
import { bare, isFunctionLiteral, RenderFlow, RUNS_NOW, calleeName, type Meaning, type RenderValue } from './render-flow.js';
import type { TypeOracle } from './oracle.js';
import { givesNothing, transform } from './rewrite.js';
import { childAt } from './walk.js';

/**
 * React's functions belong to a render: whatever they set, `draft` in them stays what it was in that render. In Vue,
 * Svelte and Angular a read gives the state as it is by then:
 *
 *     setDraft('');
 *     onLog('added ' + draft);   // React: what was typed. Elsewhere: nothing
 *
 * So a function that may read a value after it was set (later in the same call, after an `await`, in a timer or a
 * cleanup) reads it once as it starts (`const draftNow = draft`) and uses that from there on. A function of the component
 * that is called once a value it reads was set takes the value from its caller, as one more parameter. Where neither can be
 * done, the difference is reported.
 *
 * Reads that go through a ref (`latest.current`) are meant to give the newest value, and stay as they are.
 */
export function keepRenderValues(mod: ModuleIR, target: WebTarget, oracle: TypeOracle): Diagnostic[] {
  return [...mod.components, ...mod.hooks].flatMap((fn) => new Keeper(fn, target, (name) => oracle.typeOf(mod.file, fn.name, name)).run());
}

type FunctionItem = Extract<ScriptItem, { kind: 'function' }>;

/** A function of the output, and where it stands: the names of the lists around it, with the state behind each. */
interface Place {
  node: t.Function | null;
  /** an effect's statements, which are a function's body without the function */
  body: t.BlockStatement | null;
  locals: ReadonlyMap<string, ReadonlySet<string>>;
  /** its result is not used: a listener of an element's event, or a handler that only sets state */
  handler: boolean;
  item: FunctionItem | null;
  /** what the target keeps for it anyway */
  kept: ReadonlySet<string>;
  /** the values it reads once, as it starts */
  keeps: Map<string, Read>;
  /** the values its callers give it: the name of each parameter */
  takes: Map<string, string>;
}

interface Read extends RenderValue {
  /** what the kept value is named after */
  base: string;
  make: () => t.Expression;
}

interface Call {
  place: Place;
  node: t.CallExpression | t.OptionalCallExpression;
}

/** What runs a function later until it is stopped: the call that was given it, and what stops it goes by. */
interface Started {
  call: t.CallExpression | t.NewExpression;
  /** where the number of a timer or what the call gave back is kept, or what a listener is taken off with */
  name: string;
}

/** what a parent gives: it can change at any time, but not while a function runs (in Svelte also when it calls the parent) */
const OUTSIDE = 'props';
/** the functions a parent gives */
const CALLBACKS = 'callbacks';
const GIVEN: ReadonlySet<string> = new Set([OUTSIDE, CALLBACKS]);
const NOTHING: ReadonlySet<string> = new Set();
/** what runs a function later and keeps no account of which one it was */
const RUN_LATER_BY_CALL: ReadonlySet<string> = new Set(['setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask', 'then', 'catch', 'finally']);
/** what ends something that was given back by the call that started it */
const ENDS: ReadonlySet<string> = new Set(['disconnect', 'unsubscribe', 'remove', 'stop', 'cancel', 'close', 'destroy', 'dispose', 'off', 'abort']);
/** what keeps the function it is given from running */
const STOPS: ReadonlySet<string> = new Set(['clearTimeout', 'clearInterval', 'clearImmediate', 'cancelAnimationFrame', 'cancelIdleCallback']);
const NO_LOCALS: ReadonlyMap<string, ReadonlySet<string>> = new Map();

class Keeper {
  private readonly places: Place[] = [];
  private readonly functions = new Map<string, FunctionItem>();
  private readonly behind = new Map<string, ReadonlySet<string>>();
  private readonly set = new Set<string>();
  private readonly sets = new Map<string, ReadonlySet<string>>();
  private readonly reads = new Map<string, ReadonlyMap<string, Read>>();
  private readonly hookOf = new Map<string, string>();
  private readonly hookSets = new Map<string, ReadonlySet<string>>();
  private readonly out: Diagnostic[] = [];
  private locals: ReadonlyMap<string, ReadonlySet<string>> = NO_LOCALS;

  constructor(
    private readonly fn: ComponentIR | HookIR,
    private readonly target: WebTarget,
    private readonly typeOf: (name: string) => t.TSType | null,
  ) {
    for (const item of fn.items) if (item.kind === 'function') this.functions.set(item.name, item);
    fn.items.forEach((item, i) => {
      if (item.kind !== 'hook' || !item.id) return;
      const cell = `hook ${i}`;
      for (const name of Object.keys(t.getBindingIdentifiers(item.id))) this.hookOf.set(name, cell);
    });
  }

  run(): Diagnostic[] {
    this.gather();
    this.findRestarts();
    const spelled = this.spellHandedOn();
    for (const place of this.places) for (const cell of this.setUnder(place.node ?? place.body)) this.set.add(cell);
    // what a hook may set through a function it was given
    for (const item of this.fn.items) if (item.kind === 'hook' || item.kind === 'statement' || item.kind === 'derived') for (const cell of this.setUnder(item.kind === 'hook' ? item.call : item.kind === 'derived' ? item.init : item.node)) this.set.add(cell);
    const late: { name: string; read: Read; call: Call | null; shortly: boolean }[] = [];
    for (const place of this.places) {
      this.locals = place.locals;
      const flow = new RenderFlow(this.meaning, {
        late: (value) => void (place.kept.has(value.key) || place.keeps.set(value.key, value as Read)),
        ran: (name, changed, by, handed) => {
          if (this.functions.get(name)?.latest) return;
          for (const read of this.readsOf(name).values()) {
            if (handed && this.startsAnew(by, read)) continue;
            const may = changed(read);
            if (may !== 'no') late.push({ name, read, call: handed || t.isNewExpression(by) ? null : { place, node: by }, shortly: may === 'shortly' });
          }
        },
      });
      if (place.node) flow.run(place.node);
      else if (place.body) flow.runStatements(place.body.body);
    }
    // (what is taken back as soon as the value is another one is late only when it runs before that: nothing to warn of)
    for (const { name, read, call, shortly } of late) if ((!call || !this.give(name, read)) && !shortly) this.said.set(name, (this.said.get(name) ?? new Set()).add(read.key));
    for (const [name, values] of this.said) this.report(name, [...values]);
    for (const place of this.places) this.write(place);
    // the hand-overs that needed nothing are left as they were written
    for (const { call, at, name, own } of spelled) if (!own.arguments.length) call.arguments[at] = name;
    return this.out;
  }

  /**
   * `setTimeout(save, 600)` as `setTimeout(() => save(), 600)`, so that `save` can be given what it reads. Only where it is
   * the same: `save` takes nothing, and the call that runs it later does not go by which function it was given.
   */
  private spellHandedOn(): { call: Call['node']; at: number; name: t.Identifier; own: t.CallExpression }[] {
    const spelled: ReturnType<Keeper['spellHandedOn']> = [];
    for (const place of this.places) {
      walk(place.node ?? place.body ?? t.emptyStatement(), (call) => {
        if (!(t.isCallExpression(call) || t.isOptionalCallExpression(call)) || !RUN_LATER_BY_CALL.has(calleeName(call.callee) ?? '')) return true;
        call.arguments.forEach((name, at) => {
          const item = t.isIdentifier(name) && this.functions.get(this.fn.refs.get(name) ?? '');
          if (!item || item.node.params.length || item.node.generator || !t.isIdentifier(name)) return;
          if ([...this.readsOf(item.name).values()].every((read) => this.startsAnew(call, read))) return;
          const own = t.callExpression(name, []);
          call.arguments[at] = t.arrowFunctionExpression([], own);
          spelled.push({ call, at, name, own });
        });
        return true;
      });
    }
    return spelled;
  }

  // what an effect starts anew

  /** The calls an effect undoes when a value changes, with the values it does so for; null: at every render. */
  private readonly restarts = new Map<t.Node, ReadonlySet<string> | null>();
  /** The functions such a call was given. */
  private readonly restarted = new Map<t.Function, ReadonlySet<string> | null>();

  /** Whether what a call runs later is stopped before it could see another value than the one of its own render. */
  private startsAnew(call: t.Node, read: RenderValue): boolean {
    return covers(this.restarts.get(call), read);
  }

  /**
   *     useEffect(() => {
   *       frame.current = requestAnimationFrame(draw);
   *       return () => cancelAnimationFrame(frame.current);
   *     }, [draw]);
   *
   * Once a value `draw` reads changes, the frame that waits is given up and another one starts: `draw` never runs with a
   * value of a later render, here or in React. The same goes for the frame that `draw` itself asks for, for a listener the
   * cleanup takes off, and for what a call gave back to end it with.
   */
  private findRestarts(): void {
    for (const item of this.fn.items) {
      if (item.kind !== 'effect' || item.phase === 'render' || item.core) continue;
      const { timers, stopped } = this.stoppedTimers(item.body);
      if (!stopped.size) continue;
      for (const name of this.reachedFrom(item.body)) {
        walk(this.functions.get(name)?.node ?? t.emptyStatement(), (n) => {
          const timer = this.startedAt(n);
          if (timer?.name.startsWith('timer ref ') && stopped.has(timer.name)) timers.push(timer);
          return true;
        });
      }
      const values = item.deps && new Set(item.deps.flatMap((dep) => {
        const name = this.fn.refs.get(dep);
        return name && this.functions.has(name) ? [...this.readsOf(name).keys()] : (this.valueAt(dep, null)?.key ?? []);
      }));
      const own = functionsIn(item.body);
      const calls = new Set<t.Node>(timers.map((timer) => timer.call));
      for (const { call } of timers) {
        this.restarts.set(call, values);
        for (const arg of call.arguments) {
          const given = bare(arg);
          if (isFunctionLiteral(given)) this.restarted.set(given, values);
          const made = t.isIdentifier(given) ? own.get(given.name) : undefined;
          if (made && t.isIdentifier(given) && onlyGivenTo(given.name, item.body, calls)) this.restarted.set(made, values);
        }
      }
    }
  }

  /** The timers of an effect that its cleanup stops, whichever way the effect ends after it started them. */
  private stoppedTimers(body: t.BlockStatement): { timers: Started[]; stopped: ReadonlySet<string> } {
    const stopped = new Set<string>();
    const timers = new Set<Started>();
    const leftToRun = new Set<Started>();
    const own = functionsIn(body);
    // gives the timers that were started and not yet accounted for
    const follow = (statements: readonly t.Statement[], before: readonly Started[]): Started[] => {
      let started = [...before];
      for (const s of statements) {
        if (t.isReturnStatement(s)) {
          const given = s.argument && bare(s.argument);
          // `return subscribe(listener)`: what it gives back ends it
          if (t.isCallExpression(given) && given.arguments.some((arg) => isFunctionLiteral(bare(arg)) || t.isIdentifier(bare(arg)))) {
            const at = { call: given, name: 'returned' };
            started.push(at);
            stopped.add(at.name);
            for (const timer of started) (timer === at ? timers : leftToRun).add(timer);
            return [];
          }
          const cleanup = t.isIdentifier(given) ? (own.get(given.name) ?? given) : given;
          const names = t.isIdentifier(cleanup) ? new Set([`given local ${cleanup.name}`]) : t.isFunction(cleanup) ? this.stoppedIn(cleanup) : NOTHING;
          for (const name of names) stopped.add(name);
          for (const timer of started) (names.has(timer.name) ? timers : leftToRun).add(timer);
          return [];
        }
        if (t.isIfStatement(s)) {
          started = [...new Set([s.consequent, s.alternate].flatMap((way) => (way ? follow(t.isBlockStatement(way) ? way.body : [way], started) : started)))];
          continue;
        }
        walk(s, (n) => {
          const timer = this.startedAt(n);
          if (timer) started.push(timer);
          return true;
        });
        if (returns(s)) {
          for (const timer of started) leftToRun.add(timer);
          started = [];
        }
      }
      return started;
    };
    for (const timer of follow(body.body, [])) leftToRun.add(timer);
    return { timers: [...timers].filter((timer) => !leftToRun.has(timer)), stopped };
  }

  /**
   * `frame.current = requestAnimationFrame(…)`, `const id = setTimeout(…)`, `const seen = new ResizeObserver(…)`,
   * `const off = subscribe(…)`, `window.addEventListener('keydown', onKey)`.
   */
  private startedAt(n: t.Node): Started | null {
    const listens = this.listener(n, 'addEventListener');
    if (listens) return { call: n as t.CallExpression, name: listens };
    const [to, from] = t.isAssignmentExpression(n) && n.operator === '=' ? [n.left, n.right] : t.isVariableDeclarator(n) ? [n.id, n.init] : [null, null];
    const call = from && bare(from);
    const name = to && this.numberAt(to);
    if (!name || !(t.isCallExpression(call) || t.isNewExpression(call))) return null;
    if (RUN_LATER_BY_CALL.has(calleeName(call.callee) ?? '')) return { call, name: `timer ${name}` };
    return call.arguments.some((arg) => isFunctionLiteral(bare(arg)) || t.isIdentifier(bare(arg))) ? { call, name: `given ${name}` } : null;
  }

  /** What tells one listener from another: where it is put, for which event, and which function it is. */
  private listener(n: t.Node, method: string): string | null {
    if (!(t.isCallExpression(n) || t.isOptionalCallExpression(n)) || calleeName(n.callee) !== method) return null;
    const [event, fn] = n.arguments;
    const on = bare(n.callee);
    if (!event || !fn || !t.isIdentifier(bare(fn))) return null;
    return `listener ${t.isMemberExpression(on) || t.isOptionalMemberExpression(on) ? print(on.object) : ''} ${print(event)} ${print(fn)}`;
  }

  /** Where the number of a timer is kept: a local of the effect, or a ref. */
  private numberAt(node: t.Node): string | null {
    const at = bare(node);
    if (t.isIdentifier(at)) return this.fn.refs.get(at) ? null : `local ${at.name}`;
    const ref = t.isMemberExpression(at) && !at.computed && t.isIdentifier(at.property, { name: 'current' }) ? this.fn.refs.get(at.object) : null;
    return ref ? `ref ${ref}` : null;
  }

  /** The timers a cleanup stops, whatever else it looks at: `if (id !== null) clearTimeout(id)` does. */
  private stoppedIn(cleanup: t.Node): ReadonlySet<string> {
    const found = new Set<string>();
    const visit = (n: t.Node, tests: t.Node[]): void => {
      if (n !== cleanup && t.isFunction(n)) return;
      if (t.isIfStatement(n) || t.isConditionalExpression(n)) {
        visit(n.consequent, [...tests, n.test]);
        if (n.alternate) visit(n.alternate, [...tests, n.test]);
        return;
      }
      if (t.isLogicalExpression(n)) {
        visit(n.left, tests);
        visit(n.right, [...tests, n.left]);
        return;
      }
      const name = this.stoppedAt(n);
      const at = name?.replace(/^(?:timer|given) /, '');
      if (name && at && tests.every((test) => this.looksAt(test, at))) found.add(name);
      each(n, (child) => visit(child, tests));
    };
    visit(cleanup, []);
    return found;
  }

  /** `clearTimeout(id)`, `window.removeEventListener('keydown', onKey)`, `off()`, `seen.disconnect()`. */
  private stoppedAt(n: t.Node): string | null {
    if (!(t.isCallExpression(n) || t.isOptionalCallExpression(n))) return null;
    const name = calleeName(n.callee) ?? '';
    if (STOPS.has(name)) {
      const at = n.arguments[0] && this.numberAt(n.arguments[0]);
      return at ? `timer ${at}` : null;
    }
    const callee = bare(n.callee);
    if (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) {
      const ended = ENDS.has(name) ? this.numberAt(callee.object) : null;
      if (ended) return `given ${ended}`;
    }
    const called = this.numberAt(callee);
    return called ? `given ${called}` : this.listener(n, 'removeEventListener');
  }

  private looksAt(test: t.Node, name: string): boolean {
    let found = false;
    walk(test, (n) => {
      if (this.numberAt(n) === name) found = true;
      return !found;
    });
    return found;
  }

  /** The functions of the component that code names, and those they name in turn. */
  private reachedFrom(node: t.Node, found = new Set<string>()): Set<string> {
    walk(node, (n) => {
      const name = this.fn.refs.get(n);
      const item = name && !found.has(name) ? this.functions.get(name) : undefined;
      if (name && item) {
        found.add(name);
        this.reachedFrom(item.node, found);
      }
      return true;
    });
    return found;
  }

  // what the names mean

  private readonly meaning: Meaning = {
    valueAt: (node, parent) => this.valueAt(node, parent),
    setBy: (callee) => this.setBy(callee),
    setUnder: (node) => this.setUnder(node),
    changes: (cell) => this.changes(cell),
    functionAt: (node) => {
      const name = this.fn.refs.get(node);
      return name && this.functions.has(name) ? name : null;
    },
    keptFor: (fn) => {
      const values = this.restarted.get(fn);
      return values === undefined ? null : (value) => covers(values, value);
    },
  };

  /** A cell that something sets, or that something outside of this function can change at any time. */
  private changes(cell: string): boolean {
    return this.set.has(cell) || cell === OUTSIDE || cell === CALLBACKS || cell.startsWith('hook ') || cell.startsWith('context ');
  }

  private valueAt(node: t.Node, parent: t.Node | null): Read | null {
    if (LATEST_READS.has(node)) return null;
    const called = !!parent && (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.callee === node;
    if (t.isIdentifier(node)) {
      const name = this.fn.refs.get(node);
      if (!name) {
        const cells = this.locals.get(node.name);
        const key = !!parent && ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) ? parent.property === node && !parent.computed : t.isObjectProperty(parent) && parent.key === node && !parent.computed && !parent.shorthand);
        return cells?.size && !key ? { key: `local ${node.name}`, cells, base: node.name, make: () => t.identifier(node.name) } : null;
      }
      if (this.isCallback(name)) return { key: name, cells: new Set([CALLBACKS]), base: name, make: () => this.link(name) };
      if (called || !this.isValue(name)) return null;
      return { key: name, cells: this.cellsOf(name), base: name, make: () => this.link(name) };
    }
    // `size()`: an argument of a hook, read through its getter
    if (t.isCallExpression(node) && !node.arguments.length && t.isIdentifier(node.callee)) {
      const name = this.fn.refs.get(node.callee);
      if (!name || this.fn.type !== 'hook' || !this.takesValue(name)) return null;
      return { key: `${name}()`, cells: new Set([OUTSIDE]), base: name, make: () => t.callExpression(this.link(name), []) };
    }
    // `props.label`, `options.size`, `menu.open`
    if ((t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && !node.computed && t.isIdentifier(node.object) && t.isIdentifier(node.property) && !called) {
      const name = this.fn.refs.get(node.object);
      const key = node.property.name;
      if (!name || (t.isAssignmentExpression(parent) && parent.left === node) || t.isUpdateExpression(parent)) return null;
      const cells = this.memberCells(name, key);
      return cells && { key: `${name}.${key}`, cells, base: key, make: () => t.memberExpression(this.link(name), t.identifier(key)) };
    }
    return null;
  }

  private link(name: string): t.Identifier {
    const id = t.identifier(name);
    this.fn.refs.set(id, name);
    return id;
  }

  /** Whether a name is a value the output reads live. Functions are not: a call of them is a call of the newest. */
  private isValue(name: string): boolean {
    const b = this.fn.bindings.get(name);
    if (!b || b.refKind) return false;
    switch (b.kind) {
      case 'state':
      case 'reducer':
        return true;
      case 'derived':
        return b.reactive;
      case 'hook':
        return b.reactive && !b.hookFunction && !b.hookReactiveMembers && !b.hookMarkup;
      case 'prop':
        return this.propIsValue((p) => p.local === name);
      default:
        return false;
    }
  }

  /** A function a parent gives. An Angular output is no value that could be kept: it always calls the newest listener. */
  private isCallback(name: string): boolean {
    if (this.target === 'angular' || this.fn.type !== 'component' || this.fn.bindings.get(name)?.kind !== 'prop') return false;
    const prop = this.fn.props.find((p) => p.local === name);
    return !!prop && (prop.kind === 'event' || (prop.kind === 'value' && t.isTSFunctionType(prop.type)));
  }

  private propIsValue(which: (p: ComponentIR['props'][number]) => boolean): boolean {
    if (this.fn.type !== 'component') return false;
    const prop = this.fn.props.find(which);
    return !!prop && (prop.kind === 'value' || prop.kind === 'class' || prop.kind === 'style') && !t.isTSFunctionType(prop.type);
  }

  private takesValue(name: string): boolean {
    const b = this.fn.bindings.get(name);
    return b?.kind === 'param' && b.reactive;
  }

  private memberCells(name: string, key: string): ReadonlySet<string> | null {
    const b = this.fn.bindings.get(name);
    if (b?.kind === 'propsObject') return this.propIsValue((p) => p.key === key) ? new Set([OUTSIDE]) : null;
    if (b?.kind === 'param' && b.reactive && this.fn.type === 'hook') return /^on[A-Z]/.test(key) || key === 'current' ? null : new Set([OUTSIDE]);
    if (b?.kind === 'hook' && b.hookReactiveMembers?.includes(key)) return new Set([this.hookOf.get(name) ?? `hook ${name}`]);
    return null;
  }

  /** The state behind a name, through every value computed from it. */
  private cellsOf(name: string): ReadonlySet<string> {
    const known = this.behind.get(name);
    if (known) return known;
    this.behind.set(name, NOTHING);
    const b = this.fn.bindings.get(name);
    let cells: ReadonlySet<string> = NOTHING;
    if (b?.kind === 'prop') cells = new Set([OUTSIDE]);
    else if (b?.kind === 'hook') cells = new Set([this.hookOf.get(name) ?? `hook ${name}`]);
    else if (b?.kind === 'derived') {
      const found = new Set<string>();
      for (const item of this.fn.items) {
        if (item.kind === 'context' && item.name === name) found.add(`context ${name}`);
        else if (item.kind === 'derived' && item.names.includes(name)) this.cellsUnder(item.init, found);
        else if (item.kind === 'block' && item.name === name) for (const s of item.statements) this.cellsUnder(s, found);
      }
      cells = found;
    } else if (b) cells = new Set([name]);
    this.behind.set(name, cells);
    return cells;
  }

  private cellsUnder(node: t.Node, into: Set<string>): Set<string> {
    walk(node, (n, parent) => {
      const value = this.valueAt(n, parent);
      if (value) for (const cell of value.cells) into.add(cell);
      const name = this.fn.refs.get(n);
      // a value a function of the component gives
      if (name && this.functions.has(name)) for (const read of this.readsOf(name).values()) for (const cell of read.cells) into.add(cell);
      return !value;
    });
    return into;
  }

  /** The values a function of the component reads, in it and in the ones it calls. */
  private readsOf(name: string): ReadonlyMap<string, Read> {
    const known = this.reads.get(name);
    if (known) return known;
    const found = new Map<string, Read>();
    this.reads.set(name, found);
    const item = this.functions.get(name);
    const around = this.locals;
    this.locals = NO_LOCALS;
    if (item) {
      walk(item.node, (n, parent) => {
        const value = this.valueAt(n, parent);
        if (value) found.set(value.key, value);
        const other = this.fn.refs.get(n);
        if (other && other !== name && this.functions.has(other)) for (const [key, read] of this.readsOf(other)) found.set(key, read);
        return !value;
      });
    }
    this.locals = around;
    return found;
  }

  private setBy(callee: t.Node): ReadonlySet<string> | null {
    const c = bare(callee);
    const name = this.fn.refs.get(c);
    if (name) {
      const b = this.fn.bindings.get(name);
      if (b?.kind === 'setter') return new Set([b.state ?? name]);
      if (b?.kind === 'dispatch') return new Set(this.fn.items.flatMap((i) => (i.kind === 'reducer' && i.dispatch === name ? [i.name] : [])));
      const own = this.setsOf(name);
      if (own) return own;
      if (b?.kind === 'hook') return this.hookCells(name);
      // a parent that sets its state in a callback changes the props of a Svelte component at once, its other callbacks too
      if (b?.kind === 'prop' && this.target === 'svelte') return GIVEN;
      return null;
    }
    if ((t.isMemberExpression(c) || t.isOptionalMemberExpression(c)) && t.isIdentifier(c.object)) {
      const holder = this.fn.refs.get(c.object);
      const b = holder ? this.fn.bindings.get(holder) : undefined;
      if (holder && b?.kind === 'hook') return this.hookCells(holder);
      if (holder && b?.kind === 'derived') {
        const contexts = [...this.cellsOf(holder)].filter((cell) => cell.startsWith('context '));
        if (contexts.length) return new Set(contexts);
      }
      if (b?.kind === 'propsObject' && this.target === 'svelte') return GIVEN;
    }
    return null;
  }

  /** What calling something a hook gave may set: the hook's own state, and what the functions it was given set. */
  private hookCells(name: string): ReadonlySet<string> {
    const cell = this.hookOf.get(name) ?? `hook ${name}`;
    const known = this.hookSets.get(cell);
    if (known) return known;
    const found = new Set([cell]);
    this.hookSets.set(cell, found);
    const item = this.fn.items[Number(cell.slice(5))];
    if (item?.kind === 'hook') for (const other of this.setUnder(item.call)) found.add(other);
    return found;
  }

  private setsOf(name: string): ReadonlySet<string> | null {
    const item = this.functions.get(name);
    if (!item) return null;
    const known = this.sets.get(name);
    if (known) return known;
    const found = new Set<string>();
    this.sets.set(name, found);
    for (const cell of this.setUnder(item.node)) found.add(cell);
    return found;
  }

  private setUnder(node: t.Node | null): ReadonlySet<string> {
    const found = new Set<string>();
    if (node) {
      walk(node, (n) => {
        // a setter handed on is as good as called
        const cells = t.isIdentifier(n) || t.isMemberExpression(n) || t.isOptionalMemberExpression(n) ? this.setBy(n) : null;
        if (cells) for (const cell of cells) found.add(cell);
        return true;
      });
    }
    return found;
  }

  // where the functions are

  private gather(): void {
    for (const item of this.fn.items) {
      switch (item.kind) {
        case 'function':
          if (hasMarkup(item.node)) this.find(item.node.body, false);
          else this.place({ node: item.node, item });
          break;
        case 'effect':
          // what was moved to a file of its own is handed its values there
          // (state adjusted while rendering reads the values of that render too: `if (n !== last) { setLast(n); setUp(n > last); }`)
          if (!item.core) this.place({ body: item.body, kept: item.phase === 'render' ? NOTHING : this.keptByEffect(item) });
          break;
        case 'derived':
          this.find(item.init, false);
          break;
        case 'block':
          for (const s of item.statements) this.find(s, false);
          break;
        case 'hook':
          for (const arg of item.call.arguments) this.find(arg, false);
          break;
        case 'statement':
          this.find(item.node, false);
          break;
        case 'expose':
          this.find(item.object, false);
          break;
        case 'handle':
          this.find(item.value, false);
          break;
        default:
      }
    }
    for (const kept of this.fn.keptMarkup ?? []) this.find(kept.kind === 'expression' ? kept.expr : kept.kind === 'statement' ? kept.node : (keptNode(kept.item) ?? t.emptyStatement()), false);
    if (this.fn.type === 'hook') {
      if (this.fn.returns) this.find(this.fn.returns, false);
      return;
    }
    for (const fragment of this.fn.fragments) this.markup(fragment.template, this.declared(fragment.locals, NO_LOCALS));
    this.markup(this.fn.template, NO_LOCALS);
  }

  /** An Angular effect reads what it depends on into locals of the same name as it starts (`const query = this.query()`). */
  private keptByEffect({ deps, body }: Extract<ScriptItem, { kind: 'effect' }>): ReadonlySet<string> {
    if (this.target !== 'angular' || !deps) return NOTHING;
    const kept = new Set(deps.flatMap((dep) => (t.isIdentifier(dep) ? [this.fn.refs.get(dep) ?? ''] : [])));
    // not when the effect has a use for that name itself
    walk(body, (n) => {
      if (t.isIdentifier(n) && !this.fn.refs.get(n)) kept.delete(n.name);
      return true;
    });
    return kept;
  }

  private place(of: Partial<Place>): void {
    const root = of.node ?? of.body;
    const locals = new Map(this.locals);
    // a name the function declares itself hides the list's
    if (root && locals.size) {
      walk(root, (n) => {
        const own = t.isFunction(n) ? n.params : t.isVariableDeclarator(n) ? [n.id] : t.isCatchClause(n) && n.param ? [n.param] : [];
        for (const name of own.flatMap((p) => Object.keys(t.getBindingIdentifiers(p)))) locals.delete(name);
        return true;
      });
    }
    this.places.push({ node: null, body: null, locals, handler: false, item: null, kept: NOTHING, keeps: new Map(), takes: new Map(), ...of });
  }

  /** The functions code makes while it renders. What it runs at once is part of the render, not a function of its own. */
  private find(node: t.Node, handler: boolean): void {
    const visit = (n: t.Node, parent: t.Node | null): void => {
      if (t.isFunction(n)) {
        const call = parent && (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) ? parent : null;
        const now = call && (bare(call.callee) === n || RUNS_NOW.has(calleeName(call.callee) ?? ''));
        if (!now && !hasMarkup(n)) return this.place({ node: n, handler: handler && n === bare(node) });
        return visit(n.body, n);
      }
      each(n, (child) => visit(child, n));
    };
    visit(node, null);
  }

  private markup(nodes: TNode | TNode[], locals: ReadonlyMap<string, ReadonlySet<string>>): void {
    this.locals = locals;
    const code = (e: t.Node | null | undefined, handler = false): void => {
      this.locals = locals;
      if (e) this.find(e, handler);
    };
    for (const n of Array.isArray(nodes) ? nodes : [nodes]) {
      switch (n.type) {
        case 'expr':
          code(n.expr);
          break;
        case 'element':
          for (const a of n.attrs) {
            if (a.kind === 'event') code(a.handler, !n.component || onlySets(a.handler, this.fn));
            else if (a.kind === 'slotProp') {
              code(a.when);
              this.markup(a.children, locals);
            } else if ('expr' in a) code(a.expr);
          }
          for (const a of n.apart ?? []) code(a.handler, onlySets(a.handler, this.fn));
          for (const e of Object.values(n.motion ?? {})) code(e);
          code(n.portal);
          this.markup(n.children, locals);
          break;
        case 'if':
          for (const b of n.branches) {
            code(b.test);
            this.markup(b.children, locals);
          }
          break;
        case 'for': {
          code(n.iterable);
          const row = new Map(locals);
          // a row that stays is given its new item in Svelte, where React's row functions are made anew
          const item = [...(n.item ? Object.keys(t.getBindingIdentifiers(n.item)) : []), ...(n.index ? [n.index] : [])];
          for (const name of item) if (this.target === 'svelte') row.set(name, new Set([OUTSIDE]));
            else row.delete(name);
          const inner = this.declared(n.locals, row);
          this.locals = inner;
          for (const l of n.locals) this.find(l, false);
          this.markup(n.children, inner);
          break;
        }
        case 'slot':
          for (const a of n.args ?? []) code(a);
          this.markup(n.fallback, locals);
          break;
        case 'render':
          for (const a of n.args) code(a);
          break;
        case 'presence':
          for (const a of n.attrs) if ('expr' in a) code(a.expr);
          this.markup(n.children, locals);
          break;
        case 'fragment':
        case 'keyed':
          this.markup(n.children, locals);
          break;
        default:
      }
    }
  }

  /** The names a list declares for each row, with the state behind each. */
  private declared(locals: readonly t.VariableDeclaration[], around: ReadonlyMap<string, ReadonlySet<string>>): ReadonlyMap<string, ReadonlySet<string>> {
    const out = new Map(around);
    for (const d of locals.flatMap((l) => l.declarations)) {
      this.locals = out;
      const cells = d.init && !isFunctionLiteral(bare(d.init)) ? this.cellsUnder(d.init, new Set()) : NOTHING;
      for (const name of Object.keys(t.getBindingIdentifiers(d.id))) out.set(name, cells);
    }
    return out;
  }

  // the change

  /**
   * Has every call of a function give it the value of the caller's own render. Only for a function that is used in plain
   * calls alone: one that an event or a library calls is given arguments of theirs.
   */
  private give(name: string, read: Read): boolean {
    const takers = this.takers(name, read);
    for (const [taker, calls] of takers ?? []) {
      const place = this.places.find((p) => p.item?.name === taker);
      if (!place || place.takes.has(read.key)) continue;
      place.takes.set(read.key, this.free(read.base, place.item?.node ?? t.emptyStatement()));
      place.keeps.set(read.key, read);
      for (const call of calls) {
        call.place.keeps.set(read.key, read);
        this.given.set(call.node, { to: place, from: call.place });
      }
    }
    return !!takers;
  }

  /** A function and those it calls that read a value, each with its calls; null when one of them cannot be given it. */
  private takers(name: string, read: Read, found = new Map<string, Call[]>()): Map<string, Call[]> | null {
    if (found.has(name)) return found;
    const item = this.functions.get(name);
    const calls = !item || item.type || read.key.startsWith('local ') ? null : this.callsOf(name);
    if (!calls) return null;
    found.set(name, calls);
    for (const other of this.functions.keys()) {
      const within = other !== name && this.readsOf(other).has(read.key) && this.callsOf(other, true)?.some((call) => call.place.item === item);
      if (within && !this.takers(other, read, found)) return null;
    }
    return found;
  }

  private readonly given = new Map<Call['node'], { to: Place; from: Place }>();

  /** Every call of a function of the component; null when it is also handed on as a value, unless `some` will do. */
  private callsOf(name: string, some = false): Call[] | null {
    const calls: Call[] = [];
    let handed = false;
    for (const place of this.places) {
      const root = place.node ?? place.body;
      if (!root) continue;
      walk(root, (n, parent) => {
        if (this.fn.refs.get(n) !== name) return true;
        if (parent && (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && parent.callee === n) calls.push({ place, node: parent });
        else handed = true;
        return true;
      });
    }
    return !some && (handed || this.usedInMarkup(name) || this.usedByItems(name)) ? null : calls;
  }

  private usedInMarkup(name: string): boolean {
    if (this.fn.type !== 'component') return !!this.fn.returns && this.usesOutside(this.fn.returns, name);
    let used = false;
    const look = (value: unknown): void => {
      if (used || !value || typeof value !== 'object') return;
      if (t.isNode(value)) used = this.usesOutside(value, name);
      else for (const child of Array.isArray(value) ? value : Object.values(value)) look(child);
    };
    look(this.fn.template);
    for (const f of this.fn.fragments) look([f.template, f.locals]);
    return used;
  }

  private usedByItems(name: string): boolean {
    return this.fn.items.some((item) => {
      if (item.kind === 'hook') return this.usesOutside(item.call, name);
      if (item.kind === 'derived') return this.usesOutside(item.init, name);
      if (item.kind === 'block') return item.statements.some((s) => this.usesOutside(s, name));
      return item.kind === 'statement' ? this.usesOutside(item.node, name) : item.kind === 'expose' ? this.usesOutside(item.object, name) : item.kind === 'handle' && this.usesOutside(item.value, name);
    });
  }

  /** Whether code names a function anywhere but in the functions `places` holds. */
  private usesOutside(root: t.Node, name: string): boolean {
    const inside = new Set<t.Node | null>(this.places.map((p) => p.node));
    let used = false;
    walk(root, (n) => {
      if (inside.has(n)) return false;
      if (this.fn.refs.get(n) === name) used = true;
      return !used;
    });
    return used;
  }

  private write(place: Place): void {
    const root = place.node ?? place.body;
    if (!root || !place.keeps.size) return;
    const names = new Map<string, string>();
    for (const [key, read] of place.keeps) names.set(key, place.takes.get(key) ?? this.free(read.base, root, new Set(names.values())));
    this.locals = place.locals;
    const swap = (n: t.Node, parent: t.Node | null): t.Node | null => {
      if (parent && t.isTSTypeQuery(parent)) return null;
      const value = this.valueAt(n, parent);
      const name = value && names.get(value.key);
      if (!name) return null;
      if (parent && t.isObjectProperty(parent)) parent.shorthand = false;
      return t.identifier(name);
    };
    const start = [...place.keeps].filter(([key]) => !place.takes.has(key)).map(([key, read]) => t.variableDeclaration('const', [t.variableDeclarator(t.identifier(names.get(key) ?? read.base), read.make())]));
    if (place.body) {
      transform(place.body, swap);
      place.body.body.unshift(...start);
      this.fillCalls(place, names);
      return;
    }
    const { node } = place;
    if (!node) return;
    const body = transform(node.body, swap, node);
    if (t.isBlockStatement(body)) {
      body.body.unshift(...start);
      node.body = body;
    } else if (t.isExpression(body) && t.isArrowFunctionExpression(node)) {
      node.body = start.length ? t.blockStatement([...start, place.handler ? t.expressionStatement(body) : t.returnStatement(body)]) : body;
      node.expression = !start.length;
    }
    // first, since one that may be left out cannot stand before one that may not
    const takes = [...place.takes].map(([key, name]) => {
      const param = t.identifier(name);
      const read = place.keeps.get(key);
      if (read) param.typeAnnotation = t.tsTypeAnnotation(this.typeFor(read));
      return param;
    });
    node.params.unshift(...takes);
    this.fillCalls(place, names);
  }

  /** Gives the functions called from a place the values they take. */
  private fillCalls(place: Place, names: ReadonlyMap<string, string>): void {
    for (const [call, { to, from }] of this.given) {
      if (from === place) call.arguments.unshift(...[...to.takes.keys()].map((key) => t.identifier(names.get(key) ?? key)));
    }
  }

  private typeFor(read: Read): t.TSType {
    const known = this.fn.bindings.has(read.key) ? this.typeOf(read.key) : null;
    if (known) return t.cloneNode(known, true);
    const value = read.make();
    if (t.isCallExpression(value) && t.isIdentifier(value.callee)) return t.tsTypeReference(t.identifier('ReturnType'), t.tsTypeParameterInstantiation([t.tsTypeQuery(value.callee)]));
    if (t.isMemberExpression(value) && t.isIdentifier(value.object) && t.isIdentifier(value.property)) return t.tsTypeQuery(t.tsQualifiedName(value.object, value.property));
    return t.isIdentifier(value) ? t.tsTypeQuery(value) : t.tsUnknownKeyword();
  }

  private free(base: string, root: t.Node, more: ReadonlySet<string> = NOTHING): string {
    const taken = new Set<string>([...this.fn.bindings.keys(), ...this.fn.moduleNames, ...more]);
    t.traverseFast(root, (n) => void (t.isIdentifier(n) && taken.add(n.name)));
    let name = `${base}Now`;
    for (let i = 2; taken.has(name); i++) name = `${base}Now${i}`;
    return name;
  }

  /** The values each function may read too late. */
  private readonly said = new Map<string, Set<string>>();
  private report(name: string, values: string[]): void {
    const one = values.length === 1;
    const read = one ? values[0]! : `${values.slice(0, -1).join(', ')} or ${values.at(-1)!}`;
    const line = this.functions.get(name)?.node.loc?.start.line;
    this.out.push({
      code: 'late-read',
      severity: 'warning',
      message: `${name} may run after ${read} was set, and reads ${one ? 'it' : 'them'}. React gives it the value${one ? '' : 's'} of its render; here it gets the new one${one ? '' : 's'}. Give ${name} the value${one ? '' : 's'} as ${one ? 'an argument' : 'arguments'}.`,
      file: this.fn.file,
      ...(line ? { line } : {}),
      target: this.target,
    });
  }
}

function keptNode(item: Extract<ScriptItem, { kind: 'block' | 'derived' | 'function' }>): t.Node | null {
  return item.kind === 'function' ? item.node.body : item.kind === 'derived' ? item.init : t.blockStatement(item.statements);
}

/** Whether values an effect starts anew for are all a read can see change; null: it starts anew at every render. */
const covers = (values: ReadonlySet<string> | null | undefined, read: RenderValue): boolean => values === null || (!!values && (values.has(read.key) || [...read.cells].every((cell) => values.has(cell))));

/** The functions an effect makes for itself, by name. */
function functionsIn(body: t.BlockStatement): Map<string, t.Function> {
  const found = new Map<string, t.Function>();
  walk(body, (n) => {
    if (t.isFunctionDeclaration(n) && n.id) found.set(n.id.name, n);
    if (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && isFunctionLiteral(n.init)) found.set(n.id.name, n.init);
    return n === body || !t.isFunction(n);
  });
  return found;
}

/** `key` in `e.key` and in `{ key: 1 }`. */
const namesMember = (n: t.Node, parent: t.Node): boolean =>
  ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) || ((t.isObjectProperty(parent) || t.isObjectMethod(parent)) && parent.key === n && !parent.computed && !(t.isObjectProperty(parent) && parent.shorthand));

/** Whether a function an effect makes runs nowhere but in these calls, and where the effect calls it itself. */
function onlyGivenTo(name: string, body: t.BlockStatement, calls: ReadonlySet<t.Node>): boolean {
  let only = true;
  const visit = (n: t.Node, parent: t.Node | null, inside: boolean): void => {
    if (t.isIdentifier(n, { name }) && !(parent && namesMember(n, parent))) {
      const declares = (t.isVariableDeclarator(parent) || t.isFunctionDeclaration(parent)) && parent.id === n;
      const takenOff = t.isCallExpression(parent) && calleeName(parent.callee) === 'removeEventListener';
      const runs = t.isCallExpression(parent) && parent.callee === n && !inside;
      if (!declares && !takenOff && !runs && !(parent && calls.has(parent))) only = false;
    }
    each(n, (child) => visit(child, n, inside || t.isFunction(n)));
  };
  visit(body, null, false);
  return only;
}

/** Whether code leaves the function it stands in. */
function returns(node: t.Node): boolean {
  let found = false;
  walk(node, (n) => {
    if (t.isReturnStatement(n)) found = true;
    return !found && !t.isFunction(n);
  });
  return found;
}

/** Whether a handler with an expression body gives nothing back (`(v) => setValue(v)`). */
function onlySets(handler: t.Expression, fn: ComponentIR | HookIR): boolean {
  const own = bare(handler);
  return t.isArrowFunctionExpression(own) && t.isExpression(own.body) && givesNothing(own.body, fn);
}

function hasMarkup(node: t.Node): boolean {
  let found = false;
  walk(node, (n) => {
    if (t.isJSX(n)) found = true;
    return !found;
  });
  return found;
}

function each(node: t.Node, visit: (child: t.Node) => void): void {
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const child = childAt(node, key);
    for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
  }
}

/** Visits the code under a node, types left out. `visit` says whether to go into the node. */
function walk(root: t.Node, visit: (node: t.Node, parent: t.Node | null) => boolean): void {
  const go = (node: t.Node, parent: t.Node | null): void => {
    if (t.isTypeScript(node) && bare(node) === node) return;
    if (visit(node, parent)) each(node, (child) => go(child, node));
  };
  go(root, null);
}
