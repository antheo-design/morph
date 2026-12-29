import * as t from '@babel/types';
import type { Diagnostic, WebTarget } from '../types.js';
import type { FunctionIR, HookIR, ComponentIR, ModuleIR, TNode } from './model.js';
import type { TypeOracle } from './oracle.js';
import { bare, calleeName, RUNS_NOW } from './render-flow.js';
import { childAt, setChildAt } from './walk.js';

/**
 *     items.push(name);            // const [items] = useState([]), or items.current of a ref
 *     setVersion(version + 1);
 *
 * React shows whatever a value holds whenever it renders, for any reason. Vue and Svelte show a value again when that value
 * was set, or when something changed inside of one they look into. So a state or a ref that is shown and changed in place is
 * kept in the form they look into (`ref`, `$state`), and a ref becomes state for that. It then shows its change at once,
 * which is the same when a setter is called beside it. What cannot be looked into, and a change that no setter follows, is said.
 *
 * Angular reads the whole template again after an event, so there only what was computed from the value, and a child that is
 * given it, stay as they were.
 */
export function showChangesInPlace(mod: ModuleIR, target: WebTarget, oracle: TypeOracle): Diagnostic[] {
  return [...mod.components, ...mod.hooks].flatMap((fn) => {
    const found = new InPlace(fn);
    return [...found.changes].flatMap(([name, changes]): Diagnostic[] => {
      if (!found.shown.has(name)) return [];
      const item = fn.items.find((i) => (i.kind === 'state' || i.kind === 'ref' || i.kind === 'reducer') && i.name === name);
      const isRef = item?.kind === 'ref';
      if (!item) return [];
      const what = isRef ? `${name}.current` : name;
      const say = (message: string, at: t.Node): Diagnostic => ({ code: 'changed-in-place', severity: 'warning', message, file: mod.file, ...(at.loc ? { line: at.loc.start.line } : {}), target });
      const [first] = changes;
      if (target === 'angular') {
        const computed = found.computedFrom.has(name);
        if (!computed && !(found.givenOn.has(name) && changes.some((c) => !c.whole))) return [];
        return [say(`${what} is changed in place, and ${computed ? 'something is computed from it' : 'a child is given it'}. React works that out anew whenever it renders; Angular does so only when ${isRef ? 'a state' : 'the state'} is given another value. ${isRef ? 'Keep it in state, and set' : 'Set'} a new one where it is changed.`, first!.at)];
      }
      const holds = oracle.holds(mod.file, fn.name, name);
      const kept = holds === 'class' || (holds === 'collection' && target === 'svelte');
      const deep = !kept && (!isRef || changes.some((c) => c.followed));
      if (deep) {
        if (isRef) refToState(fn, name);
        const now = fn.items.find((i) => (i.kind === 'state' || i.kind === 'reducer') && i.name === name);
        if (now?.kind === 'state' || now?.kind === 'reducer') now.deep = true;
      }
      const left = changes.find((c) => !c.followed);
      if (kept) {
        const whole = isRef ? 'keep it in state and set' : 'set';
        return [say(`${what} is changed in place and shown. React shows the change when it renders next; the ${NAMES[target]} output does not see it${holds === 'class' ? ', for it does not look into an instance of a class' : ', for Svelte does not look into a Map or a Set'}. Where it is changed, ${whole} a new one.`, first!.at)];
      }
      if (!left) return [];
      return [say(
        deep
          ? `${what} is changed in place and no setter is called beside it. React shows the change only when it renders for another reason; the ${NAMES[target]} output shows it at once. To have the same in both, set a new value.`
          : `${what} is a ref that is shown, and no setter is called where it is changed. React shows its new value only when it renders for another reason, and the ${NAMES[target]} output may show it at another moment or not at all. Keep a value that is shown in state.`,
        left.at,
      )];
    });
  });
}

const NAMES: Record<WebTarget, string> = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };

/** A piece of a value: which state or ref it belongs to, and whether it is the very object in it or a new list of its rows. */
interface Held {
  name: string;
  own: boolean;
}
type Names = ReadonlyMap<string, Held>;
interface Change {
  at: t.Node;
  /** a setter is called in the same function */
  followed: boolean;
  /** a ref is given another value, not changed inside */
  whole: boolean;
}

const ARRAY_CHANGES: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
const COLLECTION_CHANGES: ReadonlySet<string> = new Set(['set', 'add', 'delete', 'clear']);
/** give a new list of the same rows */
const SAME_ROWS: ReadonlySet<string> = new Set(['filter', 'slice', 'concat', 'toSorted', 'toReversed', 'flat', 'values']);
/** give a row */
const A_ROW: ReadonlySet<string> = new Set(['find', 'findLast', 'at', 'get', 'pop', 'shift']);
const NONE: Names = new Map();

