import * as t from '@babel/types';
import { bare, childrenOf, codeOf, eachViewCode, isUse } from './forms.js';
import type { Scope } from './scope.js';
import { ALWAYS_THERE, CANCELS, QUIET_METHODS } from './standard.js';

/** What the cleanup of an effect is known to end, read off the effect's code. */
export interface Ended {
  /** functions that are never called again once the cleanup has run, wherever the effect hands them over */
  callbacks: ReadonlySet<t.Node>;
  /** a local the cleanup writes and nothing else does: while it has its first value, the cleanup has not run */
  flag: { name: string; first: boolean } | null;
}

/** Where an effect keeps the id of what it started: a local of its own, or a ref of the component. */
interface Slot { name: string; ref: boolean }
type Fn = t.Function;
type Cleanup = t.ArrowFunctionExpression | t.FunctionExpression;

/**
 * Reads two habits of effects whose cleanup does not simply take away the one thing the effect started. Anything
 * written in another way gives nothing, and then nothing is taken to be stopped.
 *
 *   let stopped = false;
 *   load(id).then((x) => { if (!stopped) show(x) });
 *   return () => { stopped = true };
 *
 * The callback runs whatever the cleanup did, and asks. Where the answer is that the cleanup has not run, nothing the
 * effect runs again for has changed since it ran.
 */
export function endedBy(body: t.BlockStatement, scope: Scope): Ended {
  const last = body.body.at(-1);
  const cleanup = t.isReturnStatement(last) && last.argument ? bare(last.argument) : null;
  if (!t.isArrowFunctionExpression(cleanup) && !t.isFunctionExpression(cleanup)) return { callbacks: new Set(), flag: null };
  const { ids, written } = surely(cleanup);
  return { callbacks: oneAtATime(body, cleanup, ids, scope), flag: written.map((w) => flagOf(body, w)).find((f) => f !== null) ?? null };
}

