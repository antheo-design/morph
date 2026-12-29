import * as t from '@babel/types';
import { copy, freshName } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { declaredIn, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import type { Report } from './report.js';
import { keyOf, propertyName, standsAt } from '../../form/live/tree.js';

/** Habits of code that sets something up, written out before it is read, so that the rest of the reader need not know them. */

const ASKS_FOR_SETUP = new Set(['getCurrentScope', 'getCurrentInstance']);

/**
 * `if (getCurrentScope()) onScopeDispose(stop)`: whether this runs while a component is set up. A hook of the form always
 * does, so the test is always true and what follows a `return` in there is never reached.
 */
export function certain(statements: t.Statement[], vue: (callee: t.Node) => string | null, report: Report): t.Statement[] {
  const out: t.Statement[] = [];
  for (const [i, x] of statements.entries()) {
    const test = t.isIfStatement(x) ? unwrap(x.test) : null;
    if (!t.isIfStatement(x) || !t.isCallExpression(test) || !ASKS_FOR_SETUP.has(vue(test.callee) ?? '')) {
      out.push(x);
      continue;
    }
    const inner = t.isBlockStatement(x.consequent) ? x.consequent.body : [x.consequent];
    if ([...declaredIn(inner)].length) {
      out.push(x);
      continue;
    }
    report.took(x, x.test, test, test.callee, x.consequent);
    report.leftOut(x.alternate);
    out.push(...inner);
    if (t.isReturnStatement(inner.at(-1))) {
      statements.slice(i + 1).forEach((rest) => report.leftOut(rest));
      break;
    }
  }
  return out;
}

/**
 * A composable that ends in several ways once everything is set up, as one result:
 *
 *     if (menu) return menu            if (!menu && fallback === undefined) throw new Error('no menu')
 *     if (fallback) return fallback    return menu ? menu : fallback
 *     throw new Error('no menu')
 *
 * `setsUp`: whether a call makes state or effects. After an early end it would do so in some calls only, and then the
 * code is left for the reader to refuse.
 */
export function inOneReturn(statements: t.Statement[], setsUp: (n: t.CallExpression) => boolean, report: Report): t.Statement[] {
  const start = statements.findIndex((x) => endOf(x) !== null);
  if (start < 0 || start === statements.length - 1) return statements;
  const ends = statements.slice(start).map(endOf);
  const last = ends.at(-1)!;
  const [first] = statements.slice(start);
  if (!ends.every((e, i): e is End => e !== null && (e.test === null) === (i === ends.length - 1) && (i === ends.length - 1 || e.returns !== null))) return statements;
  let still = true;
  for (const x of statements.slice(start)) {
    walkCode(x, {
      enter(n, { parent }) {
        // a function that is given back runs later; one given to a call can run in it
        if (t.isFunction(n) && !t.isCallExpression(parent) && !t.isOptionalCallExpression(parent)) return false;
        if ((t.isCallExpression(n) && setsUp(n)) || t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n)) still = false;
        return undefined;
      },
    });
  }
  const early = (ends as End[]).slice(0, -1);
  // each test is asked once more than it was, which only one that does nothing else allows
  if (!still || early.some((e) => !isPlainTest(e.test!))) return statements;
  for (const e of ends as End[]) report.took(...e.around);
  const thrown = last.throws ? [standsAt(t.ifStatement(early.map((e) => opposite(e.test!)).reduce((a, b) => t.logicalExpression('&&', a, b)), t.blockStatement([last.throws])), first!)] : [];
  const values = (last.throws ? early.slice(0, -1) : early).reduceRight<t.Expression>(
    (rest, e) => {
      const value = e.returns!;
      if (codeKey(value) === codeKey(rest)) return rest;
      return codeKey(e.test!) === codeKey(value) ? t.logicalExpression('||', value, rest) : t.conditionalExpression(copy(e.test!), value, rest);
    },
    last.throws ? early.at(-1)!.returns! : (last.returns ?? t.identifier('undefined')),
  );
  if (last.throws) for (const e of early) report.leftOut(e.returns);
  return [...statements.slice(0, start), ...thrown, standsAt(t.returnStatement(values), first!)];
}

/** One way a function ends: under a test, or in any case (null). */
interface End {
  test: t.Expression | null;
  returns: t.Expression | null;
  throws: t.ThrowStatement | null;
  around: t.Node[];
}

