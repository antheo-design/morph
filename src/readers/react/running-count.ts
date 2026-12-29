import * as t from '@babel/types';
import { copy, renameInner, substitute } from '../../form/rename.js';
import { sameCode } from '../../form/same.js';
import { childrenOf, inScope, namesOf, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { leaves } from './body-view.js';
import { negated } from '../../form/conditions.js';
import { RUNS_NOW } from './gather.js';
import type { Reading } from './reading.js';
import { steadiness } from './steady.js';
import { isMarkup } from './view.js';

/**
 * A number that counts up while rows are made, so that rows of several lists, or only some rows, are numbered in one go:
 *
 *     let n = 0;
 *     return <p>{words.map((w) => isSpace(w) ? w : <b data-i={n++}>{w}</b>)}</p>;
 *
 * It is right only as long as every row is made again, in order, each time. Said as what it means, how many were counted
 * before this one, a row can be worked out alone:
 *
 *     data-i={words.slice(0, i).filter((w) => !isSpace(w)).length}
 *
 * That is worked out here from the order in which React's code runs: what stands before the place, the rows before this one,
 * and under which conditions they count. It needs a variable that only one `return` or constant uses, and only in code that
 * runs there and then, in callbacks of `map`. Any other variable is left as it is, for gather.ts or the report.
 *
 * A count that only helps to build a plain value moves into that constant instead, where it can stay a variable. Not when a
 * function in that value goes on counting later: such a function is another one in each render, and the count starts again.
 */
export function withoutCounts(statements: readonly t.Statement[], r: Reading): t.Statement[] {
  let out = [...statements];
  for (const s of statements) {
    if (!t.isVariableDeclaration(s, { kind: 'let' })) continue;
    for (const d of s.declarations) {
      if (!t.isIdentifier(d.id) || !d.init) continue;
      const { name } = d.id;
      const users = out.filter((x) => x !== s && mentions(x, name));
      const [user] = users;
      if (!user || users.length > 1 || !writes(user, name) || s.declarations.some((x) => x !== d && mentions(x, name))) continue;
      const rest = s.declarations.filter((x) => x !== d);
      const others = rest.length ? [{ ...s, declarations: rest }] : [];
      const made = t.isVariableDeclaration(user) && user.declarations.length === 1 ? user.declarations[0]! : null;
      if (made?.init && !isMarkup(made.init, r)) {
        if (writesLater(made.init, name)) continue;
        const own = t.variableDeclaration('let', [d]);
        own.loc = s.loc;
        made.init = t.callExpression(t.arrowFunctionExpression([], t.blockStatement([own, t.returnStatement(made.init)])), []);
        out = out.flatMap((x) => (x === s ? others : [x]));
        continue;
      }
      const target = made?.init ?? (t.isReturnStatement(user) ? user.argument : null);
      if (!target) continue;
      const count = new RunningCount(name, r);
      if (!count.canFollow(target)) continue;
      if (count.unsure) r.trust('react-count-again', `${name} counts rows as they are made. Read as how many were counted before each row, which asks for this once more for every row; if that gave another answer each time, the numbers would be other ones.`, count.unsure);
      const start = numberIn(d.init);
      const kinds = r.kinds.kinds(d.init);
      // `n++` makes a number of what it finds, and `+` does not
      if (start === null && !(kinds?.size === 1 && kinds.has('number'))) continue;
      if (start !== null) r.file.account.leftOut(s.declarations.length > 1 ? d : s);
      const first: Sum = start !== null ? { by: start, terms: [] } : { by: 0, terms: [t.identifier(name)] };
      const filled = count.fill(target, first);
      if (made) made.init = filled;
      else (user as t.ReturnStatement).argument = filled;
      // a start that is worked out stays, now as a constant
      const kept: t.Statement[] = start === null ? [{ ...s, kind: 'const', declarations: [d] }] : [];
      out = out.flatMap((x) => (x === s ? [...others, ...kept] : [x]));
    }
  }
  return out;
}

/** A number known now and what is added to it, each worked out where it is used. */
interface Sum {
  by: number;
  terms: t.Expression[];
}

const NOTHING: Sum = { by: 0, terms: [] };
const plus = (a: Sum, b: Sum): Sum => ({ by: a.by + b.by, terms: [...a.terms, ...b.terms] });
const isNothing = (s: Sum): boolean => s.by === 0 && s.terms.length === 0;
const same = (a: Sum, b: Sum): boolean => a.by === b.by && a.terms.length === b.terms.length && a.terms.every((x, i) => sameCode(x, b.terms[i]!));

function expressionOf(sum: Sum): t.Expression {
  const terms = sum.terms.map((x) => copy(x));
  const first = terms.shift();
  if (!first) return numberOf(sum.by);
  const all = terms.reduce((a, b) => t.binaryExpression('+', a, b), first);
  return sum.by === 0 ? all : t.binaryExpression(sum.by < 0 ? '-' : '+', all, t.numericLiteral(Math.abs(sum.by)));
}

const numberOf = (n: number): t.Expression => (n < 0 ? t.unaryExpression('-', t.numericLiteral(-n)) : t.numericLiteral(n));

function numberIn(e: t.Expression): number | null {
  const value = unwrap(e);
  if (t.isNumericLiteral(value)) return value.value;
  return t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument) ? -value.argument.value : null;
}