class InPlace {
  readonly changes = new Map<string, Change[]>();
  /** the states and refs that what is rendered reads */
  readonly shown = new Set<string>();
  /** of those, the ones something is computed from */
  readonly computedFrom = new Set<string>();
  /** and the ones a child is given */
  readonly givenOn = new Set<string>();
  /** names a value computed while rendering has, with what they are a piece of */
  private readonly computed = new Map<string, Held>();

  constructor(private readonly fn: ComponentIR | HookIR) {
    for (const item of fn.items) {
      if (item.kind === 'derived' && t.isIdentifier(item.id)) {
        const held = this.held(item.init, NONE);
        if (held) this.computed.set(item.id.name, held);
      }
    }
    for (const item of fn.items) {
      switch (item.kind) {
        case 'function':
          if (hasMarkup(item.node)) this.renders(item.node.body, NONE);
          else this.runs(item.node, NONE);
          break;
        case 'effect':
          if (item.phase !== 'render') this.runs(item.body, NONE);
          break;
        case 'derived':
          this.keeps(() => this.renders(item.init, NONE));
          break;
        case 'block':
          this.keeps(() => item.statements.forEach((s) => this.renders(s, NONE)));
          break;
        case 'hook':
          this.keeps(() => item.call.arguments.forEach((arg) => this.renders(arg, NONE)));
          break;
        default:
      }
    }
    for (const kept of fn.keptMarkup ?? []) {
      if (kept.kind === 'expression') this.renders(kept.expr, NONE);
      else if (kept.kind === 'statement') this.renders(kept.node, NONE);
      else if (kept.item.kind === 'block') for (const s of kept.item.statements) this.renders(s, NONE);
      else this.renders(kept.item.kind === 'derived' ? kept.item.init : kept.item.node.body, NONE);
    }
    if (fn.type === 'hook') {
      if (fn.returns) this.keeps(() => this.renders(fn.returns!, NONE));
      return;
    }
    for (const fragment of fn.fragments) this.markup(fragment.template, NONE);
    this.markup(fn.template, NONE);
  }

