import * as t from '@babel/types';
import { markupValue } from '../../form/names.js';
import { copy } from '../../form/rename.js';
import { childrenOf, namesOf, unwrap } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import { neutral } from './code.js';
import { gather, gatheredNames } from './gather.js';
import type { AnyFunction, Reading } from './reading.js';
import { isSteady, readOnce, steadiness } from './steady.js';
import { givesMarkup, isMarkup, once, shadowed, testOf, typesOfPattern, viewOf, when } from './view.js';

/**
 * The body of a function that returns markup, as nodes: `return` inside `if` and `switch` are branches of a `when`, and
 * constants before them are the group's `locals`. A variable that is given markup step by step
 * (`let icon = null; if (a) icon = <A/>;`) is followed through the branches, so each branch shows what it holds there.
 *
 * canReadBody says beforehand whether a body has only statements this can follow. Anything else keeps the whole function
 * as code.
 */
export function canReadBody(fn: AnyFunction): boolean {
  if (fn.async || fn.generator) return false;
  if (t.isExpression(fn.body)) return true;
  const assigned = gatheredNames(fn);
  const statements = assigned ? fn.body.body : gather(fn.body.body);
  return statements.every((s) => canFollow(s, assigned)) && readAgain(statements) <= MOST_READ_AGAIN;
}

/** Statements after a branch that may fall through are read once per way to reach them, so there is a limit. */
const MOST_READ_AGAIN = 1500;

/** How many syntax nodes are read more than once when every way through these statements is followed. */
function readAgain(statements: readonly t.Statement[]): number {
  return statements.reduce((sum, s, i) => {
    const ways = waysPast(s);
    if (ways < 2) return sum;
    const rest = statements.slice(i + 1);
    return sum + (ways - 1) * (rest.reduce((n, x) => n + sizeOf(x), 0) + readAgain(rest));
  }, 0);
}

/** In how many ways a statement goes on to the one after it. */
function waysPast(s: t.Statement): number {
  if (t.isBlockStatement(s)) return s.body.reduce((n, x) => n * waysPast(x), 1);
  if (t.isIfStatement(s)) return (leaves([s.consequent]) ? 0 : waysPast(s.consequent)) + (s.alternate ? (leaves([s.alternate]) ? 0 : waysPast(s.alternate)) : 1);
  if (t.isSwitchStatement(s)) return s.cases.filter((c) => !leaves(c.consequent)).length + (s.cases.some((c) => c.test === null) ? 0 : 1);
  return 1;
}

const sizeOf = (node: t.Node): number => childrenOf(node).reduce((n, c) => n + sizeOf(c), 1);

/** `assigned`: the variables whose assignments are followed, in a body that gather made. */
function canFollow(s: t.Statement, assigned: string[] | null): boolean {
  switch (s.type) {
    case 'VariableDeclaration':
      return s.kind !== 'var' && s.declarations.every((d) => d.init || (t.isIdentifier(d.id) && assigned?.includes(d.id.name)));
    case 'FunctionDeclaration':
    case 'ReturnStatement':
    case 'EmptyStatement':
    case 'TSTypeAliasDeclaration':
    case 'TSInterfaceDeclaration':
      return true;
    case 'BlockStatement':
      return (assigned ? s.body : gather(s.body)).every((x) => canFollow(x, assigned));
    case 'IfStatement':
      return canFollow(s.consequent, assigned) && (!s.alternate || canFollow(s.alternate, assigned));
    case 'SwitchStatement':
      return s.cases.every((c, i) => c.consequent.every((x) => t.isBreakStatement(x, { label: null }) || canFollow(x, assigned)) && (c.test !== null || i === s.cases.length - 1 || leaves(c.consequent)));
    case 'ExpressionStatement': {
      const e = s.expression;
      if (isDiscard(s)) return true;
      return t.isAssignmentExpression(e, { operator: '=' }) && t.isIdentifier(e.left) && assigned?.includes(e.left.name) === true;
    }
    default:
      return false;
  }
}

/** `void unused;` tells a linter that a name is left out on purpose. It does nothing. */
export function isDiscard(s: t.Statement): boolean {
  return t.isExpressionStatement(s) && t.isUnaryExpression(s.expression, { operator: 'void' }) && (t.isIdentifier(s.expression.argument) || t.isLiteral(s.expression.argument));
}