/** Thrown while counting, before anything is changed, where the count cannot be followed. */
class CannotFollow extends Error {}

/** `list.map((row, i) => …)` with the counter in the callback. */
interface Rows {
  list: t.Expression;
  fn: t.ArrowFunctionExpression | t.FunctionExpression;
}

class RunningCount {
  /** counted once, on the code as it was written, and read again while it is changed */
  private readonly counted = new Map<t.Node, Sum>();
  /** what the names of a callback are called in the code that counts its rows */
  private readonly names = new Map<t.Node, Map<string, string>>();
  /** a list or condition it asks for again, and nothing says that it gives the same answer */
  unsure: t.Node | null = null;

  constructor(
    private readonly name: string,
    private readonly r: Reading,
  ) {}

  /** Whether every place is one that can be counted. Counting reaches all of them, and changes nothing. */
  canFollow(target: t.Expression): boolean {
    try {
      this.count(target);
      return true;
    } catch (error) {
      if (error instanceof CannotFollow) return false;
      throw error;
    }
  }

  /** Code that is worked out again for the count has to give the answer it gave the row. */
  private again(node: t.Node): void {
    if (mentions(node, this.name)) throw new CannotFollow();
    const steady = steadiness(node, this.r);
    if (steady === 'no') throw new CannotFollow();
    if (steady === 'unknown') this.unsure ??= node;
  }

  /** How much is counted while this code runs once. */
  private count(node: t.Node): Sum {
    const known = this.counted.get(node);
    if (known) return known;
    const sum = mentions(node, this.name) ? this.work(node) : NOTHING;
    this.counted.set(node, sum);
    return sum;
  }

  private work(node: t.Node): Sum {
    const step = this.stepOf(node);
    if (step) return { by: step.by, terms: [] };
    if (t.isConditionalExpression(node)) return plus(this.count(node.test), this.either(node.test, this.count(node.consequent), this.count(node.alternate)));
    if (t.isLogicalExpression(node)) {
      const left = this.count(node.left);
      const right = this.count(node.right);
      if (isNothing(right)) return left;
      if (node.operator === '??') return plus(left, this.either(t.binaryExpression('==', node.left, t.nullLiteral()), right, NOTHING));
      return plus(left, node.operator === '&&' ? this.either(node.left, right, NOTHING) : this.either(node.left, NOTHING, right));
    }
    const rows = this.rowsOf(node);
    if (rows) return plus(this.count(rows.list), this.inRows(rows, null));
    if (t.isFunction(node) || t.isAssignmentExpression(node) || t.isUpdateExpression(node) || t.isOptionalCallExpression(node) || t.isOptionalMemberExpression(node) || t.isAwaitExpression(node) || t.isClass(node)) throw new CannotFollow();
    return childrenOf(node).reduce((sum, child) => plus(sum, this.count(child)), NOTHING);
  }

