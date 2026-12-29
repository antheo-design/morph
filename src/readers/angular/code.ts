import * as t from '@babel/types';
import { LiveCode, placeIn, type Names, type Rewriting } from '../../form/live/code.js';
import type { Meaning } from '../../form/live/meaning.js';
import type { Shapes } from '../../form/live/shapes.js';
import type { LiveSite } from '../../form/live/site.js';
import { called, id, isCall, isFunc, isMember, isUndefined, memberKey, standsAt, type Func } from '../../form/live/tree.js';
import { substitute, writesTo } from '../../form/rename.js';
import { inScope, NO_SCOPE, unwrap, type Scope } from '../../form/scope.js';
import { walkCode, type Place as Spot } from '../../form/walk.js';
import { isCalled } from './calls.js';
import { THIS } from './expressions.js';
import type { AngularNames } from './names.js';
import type { OwnFunctions } from './own-uses.js';

/**
 * Code of a class with signals. A signal is an object that is read by calling it (`count()`), written by `set` and `update`,
 * and compared as a whole: what changes inside the value it holds shows nothing. In a template a name is a member of the
 * class, and nothing else; in the class it is one after `this`.
 */
export class AngularCode extends LiveCode {
  /** the prop each output calls, by the meaning of the member that holds it */
  readonly outputs = new Map<Meaning, string>();
  /** what a query gives when it is called: the element with its `nativeElement` */
  readonly queries = new Map<Meaning, Meaning>();
  /** methods that use the class, which lose it when they are handed on without it */
  readonly methods = new Map<Meaning, string>();
  /** what `inject(DestroyRef)` gives */
  readonly lives = new Set<Meaning>();
  /** what `inject(ChangeDetectorRef)` gives */
  readonly views = new Set<Meaning>();
  private readonly self: Meaning;

  constructor(
    names: Names,
    report: LiveSite['report'],
    shapes: Shapes,
    private readonly angular: AngularNames,
    private readonly members: Map<string, Meaning>,
    readonly own: OwnFunctions,
  ) {
    super(names, report, shapes);
    this.self = { is: 'object', what: 'this class', members };
  }

  protected slotProp(slot: string): string {
    return slot;
  }

  protected override lookup(name: string, how: Rewriting): Meaning | null {
    if (name === THIS) return this.self;
    if (how.world === 'template') return how.locals?.get(name) ?? this.members.get(name) ?? null;
    return super.lookup(name, how);
  }

  protected override unknown(node: t.Identifier, how: Rewriting): void {
    if (how.world === 'template') {
      if (!ALWAYS.has(node.name)) this.report.loseAll('angular-unknown-name', `${node.name} is no member of the class and nothing the template declares, so Angular finds nothing under it.`, node);
      return;
    }
    const api = this.angular.api(node);
    if (api) this.report.loseAll('angular-api', `${api} of Angular is used here in a way this reader has no reading for.`, node);
  }

  override read(m: Meaning, at: t.Node): t.Expression | null {
    return m === this.self ? null : super.read(m, at);
  }

  protected override refusal(m: Meaning, name: string): [string, string] | null {
    if (m === this.self) return ['angular-this', 'The class itself is handed on here, with everything in it.'];
    if (m.is === 'ref') return ['angular-signal-value', `${name} is handed on as the signal it is, and the form has only the value in it.`];
    if (this.outputs.has(m)) return ['angular-output-value', `The output ${name} is used here as a value, and the form has only the call that tells the parent.`];
    if (this.queries.has(m)) return ['angular-query-value', `The query ${name} is handed on itself, and the form has only the element it finds.`];
    if (m.is === 'api') return ['angular-api', `${m.name} of Angular is used here in a way this reader has no reading for.`];
    return super.refusal(m, name);
  }

  override meaning(node: t.Node, how: Rewriting, scope: Scope = NO_SCOPE): Meaning | null {
    const n = unwrap(node);
    if (isCall(n)) {
      if (n.arguments.length || !t.isExpression(n.callee)) return null;
      const callee = unwrap(n.callee);
      // `open.asReadonly()`: the same signal, without the ways to write it
      const read = isMember(callee) && memberKey(callee) === 'asReadonly' ? this.meaning(callee.object, how, scope) : null;
      if (read?.is === 'ref') return { ...read, cell: { ...read.cell, write: { by: 'nobody', why: 'it is handed on read only' } } };
      const m = this.meaning(n.callee, how, scope);
      if (m?.is === 'ref') return placeIn(m);
      if (m?.is === 'getter') return { is: 'value', value: m.value };
      return (m && this.queries.get(m)) ?? null;
    }
    // a signal has no value of its own under a name: only a call reads it
    if (isMember(n) && this.meaning(n.object, how, scope)?.is === 'ref') return null;
    return super.meaning(node, how, scope);
  }