  /** What an expression is a piece of: `items[0]`, `cart.current.lines.find(…)`, a row of a list. */
  private held(node: t.Node, names: Names): Held | null {
    const n = bare(node);
    if (t.isIdentifier(n)) {
      const name = this.fn.refs.get(n);
      if (!name) return names.get(n.name) ?? null;
      const kind = this.fn.bindings.get(name)?.kind;
      return kind === 'state' || kind === 'reducer' ? { name, own: true } : (this.computed.get(name) ?? null);
    }
    if (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) {
      const ref = this.refAt(n);
      const of = ref ? null : this.held(n.object, names);
      return ref ? { name: ref, own: true } : of && { name: of.name, own: true };
    }
    if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && (t.isMemberExpression(n.callee) || t.isOptionalMemberExpression(n.callee))) {
      const of = this.held(n.callee.object, names);
      const method = calleeName(n.callee) ?? '';
      return of && (A_ROW.has(method) ? { name: of.name, own: true } : SAME_ROWS.has(method) ? { name: of.name, own: false } : null);
    }
    if (t.isArrayExpression(n)) {
      const spread = n.elements.find((e): e is t.SpreadElement => t.isSpreadElement(e));
      const of = spread && this.held(spread.argument, names);
      return of ? { name: of.name, own: false } : null;
    }
    if (t.isLogicalExpression(n)) return this.held(n.left, names) ?? this.held(n.right, names);
    if (t.isConditionalExpression(n)) return this.held(n.consequent, names) ?? this.held(n.alternate, names);
    return null;
  }

  /** `items.current` of a ref that holds a value. */
  private refAt(n: t.Node): string | null {
    if (!(t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) || n.computed || !t.isIdentifier(n.property, { name: 'current' })) return null;
    const name = this.fn.refs.get(n.object);
    const binding = name ? this.fn.bindings.get(name) : undefined;
    return name && binding?.kind === 'ref' && binding.refKind !== 'dom' && !binding.escapes ? name : null;
  }

  private keeps(read: () => void, by = this.computedFrom): void {
    const before = new Set(this.shown);
    this.shown.clear();
    read();
    for (const name of this.shown) by.add(name);
    for (const name of before) this.shown.add(name);
  }

  /** Code that runs while rendering: what it reads is shown. */
  private renders(root: t.Node, names: Names): void {
    const visit = (n: t.Node, parent: t.Node | null, around: Names): void => {
      if (t.isFunction(n)) {
        const now = parent && (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && (bare(parent.callee) === n || RUNS_NOW.has(calleeName(parent.callee) ?? ''));
        if (!now && !hasMarkup(n)) return this.runs(n, around);
        const inside = parent ? this.withRows(n, parent, around) : around;
        return visit(n.body, n, inside);
      }
      const ref = this.refAt(n);
      if (ref) return void this.shown.add(ref);
      const name = t.isIdentifier(n) ? this.fn.refs.get(n) : undefined;
      if (name) this.shown.add(name);
      each(n, (child) => visit(child, n, around));
    };
    visit(root, null, names);
  }

  /** The names of a callback's rows: `rows.forEach((row) => …)`. */
  private withRows(fn: t.Function, call: t.Node, names: Names): Names {
    const callee = t.isCallExpression(call) || t.isOptionalCallExpression(call) ? bare(call.callee) : null;
    const of = t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee) ? this.held(callee.object, names) : null;
    const out = new Map(names);
    for (const p of fn.params) for (const name of Object.keys(t.getBindingIdentifiers(p))) out.delete(name);
    const row = fn.params[calleeName(callee ?? call) === 'reduce' ? 1 : 0];
    if (of && t.isIdentifier(row)) out.set(row.name, { name: of.name, own: true });
    return out;
  }

  /** Code that runs later: a handler, an effect, a function of the component. */
  private runs(root: t.Function | t.BlockStatement, names: Names): void {
    const followed = this.sets(root);
    const change = (held: Held | null, at: t.Node, whole = false): void => {
      if (held?.own) this.changes.set(held.name, [...(this.changes.get(held.name) ?? []), { at, followed, whole }]);
    };
    const visit = (n: t.Node, parent: t.Node | null, around: Map<string, Held>): void => {
      if (t.isFunction(n)) return visit(n.body, n, new Map(parent ? this.withRows(n, parent, around) : around));
      if (t.isVariableDeclarator(n) && n.init) {
        const held = this.held(n.init, around);
        for (const name of Object.keys(t.getBindingIdentifiers(n.id))) around.delete(name);
        if (held && t.isIdentifier(n.id)) around.set(n.id.name, held);
        else if (held) for (const name of Object.keys(t.getBindingIdentifiers(n.id))) around.set(name, { name: held.name, own: true });
      }
      if (t.isForOfStatement(n) && t.isVariableDeclaration(n.left)) {
        const held = this.held(n.right, around);
        for (const name of Object.keys(t.getBindingIdentifiers(n.left))) if (held) around.set(name, { name: held.name, own: true });
      }
      const to = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) || t.isUnaryExpression(n, { operator: 'delete' }) ? n.argument : null;
      const at = to && bare(to);
      if (at && (t.isMemberExpression(at) || t.isOptionalMemberExpression(at))) {
        const ref = this.refAt(at);
        change(ref ? { name: ref, own: true } : this.held(at.object, around), n, !!ref);
      }
      if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) {
        const callee = bare(n.callee);
        const method = calleeName(callee) ?? '';
        const [target] = n.arguments;
        if (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) {
          if (ARRAY_CHANGES.has(method) || COLLECTION_CHANGES.has(method)) change(this.held(callee.object, around), n);
          if (method === 'assign' && t.isIdentifier(callee.object, { name: 'Object' }) && target) change(this.held(target, around), n);
        }
      }
      each(n, (child) => visit(child, n, around));
    };
    visit(root, null, new Map(names));
  }

  /** Whether code calls a setter of the component, also through the component's functions. */
  private sets(root: t.Node, seen = new Set<string>()): boolean {
    let found = false;
    const visit = (n: t.Node): void => {
      if (found) return;
      const name = t.isIdentifier(n) ? this.fn.refs.get(n) : undefined;
      if (name && !seen.has(name)) {
        seen.add(name);
        const kind = this.fn.bindings.get(name)?.kind;
        const item = this.fn.items.find((i) => i.kind === 'function' && i.name === name);
        if (kind === 'setter' || kind === 'dispatch' || (item?.kind === 'function' && this.sets(item.node, seen))) found = true;
      }
      each(n, visit);
    };
    visit(root);
    return found;
  }

  private markup(nodes: TNode | TNode[], names: Names): void {
    const code = (e: t.Node | null | undefined): void => {
      if (e) this.renders(e, names);
    };
    for (const n of Array.isArray(nodes) ? nodes : [nodes]) {
      switch (n.type) {
        case 'expr':
          code(n.expr);
          break;
        case 'element':
          for (const a of n.attrs) {
            if (a.kind === 'slotProp') {
              code(a.when);
              this.markup(a.children, names);
            } else if (a.kind === 'event') code(a.handler);
            else if ('expr' in a) n.component ? this.keeps(() => code(a.expr), this.givenOn) : code(a.expr);
          }
          for (const e of Object.values(n.motion ?? {})) code(e);
          code(n.portal);
          this.markup(n.children, names);
          break;
        case 'if':
          for (const b of n.branches) {
            code(b.test);
            this.markup(b.children, names);
          }
          break;
        case 'for': {
          code(n.iterable);
          const rows = new Map(names);
          const of = this.held(n.iterable, names);
          for (const name of n.item ? Object.keys(t.getBindingIdentifiers(n.item)) : []) {
            if (of) rows.set(name, { name: of.name, own: true });
            else rows.delete(name);
          }
          for (const l of n.locals) this.renders(l, rows);
          this.markup(n.children, rows);
          break;
        }
        case 'slot':
          for (const a of n.args ?? []) code(a);
          this.markup(n.fallback, names);
          break;
        case 'render':
          for (const a of n.args) code(a);
          break;
        case 'presence':
          for (const a of n.attrs) if ('expr' in a) code(a.expr);
          this.markup(n.children, names);
          break;
        case 'fragment':
        case 'keyed':
          this.markup(n.children, names);
          break;
        default:
      }
    }
  }
}

