import * as t from '@babel/types';
import { declaringScope, NO_SCOPE, unwrap, type Scope } from '../scope.js';
import type { FormStep, NameKind } from '../types.js';
import type { CodeVisitor } from '../walk.js';
import type { CodeReport } from './report.js';
import { parts, type Shape } from './shapes.js';
import type { Table } from './table.js';
import { asLatest } from '../names.js';
import { isCall, isFunc, isMember, isUndefined, keyOf, memberKey } from './tree.js';

/**
 * What stands on one side of a comparison. `state`: an object out of a `$state` or a `ref`, which is a stand-in for the one
 * that was put there. `raw`: an object written in the code itself, by all the places it can be. `given`: one that comes
 * from outside and can be either. `plain`: a text, a number, a function, nothing, or an object made on the spot.
 */
type Value = { is: 'state' | 'given' | 'unknown' | 'plain' } | { is: 'raw'; from: t.Expression[] };

export interface Compared {
  at: t.Node;
  /** the state that is compared, by its name */
  state: string;
  /** whether the other side surely is no stand-in, so the two are never the same */
  never: boolean;
}

const PLAIN: Value = { is: 'plain' };
const UNKNOWN: Value = { is: 'unknown' };
const EQUALS = new Set(['===', '!==', '==', '!=']);
/** Methods that look for a value in a list by comparing it. */
const SEEKS = new Set(['includes', 'indexOf', 'lastIndexOf']);
/** Methods that give an entry of a list, and those that call a function with each. */
const GIVES = new Set(['find', 'findLast', 'at', 'pop', 'shift']);
const CALLS = new Set(['find', 'findLast', 'filter', 'some', 'every', 'map', 'forEach', 'findIndex', 'findLastIndex', 'flatMap']);

/**
 * Finds the comparisons that come out differently in the form. `$state(tab)` and `ref(tab)` do not keep the object they are
 * given but a stand-in for it, so `active === tab` is false where `tab` is the object itself. In the form the state holds
 * what it was given, and the same comparison is true.
 */
export class Comparisons {
  private found: Compared[] = [];
  /** what the functions of the component are given, by all the calls of each */
  private readonly given = new Map<string, Value[][]>();
  /** functions that someone else may call */
  private readonly handed = new Set<string>();
  private readonly locals = new Map<Scope, Map<string, Value>>();
  private readonly coming = new Map<t.Node, Value>();

  constructor(
    private readonly steps: readonly FormStep[],
    private readonly table: Table,
    /** the statements of the file outside the component */
    private readonly module: readonly t.Statement[],
    /** a list in the state finds an entry by either of the two (Vue does, Svelte does not) */
    private readonly findsBoth: boolean,
  ) {}

  /** `walk`: goes over the whole component. It is done twice, because a function may be written before its calls. */
  in(walk: (visitor: CodeVisitor) => void): readonly Compared[] {
    walk(this.visitor);
    this.found = [];
    walk(this.visitor);
    return this.found;
  }

  private readonly visitor: CodeVisitor = {
    step: (s) => {
      if (s.kind !== 'function' || this.handed.has(s.name)) return;
      const calls = this.given.get(s.name) ?? [];
      s.node.params.forEach((p, i) => calls.length && this.coming.set(p, either(calls.map((c) => c[i] ?? PLAIN))));
    },
    node: (n, scope) => {
      if (n.kind === 'each' && n.item) this.coming.set(n.item, this.entry(this.value(n.list, scope)));
    },
    enter: (n, place) => {
      if (t.isVariableDeclarator(n) && n.init) this.coming.set(n.id, this.value(n.init, place.scope));
      if (t.isBinaryExpression(n) && EQUALS.has(n.operator)) this.compare(n.left as t.Expression, n.right, n, place.scope);
      const callee = isCall(n) ? unwrap(n.callee) : null;
      if (isCall(n) && t.isIdentifier(callee)) this.given.set(callee.name, [...(this.given.get(callee.name) ?? []), n.arguments.map((a) => this.value(a, place.scope))]);
      if (!isCall(n) || !isMember(callee)) return;
      const method = memberKey(callee) ?? '';
      const [first] = n.arguments;
      if (!t.isExpression(first)) return;
      const fn = unwrap(first);
      if (CALLS.has(method) && isFunc(fn) && fn.params[0]) this.coming.set(fn.params[0], this.entry(this.value(callee.object, place.scope)));
      if (!SEEKS.has(method)) return;
      const list = this.value(callee.object, place.scope);
      if (list.is === 'state' && this.findsBoth) return;
      this.compare(callee.object, first, n, place.scope, this.entry(list));
    },
    name: (n, place) => {
      if (place.role === 'read' && !(isCall(place.parent) && place.key === 'callee')) this.handed.add(n.name);
      if (place.role !== 'declare') return;
      const value = this.coming.get(n);
      const scope = value && declaringScope(place.scope, n.name);
      if (!scope) return;
      if (!this.locals.has(scope)) this.locals.set(scope, new Map());
      this.locals.get(scope)!.set(n.name, value);
    },
  };

  private compare(left: t.Expression, right: t.Expression, at: t.Node, scope: Scope, first: Value = this.value(left, scope)): void {
    const second = this.value(right, scope);
    const [state, other] = first.is === 'state' ? [left, second] : second.is === 'state' ? [right, first] : [null, null];
    if (!state || !other || other.is === 'plain' || other.is === 'state') return;
    this.found.push({ at, state: stateName(state), never: other.is === 'raw' });
  }