/**
 * The statements in the order they count. A function declared below a `return` is there from the start; anything else below
 * it never runs, so it is left out.
 */
export function reached(statements: readonly t.Statement[], r: Reading): t.Statement[] {
  const end = statements.findIndex((s) => leaves([s]));
  if (end < 0) return [...statements];
  const below = statements.slice(end + 1);
  for (const s of below) if (!t.isFunctionDeclaration(s)) r.file.account.leftOut(s);
  return [...statements.slice(0, end), ...below.filter((s) => t.isFunctionDeclaration(s)), statements[end]!];
}

/** Whether statements always end in a `return` or `throw`. */
export function leaves(statements: readonly t.Statement[]): boolean {
  return statements.some((s) => {
    if (t.isReturnStatement(s) || t.isThrowStatement(s)) return true;
    if (t.isBlockStatement(s)) return leaves(s.body);
    if (t.isIfStatement(s)) return leaves([s.consequent]) && !!s.alternate && leaves([s.alternate]);
    return t.isSwitchStatement(s) && s.cases.some((c) => c.test === null) && s.cases.every((c, i) => leaves(c.consequent) || (c.consequent.length === 0 && i < s.cases.length - 1));
  });
}

export function bodyView(statements: readonly t.Statement[], r: Reading, fn: AnyFunction): FormNode[] {
  const names = gatheredNames(fn);
  if (names) return follow(statements, new Map(), names, r);
  return blockView(statements, r, fn);
}

function blockView(body: readonly t.Statement[], r: Reading, at: t.Node): FormNode[] {
  const statements = gather(reached(body, r), (name) => r.fresh(name));
  const names = statements.flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations.flatMap((d) => namesOf(d.id)) : t.isFunctionDeclaration(s) && s.id ? [s.id.name] : []));
  return shadowed(names, r, () => {
    const locals: t.VariableDeclaration[] = [];
    const keptMarkup: Kept[] = [];
    // a function declared further down can be called from above it
    for (const s of statements) if (t.isFunctionDeclaration(s) && s.id && givesMarkup(s, r)) holdHelper(s.id.name, s, r, keptMarkup);
    let nodes: FormNode[] = [];
    for (let i = 0; i < statements.length; i++) {
      const s = statements[i]!;
      if (t.isVariableDeclaration(s)) {
        r.took(s);
        for (const d of s.declarations) readLocal(d, s, statements.slice(i + 1), r, locals, keptMarkup);
      } else if (t.isFunctionDeclaration(s) && s.id) {
        if (!r.helpers.has(s.id.name)) locals.push(constant(s.id, neutral(asExpression(s), r), s));
        r.took(s, s.id);
      } else if (isDiscard(s)) r.file.account.leftOut(s);
      else if (!t.isEmptyStatement(s) && !t.isTSTypeAliasDeclaration(s) && !t.isTSInterfaceDeclaration(s)) {
        nodes = outcome(s, statements.slice(i + 1), r);
        break;
      } else r.took(s);
    }
    for (const k of keptMarkup) if (r.needed.delete(k.name)) locals.push(constant(t.identifier(k.name), k.value(), at));
    if (!locals.length) return nodes;
    return [{ kind: 'group', locals, children: nodes, at: r.at(at) }];
  });
}

function holdHelper(name: string, fn: AnyFunction, r: Reading, kept: Kept[]): void {
  r.helpers.set(name, fn);
  r.keepUnread(name);
  kept.push({ name, value: () => neutral(asExpression(copy(fn)), r) });
}

