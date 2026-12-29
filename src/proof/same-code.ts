import * as t from '@babel/types';
import { keptBy, readsUntold } from './follow.js';
import { objectsChangedBy } from './changed.js';
import { bare, isUse, walk } from './forms.js';
import { methodOf } from './given.js';
import { mayBeHeld, mayChangeHeld } from './held.js';
import type { Kit } from './kit.js';
import { reachOf, touchOf } from './reach.js';
import type { Env, Named, Scope } from './scope.js';
import { shapeOf } from './shape.js';
import { CALLBACK_METHODS } from './standard.js';
import type { Term } from './term.js';

/** A piece of code with the names it can see. */
export interface Code {
  node: t.Node;
  env: Env;
  /** what the locals around it hold */
  vars: ReadonlyMap<number, Term>;
}

/** Members only React's own event object has: the same code asks something else of a browser event. */
const OF_REACT_EVENTS = new Set(['nativeEvent', 'persist', 'isDefaultPrevented', 'isPropagationStopped']);

/**
 * Whether two pieces of code are the same as written, for code the runner cannot follow: a labelled loop, a generator, a
 * tagged template. Types, brackets and the names of locals are taken away first.
 *
 * The same words can still mean two things, because a plain read of state gives React the value of its render and the
 * other side the value of the moment. So the code may read no state that could be newer by then: none that it writes
 * itself, none at all after a wait or inside a function that runs later, and none that other code it calls could write.
 * `startsNow` says the code runs at the start of a turn; anything else may run at any time, where `still` names what
 * cannot have changed.
 */
export function sameCode(kit: Kit, a: Code, b: Code, startsNow: boolean, still: ReadonlySet<string> = new Set()): boolean {
  const met = new Set<string>();
  const same = (x: Code, y: Code): boolean => {
    const [na, nb] = [namesOf(x), namesOf(y)];
    if (!na || !nb || shapeOf(x.node, na.rename) !== shapeOf(y.node, nb.rename)) return false;
    // the component's own functions and values it uses are part of it
    return [...na.own].every(([name, code]) => {
      if (met.has(name)) return true;
      met.add(name);
      const other = nb.own.get(name);
      return !!other && same({ node: code, env: x.env.scope.root, vars: new Map() }, { node: other, env: y.env.scope.root, vars: new Map() });
    });
  };
  return same(a, b) && readsNothingNewer(b, startsNow, still) && !changesInPlace(a, kit) && !changesInPlace(b, kit);
}

/** Whether a value or function of the component is not simply the one of the newest state: a list keeps an older one, or it looked at the page. */
function isFromAnotherMoment(named: Named, scope: Scope): boolean {
  if (named.kind === 'derived') return keptBy(named.step, scope).size > 0 || readsUntold(named.step.value, scope);
  if (named.kind !== 'function') return false;
  const step = scope.steps.find((s) => s.kind === 'function' && s.name === named.own);
  return step?.kind === 'function' && keptBy(step, scope).size > 0;
}

/** How the code's outside names are written in its shape, and the component's own code behind them. */
function namesOf({ node, env, vars }: Code): { rename: (n: string) => string; own: Map<string, t.Node> } | null {
  const own = new Map<string, t.Node>();
  const { scope } = env;
  let known = true;
  const rename = (n: string): string => {
    const local = env.find(n);
    if (local) {
      const value = local.shared ? undefined : vars.get(local.id);
      if (!value) known = false;
      return `value ${value?.id}`;
    }
    const named = scope.lookup(n);
    if (named.kind === 'function') own.set(named.name, named.node);
    if (named.kind === 'derived' || named.kind === 'taken') own.set(named.name, named.step.value);
    if (named.kind === 'taken' || isFromAnotherMoment(named, scope)) known = false;
    return named.kind === 'module' || named.kind === 'import' ? scope.file.common(n) : `${named.kind === 'box' || named.kind === 'element' ? 'ref' : named.kind} ${named.name}`;
  };
  shapeOf(node, rename);
  return known ? { rename, own } : null;
}

function readsNothingNewer({ node, env }: Code, startsNow: boolean, still: ReadonlySet<string>): boolean {
  const { scope } = env;
  if (asksReact(node, scope)) return false;
  if (!scope.file.live) return true;
  const touch = touchOf(node, scope);
  const reads = [...[...touch.reads].map((n) => `cell:${n}`), ...touch.given];
  if (!reads.length) return true;
  if (runsLater(node, scope)) return false;
  if (!startsNow && !reads.every((k) => still.has(k))) return false;
  if ([...touch.reads].some((n) => touch.writes.has(n))) return false;
  if (!touch.calls) return true;
  const reach = reachOf(scope.owner);
  const written = [reach.outside, reach.children, ...reach.events.values()];
  if ([...touch.reads].some((n) => written.some((w) => w.writes.has(n)))) return false;
  return [...touch.given].every((k) => /^(prop|rest):/.test(k) && !scope.file.propsFollowParent);
}

/** Every piece of the component's own code that some code uses, itself included. */
function eachUsed(root: t.Node, scope: Scope, look: (code: t.Node) => void): void {
  const seen = new Set<string>();
  const visit = (code: t.Node): void => {
    look(code);
    walk(code, (n, parent) => {
      if (!t.isIdentifier(n) || !isUse(n, parent) || seen.has(n.name)) return;
      seen.add(n.name);
      const named = scope.lookup(n.name);
      if (named.kind === 'function') visit(named.node);
      else if (named.kind === 'derived' || named.kind === 'taken') visit(named.step.value);
    });
  };
  visit(root);
}

function asksReact(root: t.Node, scope: Scope): boolean {
  let asks = false;
  eachUsed(root, scope, (code) => walk(code, (n) => void ((t.isMemberExpression(n) || t.isOptionalMemberExpression(n)) && t.isIdentifier(n.property) && OF_REACT_EVENTS.has(n.property.name) && (asks = true))));
  return asks;
}

/** Whether the code may change something inside an object the component holds, which only some frameworks show. */
function changesInPlace({ node, env }: Code, kit: Kit): boolean {
  let changes = false;
  eachUsed(node, env.scope, (code) => {
    walk(code, (n) => {
      const method = t.isCallExpression(n) || t.isOptionalCallExpression(n) ? methodOf(bare(n.callee)) : null;
      for (const object of objectsChangedBy(n, env.scope)) if (method && bare(method.object) === object ? mayChangeHeld(method, env.scope, kit.taken) : mayBeHeld(object, env.scope, kit.taken)) changes = true;
      return !changes;
    });
  });
  return changes;
}

/** Whether some of the code runs after the turn it started in: after a wait, or in a function handed to other code. */
function runsLater(root: t.Node, scope: Scope): boolean {
  let later = false;
  const isNow = (fn: t.Node, parent: t.Node | null): boolean =>
    (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) && (parent.callee === fn || (t.isMemberExpression(parent.callee) && t.isIdentifier(parent.callee.property) && CALLBACK_METHODS.has(parent.callee.property.name)));
  eachUsed(root, scope, (code) =>
    walk(code, (n, parent) => {
      if (t.isAwaitExpression(n) || t.isYieldExpression(n) || (t.isForOfStatement(n) && n.await)) later = true;
      if (t.isFunction(n) && n !== code && !isNow(n, parent)) later = true;
      return !later;
    }),
  );
  return later;
}