  override tookChain(node: t.Node): void {
    const n = unwrap(node);
    if (!isCall(n)) return super.tookChain(node);
    this.report.took(node, n);
    this.tookChain(n.callee);
  }

  protected override special(node: t.Node, place: Spot, _unused: boolean, how: Rewriting): t.Node | null {
    const { scope } = place;
    this.keepMissing(node, how, scope);
    if (t.isBinaryExpression(node) && /^[!=]==$/.test(node.operator)) this.comparesMissing(node, how, scope);
    if (t.isLogicalExpression(node)) {
      const test = this.withoutProviderTest(node);
      if (test !== node) return this.inside(test, scope, how, false);
    }
    if (isCall(node)) {
      const made = this.angularCall(node, scope, how);
      if (made) return made;
      const m = this.meaning(node, how, scope);
      if (m?.is === 'object') return this.asked(node, m, place);
      const value = m && (m.is === 'place' || m.is === 'value') ? this.read(m, node) : null;
      if (value) this.tookChain(node);
      return value;
    }
    if (isMember(node)) {
      const m = this.meaning(node, how, scope);
      const calledHere = isCall(place.parent) && place.key === 'callee';
      const method = m && this.methods.get(m);
      if (method && !calledHere) {
        this.report.loseAll('angular-method-value', `${method} is handed on without its class, so \`this\` in it is something else when it is called; make it a field with an arrow function.`, node);
        return null;
      }
      if (m && !calledHere && (m.is === 'ref' || m.is === 'api')) {
        const refused = this.refusal(m, memberKey(node) ?? 'This');
        if (refused) this.report.loseAll(...refused, node);
        return id('undefined', node);
      }
    }
    return null;
  }

  /**
   * `!hasProvider(Tabs, tabs) && !tabs()`: Morph's own question in front of a test of a context, asked so that nothing a
   * provider gives is read too early. The form reads a context when React does, so there only the test is left.
   */
  private withoutProviderTest(node: t.Expression): t.Expression {
    const isQuestion = (e: t.Expression): boolean => {
      const x = unwrap(e);
      return !!this.own.given(t.isUnaryExpression(x, { operator: '!' }) ? x.argument : x, 'hasProvider');
    };
    const x = unwrap(node);
    if (!t.isLogicalExpression(x)) return node;
    for (const [side, other] of [[x.left, x.right], [x.right, x.left]] as const) {
      if (!isQuestion(side)) continue;
      t.traverseFast(side, (n) => this.report.took(n));
      this.report.took(node, x);
      return this.withoutProviderTest(other);
    }
    const [left, right] = [this.withoutProviderTest(x.left), this.withoutProviderTest(x.right)];
    return left === x.left && right === x.right ? node : standsAt(t.logicalExpression(x.operator, left, right), x);
  }

  /** \`if (this.panel())\`: whether the element is there. The object around an element is nothing of the form otherwise. */
  private asked(node: t.Node, m: Extract<Meaning, { is: 'object' }>, { parent, key }: Spot): t.Expression | null {
    if (isMember(parent) && key === 'object') return null;
    const element = m.members.get('nativeElement');
    const test = t.isUnaryExpression(parent, { operator: '!' }) || ((t.isIfStatement(parent) || t.isConditionalExpression(parent)) && key === 'test') || (t.isLogicalExpression(parent, { operator: '&&' }) && key === 'left');
    const value = element && test ? this.read(element, node) : null;
    if (value) this.tookChain(node);
    else this.report.loseAll('angular-element-ref', 'The object Angular keeps an element in is handed on here; the form has the element itself.', node);
    return value ?? id('undefined', node);
  }

  /** `el()?.nativeElement.focus()`: without an element the rest of the chain is skipped, also where it is written with a plain dot. */
  private keepMissing(node: t.Node, how: Rewriting, scope: Scope): void {
    if (!t.isOptionalMemberExpression(node) && !t.isOptionalCallExpression(node)) return;
    if (node.optional) return;
    const inner = t.isOptionalMemberExpression(node) ? node.object : node.callee;
    if (!t.isOptionalMemberExpression(inner) || !inner.optional) return;
    const m = this.meaning(inner, how, scope);
    if (m?.is === 'place' && m.cell.kind === 'element' && !m.path.length) node.optional = true;
  }

  /** A query without an element gives undefined, and an element ref of the form null. */
  private comparesMissing(node: t.BinaryExpression, how: Rewriting, scope: Scope): void {
    for (const [side, other] of [[node.left, node.right], [node.right, node.left]] as const) {
      const m = isUndefined(side) || t.isNullLiteral(side) ? this.meaning(other, how, scope) : null;
      if (m?.is === 'place' && m.cell.kind === 'element' && !m.path.length) this.report.lose('angular-element-missing', 'An element that is not there is undefined here, and null in a ref of the form, so this comparison would mean something else.', node);
    }
  }