  private value(node: t.Node, scope: Scope, depth = 0): Value {
    const n = unwrap(node);
    const latest = asLatest(n);
    if (latest) return this.own(latest, depth);
    if (depth > 12) return UNKNOWN;
    if (t.isArrayExpression(n) || t.isObjectExpression(n)) return { is: 'raw', from: [n] };
    if (t.isIdentifier(n)) {
      if (isUndefined(n)) return PLAIN;
      const where = declaringScope(scope, n.name);
      if (where && where.parent !== NO_SCOPE) return this.locals.get(where)?.get(n.name) ?? UNKNOWN;
      if (this.table.kinds.has(n.name)) return this.own(n.name, depth);
      return this.constant(n.name);
    }
    if (isMember(n)) return this.member(this.value(n.object, scope, depth + 1), memberKey(n), depth);
    if (t.isLogicalExpression(n)) return either([this.value(n.left, scope, depth + 1), this.value(n.right, scope, depth + 1)]);
    if (t.isConditionalExpression(n)) return either([this.value(n.consequent, scope, depth + 1), this.value(n.alternate, scope, depth + 1)]);
    if (isCall(n)) {
      const callee = unwrap(n.callee);
      if (isMember(callee) && GIVES.has(memberKey(callee) ?? '')) return this.entry(this.value(callee.object, scope, depth + 1));
      if (isMember(callee) && memberKey(callee) === 'filter') return this.value(callee.object, scope, depth + 1);
      return UNKNOWN;
    }
    return PLAIN;
  }

  /** A name of the component. */
  private own(name: string, depth: number): Value {
    const kind = this.table.kinds.get(name) as NameKind;
    if (!this.canBeObject(this.table.shapes.get(name))) return PLAIN;
    const step = this.steps.find((s) => 'name' in s && s.name === name);
    if (kind === 'cell') {
      const from = step?.kind === 'cell' && step.init ? unwrap(step.init) : null;
      // a cell that follows a prop holds what the parent gave
      if (t.isIdentifier(from) && this.table.kinds.get(from.name) === 'prop') return { is: 'given' };
      return this.table.cells.get(name)?.deep ? { is: 'state' } : UNKNOWN;
    }
    if (step?.kind === 'derived') return this.value(step.value, NO_SCOPE, depth + 1);
    return kind === 'prop' || kind === 'context' || kind === 'hook' ? { is: 'given' } : PLAIN;
  }

  /** A name of the file: an object only when it is written out here. */
  private constant(name: string): Value {
    for (const s of this.module) {
      const inner = t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s;
      const d = t.isVariableDeclaration(inner, { kind: 'const' }) ? inner.declarations.find((x) => t.isIdentifier(x.id, { name })) : null;
      if (d?.init) return this.value(d.init, NO_SCOPE, 1);
    }
    return UNKNOWN;
  }

  private member(of: Value, key: string | null, depth: number): Value {
    if (of.is !== 'raw') return of;
    if (key === null || /^\d+$/.test(key)) return this.entry(of);
    const found = of.from.flatMap((n) => (t.isObjectExpression(n) ? n.properties.filter((p): p is t.ObjectProperty => t.isObjectProperty(p) && keyOf(p) === key) : []));
    return found.length ? either(found.map((p) => this.value(p.value, NO_SCOPE, depth + 1))) : UNKNOWN;
  }

  private entry(of: Value): Value {
    if (of.is !== 'raw') return of;
    const inside = of.from.flatMap((n): (t.Node | null)[] => (t.isArrayExpression(n) ? n.elements : t.isObjectExpression(n) ? n.properties.map((p) => (t.isObjectProperty(p) ? p.value : null)) : [null]));
    return inside.length ? either(inside.map((e) => (e === null ? UNKNOWN : t.isSpreadElement(e) ? this.entry(this.value(e.argument, NO_SCOPE, 1)) : this.value(e, NO_SCOPE, 1)))) : UNKNOWN;
  }

  private canBeObject(shape: Shape | undefined): boolean {
    return !shape || parts(shape).some((p) => !['string', 'number', 'boolean', 'nothing', 'function', 'markup'].includes(p.is));
  }
}

/** Says which comparisons of a finished component come out differently, by what the framework is called. */
export function reportCompared(found: readonly Compared[], report: CodeReport, framework: string): void {
  for (const { at, state, never } of found) {
    if (never) report.loseAll(report.code('state-identity'), `${state} is compared here with an object of this file. ${framework} keeps a stand-in for an object it is given and not the object itself, so the two are never the same; in the form they can be. Compare something in them, as an id.`, at);
    else report.trust(report.code('state-identity'), `${state} is compared here with an object from outside, which is taken to come from the state too. ${framework} keeps a stand-in for a plain object, which is never the same as the object itself.`, at);
  }
}

function either(all: Value[]): Value {
  const some = all.filter((v) => v.is !== 'plain');
  if (!some.length) return PLAIN;
  const raw = some.filter((v): v is Extract<Value, { is: 'raw' }> => v.is === 'raw');
  if (raw.length === some.length) return { is: 'raw', from: raw.flatMap((v) => v.from) };
  return some.every((v) => v.is === some[0]!.is) ? some[0]! : UNKNOWN;
}

function stateName(node: t.Node): string {
  let n = unwrap(node);
  while (isMember(n) || isCall(n)) n = unwrap(isMember(n) ? n.object : (asLatest(n) ? n.arguments[0]! : n.callee) as t.Node);
  return t.isIdentifier(n) ? n.name : 'the state';
}
