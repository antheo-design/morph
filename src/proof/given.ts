import * as t from '@babel/types';
import type { FormNode } from '../form/types.js';
import { bare, codeOf, eachViewCode, isWriteCall, walk } from './forms.js';
import { localValues, rootOf, type Values } from './local-values.js';
import { isFromElsewhere } from './receivers.js';
import { declared as declaredAt, type Scope } from './scope.js';
import { CALLBACK_METHODS, FUNCTION_RESULTS, METHOD_RESULTS } from './standard.js';

/** One thing a name is given. `it`: the name is this value; `of`: something inside this value; `in`: the value was put somewhere inside what the name holds. */
export interface Given {
  value: t.Node;
  how: 'it' | 'of' | 'in';
  /** set when a function from outside may have done it with something of its own; taken not to */
  by?: string;
}

/**
 * What the names in the code of a component are given, wherever that happens and whatever the order. A local goes by a
 * name of its own (`of`), so that the `x` of one handler is not the `x` of another; within one piece of code two locals
 * with one name count together.
 */
export interface Names {
  of(name: t.Identifier): string;
  given: ReadonlyMap<string, readonly Given[]>;
  /** parameters whose callers are not all known */
  unknown: ReadonlySet<string>;
  /** parameters that hold an element of the page: what the function in a `ref` is called with */
  elements: ReadonlySet<string>;
  /** something was put inside an object that has no name here */
  loose: boolean;
  /** what the names hold, for telling the browser's objects apart; `itself`: without what is put into a member of it */
  values: Values;
  itself: Values;
}

const cache = new WeakMap<Scope, Names>();

export function namesOf(scope: Scope): Names {
  const known = cache.get(scope);
  if (known) return known;
  const names = new Gathering(scope).all();
  cache.set(scope, names);
  return names;
}

/** `ref.current` is one place of its own; any other member is reached through the name it starts from. */
export const isRefValue = (node: t.Node, scope: Scope): node is t.MemberExpression & { object: t.Identifier } =>
  (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) &&
  !node.computed &&
  t.isIdentifier(node.property, { name: 'current' }) &&
  t.isIdentifier(bare(node.object)) &&
  ['box', 'element'].includes(scope.lookup((bare(node.object) as t.Identifier).name).kind);

export type MemberCallee = (t.MemberExpression | t.OptionalMemberExpression) & { property: t.Identifier };
export const methodOf = (callee: t.Node): MemberCallee | null => ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property) ? (callee as MemberCallee) : null);
export const isCall = (n: t.Node | null): n is t.CallExpression | t.OptionalCallExpression | t.NewExpression => t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n);

/** What a function gives back: its expression, or everything its own `return`s give. */
export function returnsOf(fn: t.Function): t.Node[] {
  if (!t.isBlockStatement(fn.body)) return [fn.body];
  const out: t.Node[] = [];
  walk(fn.body, (n) => {
    if (t.isFunction(n)) return false;
    if (t.isReturnStatement(n) && n.argument) out.push(n.argument);
    return true;
  });
  return out;
}

/** Collects what every name in the code of a component is given. */
class Gathering {
  private readonly given = new Map<string, Given[]>();
  private readonly unknown = new Set<string>();
  private readonly functions = new Map<string, t.Function[]>();
  private readonly own = new WeakMap<t.Identifier, string>();
  private readonly elements = new Set<string>();
  private readonly code: { node: t.Node; from: 'page' | 'other' }[] = [];
  /** the functions that are given as a `ref` to an element */
  private readonly attaches = new Set<t.Node>();
  private loose = false;

  constructor(private readonly scope: Scope) {
    if ('returns' in scope.of && scope.of.returns) this.code.push({ node: scope.of.returns, from: 'other' });
    for (const s of scope.steps) for (const node of codeOf(s)) this.code.push({ node, from: 'other' });
    if (!scope.steps.length) for (const node of scope.file.unit.module) this.code.push({ node, from: 'other' });
    if ('view' in scope.of) {
      eachViewCode([scope.of.view], (node, use) => {
        const isPage = use.node.kind === 'element' && (use.kind === 'event' || use.kind === 'ref');
        this.code.push({ node, from: isPage ? 'page' : 'other' });
        if (isPage && use.kind === 'ref') this.attaches.add(node);
      });
      this.markup([scope.of.view]);
    }
  }

