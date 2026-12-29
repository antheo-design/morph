import * as t from '@babel/types';
import { markupValue } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { inScope, namesOf, unwrap } from '../../form/scope.js';
import type { FormNode, FormStep } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { asExpression, bodyView, canReadBody, isDiscard, leaves, reached } from './body-view.js';
import { neutral } from './code.js';
import { negated } from '../../form/conditions.js';
import { changesOf, declaredHere, gather, hasReturn } from './gather.js';
import { hookOf } from './hook-names.js';
import { readHook, setterAhead, type HookUse } from './hooks.js';
import type { AnyFunction, Reading } from './reading.js';
import { readOnce, steadiness } from './steady.js';
import { withoutCounts } from './running-count.js';
import { givesMarkup, isMarkup, oneNode, testOf, typesOfPattern, viewOf, when } from './view.js';

/**
 * The body of a component or hook as steps and what it returns. React runs all of it on every render, so what each
 * statement is, is decided by what it gives:
 *
 * - `const x = …` is `derived`: a value that follows from the ones before it and is worked out again whenever they change.
 *   `useMemo` is the same with `memo` and the list it is told to follow, around markup too: an effect that waits
 *   for the element runs again when it is another one.
 * - `const { a, b } = …` and `const [a, b] = …` are `taken`, unless a hook gives the value; then the pattern belongs to `hook`.
 * - A function is `function`. `useCallback` is the same with its list in `deps`.
 * - `const x = <b/>`, or a function that returns markup, is read where the view shows it. It is also a step only when code
 *   needs it as a value, or when nothing reads it at all: then the step is the one place where it is. Markup that would
 *   come out otherwise there (it reads a ref that is set in between, or takes a random number) stays a `derived` step, and
 *   the view shows its name (steady.ts).
 * - `let x` with statements that set it, or a list filled by a loop, is one `derived` with those statements inside
 *   (gather.ts).
 * - A `let` that counts rows as they are made is gone: each place says how many were counted before it (running-count.ts).
 * - A statement that gives nothing but does something (`ref.current = x`, `if (a !== b) setB(a)`, `throw`) is an `effect` with
 *   `when: 'render'` and `deps: 'every'`. That is what React does with it. `run` never comes from React: nothing in a
 *   component's body runs once.
 * - An early `return` is a branch. `if (a) return X; … return Y` is one `when`, in the order written. Steps after it carry the
 *   condition under which React gets there as `given`, since the code may rely on it (`user.name` after `if (!user) return null`).
 * - What stands below the last `return` never runs and is left out, except a function: that is there from the start.
 */
export interface Body {
  /** what each `return` gives and when, the last one always */
  returns: { test: t.Expression | null; value: t.Expression | null; at: t.Node }[];
  /** the returns as nodes */
  view(): FormNode;
}

export function readBody(fn: AnyFunction, r: Reading, uses: HookUse): Body {
  if (t.isExpression(fn.body)) {
    const value = lifted(fn.body, r, uses);
    return { returns: [{ test: null, value, at: fn.body }], view: () => oneNode(viewOf(value, r), fn.body, r) };
  }
  r.took(fn.body, ...fn.body.directives, ...fn.body.directives.map((d) => d.value));
  const branches: { test: t.Expression | null; nodes: () => FormNode[]; value: t.Expression | null; at: t.Node }[] = [];
  let given: t.Expression | null = null;
  const reach = (test: t.Expression): void => void (given = given ? t.logicalExpression('&&', given, test) : test);
  nameFunctions(fn.body.body, r);
  const statements = gather(withoutCounts(reached(fn.body.body, r), r), (name) => r.fresh(name));
  declareAhead(statements, r);
  reportVariables(statements, r);
  for (const [i, s] of statements.entries()) {
    const rest = statements.slice(i + 1);
    if (t.isReturnStatement(s)) {
      r.took(s);
      const value = s.argument ? lifted(s.argument, r, uses, given) : null;
      branches.push({ test: null, value, nodes: () => (value ? viewOf(value, r) : []), at: s });
      break;
    }
    if (hasReturn(s)) {
      const early = earlyReturn(s, rest, r, uses, given);
      if (!early) {
        r.unread('react-return-inside', `A return stands inside ${wordFor(s)}, where which part of the component is shown cannot be followed. Return from an if or a switch at the top of the component.`, s);
        continue;
      }
      branches.push(...early.branches);
      if (early.ends) break;
      reach(early.passed);
      continue;
    }
    readStatement(s, rest, r, uses, given);
  }
  const node = (): FormNode => {
    const all = branches.map((b) => ({ test: b.test && copy(b.test), children: b.nodes() }));
    if (!all.length) return { kind: 'group', children: [], at: r.at(fn.body) };
    if (all.length === 1 && !all[0]!.test) return oneNode(all[0]!.children, branches[0]!.at, r);
    return when(all, fn.body, r);
  };
  return { returns: branches.map(({ test, value, at }) => ({ test, value, at })), view: node };
}