/** Makes a ref that holds a value the state of the same name: `items.current` is `items` from there on. */
function refToState(fn: FunctionIR, name: string): void {
  const index = fn.items.findIndex((i) => i.kind === 'ref' && i.name === name);
  const item = fn.items[index];
  const binding = fn.bindings.get(name);
  if (item?.kind !== 'ref' || !binding) return;
  const isIt = (n: unknown): n is t.MemberExpression => t.isNode(n) && (t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && !n.computed && t.isIdentifier(n.property, { name: 'current' }) && fn.refs.get(n.object) === name;
  const seen = new WeakSet<object>();
  /** TNodes, attributes, items and Babel's nodes alike */
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (value instanceof Map || value instanceof Set) return;
    for (const key of t.isNode(value) ? (t.VISITOR_KEYS[value.type] ?? []) : Object.keys(value)) {
      const child: unknown = t.isNode(value) ? childAt(value, key) : Reflect.get(value, key);
      if (Array.isArray(child)) {
        child.forEach((c, i) => {
          if (isIt(c)) child[i] = c.object;
          else walk(c);
        });
      } else if (isIt(child)) {
        if (t.isNode(value)) setChildAt(value, key, child.object);
        else Reflect.set(value, key, child.object);
      } else walk(child);
    }
  };
  fn.items[index] = { kind: 'state', name, setter: null, init: item.init, type: item.type };
  for (const part of [fn.items, fn.keptMarkup, Reflect.get(fn, 'template'), Reflect.get(fn, 'fragments')]) walk(part);
  const returns: unknown = Reflect.get(fn, 'returns');
  if (isIt(returns)) Reflect.set(fn, 'returns', returns.object);
  else walk(returns);
  binding.kind = 'state';
  binding.reactive = true;
  delete binding.refKind;
  // what is computed from it is computed again when it changes
  for (let more = true; more; ) {
    more = false;
    for (const i of fn.items) {
      const names = i.kind === 'derived' ? i.names : i.kind === 'block' ? [i.name] : [];
      const own = names.map((n) => fn.bindings.get(n)).filter((b) => !!b && !b.reactive);
      const nodes = i.kind === 'derived' ? [i.init] : i.kind === 'block' ? i.statements : [];
      if (!own.length || !nodes.some((n) => readsReactive(n, fn))) continue;
      for (const b of own) b!.reactive = true;
      more = true;
    }
  }
}

function readsReactive(root: t.Node, fn: FunctionIR): boolean {
  let found = false;
  t.traverseFast(root, (n) => {
    const name = fn.refs.get(n);
    if (name && fn.bindings.get(name)?.reactive) found = true;
  });
  return found;
}

function hasMarkup(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => void (t.isJSX(n) && (found = true)));
  return found;
}

function each(node: t.Node, visit: (child: t.Node) => void): void {
  if (t.isTypeScript(node) && bare(node) === node) return;
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const child = childAt(node, key);
    for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
  }
}