  private countAll(statements: readonly t.Statement[]): Sum {
    const [s, ...rest] = statements;
    if (!s) return NOTHING;
    if (t.isReturnStatement(s)) return s.argument ? this.count(s.argument) : NOTHING;
    if (t.isIfStatement(s)) {
      const { before, then, other } = this.waysOf(s);
      const after = leaves([s]) ? NOTHING : this.countAll(rest);
      return plus(before, this.either(s.test, leaves([s.consequent]) ? then : plus(then, after), s.alternate && leaves([s.alternate]) ? other : plus(other, after)));
    }
    if (t.isVariableDeclaration(s) || t.isExpressionStatement(s)) return plus(childrenOf(s).reduce((sum, child) => plus(sum, this.count(child)), NOTHING), this.countAll(rest));
    // anything else may be there as long as it has nothing to do with the count, and does not end the row early
    if (mentions(s, this.name) || leavesSomewhere(s)) throw new CannotFollow();
    return this.countAll(rest);
  }

  private waysOf(s: t.IfStatement): { before: Sum; then: Sum; other: Sum } {
    return { before: this.count(s.test), then: this.countAll(blockOf(s.consequent)), other: s.alternate ? this.countAll(blockOf(s.alternate)) : NOTHING };
  }

  /** One of two counts, by a condition. The condition is worked out again for it, so it must not look at the counter. */
  private either(test: t.Expression, then: Sum, other: Sum): Sum {
    if (same(then, other)) return then;
    this.again(test);
    return { by: 0, terms: [t.conditionalExpression(copy(test), expressionOf(then), expressionOf(other))] };
  }

  /** What the rows of a list count: all of them, or those before the one with this index. */
  private inRows({ list, fn }: Rows, index: t.Expression | null): Sum {
    if (mentions(list, this.name)) throw new CannotFollow();
    const each = this.inRow(fn);
    if (isNothing(each)) return NOTHING;
    if (!index || each.terms.length) this.again(list);
    if (each.terms.length === 0) {
      const rows = index ?? t.memberExpression(copy(list), t.identifier('length'));
      return { by: 0, terms: [each.by === 1 ? rows : t.binaryExpression('*', rows, numberOf(each.by))] };
    }
    const rows = index ? t.callExpression(t.memberExpression(copy(list), t.identifier('slice')), [t.numericLiteral(0), index]) : copy(list);
    const callback = (extra: t.Identifier[], body: t.Expression): t.ArrowFunctionExpression => {
      const made = t.arrowFunctionExpression([...extra, ...copy(fn.params)] as t.ArrowFunctionExpression['params'], body);
      // these rows stand beside the ones of the view, so their names are their own
      for (const n of fn.params.flatMap((p) => namesOf(p))) renameInner(made, n, this.nameIn(fn, n));
      const last = made.params[made.params.length - 1];
      if (made.params.length === extra.length + 2 && t.isIdentifier(last) && !mentions(body, last.name)) made.params.pop();
      return made;
    };
    const only = each.by === 0 && each.terms.length === 1 ? each.terms[0]! : null;
    const test = t.isConditionalExpression(only) && t.isNumericLiteral(only.consequent) && t.isNumericLiteral(only.alternate) ? only : null;
    if (test && [0, 1].includes((test.consequent as t.NumericLiteral).value) && [0, 1].includes((test.alternate as t.NumericLiteral).value)) {
      const counts = (test.consequent as t.NumericLiteral).value === 1 ? test.test : negated(test.test);
      return { by: 0, terms: [t.memberExpression(t.callExpression(t.memberExpression(rows, t.identifier('filter')), [callback([], counts)]), t.identifier('length'))] };
    }
    const sum = this.nameIn(fn, 'sum');
    const body = t.binaryExpression('+', t.identifier(sum), expressionOf(each));
    return { by: 0, terms: [t.callExpression(t.memberExpression(rows, t.identifier('reduce')), [callback([t.identifier(sum)], body), t.numericLiteral(0)])] };
  }