/** The functions a body declares, so that a call of one can be looked into (steady.ts). */
function nameFunctions(statements: readonly t.Statement[], r: Reading): void {
  for (const s of statements) {
    if (t.isFunctionDeclaration(s) && s.id) r.functions.set(s.id.name, s);
    if (t.isVariableDeclaration(s)) for (const d of s.declarations) if (t.isIdentifier(d.id) && isPlainFunction(d.init)) r.functions.set(d.id.name, unwrap(d.init!) as AnyFunction);
  }
}

/** Functions and setters may be used above where they are written, so their names and those of helpers are known first. */
function declareAhead(statements: readonly t.Statement[], r: Reading): void {
  for (const s of statements) {
    if (t.isFunctionDeclaration(s) && s.id) r.names.set(s.id.name, 'function');
    if (t.isVariableDeclaration(s)) {
      for (const d of s.declarations) {
        if (t.isIdentifier(d.id) && isPlainFunction(d.init)) r.names.set(d.id.name, 'function');
        setterAhead(d, r);
      }
    }
  }
  // a helper may call one further down, so look until nothing new is found
  for (let found = true; found; ) {
    found = false;
    for (const s of statements) {
      const all: [string, AnyFunction][] = t.isFunctionDeclaration(s) && s.id ? [[s.id.name, s]] : [];
      if (t.isVariableDeclaration(s)) for (const d of s.declarations) if (t.isIdentifier(d.id) && isPlainFunction(d.init)) all.push([d.id.name, unwrap(d.init!) as AnyFunction]);
      for (const [name, f] of all) {
        if (r.helpers.has(name) || !givesMarkup(f, r)) continue;
        r.helpers.set(name, f);
        found = true;
      }
    }
  }
}

const isPlainFunction = (init: t.Node | null | undefined): boolean => {
  const f = init && unwrap(init);
  return t.isArrowFunctionExpression(f) || t.isFunctionExpression(f);
};

interface Early {
  branches: { test: t.Expression | null; nodes: () => FormNode[]; value: t.Expression | null; at: t.Node }[];
  /** every way through it returned, so nothing after it is reached */
  ends: boolean;
  /** when the code after it is reached */
  passed: t.Expression;
}