function flagOf(body: t.BlockStatement, { name, value }: { name: string; value: t.Expression }): Ended['flag'] {
  if (!declaresOnce(body, name)) return null;
  const made = body.body.flatMap((s) => (t.isVariableDeclaration(s) ? s.declarations : [])).find((d) => t.isIdentifier(d.id, { name }));
  const [first, after] = [made?.init ? truthOf(made.init) : null, truthOf(value)];
  if (first === null || after === null || first === after) return null;
  let writes = 0;
  each(body, (n) => {
    const target = t.isAssignmentExpression(n) || t.isForOfStatement(n) || t.isForInStatement(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
    if (target && !t.isVariableDeclaration(target) && name in t.getBindingIdentifiers(target, false, true)) writes++;
  });
  return writes === 1 ? { name, first } : null;
}

/** Whether a constant is truthy; null for anything that is not one. */
function truthOf(raw: t.Node): boolean | null {
  const n = bare(raw);
  if (isEmpty(n)) return false;
  return t.isBooleanLiteral(n) || t.isNumericLiteral(n) || t.isStringLiteral(n) ? !!n.value : null;
}

/**
 * The callbacks of an effect that never outlive it, for effects of this kind:
 *
 *   let frame;
 *   const draw = () => { …; frame = requestAnimationFrame(draw) };
 *   frame = requestAnimationFrame(draw);
 *   return () => cancelAnimationFrame(frame);
 *
 * A run of `draw` starts the next one, so no single run of the effect shows all of them. The argument is about the
 * variable: at most one callback is waiting at any time, and the variable always holds its id. The effect starts one.
 * When it runs it is no longer waiting, and starts at most one more, whose id it stores in the same place. Nothing else
 * writes the variable while one waits. So when the cleanup clears it, nothing is left.
 */
function oneAtATime(body: t.BlockStatement, cleanup: Cleanup, ids: { slot: Slot; start: string }[], scope: Scope): ReadonlySet<t.Node> {
  const out = new Set<t.Node>();
  const browsers = (name: string): boolean => scope.lookup(name).kind === 'global' && !contains(body, (n) => (t.isVariableDeclarator(n) || t.isFunction(n)) && Object.keys(t.getBindingIdentifiers(n)).includes(name));
  for (const { slot, start } of ids) {
    // a repeating timer goes on waiting while its callback runs, so one that starts another is two
    if (start === 'setInterval' || ![...CANCELS].every(([stop, begin]) => begin !== start || (browsers(stop) && browsers(begin)))) continue;
    waiting(body, cleanup, slot, start, scope)?.forEach((f) => out.add(f));
  }
  return out;
}

/**
 * What a cleanup does on every way through it: the ids it clears, by where they are kept and what starts such a thing,
 * and the variables it gives a constant.
 */
function surely(cleanup: Cleanup): { ids: { slot: Slot; start: string }[]; written: { name: string; value: t.Expression }[] } {
  const ids: { slot: Slot; start: string }[] = [];
  const written: { name: string; value: t.Expression }[] = [];
  for (const s of t.isBlockStatement(cleanup.body) ? cleanup.body.body : [cleanup.body]) {
    const known = cancelled(s);
    // an id that was written over first is not the one that is cleared
    if (known && !written.some((w) => w.name === known.slot.name)) ids.push(known);
    if (known) continue;
    const e = t.isExpressionStatement(s) ? bare(s.expression) : s;
    if (t.isAssignmentExpression(e, { operator: '=' }) && t.isIdentifier(e.left) && isConstant(e.right)) written.push({ name: e.left.name, value: e.right });
    // what may fail or leave keeps the rest from being done
    else if (!isQuiet(e)) break;
  }
  return { ids, written };
}

/** `clearTimeout(id)`, alone or behind `if (id)` or `if (id !== null)`: an id is a number above 0. */
function cancelled(statement: t.Node): { slot: Slot; start: string } | null {
  const s = t.isExpressionStatement(statement) ? bare(statement.expression) : statement;
  if (t.isIfStatement(s) && !s.alternate) {
    const only = t.isBlockStatement(s.consequent) ? (s.consequent.body.length === 1 ? s.consequent.body[0]! : null) : s.consequent;
    const inner = only && cancelled(only);
    const asked = t.isBinaryExpression(s.test) && /^!==?$/.test(s.test.operator) && isEmpty(s.test.right) ? s.test.left : s.test;
    const slot = slotOf(asked);
    return inner && slot?.name === inner.slot.name && slot.ref === inner.slot.ref ? inner : null;
  }
  const start = t.isCallExpression(s) ? CANCELS.get(calleeName(s) ?? '') : undefined;
  const slot = t.isCallExpression(s) && start ? slotOf(s.arguments[0]) : null;
  return slot && start ? { slot, start } : null;
}

function isEmpty(raw: t.Node): boolean {
  const n = bare(raw);
  return t.isNullLiteral(n) || t.isIdentifier(n, { name: 'undefined' }) || t.isNumericLiteral(n, { value: 0 });
}

function isConstant(raw: t.Node): boolean {
  const n = bare(raw);
  return isEmpty(n) || (t.isLiteral(n) && !t.isTemplateLiteral(n));
}

/** A call that cannot fail (`window.removeEventListener(…)`). */
function isQuiet(e: t.Node): boolean {
  if (!t.isCallExpression(e) || !t.isMemberExpression(e.callee) || e.callee.computed) return false;
  const { object, property } = e.callee;
  const plain = e.arguments.every((a) => t.isIdentifier(a) || isConstant(a));
  return plain && t.isIdentifier(object) && ALWAYS_THERE.has(object.name) && t.isIdentifier(property) && QUIET_METHODS.has(property.name);
}

/** The name of a function of the browser, called alone or through `window`. */
function calleeName(call: t.CallExpression): string | null {
  const c = bare(call.callee);
  if (t.isIdentifier(c)) return c.name;
  return t.isMemberExpression(c) && !c.computed && t.isIdentifier(c.object, { name: 'window' }) && t.isIdentifier(c.property) ? c.property.name : null;
}

function slotOf(raw: t.Node | null | undefined): Slot | null {
  const n = raw && bare(raw);
  if (t.isIdentifier(n)) return { name: n.name, ref: false };
  return t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object) && t.isIdentifier(n.property, { name: 'current' }) ? { name: n.object.name, ref: true } : null;
}

type Visit = (n: t.Node, at: { parent: t.Node | null; fn: Fn | null; again: boolean }) => void;

/** Every node of some code with the function it stands in (null outside of any) and whether a loop is around it there. */
function each(root: t.Node, visit: Visit): void {
  const go = (n: t.Node, parent: t.Node | null, fn: Fn | null, again: boolean): void => {
    if (t.isTSType(n) || t.isTSTypeAnnotation(n)) return;
    visit(n, { parent, fn, again });
    const inner = t.isFunction(n);
    for (const c of childrenOf(n)) go(c, n, inner ? n : fn, inner ? false : again || t.isLoop(n));
  };
  go(root, null, null, false);
}

