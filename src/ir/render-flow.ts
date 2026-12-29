import * as t from '@babel/types';
import { childAt } from './walk.js';

/**
 * Follows the code of a function in the order it runs, and tells of each read whether the state behind it may have been
 * set before it: earlier in the same call, or while the function waited. What the names mean is the caller's to know
 * (`Meaning`); this file knows only JavaScript's order of evaluation.
 */

/** A value of the render that code reads: a state, a prop, a value computed from them. */
export interface RenderValue {
  /** the same for every read of the same value */
  key: string;
  /** the state behind it; it can differ once one of these was set */
  cells: ReadonlySet<string>;
}

export interface Meaning {
  valueAt: (node: t.Node, parent: t.Node | null) => RenderValue | null;
  /** The cells a call of this callee sets before it returns. Null: nothing is known, and functions it is given may run. */
  setBy: (callee: t.Node) => ReadonlySet<string> | null;
  /** The cells the code under a node may set, functions in it among them. */
  setUnder: (node: t.Node) => ReadonlySet<string>;
  /** Whether a cell is ever set, or comes from outside. */
  changes: (cell: string) => boolean;
  /** A function of the component this name is: it reads the render's values too, when it is called. */
  functionAt: (node: t.Node) => string | null;
  /** For a function that is taken back once one of some values is another: whether this is such a value. */
  keptFor: (fn: t.Function) => ((value: RenderValue) => boolean) | null;
}

export interface FlowReport {
  late: (value: RenderValue) => void;
  /**
   * A function of the component that runs. `changed`: whether a value it reads may be another one by then, and whether only
   * between the moment it is set and the one when what runs it is taken back. `by`: the call of it, or the one it is `handed` to.
   */
  ran: (name: string, changed: (value: RenderValue) => 'no' | 'shortly' | 'yes', by: t.CallExpression | t.OptionalCallExpression | t.NewExpression, handed: boolean) => void;
}