/** An `if` or `switch` that returns. Null when it does more than choose: what it returns could then not be read alone. */
function earlyReturn(s: t.Statement, rest: t.Statement[], r: Reading, uses: HookUse, given: t.Expression | null): Early | null {
  if (t.isIfStatement(s)) {
    const then = leaves([s.consequent]);
    const other = s.alternate ? leaves([s.alternate]) : false;
    if (!then && !other) return null;
    const own = bodyOf(then ? s.consequent : s.alternate!);
    if (!canReadBody(own) || (then && s.alternate && !other && !t.isIfStatement(s.alternate))) return null;
    r.took(s);
    const test = testOf(heldTest(lifted(s.test, r, uses), rest, r, given), r);
    const condition = then ? test : negated(test);
    const branch = { test: condition, ...partView(own, r), at: s };
    if (then && s.alternate) {
      if (other) return { branches: [branch, { test: null, ...partView(bodyOf(s.alternate), r), at: s.alternate }], ends: true, passed: negated(test) };
      const next = earlyReturn(s.alternate, rest, r, uses, given);
      return next && { branches: [branch, ...next.branches], ends: next.ends, passed: t.logicalExpression('&&', negated(test), next.passed) };
    }
    // `if (a) { … } else return X`: what is in the other half happens on the way to the rest
    if (!then && bodyOf(s.consequent).body.type === 'BlockStatement' && (bodyOf(s.consequent).body as t.BlockStatement).body.length > 0) return null;
    return { branches: [branch], ends: false, passed: negated(condition) };
  }
  const ways = t.isSwitchStatement(s) ? switchWays(s) : null;
  if (t.isSwitchStatement(s) && ways) {
    const own = bodyOf(s);
    if (!canReadBody(own)) return null;
    s.discriminant = heldTest(s.discriminant, rest, r, given);
    const on = neutral(copy(s.discriminant), r);
    const isOneOf = (values: t.Expression[]): t.Expression => values.map((v) => t.binaryExpression('===', copy(on), neutral(copy(v), r)) as t.Expression).reduce((a, b) => t.logicalExpression('||', a, b));
    if (ways.others === 'return') {
      if (ways.pass.length === 0) return { branches: [{ test: null, ...partView(own, r), at: s }], ends: true, passed: t.booleanLiteral(false) };
      const passed = isOneOf(ways.pass);
      return { branches: [{ test: negated(passed), ...partView(own, r), at: s }], ends: false, passed };
    }
    const returned = isOneOf(ways.returns);
    return { branches: [{ test: returned, ...partView(own, r), at: s }], ends: false, passed: negated(returned) };
  }
  return null;
}

/**
 * What an early return asks, as the view asks it: after every step. Where that could be another answer than the one React
 * got on the way there, the answer is held in a constant.
 */
function heldTest(test: t.Expression, rest: readonly t.Statement[], r: Reading, given: t.Expression | null): t.Expression {
  const steady = steadiness(test, r);
  if (steady === 'yes' || (steady === 'unknown' && !rest.some((s) => acts(s, r)))) return test;
  const name = r.fresh('answer');
  r.types.set(name, r.kinds.typeOf(test) ?? t.tsUnknownKeyword());
  derivedStep(name, test, null, false, test, r, given);
  return t.identifier(name);
}

/** Whether a statement of a component does something while rendering, so that code cannot be moved past it. */
function acts(s: t.Statement, r: Reading): boolean {
  if (t.isExpressionStatement(s)) return !isDiscard(s) && !hookOf(unwrap(s.expression), r.file.imports);
  return steadiness(s, r) === 'no';
}

/**
 * The cases of a switch that return and those that go on to what stands after it, with what happens to any other value. Null
 * when a case does something and then goes on, or when two cases could match the same value, so that their order counts.
 */
function switchWays(s: t.SwitchStatement): { returns: t.Expression[]; pass: t.Expression[]; others: 'return' | 'pass' } | null {
  const ways = { returns: [] as t.Expression[], pass: [] as t.Expression[], others: 'pass' as 'return' | 'pass' };
  let waiting: (t.Expression | null)[] = [];
  for (const [i, c] of s.cases.entries()) {
    waiting.push(c.test ?? null);
    if (c.consequent.length === 0 && i < s.cases.length - 1) continue;
    const returns = leaves(c.consequent);
    if (!returns && !c.consequent.every((x) => t.isBreakStatement(x, { label: null }) || t.isEmptyStatement(x))) return null;
    for (const test of waiting) {
      if (test) ways[returns ? 'returns' : 'pass'].push(test);
      else ways.others = returns ? 'return' : 'pass';
    }
    waiting = [];
  }
  if (!ways.returns.length && ways.others === 'pass') return null;
  if (!ways.pass.length) return ways;
  const values = [...ways.returns, ...ways.pass].map((v) => (t.isStringLiteral(v) || t.isNumericLiteral(v) ? v.value : null));
  return values.includes(null) || new Set(values).size !== values.length ? null : ways;
}

/** A statement as the body of a function called at once, so a branch is read like any other body. */
function bodyOf(s: t.Statement): t.ArrowFunctionExpression {
  const fn = t.arrowFunctionExpression([], t.isBlockStatement(s) ? s : t.blockStatement([s]));
  fn.loc = s.loc;
  return fn;
}