  private nameIn(fn: t.Node, name: string): string {
    const names = this.names.get(fn) ?? new Map<string, string>();
    this.names.set(fn, names);
    const own = names.get(name) ?? this.r.fresh(name);
    names.set(name, own);
    return own;
  }

  /** What one row counts, said with nothing but the row, its index and what is known outside it. */
  private inRow(fn: Rows['fn']): Sum {
    const statements = t.isBlockStatement(fn.body) ? fn.body.body : [t.returnStatement(fn.body)];
    const sum = this.countAll(statements);
    const locals = statements.flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations : [])).reverse();
    const terms = sum.terms.map((term) => {
      let out = term;
      for (const d of locals) {
        const names = namesOf(d.id).filter((n) => mentions(out, n));
        if (!names.length) continue;
        if (!t.isIdentifier(d.id) || !d.init) throw new CannotFollow();
        this.again(d.init);
        const holder = t.expressionStatement(out);
        substitute(holder, d.id.name, copy(d.init));
        out = holder.expression;
      }
      if (statements.some((s) => t.isFunctionDeclaration(s) && s.id && mentions(out, s.id.name)) || declaredBelow(statements).some((n) => mentions(out, n))) throw new CannotFollow();
      return out;
    });
    return { by: sum.by, terms };
  }

  private rowsOf(node: t.Node): Rows | null {
    if (!t.isCallExpression(node) || node.arguments.length !== 1 || !t.isMemberExpression(node.callee) || node.callee.computed || !t.isIdentifier(node.callee.property, { name: 'map' })) return null;
    const fn = unwrap(node.arguments[0]!);
    if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) return null;
    if (fn.async || fn.generator || fn.params.length > 2 || fn.params.some((p) => t.isRestElement(p)) || (fn.params[1] && !t.isIdentifier(fn.params[1]))) throw new CannotFollow();
    return { list: node.callee.object as t.Expression, fn };
  }

  /** `n++`, `++n` and `n += 2`: how much it counts, and whether its value is the one after. */
  private stepOf(node: t.Node): { by: number; after: boolean } | null {
    if (t.isUpdateExpression(node) && t.isIdentifier(node.argument, { name: this.name })) return { by: node.operator === '++' ? 1 : -1, after: node.prefix };
    if (t.isAssignmentExpression(node, { operator: '+=' }) && t.isIdentifier(node.left, { name: this.name })) {
      const by = numberIn(node.right);
      return by === null ? null : { by, after: true };
    }
    return null;
  }

  /** Puts the count in every place, given what was counted before this code. */
  fill<N extends t.Node>(node: N, before: Sum): N {
    if (!mentions(node, this.name)) return node;
    const step = this.stepOf(node);
    if (step || t.isIdentifier(node, { name: this.name })) {
      this.r.file.account.leftOut(node);
      return expressionOf(step?.after ? { ...before, by: before.by + step.by } : before) as t.Node as N;
    }
    const rows = this.rowsOf(node);
    if (rows) {
      this.fillRow(rows, before);
      return node;
    }
    let now = before;
    const names = 'computed' in node && node.computed ? [] : ['key', 'property', 'label'];
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      // `x.n` and `{ n: 1 }` only have a word that looks like the counter
      if (names.includes(key)) continue;
      const holder = node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>;
      const value = holder[key];
      const next = (child: t.Node): t.Node => {
        const counted = this.count(child);
        const made = this.fill(child, now);
        // one side of a condition starts where the other does
        if (!(t.isConditionalExpression(node) && key !== 'test')) now = plus(now, counted);
        return made;
      };
      if (Array.isArray(value)) holder[key] = value.map((child) => child && next(child));
      else if (value) holder[key] = next(value);
    }
    if (t.isObjectProperty(node) && node.shorthand && !t.isIdentifier(node.value, { name: this.name })) node.shorthand = false;
    return node;
  }

  private fillRow(rows: Rows, before: Sum): void {
    const { fn } = rows;
    if (!isNothing(this.inRow(fn)) && !fn.params[1]) {
      if (!fn.params[0]) fn.params.push(t.identifier(this.r.fresh('row')));
      fn.params.push(t.identifier(this.r.fresh('i')));
    }
    const index = fn.params[1];
    const start = index ? plus(before, this.inRows(rows, t.identifier((index as t.Identifier).name))) : before;
    if (t.isBlockStatement(fn.body)) fn.body.body = this.fillAll(fn.body.body, start);
    else fn.body = this.fill(fn.body, start);
  }

  private fillAll(statements: readonly t.Statement[], before: Sum): t.Statement[] {
    const out: t.Statement[] = [];
    let now = before;
    for (const s of statements) {
      if (t.isIfStatement(s)) {
        const { before: inTest, then, other } = this.waysOf(s);
        const test = this.either(s.test, then, other);
        s.test = this.fill(s.test, now);
        now = plus(now, inTest);
        s.consequent = this.fillPart(s.consequent, now);
        if (s.alternate) s.alternate = this.fillPart(s.alternate, now);
        now = plus(now, leaves([s.consequent]) ? other : s.alternate && leaves([s.alternate]) ? then : test);
        out.push(s);
        continue;
      }
      const counted = childrenOf(s).reduce((sum, child) => plus(sum, this.count(child)), NOTHING);
      if (t.isExpressionStatement(s) && this.stepOf(s.expression)) this.r.file.account.leftOut(s);
      else out.push(this.fill(s, now));
      now = plus(now, counted);
    }
    return out;
  }

  private fillPart(s: t.Statement, before: Sum): t.Statement {
    const made = this.fillAll(blockOf(s), before);
    if (t.isBlockStatement(s)) return { ...s, body: made };
    return made.length === 1 ? made[0]! : t.blockStatement(made);
  }
}