  private readonly of = (name: t.Identifier): string => this.own.get(name) ?? name.name;

  /** Gives the locals of each piece of code names of their own. */
  private nameLocals(root: t.Node, index: number): void {
    const declared = new Set<string>();
    walk(root, (n) => {
      const patterns: t.Node[] = t.isVariableDeclarator(n) ? [n.id] : t.isFunction(n) ? [...n.params, ...('id' in n && n.id ? [n.id] : [])] : t.isCatchClause(n) && n.param ? [n.param] : [];
      for (const p of patterns) for (const name of Object.keys(t.getBindingIdentifiers(p))) declared.add(name);
    });
    // at the module level a name is the file's
    if (t.isStatement(root) && !this.scope.steps.length) for (const [name] of declaredAt(root)) declared.delete(name);
    walk(root, (n) => void (t.isIdentifier(n) && declared.has(n.name) && this.own.set(n, `${n.name} of ${index}`)));
  }

  all(): Names {
    this.code.forEach(({ node }, i) => this.nameLocals(node, i));
    for (const s of this.scope.steps) {
      if (s.kind === 'function') this.declare(s.name, s.node);
      if ((s.kind === 'box' || s.kind === 'cell') && s.init) this.put(s.name, s.init, 'it');
    }
    for (const { node } of this.code) walk(node, (n) => this.functionNames(n));
    const values = new Map<string, readonly t.Node[]>();
    const itself = new Map<string, readonly t.Node[]>();
    for (const { node, from } of this.code) {
      for (const [n, all] of localValues(node)) values.set(n, [...(values.get(n) ?? []), ...all]);
      for (const [n, all] of localValues(node, true)) itself.set(n, [...(itself.get(n) ?? []), ...all]);
      walk(node, (n, parent) => this.visit(n, parent, from));
    }
    return { given: this.given, unknown: this.unknown, elements: this.elements, loose: this.loose, values, itself, of: this.of };
  }

  private put(name: string, value: t.Node, how: Given['how'], by?: string): void {
    this.given.set(name, [...(this.given.get(name) ?? []), { value, how, ...(by !== undefined && { by }) }]);
  }

  private declare(name: string, fn: t.Function): void {
    this.put(name, fn, 'it');
    this.functions.set(name, [...(this.functions.get(name) ?? []), fn]);
  }

  /** Every name a pattern gives a value to. */
  private pattern(names: t.Node, value: t.Node, how: 'it' | 'of'): void {
    const target = bare(names);
    if (t.isIdentifier(target)) return this.put(this.of(target), value, how);
    if (t.isAssignmentPattern(target)) {
      this.pattern(target.left, value, how);
      return this.pattern(target.left, target.right, 'it');
    }
    if (t.isMemberExpression(target)) return this.into(target, value);
    if (t.isRestElement(target)) return this.pattern(target.argument, value, 'of');
    if (t.isObjectPattern(target)) for (const p of target.properties) this.pattern(t.isRestElement(p) ? p : p.value, value, 'of');
    if (t.isArrayPattern(target)) for (const e of target.elements) if (e) this.pattern(e, value, 'of');
  }

  /** `target` is a member that now holds `value`. */
  private into(target: t.Node, value: t.Node): void {
    const at = bare(target);
    if (isRefValue(at, this.scope)) return this.put((bare(at.object) as t.Identifier).name, value, 'it');
    const start = rootOf(at);
    if (t.isIdentifier(start)) this.put(this.of(start), value, 'in');
    else this.loose = true;
  }