/**
 * The callbacks whose ids go through the slot, when at most one of them is ever waiting; null when that cannot be told.
 * A way through the effect that ends without giving the cleanup stops nothing; the comparer sees to that (withStopped).
 */
function waiting(body: t.BlockStatement, cleanup: Cleanup, slot: Slot, start: string, scope: Scope): Set<t.Node> | null {
  const isSlot = (n: t.Node | null | undefined): boolean => {
    const s = slotOf(n);
    return !!s && s.name === slot.name && s.ref === slot.ref;
  };
  const helpers = onlyFor(body, scope);
  const all = [body, ...helpers.values()];
  if (slot.ref ? scope.lookup(slot.name).kind !== 'box' || writtenElsewhere(all, slot, scope) : !declaresOnce(body, slot.name)) return null;

  // the functions the effect names for itself, once, and those of the component that are there for it alone
  const named = new Map<string, Fn>(helpers);
  for (const s of body.body) {
    if (t.isFunctionDeclaration(s) && s.id) named.set(s.id.name, s);
    if (t.isVariableDeclaration(s, { kind: 'const' })) for (const d of s.declarations) if (t.isIdentifier(d.id) && d.init && t.isFunction(bare(d.init))) named.set(d.id.name, bare(d.init) as Fn);
  }

  /** calls of the scheduler whose id is stored, with the function they stand in */
  const starts: { fn: Fn | null; again: boolean; callback: Fn; at: number }[] = [];
  /** other values it is given, which is no harm while nothing waits */
  const others: { fn: Fn | null; at: number }[] = [];
  const passed = new Set<t.Node>();
  let known = true;
  /** how far the code is, in the order it is written: without loops also the order it runs in */
  let at = 0;
  const eachOf = (visit: Visit): void => all.forEach((root) => each(root, visit));
  eachOf((n, { fn, again }) => {
    at++;
    const [left, right] = t.isAssignmentExpression(n) ? [n.left, n.right] : t.isVariableDeclarator(n) ? [n.id, n.init] : [null, null];
    if (t.isUpdateExpression(n) && isSlot(n.argument)) known = false;
    if ((t.isAssignmentExpression(n) || t.isForOfStatement(n) || t.isForInStatement(n)) && !isSlot(n.left) && contains(n.left, isSlot)) known = false;
    if (!left || !isSlot(left)) return;
    // starting out empty loses no id, and neither does forgetting it once it is cleared
    const empty = !right || isConstant(right);
    if (empty && (t.isVariableDeclarator(n) || fn === cleanup)) return;
    const call = right && bare(right);
    const first = t.isCallExpression(call) && calleeName(call) === start && (!t.isAssignmentExpression(n) || n.operator === '=') ? bare(call.arguments[0] ?? t.nullLiteral()) : null;
    const callback = t.isIdentifier(first) ? named.get(first.name) : t.isFunction(first) ? first : undefined;
    if (!first && !again && t.isAssignmentExpression(n) && !contains(n.right, isCalling)) return void others.push({ fn, at });
    if (!callback || callback.async || callback.generator) return void (known = false);
    passed.add(first!);
    starts.push({ fn, again, callback, at });
  });
  if (!known || !starts.length) return null;

  const callbacks = new Set<Fn>(starts.map((s) => s.callback));
  // only the effect itself and the callbacks start one, each at most one in a run
  if (starts.some((s) => s.again || (s.fn && !callbacks.has(s.fn)))) return null;
  for (const f of callbacks) if (starts.filter((s) => s.fn === f).length > 1) return null;

  // a callback runs when its time comes, or because the effect calls it while nothing is waiting yet
  const begun = starts.filter((s) => !s.fn).map((s) => s.at);
  at = 0;
  eachOf((n, { parent, fn, again }) => {
    at++;
    if (!t.isIdentifier(n) || !isUse(n, parent) || !callbacks.has(named.get(n.name) as Fn) || passed.has(n)) return;
    if ((t.isVariableDeclarator(parent) && parent.id === n) || (t.isFunctionDeclaration(parent) && parent.id === n)) return;
    if (t.isCallExpression(parent) && parent.callee === n && !fn && !again) begun.push(at);
    else known = false;
  });
  if (!known || begun.length !== 1) return null;
  // a callback that runs is not waiting any more, and before the effect starts one nothing is: until then no id is lost
  const isEarly = (o: { fn: Fn | null; at: number }): boolean => (o.fn ? callbacks.has(o.fn) && starts.every((s) => s.fn !== o.fn || o.at < s.at) : o.at < begun[0]!);
  return others.every(isEarly) ? callbacks : null;
}

