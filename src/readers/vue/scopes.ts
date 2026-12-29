import * as t from '@babel/types';
import { allNames, freshName } from '../../form/rename.js';
import { declaredIn, unwrap } from '../../form/scope.js';
import type { Report } from './report.js';
import { constant, id, isFunc, isMember, memberKey, property, statement } from '../../form/live/tree.js';

const WATCHERS = new Set(['watch', 'watchEffect', 'watchPostEffect']);
const LEAVING = new Set(['onScopeDispose', 'onUnmounted', 'onBeforeUnmount']);

type Vue = (callee: t.Node) => string | null;

/** One `effectScope()` and everything the code does with it. */
interface Scope {
  name: string;
  declared: t.Statement;
  call: t.CallExpression;
  runs: { statement: t.Statement; call: t.CallExpression; fn: t.ArrowFunctionExpression | t.FunctionExpression }[];
}

/**
 * `effectScope()` gathers watchers so that one call stops them all. Written out, that is the same watchers, and an
 * object whose `stop` stops each of them:
 *
 *     const stopWatch = watch(n, save)
 *     const scope = { stop: () => { stopWatch() } }
 *
 * What is made in a scope besides watchers (refs, computed values) goes on after it was stopped, so it stands on its own.
 * A scope used in any other way is left as it is, for the reader to say so.
 */
export function withoutScopes(statements: t.Statement[], vue: Vue, report: Report): t.Statement[] {
  let out = statements;
  for (const s of statements) {
    const scope = scopeOf(s, statements, vue);
    const written = scope && writtenOut(scope, out, vue, report);
    if (written) out = written;
  }
  return out;
}

function scopeOf(s: t.Statement, all: t.Statement[], vue: Vue): Scope | null {
  const [d, more] = t.isVariableDeclaration(s) ? s.declarations : [];
  const call = d?.init && unwrap(d.init);
  if (!d || more || !t.isIdentifier(d.id) || !t.isCallExpression(call) || vue(call.callee) !== 'effectScope') return null;
  const { name } = d.id;
  const runs: Scope['runs'] = [];
  for (const x of all) {
    const run = t.isExpressionStatement(x) ? unwrap(x.expression) : null;
    if (!t.isCallExpression(run) || !isOf(run.callee, name, 'run')) continue;
    const [first] = run.arguments;
    const fn = first && unwrap(first);
    if (!isFunc(fn) || !(t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) || fn.async || fn.generator || fn.params.length) return null;
    runs.push({ statement: x, call: run, fn });
  }
  // besides `run`, only `stop` is asked of it
  let uses = 0;
  let known = 0;
  let endsWithComponent = false;
  for (const x of all) {
    t.traverseFast(x, (n) => {
      if (t.isIdentifier(n, { name })) uses++;
      if (isOf(n, name, 'stop')) known++;
    });
    const hook = t.isExpressionStatement(x) ? unwrap(x.expression) : null;
    if (t.isCallExpression(hook) && LEAVING.has(vue(hook.callee) ?? '')) t.traverseFast(hook, (n) => void (endsWithComponent ||= isOf(n, name, 'stop')));
  }
  const detached = call.arguments[0] && !t.isBooleanLiteral(call.arguments[0], { value: false });
  if (uses !== known + runs.length + 1 || (detached && !endsWithComponent)) return null;
  return { name, declared: s, call, runs };
}

/** `scope.stop`, `scope.run` */
function isOf(node: t.Node, name: string, key: string): boolean {
  return isMember(node) && memberKey(node) === key && t.isIdentifier(unwrap(node.object), { name });
}

function writtenOut(scope: Scope, all: t.Statement[], vue: Vue, report: Report): t.Statement[] | null {
  const taken = new Set(allNames(...all));
  const outside = new Set(declaredIn(all));
  const fresh = (base: string): string => {
    const name = freshName(base, taken);
    taken.add(name);
    return name;
  };
  const stops: t.Statement[] = [];
  const undone: t.Expression[] = [];
  const parts = new Map<t.Statement, t.Statement[]>();
  for (const { statement: at, fn } of scope.runs) {
    const body = t.isBlockStatement(fn.body) ? fn.body.body : [statement(fn.body)];
    if (declaredIn(body).some((name) => outside.has(name))) return null;
    declaredIn(body).forEach((name) => outside.add(name));
    const lines: t.Statement[] = [];
    for (const x of body) {
      const call = t.isExpressionStatement(x) ? unwrap(x.expression) : null;
      const does = t.isCallExpression(call) ? vue(call.callee) : null;
      if (t.isCallExpression(call) && does !== null && WATCHERS.has(does)) {
        const stop = fresh('stopWatch');
        lines.push(constant(stop, call));
        stops.push(statement(t.callExpression(id(stop), [])));
      } else if (t.isCallExpression(call) && does === 'onScopeDispose' && t.isExpression(call.arguments[0])) undone.push(call.arguments[0]);
      // a composable can have watchers of its own, which nothing here could stop
      else if (makesOfItsOwn(x, vue)) return null;
      else lines.push(x);
    }
    parts.set(at, lines);
  }
  const end: t.Statement[] = [...stops, ...undone.map((fn) => statement(t.callExpression(fn, [])))];
  const after: t.Statement[] = [];
  if (undone.length) {
    // what is registered in the scope runs once: when it is stopped, or when the component goes before that
    const [over, stop] = [fresh('over'), fresh('stopAll')];
    after.push(
      t.variableDeclaration('let', [t.variableDeclarator(id(over), t.booleanLiteral(false))]),
      constant(stop, t.arrowFunctionExpression([], t.blockStatement([t.ifStatement(id(over), t.returnStatement()), statement(t.assignmentExpression('=', id(over), t.booleanLiteral(true))), ...end]))),
      statement(t.callExpression(id('vue.onScopeDispose'), [id(stop)])),
      constant(scope.name, t.objectExpression([property('stop', id(stop))])),
    );
  } else after.push(constant(scope.name, t.objectExpression([property('stop', t.arrowFunctionExpression([], t.blockStatement(end)))])));

  const last = scope.runs.at(-1)?.statement ?? scope.declared;
  report.leftOut(scope.declared);
  for (const { statement: at, call, fn } of scope.runs) {
    report.took(at, call, fn, fn.body, ...(t.isBlockStatement(fn.body) ? fn.body.body : []));
    report.leftOut(call.callee);
    if (t.isBlockStatement(fn.body)) for (const x of fn.body.body) if (t.isExpressionStatement(x) && t.isCallExpression(x.expression) && vue(x.expression.callee) === 'onScopeDispose') report.took(x.expression, x.expression.callee);
  }
  return all.flatMap((x) => [...(x === scope.declared ? [] : (parts.get(x) ?? [x])), ...(x === last ? after : [])]);
}

/** Whether a statement calls a composable, or a hook of Vue that belongs to the scope. */
function makesOfItsOwn(x: t.Statement, vue: Vue): boolean {
  let found = false;
  t.traverseFast(x, (n) => {
    if (!t.isCallExpression(n)) return;
    const api = vue(n.callee);
    if (api !== null ? WATCHERS.has(api) || /^(?:on[A-Z]|effectScope$|watchSyncEffect$)/.test(api) : t.isIdentifier(n.callee) && /^use[A-Z]/.test(n.callee.name)) found = true;
  });
  return found;
}