  private functionNames(n: t.Node): void {
    if (t.isFunctionDeclaration(n) && n.id) this.declare(this.of(n.id), n);
    if (t.isVariableDeclarator(n) && t.isIdentifier(n.id) && n.init && t.isFunction(bare(n.init))) this.declare(this.of(n.id), bare(n.init) as t.Function);
  }

  private visit(n: t.Node, parent: t.Node | null, from: 'page' | 'other'): void {
    if (t.isVariableDeclarator(n)) {
      if (n.init) this.pattern(n.id, n.init, 'it');
      // declared without a value: known, and nothing yet
      else this.nothingYet(n.id);
    } else if (t.isForOfStatement(n)) for (const to of t.isVariableDeclaration(n.left) ? n.left.declarations.map((d) => d.id) : [n.left]) this.pattern(to, n.right, 'of');
    else if (t.isAssignmentExpression(n)) this.pattern(n.left, n.right, 'it');
    else if (t.isCatchClause(n) && n.param) this.anything(n.param);
    else if (isCall(n) && !isWriteCall(n)) this.callOf(n);
    if (t.isFunction(n)) this.parameters(n, parent, from);
    if (t.isIdentifier(n) && this.functions.has(this.of(n))) this.usedAsValue(n, parent, from);
  }

  /** Names that are known, and given nothing of the component's by what is seen here. */
  private nothingYet(pattern: t.Node): void {
    for (const id of Object.values(t.getBindingIdentifiers(pattern))) this.given.set(this.of(id), this.given.get(this.of(id)) ?? []);
  }

  private anything(param: t.Node): void {
    for (const id of Object.values(t.getBindingIdentifiers(param))) this.unknown.add(this.of(id));
  }

  /** What a call may do to the objects it is given: put any of them inside another. */
  private callOf(n: t.CallExpression | t.OptionalCallExpression | t.NewExpression): void {
    const callee = bare(n.callee);
    const args = n.arguments.map((a) => bare(t.isSpreadElement(a) ? a.argument : a)).filter((a) => !isPlainValue(a));
    const named = t.isIdentifier(callee) ? this.functions.get(this.of(callee)) : t.isFunction(callee) ? [callee] : null;
    for (const fn of named ?? []) this.handTo(fn, n.arguments);
    const method = methodOf(callee);
    // what these do is known: they put nothing into what they are called on or given
    if (method && (CALLBACK_METHODS.has(method.property.name) || METHOD_RESULTS.has(method.property.name)) && !isFromElsewhere(method.object, this.scope)) return;
    if (method && t.isIdentifier(method.object) && FUNCTION_RESULTS.has(`${method.object.name}.${method.property.name}`)) return;
    if (t.isIdentifier(callee) && FUNCTION_RESULTS.has(callee.name)) return;
    // a function that is itself a parameter hands on what it is called with (`new Promise((done) => { done(items) })`)
    const giver = t.isIdentifier(callee) ? callee : null;
    const met = [...(method ? [method.object] : giver ? [giver] : []), ...args].filter((a) => !t.isFunction(a));
    for (const to of met) for (const value of met) if (to !== value) this.inside(to, value, value === giver ? giver.name : undefined);
  }

  /** `value` may now be somewhere inside `to`. */
  private inside(to: t.Node, value: t.Node, by?: string): void {
    const at = bare(to);
    const start = isRefValue(at, this.scope) ? bare(at.object) : rootOf(at);
    if (t.isIdentifier(start)) this.put(this.of(start), value, 'in', by);
  }

  private handTo(fn: t.Function, args: t.CallExpression['arguments']): void {
    const spread = args.some((a) => t.isSpreadElement(a));
    fn.params.forEach((p, i) => {
      if (spread || t.isRestElement(p)) for (const a of args) this.pattern(p, t.isSpreadElement(a) ? a.argument : a, 'of');
      else if (args[i]) this.pattern(p as t.Node, args[i]!, 'it');
      else this.nothingYet(p);
    });
  }

