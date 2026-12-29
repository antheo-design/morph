import * as t from '@babel/types';
import { bare } from './forms.js';
import { type Given, isCall, isPlainValue, isRefValue, type MemberCallee, methodOf, type Names, namesOf, returnsOf } from './given.js';
import { KIND } from './kinds.js';
import { rootOf } from './local-values.js';
import { isFromElsewhere, isPageObject } from './receivers.js';
import type { Scope } from './scope.js';
import { FRESH, FUNCTION_RESULTS, METHOD_RESULTS } from './standard.js';

/** `[]`, `{}` and null: a place with nothing in it yet. */
const isEmpty = (raw: t.Node): boolean => {
  const node = bare(raw);
  return t.isNullLiteral(node) || (t.isArrayExpression(node) && !node.elements.length) || (t.isObjectExpression(node) && !node.properties.length);
};

/**
 * Follows a value back to every name it may come from. The question is asked of an expression: may its value be, or with
 * `inside` may it have somewhere in it, one of the objects looked for? Which those are, the two kinds of question say
 * for a name (`isOne`) and for a value that comes from where nothing can be told (`nobodyKnows`).
 */
export abstract class Flow {
  constructor(
    protected readonly scope: Scope,
    protected readonly names: Names,
    private readonly asked: Set<string> = new Set(),
  ) {}

  /** Whether a name by itself, whatever it is given in code, stands for an object looked for. */
  protected abstract isOne(name: string, inside: boolean, isGiven: boolean): boolean;
  protected abstract nobodyKnows(): boolean;
  /** The same question, asked in another file. */
  protected abstract elsewhere(scope: Scope, names: Names, asked: Set<string>): Flow;
  /** `by`, code from outside, may have put something it holds into an object it was given. */
  protected abstract mayHavePut(by: string): boolean;

  mayBe(raw: t.Node, inside: boolean): boolean {
    const node = bare(raw);
    if (isRefValue(node, this.scope)) return this.name((bare(node.object) as t.Identifier).name, inside);
    if (t.isIdentifier(node)) return this.name(this.names.of(node), inside);
    if (t.isLiteral(node) || t.isClass(node)) return false;
    // what a function gives when somebody calls it, and what it hands to the functions it is given
    if (t.isFunction(node)) return inside && (this.gives(node, true) || node.params.some((p) => Object.values(t.getBindingIdentifiers(p)).some((n) => this.putInto(this.names.of(n)))));
    if (isPlainValue(node)) return false;
    if (t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) {
      const start = rootOf(node);
      if (isPageObject(node, this.scope, this.names.values) || this.isElement(node.object)) return t.isIdentifier(start) && this.putInto(this.names.of(start));
      return this.mayBe(node.object, true);
    }
    if (t.isConditionalExpression(node)) return this.mayBe(node.consequent, inside) || this.mayBe(node.alternate, inside);
    if (t.isLogicalExpression(node)) return this.mayBe(node.left, inside) || this.mayBe(node.right, inside);
    if (t.isSequenceExpression(node)) return this.mayBe(node.expressions.at(-1)!, inside);
    if (t.isAssignmentExpression(node)) return this.mayBe(node.right, inside);
    if (t.isAwaitExpression(node)) return this.mayBe(node.argument, inside);
    if (t.isSpreadElement(node)) return this.mayBe(node.argument, true);
    if (t.isArrayExpression(node)) return inside && node.elements.some((e) => e !== null && this.mayBe(e, true));
    if (t.isObjectExpression(node)) return inside && node.properties.some((p) => (t.isObjectMethod(p) ? this.mayBe(p, true) : t.isSpreadElement(p) ? this.mayBe(p.argument, true) : this.mayBe(p.value, true)));
    if (isCall(node)) return this.call(node, inside);
    return this.nobodyKnows();
  }

  /**
   * Whether a value is an element of the page because a `ref` function was given it, by itself or out of a ref that holds
   * nothing else (`buttons.current[i] = el`, later `buttons.current[n]`). What such an element has is the page's.
   */
  private isElement(raw: t.Node, seen: ReadonlySet<string> = new Set()): boolean {
    const node = bare(raw);
    if (t.isIdentifier(node)) {
      const name = this.names.of(node);
      if (this.names.elements.has(name)) return true;
      const given = (this.names.given.get(name) ?? []).filter((g) => g.how !== 'in');
      return !this.names.unknown.has(name) && !seen.has(name) && given.length > 0 && given.every((g) => g.how === 'it' && this.isElement(g.value, new Set([...seen, name])));
    }
    if (!(t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) || !isRefValue(node.object, this.scope)) return false;
    const name = (bare(node.object.object) as t.Identifier).name;
    const given = this.names.given.get(name) ?? [];
    return !this.names.loose && !this.names.unknown.has(name) && given.length > 0 && given.every((g) => (g.how === 'in' ? this.isElement(g.value, seen) : g.how === 'it' && isEmpty(g.value)));
  }

  /** Whether something of the component's was put into what a name holds. */
  private putInto(name: string): boolean {
    return this.first(`${name} is given`) && (this.names.given.get(name) ?? []).some((g) => g.how === 'in' && this.isGiven(g, true));
  }

  private isGiven({ value, by }: Given, inside: boolean): boolean {
    if (!this.mayBe(value, inside)) return false;
    return by === undefined || this.mayHavePut(by);
  }