const isCalling = (n: t.Node): boolean => t.isCallExpression(n) || t.isOptionalCallExpression(n) || t.isNewExpression(n) || t.isTaggedTemplateExpression(n) || t.isAwaitExpression(n) || t.isYieldExpression(n);

/**
 * The functions of a component that only this effect uses, in its own code or in each other. The loop of an animation is
 * often written as one: `const draw = useCallback(() => { …; frame.current = requestAnimationFrame(draw) }, [size])`.
 */
function onlyFor(body: t.BlockStatement, scope: Scope): Map<string, Fn> {
  const out = new Map<string, Fn>();
  for (const s of scope.steps) if (s.kind === 'function') out.set(s.name, s.node);
  const uses = (root: t.Node, name: string): boolean => {
    let found = false;
    each(root, (n, { parent }) => void (found ||= t.isIdentifier(n, { name }) && isUse(n, parent)));
    return found;
  };
  const codes = scope.steps.flatMap((s) => (s.kind === 'effect' && s.body === body ? [] : codeOf(s)));
  if ('view' in scope.of) eachViewCode([scope.of.view], (code) => void codes.push(code));
  if ('returns' in scope.of && scope.of.returns) codes.push(scope.of.returns);
  const names = (root: t.Node): Set<string> => {
    const made = new Set<string>();
    each(root, (n) => {
      if (t.isVariableDeclarator(n) || t.isFunction(n) || t.isCatchClause(n)) Object.keys(t.getBindingIdentifiers(n)).forEach((x) => made.add(x));
    });
    return made;
  };
  const locals = names(body);
  for (let before = -1; before !== out.size; ) {
    before = out.size;
    for (const [name, node] of out) {
      const mine = [...out.values()];
      const shadowed = locals.has(name) || mine.some((f) => names(f).has(name)) || [...locals].some((l) => uses(node, l));
      if (shadowed || codes.some((c) => !mine.includes(c as Fn) && uses(c, name))) out.delete(name);
    }
  }
  return out;
}

function contains(root: t.Node, test: (n: t.Node) => boolean): boolean {
  let found = false;
  each(root, (n) => void (found ||= test(n)));
  return found;
}

/** Whether a name is declared once in the whole body, so that every use of it means the same variable. */
function declaresOnce(body: t.BlockStatement, name: string): boolean {
  let count = 0;
  each(body, (n) => {
    if (t.isVariableDeclarator(n) || t.isFunctionDeclaration(n) || t.isCatchClause(n) || t.isFunction(n)) {
      const names = t.isVariableDeclarator(n) ? [n.id] : t.isCatchClause(n) ? [n.param] : [...(t.isFunctionDeclaration(n) ? [n.id] : []), ...n.params];
      for (const p of names) if (p && name in t.getBindingIdentifiers(p)) count++;
    }
  });
  return count === 1 && body.body.some((s) => t.isVariableDeclaration(s) && s.declarations.some((d) => t.isIdentifier(d.id, { name })));
}

/** Whether a ref is written anywhere in the component but in this code: that could store an id over the one it holds. */
function writtenElsewhere(own: readonly t.Node[], slot: Slot, scope: Scope): boolean {
  let found = false;
  const look = (root: t.Node): void =>
    each(root, (n, { parent }) => {
      if (!t.isIdentifier(n, { name: slot.name }) || !isUse(n, parent)) return;
      const only = t.isMemberExpression(parent) && parent.object === n && t.isIdentifier(parent.property, { name: 'current' });
      if (!only) found = true;
    });
  const writes = (root: t.Node): boolean => contains(root, (n) => (t.isAssignmentExpression(n) && slotOf(n.left)?.name === slot.name) || (t.isUpdateExpression(n) && slotOf(n.argument)?.name === slot.name));
  for (const s of scope.steps) {
    for (const code of codeOf(s)) {
      look(code);
      if (!own.includes(code) && writes(code)) found = true;
    }
  }
  if ('view' in scope.of) {
    eachViewCode([scope.of.view], (code) => {
      look(code);
      if (writes(code)) found = true;
    });
  }
  if ('returns' in scope.of && scope.of.returns) look(scope.of.returns);
  return found;
}