function readLocal(d: t.VariableDeclarator, s: t.VariableDeclaration, rest: t.Statement[], r: Reading, locals: t.VariableDeclaration[], kept: Kept[]): void {
  r.took(d);
  if (!d.init) return;
  const init = unwrap(d.init);
  if (t.isIdentifier(d.id)) {
    const { name } = d.id;
    if (isMarkup(init, r)) {
      r.took(d.id);
      const after = [t.variableDeclaration(s.kind, s.declarations.slice(s.declarations.indexOf(d) + 1)), ...rest];
      const steady = steadiness(init, r);
      if (steady === 'no' || (steady === 'unknown' && !readOnce(name, after))) {
        r.types.set(name, r.kinds.typeOf(init) ?? t.tsUnknownKeyword());
        locals.push(constant(t.identifier(name), markupValue(viewOf(init, r)), d));
        return;
      }
      const nodes = viewOf(init, r);
      if (steady === 'unknown') r.unsure.add(name);
      r.held.set(name, nodes);
      r.keepUnread(name);
      kept.push({ name, value: () => markupValue(copy(nodes)) });
      return;
    }
    if ((t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) && givesMarkup(init, r)) {
      r.took(d.id);
      return holdHelper(name, init, r, kept);
    }
    const written = t.isTSTypeAnnotation(d.id.typeAnnotation) ? d.id.typeAnnotation.typeAnnotation : d.init;
    r.types.set(name, t.isTSType(written) ? written : (r.kinds.typeOf(written) ?? t.tsUnknownKeyword()));
  } else {
    const type = r.kinds.typeOf(d.init);
    if (type) typesOfPattern(d.id, type, r).forEach((v, k) => r.types.set(k, v));
  }
  const made = t.variableDeclaration(s.kind === 'let' ? 'let' : 'const', [t.variableDeclarator(neutral(d.id as t.Node, r) as t.LVal, neutral(d.init, r))]);
  made.loc = d.loc;
  locals.push(made);
}

/** Markup or a helper that is shown in place; when code also needs it as a value it stays a constant too. */
interface Kept {
  name: string;
  value(): t.Expression;
}

/** What a statement that decides something leads to, given what stands after it. */
function outcome(s: t.Statement, rest: t.Statement[], r: Reading): FormNode[] {
  const go = (statements: t.Statement[]): FormNode[] => blockView(statements, r, s);
  if (t.isReturnStatement(s)) {
    r.took(s);
    return s.argument ? viewOf(s.argument, r) : [];
  }
  if (t.isBlockStatement(s)) {
    r.took(s);
    return go([...s.body, ...rest]);
  }
  if (t.isIfStatement(s)) return ifView(s, rest, r, go);
  if (t.isSwitchStatement(s)) return switchView(s, rest, r, go);
  return [];
}

type Go = (statements: t.Statement[]) => FormNode[];

function ifView(s: t.IfStatement, rest: t.Statement[], r: Reading, go: Go): FormNode[] {
  r.took(s);
  const branch = (b: t.Statement | null | undefined): FormNode[] => {
    const own = b ? inner(b, r) : [];
    return go(leaves(own) ? own : [...own, ...copy(rest)]);
  };
  const test = testOf(s.test, r);
  return [when([{ test, children: branch(s.consequent) }, { test: null, children: branch(s.alternate) }], s, r)];
}

function inner(s: t.Statement, r: Reading): t.Statement[] {
  if (!t.isBlockStatement(s)) return [s];
  r.took(s);
  return s.body;
}

/** Cases compare with `===`, in order; `default` is what is left. Statements of a case that does not leave run on into the next. */
function switchView(s: t.SwitchStatement, rest: t.Statement[], r: Reading, go: Go): FormNode[] {
  r.took(s, ...s.cases);
  return once(s.discriminant, 'on', r, (on) => casesView(s, neutral(on, r), rest, r, go));
}

function casesView(s: t.SwitchStatement, on: t.Expression, rest: t.Statement[], r: Reading, go: Go): FormNode[] {
  const branches: { test: t.Expression | null; children: FormNode[] }[] = [];
  let waiting: t.Expression[] = [];
  s.cases.forEach((c, i) => {
    if (c.test) waiting.push(t.binaryExpression('===', copy(on), neutral(c.test, r)));
    if (c.test && c.consequent.length === 0 && i < s.cases.length - 1) return;
    const run: t.Statement[] = [];
    for (const later of s.cases.slice(i)) {
      const at = later.consequent.findIndex((x) => t.isBreakStatement(x));
      run.push(...copy(at < 0 ? later.consequent : later.consequent.slice(0, at)));
      if (at >= 0) r.took(later.consequent[at]);
      if (at >= 0 || leaves(later.consequent)) break;
    }
    const children = go(leaves(run) ? run : [...run, ...copy(rest)]);
    branches.push({ test: c.test ? waiting.reduce((a, b) => t.logicalExpression('||', a, b)) : null, children });
    waiting = [];
  });
  if (!s.cases.some((c) => c.test === null)) branches.push({ test: null, children: go(copy(rest)) });
  // `default` may stand anywhere, but it is only taken when no case is
  branches.sort((a, b) => Number(a.test === null) - Number(b.test === null));
  return [when(branches, s, r)];
}