  /** Whether this is asked for the first time. Asked again, the answer is no: what makes it a yes is found by the one that asked first. */
  private first(question: string): boolean {
    const key = `${this.scope.file.unit.file} ${this.scope.of.name} ${question}`;
    const isNew = !this.asked.has(key);
    this.asked.add(key);
    return isNew;
  }

  private name(name: string, inside: boolean): boolean {
    if (!this.first(`${name} ${inside}`)) return false;
    if (this.names.unknown.has(name) || (inside && this.names.loose)) return this.nobodyKnows();
    const given = this.names.given.get(name);
    if (given?.some((g) => (g.how !== 'in' || inside) && this.isGiven(g, inside || g.how !== 'it'))) return true;
    return this.isOne(name, inside, given !== undefined);
  }

  private any(nodes: readonly (t.Node | null)[]): boolean {
    return nodes.some((n) => n !== null && this.mayBe(t.isSpreadElement(n) ? n.argument : n, true));
  }

  gives(fn: t.Node, inside: boolean): boolean {
    const f = bare(fn);
    if (!t.isFunction(f) || f.generator) return this.nobodyKnows();
    return returnsOf(f).some((r) => this.mayBe(r, inside));
  }

  private call(node: t.CallExpression | t.OptionalCallExpression | t.NewExpression, inside: boolean): boolean {
    const callee = bare(node.callee);
    const args = node.arguments;
    if (t.isNewExpression(node)) return inside && this.any(args);
    if (t.isFunction(callee)) return this.gives(callee, inside);
    const method = methodOf(callee);
    if (method) return this.method(method, args, inside);
    if (!t.isIdentifier(callee)) return this.nobodyKnows();
    const own = this.names.of(callee);
    const given = this.names.given.get(own)?.filter((g) => g.how !== 'in');
    if (given?.length) return given.some((g) => g.how === 'of' || this.gives(g.value, inside));
    if (this.names.unknown.has(own)) return this.nobodyKnows();
    // a parameter of a function that is called from elsewhere (`done` of a promise)
    if (own !== callee.name) return this.any(args);
    const named = this.scope.lookup(callee.name);
    if (named.kind === 'global') return !(FUNCTION_RESULTS.has(callee.name) && !(FUNCTION_RESULTS.get(callee.name)! & KIND.object)) && this.any(args);
    if (named.kind === 'function') return this.gives(named.node, inside);
    if (named.kind === 'import') return this.isOne(callee.name, true, false) || this.any(args);
    if (named.kind === 'hook' || named.kind === 'context') return this.isOne(callee.name, true, false) || this.any(args);
    if (named.kind === 'module') return this.any(args) || this.ofModule(callee.name, inside);
    // a function a parent gave, or one kept in state
    return this.isOne(callee.name, true, false) || this.any(args);
  }

  /** What a function of the file gives by itself, besides what it is handed. */
  private ofModule(name: string, inside: boolean): boolean {
    const found = this.scope.file.declaration(name);
    if (!found?.node || !t.isFunction(bare(found.node))) return this.nobodyKnows();
    const { outside } = found.home;
    return this.elsewhere(outside, { ...namesOf(outside), unknown: new Set() }, this.asked).gives(found.node, inside);
  }

  private method(callee: MemberCallee, args: t.CallExpression['arguments'], inside: boolean): boolean {
    const { object } = callee;
    const { name } = callee.property;
    if (isPageObject(object, this.scope, this.names.values)) return false;
    if (t.isIdentifier(object) && this.names.of(object) === object.name && this.scope.lookup(object.name).kind === 'global') {
      const whole = `${object.name}.${name}`;
      if (/^(Math|JSON|Date|Intl|performance|crypto)$/.test(object.name) || whole === 'Object.keys') return false;
      const [from, fn] = args;
      if (FUNCTION_RESULTS.has(whole) && !(FUNCTION_RESULTS.get(whole)! & KIND.object)) return false;
      if (whole === 'Array.from') return inside && (fn ? this.gives(this.functionOf(fn), true) : this.any([from ?? null]));
      if (['Array.of', 'Object.values', 'Object.entries', 'Object.fromEntries'].includes(whole)) return inside && this.any(args);
      return this.any(args);
    }
    if (isFromElsewhere(object, this.scope)) return this.any([object, ...args]);
    if (FRESH.has(name)) {
      if (!inside) return false;
      const [fn] = args;
      return (name === 'map' || name === 'flatMap') && fn ? this.gives(this.functionOf(fn), true) : this.any([object, ...args]);
    }
    if (['sort', 'reverse', 'copyWithin'].includes(name)) return this.mayBe(object, inside);
    if (METHOD_RESULTS.has(name) && !(METHOD_RESULTS.get(name)! & KIND.object)) return false;
    return this.any([object, ...args]);
  }

  /** The function a name stands for, when it is one of the component's own. */
  private functionOf(node: t.Node): t.Node {
    const at = bare(node);
    const named = t.isIdentifier(at) ? this.scope.lookup(at.name) : null;
    const given = t.isIdentifier(at) ? this.names.given.get(at.name) : null;
    if (given?.length === 1 && given[0]!.how === 'it') return given[0]!.value;
    return named?.kind === 'function' ? named.node : at;
  }
}