const blockOf = (s: t.Statement): t.Statement[] => (t.isBlockStatement(s) ? s.body : [s]);

/** Names declared in the blocks of an `if`, which a condition outside it cannot see. */
function declaredBelow(statements: readonly t.Statement[]): string[] {
  return statements.flatMap((s) => (t.isIfStatement(s) ? [s.consequent, s.alternate].flatMap((x) => (x ? blockOf(x) : [])) : [])).flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations.flatMap((d) => namesOf(d.id)) : declaredBelow([s])));
}

function leavesSomewhere(s: t.Statement): boolean {
  let found = false;
  walkCode(s, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n) || t.isBreakStatement(n) || t.isContinueStatement(n) || t.isThrowStatement(n)) found = true;
      return undefined;
    },
  });
  return found;
}

function mentions(node: t.Node, name: string): boolean {
  let found = false;
  walkCode(node, { name: (n, place) => void (n.name === name && place.role !== 'declare' && !inScope(place.scope, name) && (found = true)) });
  return found;
}

/** Whether a function that does not run there and then writes the name. */
function writesLater(node: t.Node, name: string): boolean {
  let found = false;
  walkCode(node, {
    enter(n, place) {
      if (!t.isFunction(n)) return undefined;
      const call = place.key === 'arguments' && t.isCallExpression(place.parent) ? unwrap(place.parent.callee as t.Expression) : null;
      if (t.isMemberExpression(call) && t.isIdentifier(call.property) && !call.computed && RUNS_NOW.has(call.property.name)) return undefined;
      if (writes(n, name)) found = true;
      return false;
    },
  });
  return found;
}

function writes(node: t.Node, name: string): boolean {
  let found = false;
  walkCode(node, { name: (n, place) => void (n.name === name && place.role === 'write' && !inScope(place.scope, name) && (found = true)) });
  return found;
}