/** An update of React runs the function it is given once and before it returns; so does what is written out for one. */
const RUNS_ONCE: ReadonlySet<string> = new Set(['startTransition', 'flushSync', 'batch', 'sendForm', 'runAction']);
/** Array methods and the like, which run the function they are given before they return. */
export const RUNS_NOW: ReadonlySet<string> = new Set([...RUNS_ONCE,'map', 'filter', 'some', 'every', 'find', 'findIndex', 'findLast', 'findLastIndex', 'flatMap', 'forEach', 'reduce', 'reduceRight', 'sort', 'toSorted', 'from', 'replace', 'replaceAll']);
/** What runs the function it is given only after the code around it is done. */
const RUNS_LATER: ReadonlySet<string> = new Set(['setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask', 'then', 'catch', 'finally', 'addEventListener', 'removeEventListener', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver']);

/** What may have been set by now; null: this point is never reached. */
interface Set_ {
  cells: ReadonlySet<string>;
  /** the function waited: anything that changes may have */
  waited: boolean;
  /** but for these */
  but?: ((value: RenderValue) => boolean) | undefined;
}
type Now = Set_ | null;

const join = (...all: Now[]): Now =>
  all.reduce((a, b) => (!a ? b : !b || a === b ? a : { cells: new Set([...a.cells, ...b.cells]), waited: a.waited || b.waited, but: !a.waited ? b.but : !b.waited || a.but === b.but ? a.but : undefined }), null);
const plus = (now: Set_, cells: ReadonlySet<string>): Set_ => (cells.size ? { ...now, cells: new Set([...now.cells, ...cells]) } : now);

export const isFunctionLiteral = (n: unknown): n is t.ArrowFunctionExpression | t.FunctionExpression => t.isNode(n) && (t.isArrowFunctionExpression(n) || t.isFunctionExpression(n));

/** An expression without what only TypeScript reads. */
export function bare(n: t.Node): t.Node {
  return t.isTSAsExpression(n) || t.isTSNonNullExpression(n) || t.isTSSatisfiesExpression(n) || t.isTSTypeAssertion(n) || t.isParenthesizedExpression(n) ? bare(n.expression) : n;
}

/** The last name of what is called: `setTimeout`, and `forEach` of `rows.forEach`. */
export function calleeName(callee: t.Node): string | null {
  const c = bare(callee);
  if (t.isIdentifier(c)) return c.name;
  return (t.isMemberExpression(c) || t.isOptionalMemberExpression(c)) && !c.computed && t.isIdentifier(c.property) ? c.property.name : null;
}

export class RenderFlow {
  /** where `return` goes in a function that is run in place */
  private readonly returns: Now[][] = [];
  /** where `break` and `continue` go, innermost last */
  private readonly jumps: { out: Now[]; round: Now[] }[] = [];

  constructor(
    private readonly meaning: Meaning,
    private readonly report: FlowReport,
  ) {}

  /** Runs through a function as if it were called now, with nothing set yet. */
  run(fn: t.Function): void {
    this.body(fn, { cells: new Set(), waited: false });
  }

  /** Runs through statements, such as an effect's. */
  runStatements(statements: t.Statement[]): void {
    this.returns.push([]);
    this.list(statements, null, { cells: new Set(), waited: false });
    this.returns.pop();
  }

  private body(fn: t.Function, now: Set_): Now {
    const outer = this.jumps.splice(0);
    this.returns.push([]);
    let end = this.list(fn.params, fn, now);
    end = this.visit(fn.body, fn, end);
    const done = join(end, ...(this.returns.pop() ?? []));
    this.jumps.push(...outer);
    // the caller goes on at the first `await`
    return done && fn.async ? { ...done, waited: now.waited, but: now.but } : done;
  }

  private list(nodes: readonly (t.Node | null)[], parent: t.Node | null, start: Now): Now {
    let now = start;
    for (const n of nodes) if (n) now = this.visit(n, parent, now);
    return now;
  }

  /** Whether a value may be another one than that of the render. */
  private changed(value: RenderValue, now: Set_): 'no' | 'shortly' | 'yes' {
    if ([...value.cells].some((cell) => now.cells.has(cell))) return 'yes';
    if (!now.waited || ![...value.cells].some((cell) => this.meaning.changes(cell))) return 'no';
    return now.but?.(value) ? 'shortly' : 'yes';
  }

  /** A function that is made here and runs later. */
  private later(fn: t.Function, now: Set_): void {
    const but = this.meaning.keptFor(fn);
    this.body(fn, but ? { cells: new Set(), waited: true, but } : { ...now, waited: true, but: undefined });
  }

  /** Goes round until a second time, when what the body set at its end is known at its start. */
  private loop(start: Now, once: (now: Now) => Now): Now {
    const jumps = { out: [] as Now[], round: [] as Now[] };
    this.jumps.push(jumps);
    const first = join(once(start), ...jumps.round);
    const second = join(once(join(start, first)), ...jumps.round);
    this.jumps.pop();
    return join(start, first, second, ...jumps.out);
  }

  private visit(node: t.Node, parent: t.Node | null, now: Now): Now {
    if (!now) return null;
    const value = this.meaning.valueAt(node, parent);
    if (value) {
      if (this.changed(value, now) !== 'no') this.report.late(value);
      return now;
    }
    if (t.isFunction(node)) {
      this.later(node, now);
      return now;
    }
    const plain = bare(node);
    if (plain !== node) return this.visit(plain, node, now);
    if (t.isTypeScript(node)) return now;
    switch (node.type) {
      case 'IfStatement':
      case 'ConditionalExpression': {
        const tested = this.visit(node.test, node, now);
        return join(this.visit(node.consequent, node, tested), node.alternate ? this.visit(node.alternate, node, tested) : tested);
      }
      case 'LogicalExpression': {
        const left = this.visit(node.left, node, now);
        return join(left, this.visit(node.right, node, left));
      }
      case 'ForStatement':
        return this.loop(node.init ? this.visit(node.init, node, now) : now, (at) => this.list([node.test ?? null, node.body, node.update ?? null], node, at));
      case 'WhileStatement':
        return this.loop(now, (at) => this.list([node.test, node.body], node, at));
      case 'DoWhileStatement':
        return this.loop(now, (at) => this.list([node.body, node.test], node, at));
      case 'ForInStatement':
      case 'ForOfStatement': {
        const over = this.visit(node.right, node, now);
        return this.loop(node.type === 'ForOfStatement' && node.await && over ? { ...over, waited: true, but: undefined } : over, (at) => this.visit(node.body, node, at));
      }
      case 'SwitchStatement': {
        const start = this.visit(node.discriminant, node, now);
        const jumps = { out: [] as Now[], round: this.jumps.at(-1)?.round ?? [] };
        this.jumps.push(jumps);
        let through: Now = null;
        for (const c of node.cases) through = this.list(c.consequent, c, join(through, c.test ? this.visit(c.test, c, start) : start));
        this.jumps.pop();
        return join(start, through, ...jumps.out);
      }
      case 'BreakStatement':
      case 'ContinueStatement': {
        const inner = this.jumps.at(-1);
        // one with a label may go to any loop around it
        if (node.label) for (const jumps of this.jumps) jumps.out.push(now), jumps.round.push(now);
        else if (inner) (node.type === 'BreakStatement' ? inner.out : inner.round).push(now);
        return null;
      }
      case 'ReturnStatement':
      case 'ThrowStatement': {
        const end = node.argument ? this.visit(node.argument, node, now) : now;
        if (node.type === 'ReturnStatement') this.returns.at(-1)?.push(end);
        return null;
      }
      case 'TryStatement': {
        const done = this.visit(node.block, node, now);
        // it can fail anywhere in the block
        const failed = join(now, done, { cells: this.meaning.setUnder(node.block), waited: now.waited || waits(node.block), but: waits(node.block) ? undefined : now.but });
        const caught = node.handler ? this.visit(node.handler.body, node.handler, failed) : null;
        if (!node.finalizer) return join(done, caught);
        const last = this.visit(node.finalizer, node, join(failed, caught));
        return done || caught ? last : null;
      }
      case 'AwaitExpression':
      case 'YieldExpression': {
        const given = node.argument ? this.visit(node.argument, node, now) : now;
        return given && { ...given, waited: true, but: undefined };
      }
      case 'AssignmentExpression': {
        const target = t.isIdentifier(node.left) ? now : this.visit(node.left, node, now);
        return this.visit(node.right, node, target);
      }
      case 'VariableDeclarator':
        return this.list([node.init ?? null, t.isIdentifier(node.id) ? null : node.id], node, now);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        return this.list([node.object, node.computed ? node.property : null], node, now);
      case 'ObjectProperty':
        return this.list([node.computed ? node.key : null, node.value], node, now);
      case 'CallExpression':
      case 'OptionalCallExpression':
      case 'NewExpression':
        return this.call(node, now);
      default: {
        let at: Now = now;
        for (const key of t.VISITOR_KEYS[node.type] ?? []) {
          const child = childAt(node, key);
          at = this.list(Array.isArray(child) ? child.filter((c): c is t.Node => t.isNode(c)) : t.isNode(child) ? [child] : [], node, at);
        }
        return at;
      }
    }
  }

  private call(node: t.CallExpression | t.OptionalCallExpression | t.NewExpression, start: Set_): Now {
    const callee = bare(node.callee);
    const called = this.meaning.functionAt(callee);
    let now: Now = isFunctionLiteral(callee) || called ? start : this.visit(node.callee, node, start);
    const name = calleeName(callee);
    const known = this.meaning.setBy(callee);
    for (const arg of name === 'removeEventListener' ? node.arguments.filter((a) => !this.meaning.functionAt(bare(a))) : node.arguments) {
      if (!now) return null;
      const given = bare(arg);
      const own = this.meaning.functionAt(given);
      const isOnce = !!name && RUNS_ONCE.has(name);
      if (isFunctionLiteral(given) && isOnce) now = this.body(given, now);
      else if (isFunctionLiteral(given) && name && (known || RUNS_NOW.has(name))) now = this.loop(now, (at) => at && this.body(given, at));
      else if (isFunctionLiteral(given)) {
        this.later(given, now);
        if (!name || !RUNS_LATER.has(name)) now = plus(now, this.meaning.setUnder(given));
      } else if (own) {
        const later = !!name && RUNS_LATER.has(name);
        const then: Set_ = isOnce ? now : later || !name || !RUNS_NOW.has(name) ? { ...now, waited: true, but: undefined } : plus(now, this.meaning.setUnder(given));
        this.report.ran(own, (value) => this.changed(value, then), node, true);
        if (!later) now = plus(now, this.meaning.setUnder(given));
      } else now = this.visit(arg, node, now);
    }
    if (!now) return null;
    if (isFunctionLiteral(callee)) return this.body(callee, now);
    if (called && !t.isNewExpression(node)) {
      const then = now;
      this.report.ran(called, (value) => this.changed(value, then), node, false);
    }
    return plus(now, known ?? new Set());
  }
}

/** Whether code waits in the function it stands in. */
function waits(node: t.Node): boolean {
  if (t.isAwaitExpression(node) || t.isYieldExpression(node) || (t.isForOfStatement(node) && node.await)) return true;
  if (t.isFunction(node)) return false;
  return (t.VISITOR_KEYS[node.type] ?? []).some((key) => {
    const child = childAt(node, key);
    return (Array.isArray(child) ? child : [child]).some((c) => t.isNode(c) && waits(c));
  });
}