/**
 * Follows variables that are assigned markup. `now` holds what each one shows at this point; a branch gets its own copy.
 * The body is one that gather made: it ends by returning the variable.
 */
function follow(statements: readonly t.Statement[], now: Map<string, FormNode[]>, names: string[], r: Reading): FormNode[] {
  const [s, ...rest] = statements;
  if (!s) return [];
  const show = (e: t.Expression): FormNode[] =>
    shadowed([...now.keys()], r, () => {
      for (const [n, nodes] of now) r.held.set(n, nodes);
      return viewOf(e, r);
    });
  const go: Go = (list) => follow(list, new Map(now), names, r);
  /** gives a variable another value; markup that cannot be read again where the variable is shown gets a constant here */
  const give = (name: string, value: t.Expression | null | undefined): t.VariableDeclaration[] => {
    const nodes = value ? show(value) : [];
    if (!value || isSteady(value, r)) return now.set(name, nodes), [];
    const own = r.fresh(name.replace(/\d+$/, ''));
    now.set(name, [{ kind: 'value', expr: t.identifier(own), at: r.at(value) }]);
    return [constant(t.identifier(own), markupValue(nodes), value)];
  };
  if (t.isVariableDeclaration(s) && s.declarations.every((d) => t.isIdentifier(d.id) && names.includes(d.id.name))) {
    r.took(s, ...s.declarations, ...s.declarations.map((d) => d.id));
    const locals = s.declarations.flatMap((d) => give((d.id as t.Identifier).name, d.init));
    return held(locals, go(rest), s, r);
  }
  if (t.isVariableDeclaration(s)) {
    // a constant of the branch, for the markup that is assigned after it
    const locals: t.VariableDeclaration[] = [];
    const kept: Kept[] = [];
    const own = s.declarations.flatMap((d) => namesOf(d.id));
    return shadowed(own, r, () => {
      r.took(s);
      for (const d of s.declarations) readLocal(d, s, rest, r, locals, kept);
      const nodes = go(rest);
      for (const k of kept) if (r.needed.delete(k.name)) locals.push(constant(t.identifier(k.name), k.value(), s));
      return locals.length ? [{ kind: 'group', locals, children: nodes, at: r.at(s) }] : nodes;
    });
  }
  if (t.isExpressionStatement(s) && t.isAssignmentExpression(s.expression)) {
    const { left, right } = s.expression;
    r.took(s, s.expression, left);
    return held(give((left as t.Identifier).name, right), go(rest), s, r);
  }
  if (t.isReturnStatement(s)) {
    r.took(s);
    return s.argument ? show(s.argument) : [];
  }
  if (t.isBlockStatement(s)) {
    r.took(s);
    return go([...s.body, ...rest]);
  }
  if (t.isIfStatement(s)) return ifView(s, rest, r, go);
  if (t.isSwitchStatement(s)) return switchView(s, rest, r, go);
  r.took(s);
  return go(rest);
}

const held = (locals: t.VariableDeclaration[], children: FormNode[], at: t.Node, r: Reading): FormNode[] => (locals.length ? [{ kind: 'group', locals, children, at: r.at(at) }] : children);

export function constant(id: t.LVal, value: t.Expression, at: t.Node): t.VariableDeclaration {
  const made = t.variableDeclaration('const', [t.variableDeclarator(id, value)]);
  made.loc = at.loc;
  return made;
}

/** A declared function as an expression: its name is the one it is declared under, not one of its own. */
export function asExpression(fn: AnyFunction): t.ArrowFunctionExpression | t.FunctionExpression {
  if (!t.isFunctionDeclaration(fn)) return fn;
  const made = t.functionExpression(null, fn.params as t.FunctionExpression['params'], fn.body, fn.generator, fn.async);
  made.returnType = fn.returnType;
  made.typeParameters = fn.typeParameters;
  made.loc = fn.loc;
  return made;
}