function partView(fn: t.ArrowFunctionExpression, r: Reading): { nodes: () => FormNode[]; value: t.Expression | null } {
  const body = fn.body as t.BlockStatement;
  const only = body.body[0];
  const direct = body.body.length === 1 && t.isReturnStatement(only);
  if (direct) r.took(body, only);
  const value = direct ? (only.argument ?? null) : t.callExpression(fn, []);
  return {
    value,
    nodes: () => {
      r.took(body);
      return bodyView(body.body, r, fn);
    },
  };
}

const wordFor = (s: t.Statement): string => (t.isTryStatement(s) ? 'a try' : t.isLoop(s) ? 'a loop' : t.isIfStatement(s) ? 'an if that also does other things' : 'a statement');

function readStatement(s: t.Statement, rest: t.Statement[], r: Reading, uses: HookUse, given: t.Expression | null): void {
  if (t.isTSTypeAliasDeclaration(s) || t.isTSInterfaceDeclaration(s) || t.isEmptyStatement(s)) return r.took(s);
  if (t.isVariableDeclaration(s)) {
    r.took(s);
    for (const [i, d] of s.declarations.entries()) {
      const after = i === s.declarations.length - 1 ? rest : [t.variableDeclaration(s.kind, s.declarations.slice(i + 1)), ...rest];
      if (d.init) readConstant(d, after, r, uses, given);
      else r.took(d, d.id);
    }
    return;
  }
  if (t.isFunctionDeclaration(s) && s.id) {
    r.took(s, s.id);
    return functionStep(s.id.name, s, undefined, s, r);
  }
  if (isDiscard(s)) return r.file.account.leftOut(s);
  if (t.isExpressionStatement(s)) {
    const e = unwrap(s.expression);
    if (hookOf(e, r.file.imports)) {
      r.took(s);
      return void readHook(e as t.CallExpression, null, r, uses, given);
    }
  }
  if (t.isClassDeclaration(s) || t.isTSEnumDeclaration(s)) return r.unread('react-declaration-inside', 'A class or enum is declared inside a component, so every render makes a new one.', s);
  // it gives nothing, so it is there for what it does, and React does that on every render
  const body = t.isBlockStatement(s) ? s : t.blockStatement([s]);
  const step: Extract<FormStep, { kind: 'effect' }> = { kind: 'effect', when: 'render', deps: 'every', body: neutral(body, r), at: r.at(s) };
  if (given) step.given = copy(given);
  r.steps.push(step);
}

/**
 * Variables that are still set or filled by another statement after gather: from a function that runs later, or together with
 * something the component does outside. No single value stands for them.
 */
function reportVariables(statements: readonly t.Statement[], r: Reading): void {
  const own = declaredHere(statements);
  const changed = new Set<string>();
  for (const s of statements) {
    if (!t.isVariableDeclaration(s) && !t.isFunctionDeclaration(s)) changesOf(s, own).names.forEach((n) => changed.add(n));
    walkCode(s, { name: (n, place) => void (place.role === 'write' && own.has(n.name) && !inScope(place.scope, n.name) && changed.add(n.name)) });
  }
  for (const n of changed) r.unread('react-variable', `The variable ${n} is set or filled in a way that cannot be read as one value: from a function that runs later, or by a statement that also does something else.`, own.get(n)!.at);
}

