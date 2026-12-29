import * as t from '@babel/types';
import { allNames, copy, freshName } from '../rename.js';
import { unwrap } from '../scope.js';
import { walkCode } from '../walk.js';
import { constant, id, standsAt, statement } from './tree.js';

/**
 * The statements of a callback as the body of an effect. What the callback returns means nothing to the framework and is dropped;
 * a cleanup registered through a function (`onCleanup(stop)`) becomes what the effect returns. The part of an async
 * callback up to its first `await` runs at once, so a cleanup registered there can be returned as well.
 */
export function withCleanup(statements: t.Statement[], names: ReadonlySet<string>, async: boolean, taken: ReadonlySet<string>, whole: t.Node, took: (...nodes: t.Node[]) => void, framework: string): { body: t.Statement[] } | { why: string } {
  const registers = (n: t.Node): t.Expression | null => {
    const call = t.isExpressionStatement(n) ? unwrap(n.expression) : null;
    if (!t.isCallExpression(call) || !t.isIdentifier(call.callee) || !names.has(call.callee.name) || !t.isExpression(call.arguments[0])) return null;
    took(n);
    return call.arguments[0];
  };
  const plain = statements.flatMap((x, i): t.Statement[] => {
    if (t.isReturnStatement(x) && i === statements.length - 1) return x.argument ? [statement(x.argument)] : [];
    return [withoutResult(x)];
  });
  let calls = 0;
  statements.forEach((x) => took(x));
  for (const x of plain) {
    t.traverseFast(x, (n) => {
      if (t.isCallExpression(n) && t.isIdentifier(n.callee) && names.has(n.callee.name)) {
        calls++;
        took(n, n.callee);
      }
    });
  }

  if (async) {
    const start = plain.findIndex((x) => hasAwait(x));
    const early = start < 0 ? plain : plain.slice(0, start);
    const late = start < 0 ? [] : plain.slice(start);
    const at = early.findIndex((x) => registers(x) !== null);
    if (calls > 1 || (calls === 1 && at < 0)) return { why: `A cleanup is registered here after the function has waited or under a condition, where ${framework} no longer takes it or the form cannot say when.` };
    const cleanup = at >= 0 ? registers(early[at]!)! : null;
    const before = early.filter((_, i) => i !== at);
    if (!cleanup) return { body: [statement(t.callExpression(t.arrowFunctionExpression([], t.blockStatement(plain), true), []))] };
    if (before.some(leaves)) return { why: 'This function can end before or after it registers its cleanup; register it first.' };
    const rest = late.length ? [statement(t.callExpression(t.arrowFunctionExpression([], t.blockStatement(late), true), []))] : [];
    return { body: [...before, ...rest, t.returnStatement(cleanup)] };
  }

  if (!calls) return { body: plain };
  // the usual place: the last thing the function does, also inside a condition
  let turned = 0;
  const tail = (list: t.Statement[]): t.Statement[] =>
    list.map((x, i) => {
      if (i !== list.length - 1) return x;
      const cleanup = registers(x);
      if (cleanup) {
        turned++;
        return standsAt(t.returnStatement(cleanup), x);
      }
      if (t.isBlockStatement(x)) return { ...x, body: tail(x.body) };
      if (t.isIfStatement(x)) {
        const side = (b: t.Statement): t.Statement => (t.isBlockStatement(b) ? { ...b, body: tail(b.body) } : tail([b])[0]!);
        return { ...x, consequent: side(x.consequent), alternate: x.alternate ? side(x.alternate) : x.alternate };
      }
      return x;
    });
  const ended = tail(plain);
  if (turned === calls) return { body: ended };
  // registered earlier: what follows still runs, and every way out hands it over
  if (calls === 1) {
    const at = plain.findIndex((x) => registers(x) !== null);
    if (at >= 0) {
      const after = plain.slice(at + 1);
      if (!after.some(leaves)) return { body: [...plain.slice(0, at), ...after, t.returnStatement(registers(plain[at]!)!)] };
      const name = freshName('cleanup', new Set([...allNames(whole), ...taken]));
      return { body: [...plain.slice(0, at), constant(name, registers(plain[at]!)!), ...after.map((x) => returning(x, id(name))), t.returnStatement(id(name))] };
    }
  }
  return { why: 'Cleanups are registered here in several places or under a condition with more code after it, so what the effect hands over cannot be told.' };
}

/** `return save()` in a callback whose result nobody reads: the call, and then out. */
function withoutResult(x: t.Statement): t.Statement {
  if (t.isReturnStatement(x) && x.argument) return standsAt(t.blockStatement([statement(x.argument), t.returnStatement()]), x);
  return inStatements(x, withoutResult);
}

function returning(x: t.Statement, value: t.Expression): t.Statement {
  if (t.isReturnStatement(x) && !x.argument) return standsAt(t.returnStatement(copy(value)), x);
  return inStatements(x, (y) => returning(y, value));
}

/** Rebuilds a statement with the statements directly inside it changed; functions inside are left as they are. */
function inStatements(x: t.Statement, change: (s: t.Statement) => t.Statement): t.Statement {
  if (t.isBlockStatement(x)) return { ...x, body: x.body.map(change) };
  if (t.isIfStatement(x)) return { ...x, consequent: change(x.consequent), alternate: x.alternate ? change(x.alternate) : x.alternate };
  if (t.isLoop(x)) return { ...x, body: change(x.body) } as t.Statement;
  if (t.isLabeledStatement(x)) return { ...x, body: change(x.body) };
  if (t.isSwitchStatement(x)) return { ...x, cases: x.cases.map((c) => ({ ...c, consequent: c.consequent.map(change) })) };
  if (t.isTryStatement(x)) {
    return {
      ...x,
      block: change(x.block) as t.BlockStatement,
      handler: x.handler ? { ...x.handler, body: change(x.handler.body) as t.BlockStatement } : x.handler,
      finalizer: x.finalizer ? (change(x.finalizer) as t.BlockStatement) : x.finalizer,
    };
  }
  return x;
}

/** Whether a statement can end the function around it. */
function leaves(x: t.Statement): boolean {
  let found = false;
  walkCode(copy(x) as t.Node, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n)) found = true;
      return undefined;
    },
  });
  return found;
}

function hasAwait(x: t.Statement): boolean {
  let found = false;
  walkCode(copy(x) as t.Node, {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isAwaitExpression(n) || (t.isForOfStatement(n) && n.await)) found = true;
      return undefined;
    },
  });
  return found;
}