  /** What the parameters of a function written in place are given, by who calls it. */
  private parameters(fn: t.Function, parent: t.Node | null, from: 'page' | 'other'): void {
    if (!fn.params.length) return;
    if (parent === null && this.attaches.has(fn) && t.isIdentifier(fn.params[0])) this.elements.add(this.of(fn.params[0]));
    if (isCall(parent)) return bare(parent.callee) === fn ? undefined : this.calledBack(fn, parent);
    if (t.isVariableDeclarator(parent) || t.isFunctionDeclaration(fn)) return;
    if (parent === null && (from === 'page' || this.isStep(fn))) return from === 'page' ? this.fromPage(fn) : undefined;
    for (const p of fn.params) this.anything(p);
  }

  private isStep(fn: t.Function): boolean {
    return this.scope.steps.some((s) => s.kind === 'function' && s.node === fn);
  }

  private fromPage(fn: t.Function): void {
    for (const p of fn.params) this.nothingYet(p);
  }

  /** A function given to a call: it is given something of what the call has, or of what the called code has. */
  private calledBack(fn: t.Function, call: t.CallExpression | t.OptionalCallExpression | t.NewExpression): void {
    const callee = bare(call.callee);
    const method = methodOf(callee);
    this.fromPage(fn);
    const sources = [...(method ? [method.object] : [callee]), ...call.arguments.filter((a) => !t.isFunction(bare(a)))];
    for (const p of fn.params) for (const s of sources) this.pattern(p, t.isSpreadElement(s) ? s.argument : s, 'of');
    // `reduce` hands back what the function gave the time before, and starts with its second argument
    if (method && /^reduce/.test(method.property.name) && fn.params[0]) for (const v of [...returnsOf(fn), ...call.arguments.slice(1)]) this.pattern(fn.params[0], v, 'it');
  }

  /** A function of the component that is passed on by its name. */
  private usedAsValue(n: t.Identifier, parent: t.Node | null, from: 'page' | 'other'): void {
    if (isCall(parent) && parent.callee === n) return;
    if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && parent.property === n && !parent.computed) return;
    if ((t.isVariableDeclarator(parent) && parent.id === n) || (t.isFunction(parent) && parent.body !== n) || (t.isObjectProperty(parent) && parent.key === n && parent.value !== n)) return;
    for (const fn of this.functions.get(this.of(n))!) {
      if (isCall(parent)) this.calledBack(fn, parent);
      else if (parent === null && (from === 'page' || this.isFollowed(n))) this.fromPage(fn);
      else for (const p of fn.params) this.anything(p);
    }
  }

  /** Whether this use only names the function in a dependency list. */
  private isFollowed(n: t.Identifier): boolean {
    return this.scope.steps.some((s) => 'deps' in s && Array.isArray(s.deps) && s.deps.includes(n));
  }

  /** The names markup itself declares. */
  private markup(nodes: readonly FormNode[]): void {
    for (const node of nodes) {
      const locals = node.kind === 'each' || node.kind === 'group' ? (node.locals ?? []) : [];
      for (const d of locals.flatMap((l) => l.declarations)) if (d.init) this.pattern(d.id, d.init, 'it');
      if (node.kind === 'each') {
        if (node.item) this.pattern(node.item, node.list, 'of');
        if (node.index) this.given.set(node.index, this.given.get(node.index) ?? []);
      }
      if (node.kind === 'when') for (const b of node.branches) this.markup(b.children);
      else if (node.kind === 'slot') this.markup(node.fallback);
      else if (node.kind === 'component') {
        for (const s of node.slots) {
          for (const a of s.args) this.unknown.add(a);
          this.markup(s.children);
        }
      } else if ('children' in node) this.markup(node.children);
    }
  }
}

/** Code that gives a number, text or yes and no however it goes. */
export const isPlainValue = (x: t.Node): boolean =>
  (t.isLiteral(x) && !t.isRegExpLiteral(x)) || t.isBinaryExpression(x) || t.isUnaryExpression(x) || t.isUpdateExpression(x) || ((t.isMemberExpression(x) || t.isOptionalMemberExpression(x)) && !x.computed && t.isIdentifier(x.property, { name: 'length' }));