function readConstant(d: t.VariableDeclarator, rest: t.Statement[], r: Reading, uses: HookUse, given: t.Expression | null): void {
  const init = unwrap(d.init!);
  r.took(d);
  if (hookOf(init, r.file.imports)) return void readHook(init as t.CallExpression, d, r, uses, given);
  const at = r.at(d);
  if (t.isIdentifier(d.id)) {
    const { name } = d.id;
    r.took(d.id);
    if (isPlainFunction(init)) return functionStep(name, init as AnyFunction, undefined, d, r);
    const written = t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : null;
    const value = lifted(d.init!, r, uses, given);
    if (isMarkup(value, r)) {
      const steady = steadiness(value, r);
      if (steady === 'unknown') r.unsure.add(name);
      // nothing is known of what it calls, so it may only stand in one other place, with nothing done on the way there
      if (steady === 'yes' || (steady === 'unknown' && readOnce(name, rest) && !rest.some((s) => acts(s, r)))) return holdMarkup(name, value, d, r, given);
      r.unsure.delete(name);
      r.types.set(name, r.kinds.typeOf(value) ?? t.tsUnknownKeyword());
      const step: Extract<FormStep, { kind: 'derived' }> = { kind: 'derived', name, value: markupValue(viewOf(value, r)), memo: false, type: null, at };
      if (given) step.given = copy(given);
      r.declare(name, 'derived');
      r.steps.push(step);
      return;
    }
    r.types.set(name, written ?? r.kinds.typeOf(value) ?? t.tsUnknownKeyword());
    derivedStep(name, value, written, false, d, r, given);
    return;
  }
  const value = neutral(lifted(d.init!, r, uses, given), r);
  const names = namesOf(d.id);
  const type = r.kinds.typeOf(value);
  for (const n of names) {
    r.declare(n, 'derived');
    r.types.set(n, t.tsUnknownKeyword());
  }
  if (type) typesOfPattern(d.id, type, r).forEach((v, k) => r.types.set(k, v));
  const step: Extract<FormStep, { kind: 'taken' }> = { kind: 'taken', pattern: neutral(d.id as t.LVal, r), names, value, at };
  if (given) step.given = copy(given);
  r.steps.push(step);
}

export function derivedStep(name: string, value: t.Expression, type: t.TSType | null, memo: boolean, d: t.Node, r: Reading, given?: t.Expression | null, deps?: t.Expression[] | 'mount'): void {
  r.declare(name, 'derived');
  const step: Extract<FormStep, { kind: 'derived' }> = { kind: 'derived', name, value: neutral(value, r), memo, type: type && copy(type), at: r.at(d) };
  if (deps) step.deps = deps;
  if (given) step.given = copy(given);
  r.steps.push(step);
}

/** Markup in a constant is shown where the view names it. Whether it is also a step is known when everything is read (component.ts). */
function holdMarkup(name: string, value: t.Expression, d: t.Node, r: Reading, given: t.Expression | null): void {
  const place = r.steps.length;
  const nodes = viewOf(value, r);
  r.held.set(name, nodes);
  r.keepUnread(name);
  r.later.push({ name, place, at: r.at(d), given });
}

export function functionStep(name: string, fn: AnyFunction, deps: t.Expression[] | 'mount' | undefined, at: t.Node, r: Reading): void {
  r.declare(name, 'function');
  if (r.helpers.has(name)) {
    r.keepUnread(name);
    r.later.push({ name, place: r.steps.length, at: r.at(at), given: null, helper: fn, deps });
    return;
  }
  r.steps.push({ kind: 'function', name, node: neutral(asExpression(fn), r), ...(deps ? { deps } : {}), at: r.at(at) });
}

/**
 * Hooks may stand inside an expression (`useContext(Theme).color`, `value ?? useStore()`). Each becomes a step of its own with
 * a new name, in the order React calls them. One that is only reached sometimes breaks React's rule and is not read.
 */
export function lifted(expr: t.Expression, r: Reading, uses: HookUse, given: t.Expression | null = null): t.Expression {
  return walkCode(expr, {
    enter(n, place) {
      if (t.isFunction(n)) return false;
      const sometimes = (t.isConditionalExpression(place.parent) && place.key !== 'test') || (t.isLogicalExpression(place.parent) && place.key === 'right');
      if (!hookOf(n, r.file.imports)) return sometimes && holdsHook(n, r) ? false : undefined;
      if (sometimes) return false;
      const name = readHook(n as t.CallExpression, null, r, uses, given, true);
      if (name) place.replace(t.identifier(name));
      return undefined;
    },
  });
}

function holdsHook(node: t.Node, r: Reading): boolean {
  let found = false;
  walkCode(node, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (hookOf(n, r.file.imports)) found = true;
      return undefined;
    },
  });
  return found;
}