  private angularCall(node: t.CallExpression | t.OptionalCallExpression, scope: Scope, how: Rewriting): t.Expression | null {
    const callee = unwrap(node.callee as t.Expression);
    const args = (): t.CallExpression['arguments'] => node.arguments.map((a) => this.inside(a, scope, how, false));
    const [first] = node.arguments;
    if (isMember(callee)) {
      const on = this.meaning(callee.object, how, scope);
      const method = memberKey(callee);
      if (on?.is === 'ref' && method === 'set' && t.isExpression(first) && node.arguments.length === 1) {
        this.tookChain(callee);
        // `set` and `update` give nothing back, and neither does a setter of React
        return this.write(placeIn(on), () => this.inside(first, scope, how, false), node, scope, how, true);
      }
      if (on?.is === 'ref' && method === 'update' && t.isExpression(first) && node.arguments.length === 1) {
        this.tookChain(callee);
        const fn = this.inside(first, scope, how, false);
        return this.write(placeIn(on), (now) => this.updated(fn, now), node, scope, how, true);
      }
      const prop = on && this.outputs.get(on);
      if (prop && method === 'emit') {
        this.tookChain(callee);
        this.report.took(node);
        return standsAt(t.optionalCallExpression(id(prop, callee), args(), true), node);
      }
      return null;
    }
    if (!t.isIdentifier(callee) || inScope(scope, callee.name)) return null;
    if (how.world === 'template') {
      // `$any(value)` is the value, said to be of any type
      if (callee.name !== '$any' || !t.isExpression(first) || this.lookup('$any', how)) return null;
      this.report.took(node, callee);
      return this.inside(first, scope, how, false);
    }
    if (this.angular.api(callee) !== 'untracked' || !t.isExpression(first)) return null;
    this.report.took(node, callee);
    return this.value(first, scope, how);
  }

  /** What `untracked(fn)` gives: the result of the function, or the value of the signal. */
  private value(given: t.Expression, scope: Scope, how: Rewriting): t.Expression {
    const fn = unwrap(given);
    if (isFunc(fn) && !fn.params.length) {
      tookFunction(fn, given, this.report);
      return this.inside(called(fn), scope, how, false);
    }
    return this.inside(standsAt(t.callExpression(given, []), given), scope, how, false);
  }

  /** `(n) => n + 1` given the latest value: `$latest(count) + 1`. A longer one stays a function that is called with it. */
  private updated(given: t.Expression, now: t.Expression): t.Expression {
    const fn = unwrap(given);
    const [param] = isFunc(fn) ? fn.params : [];
    if (isFunc(fn) && !fn.async && !fn.generator && t.isExpression(fn.body)) {
      if (!fn.params.length) return this.report.took(given, fn), fn.body;
      if (fn.params.length === 1 && t.isIdentifier(param) && readsNow(fn.body, param.name) && !writesTo(fn.body, param.name)) {
        this.report.took(given, fn, param);
        const { name } = param;
        // the reads of the name are gone with it
        walkCode(fn.body, { name: (n, at) => void (n.name === name && !inScope(at.scope, name) && this.report.took(n)) });
        return substitute(fn.body, name, now);
      }
    }
    return t.callExpression(given, [now]);
  }
}

/** Names a template finds without a class: none of the page, only these. */
const ALWAYS = new Set(['undefined', '$event']);

/** Whether a name is read only while the expression is worked out, and not by a function that lives on after it. */
function readsNow(body: t.Expression, name: string): boolean {
  let later = false;
  walkCode(body, {
    enter(n, place) {
      if (t.isFunction(n) && !isCalled(n, place.parent)) walkCode(n, { name: (x, inner) => void (x.name === name && !inScope(inner.scope, name) && (later = true)) });
    },
  });
  return !later;
}

/** Marks a function as read that only holds a value or some steps: what is in it is read on its own. */
export function tookFunction(fn: Func, around: t.Node, report: LiveSite['report']): void {
  const [only] = t.isBlockStatement(fn.body) && fn.body.body.length === 1 ? fn.body.body : [];
  report.took(around, fn, t.isBlockStatement(fn.body) ? fn.body : null, t.isReturnStatement(only) ? only : null);
}

/** The place of an element ref, as the ref itself. */
export function elementOf(m: Meaning | null): string | null {
  return m?.is === 'place' && m.cell.kind === 'element' && !m.path.length ? m.cell.name : null;
}