function endOf(x: t.Statement): End | null {
  if (t.isReturnStatement(x)) return { test: null, returns: x.argument ?? t.identifier('undefined'), throws: null, around: [x] };
  if (t.isThrowStatement(x)) return { test: null, returns: null, throws: x, around: [] };
  if (!t.isIfStatement(x) || x.alternate) return null;
  const inner = t.isBlockStatement(x.consequent) ? (x.consequent.body.length === 1 ? x.consequent.body[0]! : null) : x.consequent;
  const end = inner && !t.isIfStatement(inner) ? endOf(inner) : null;
  return end?.returns ? { ...end, test: x.test, around: [x, x.consequent, ...end.around] } : null;
}

function isPlainTest(node: t.Expression): boolean {
  let plain = true;
  t.traverseFast(node, (n) => {
    if (t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n)) plain = false;
  });
  return plain;
}

const OPPOSITE: Partial<Record<t.BinaryExpression['operator'], t.BinaryExpression['operator']>> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==' };

function opposite(test: t.Expression): t.Expression {
  const node = copy(unwrap(test));
  if (t.isUnaryExpression(node, { operator: '!' })) return node.argument;
  const other = t.isBinaryExpression(node) ? OPPOSITE[node.operator] : undefined;
  return t.isBinaryExpression(node) && other ? { ...node, operator: other } : t.unaryExpression('!', node);
}

/** What makes state of its own: a ref given to a call on the spot is one that the call alone has. */
const MAKES_STATE = new Set(['ref', 'shallowRef', 'reactive', 'shallowReactive']);

/**
 * `const id = props.id ?? useId()`, `useStepper(ref(1))`: an id, or state given to a call, gets a name of its own first.
 * One that is made and not used is seen by nobody, so making it in any case says the same.
 */
export function withOwnState(statements: t.Statement[], vue: (callee: t.Node) => string | null, taken: ReadonlySet<string>): t.Statement[] {
  const names = new Set(taken);
  return statements.flatMap((x) => {
    const before: t.Statement[] = [];
    /** the calls around the code looked at */
    const calls: t.Node[] = [];
    const written = walkCode(copy(x), {
      leave: (n) => void (calls.at(-1) === n && calls.pop()),
      enter(n, place) {
        if (t.isFunction(n)) return false;
        if (!t.isCallExpression(n)) return undefined;
        const made = vue(n.callee);
        const given = made !== null && MAKES_STATE.has(made) && calls.length > 0;
        if (!given && (made !== 'useId' || t.isVariableDeclarator(place.parent) || t.isExpressionStatement(place.parent))) return void calls.push(n);
        const key = given && t.isObjectProperty(place.parent) ? keyOf(place.parent) : null;
        const name = freshName(given ? (key !== null && t.isValidIdentifier(key) ? key : 'held') : 'ownId', names);
        names.add(name);
        before.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), n)]));
        place.replace(standsAt(t.identifier(name), n));
        return undefined;
      },
    });
    return before.length ? [...before, written] : [x];
  });
}

/** What a result makes on the spot gets a name first: `return { model: computed({ get, set }) }`. */
export function named(result: t.Expression, makes: (node: t.CallExpression) => boolean, hook: string, taken: ReadonlySet<string>, report: Report): { before: t.Statement[]; result: t.Expression } {
  const before: t.Statement[] = [];
  const names = new Set(taken);
  const give = (node: t.Expression, base: string): t.Expression => {
    const n = unwrap(node);
    if (!t.isCallExpression(n) || !makes(n)) return node;
    const name = freshName(t.isValidIdentifier(base) ? base : 'made', names);
    names.add(name);
    before.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), n)]));
    return t.identifier(name);
  };
  const own = hook.replace(/^use(?=[A-Z])/, '').replace(/^./, (c) => c.toLowerCase());
  const n = unwrap(result);
  if (t.isCallExpression(n)) return { result: give(n, own), before };
  if (t.isArrayExpression(n) && n.elements.some((e) => t.isExpression(e) && t.isCallExpression(unwrap(e)))) {
    const elements = n.elements.map((e, i) => (t.isExpression(e) ? give(e, `${own}${i + 1}`) : e));
    if (!before.length) return { before, result };
    report.took(result, n);
    return { before, result: standsAt(t.arrayExpression(elements), n) };
  }
  if (!t.isObjectExpression(n)) return { before, result };
  const properties = n.properties.map((p) => {
    if (!t.isObjectProperty(p) || p.computed || !t.isExpression(p.value)) return p;
    const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
    const value = key === null ? p.value : give(p.value, key);
    if (key === null || value === p.value) return p;
    report.took(p, p.key);
    return t.objectProperty(propertyName(key), value);
  });
  if (!before.length) return { before, result };
  report.took(result, n);
  return { before, result: standsAt(t.objectExpression(properties), n) };
}
