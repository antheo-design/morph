import * as t from '@babel/types';
import type { FormStep } from '../form/types.js';
import { asLatest } from '../form/names.js';
import { bare, childrenOf, isUse, isWriteCall, walk } from './forms.js';
import { asNewest } from './newest-refs.js';
import { reachOf } from './reach.js';
import type { Scope } from './scope.js';
import { shapeOf } from './shape.js';
import { MOVING_GLOBALS, NEW_EACH_TIME, READING_FUNCTIONS, READING_METHODS } from './standard.js';

/**
 * What a kept value or function sees of the component: for each name its dependency list leaves out, the moment the list
 * last changed. `useMemo(() => a + b, [a])` adds the newest `a` to the `b` of the last time `a` changed. Names that are
 * not in here are seen as they are.
 *
 * A name is written as in `State.still` (`cell:open`, `prop:label`, `derived:text`).
 */
export type Kept = ReadonlyMap<string, string>;

/** The moment the component was made: its first render in React, its setup elsewhere. */
export const START = 'start';

export const NOTHING_KEPT: Kept = new Map();

const cache = new WeakMap<Scope, Map<FormStep, Kept>>();

/** What the dependency list of a step leaves out although its code reads it. Empty when the step just follows. */
export function keptBy(step: Extract<FormStep, { kind: 'derived' | 'function' }>, scope: Scope): Kept {
  if (!step.deps) return NOTHING_KEPT;
  const mine = cache.get(scope) ?? new Map<FormStep, Kept>();
  cache.set(scope, mine);
  const known = mine.get(step);
  if (known) return known;
  const common = (n: string): string => scope.common(n);
  const listed = new Set(step.deps === 'mount' ? [] : step.deps.map((d) => shapeOf(d, common)));
  const moment = step.deps === 'mount' ? START : `kept until ${[...listed].sort().join()}`;
  const left = leftOut(step.kind === 'derived' ? step.value : step.node, scope, listed);
  const kept: Kept = new Map([...left].map((name) => [name, moment]));
  mine.set(step, kept);
  return kept;
}

/** The names that can change, are read by the code and are not among those listed. */
export function leftOut(code: t.Node, scope: Scope, listed: ReadonlySet<string> = new Set()): Set<string> {
  const out = new Set<string>();
  const inside = new Map<string, boolean>();
  const { written } = reachOf(scope);
  const common = (n: string): string => scope.common(n);

  /** Whether anything in the code is left out. */
  const visit = (node: t.Node, parent: t.Node | null): boolean => {
    if (t.isTSType(node) || t.isTSTypeAnnotation(node)) return false;
    // the cell of a write is not read, and `$latest` gives the newest value whatever the list says
    if (asLatest(node) !== null || asNewest(node)) return false;
    if (isWriteCall(node)) return node.arguments.slice(1).map((a) => visit(a, node)).some(Boolean);
    if ((t.isIdentifier(node) || t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) && listed.has(shapeOf(node, common))) return false;
    if (!t.isIdentifier(node)) return childrenOf(node).map((c) => visit(c, node)).some(Boolean);
    if (!isUse(node, parent)) return false;
    const named = scope.lookup(node.name);
    const key = `${named.kind}:${named.name}`;
    switch (named.kind) {
      case 'cell':
        if (!written.has(named.name)) return false;
        out.add(key);
        return true;
      case 'prop':
      case 'rest':
      case 'context':
      case 'hook':
        out.add(key);
        return true;
      case 'derived':
      case 'taken':
      case 'function': {
        const before = inside.get(key);
        if (before !== undefined) return before;
        // one that leads back to itself leaves out what is found on the way, which is found anyway
        inside.set(key, false);
        const found = visit(named.kind === 'function' ? named.node : named.step.value, null);
        inside.set(key, found);
        if (found) out.add(key);
        return found;
      }
      default:
        return false;
    }
  };
  visit(code, null);
  return out;
}

/** `Date.now` for the member of that name, with or without `window` before it; empty for anything that is no such path. */
function pathOf(node: t.Node): string {
  if (t.isIdentifier(node)) return node.name;
  if (!(t.isMemberExpression(node) || t.isOptionalMemberExpression(node)) || node.computed || !t.isIdentifier(node.property)) return '';
  const object = pathOf(bare(node.object));
  return object === 'window' || object === 'globalThis' ? node.property.name : object && `${object}.${node.property.name}`;
}

/** Whether code gives something else each time it is worked out: the clock, chance, what the page looks like. */
export function isMoving(code: t.Node, scope: Scope): boolean {
  let moving = false;
  const seen = new Set<string>();
  const visit = (root: t.Node): void =>
    walk(root, (n, parent) => {
      if (t.isNewExpression(n) && t.isIdentifier(n.callee, { name: 'Date' }) && !n.arguments.length) moving = true;
      // also when it is only handed on: whoever gets `Date.now` calls it
      if (NEW_EACH_TIME.has(pathOf(n))) moving = true;
      if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && READING_FUNCTIONS.has(pathOf(bare(n.callee)))) moving = true;
      if (t.isIdentifier(n) && isUse(n, parent) && !seen.has(n.name)) {
        seen.add(n.name);
        const named = scope.lookup(n.name);
        if (named.kind === 'derived' || named.kind === 'taken') visit(named.step.value);
        if (named.kind === 'function') visit(named.node);
      }
      return !moving;
    });
  visit(code);
  return moving;
}

const untold = new WeakMap<t.Node, boolean>();

/** Whether code that is worked out while rendering reads what changes without a render: also what a ref holds, or the page. */
export function readsUntold(code: t.Node, scope: Scope): boolean {
  const known = untold.get(code);
  if (known !== undefined) return known;
  const found = isMoving(code, scope) || looksAround(code, scope);
  untold.set(code, found);
  return found;
}

function looksAround(code: t.Node, scope: Scope): boolean {
  let found = false;
  walk(code, (n, parent) => {
    if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && t.isMemberExpression(bare(n.callee))) {
      const { property } = bare(n.callee) as t.MemberExpression;
      if (t.isIdentifier(property) && READING_METHODS.has(property.name)) found = true;
    }
    // `typeof window` only asks where the code runs
    if (t.isIdentifier(n) && isUse(n, parent) && !t.isUnaryExpression(parent, { operator: 'typeof' })) {
      const { kind } = scope.lookup(n.name);
      if (kind === 'element' || kind === 'box' || (kind === 'global' && (MOVING_GLOBALS.has(n.name) || ['window', 'document', 'location', 'localStorage', 'sessionStorage', 'performance'].includes(n.name)))) found = true;
    }
    return !found;
  });
  return found;
}

/** Whether code calls something the checker does not see into, which could give another value each time. */
function callsOutside(code: t.Node, scope: Scope): boolean {
  let calls = false;
  walk(code, (n) => {
    if (!t.isCallExpression(n) && !t.isOptionalCallExpression(n) && !t.isNewExpression(n)) return !calls;
    let at = bare(n.callee);
    while (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) at = bare(at.object);
    if (t.isIdentifier(at) && ['import', 'module', 'prop', 'hook', 'context', 'function'].includes(scope.lookup(at.name).kind)) calls = true;
    return !calls;
  });
  return calls;
}

const firsts = new WeakMap<Scope, Map<string, t.Expression | null>>();

/**
 * What a piece of state holds for good because nothing ever writes it: the value it starts with. `null` when it is
 * written, or when it starts with something that is another value each time it is worked out, so that two of them must not
 * be taken for one.
 */
export function onlyValue(cell: string, scope: Scope): t.Expression | null {
  const mine = firsts.get(scope) ?? new Map<string, t.Expression | null>();
  firsts.set(scope, mine);
  const known = mine.get(cell);
  if (known !== undefined) return known;
  const step = scope.steps.find((s) => s.kind === 'cell' && scope.common(s.name) === cell);
  const init = step?.kind === 'cell' ? step.init : null;
  const value = init && !reachOf(scope).written.has(cell) && !isMoving(init, scope) && !callsOutside(init, scope) ? init : null;
  mine.set(cell, value);
  return value;
}

/**
 * Whether code takes a function out of what a hook of the project gave (`const setOpen = o[1]`) that is the same one for
 * good. Outside React a hook runs once for each component, so a function it declares and gives back never becomes another
 * one, and taking it out early is no different from asking for it each time.
 */
export function oneForGood(code: t.Expression, scope: Scope): boolean {
  const member = bare(code);
  if (!scope.file.live || !t.isMemberExpression(member)) return false;
  const object = bare(member.object);
  const step = t.isIdentifier(object) ? scope.steps.find((s) => s.kind === 'hook' && s.names.length === 1 && s.names[0] === object.name) : undefined;
  if (step?.kind !== 'hook' || (step.pattern && !t.isIdentifier(bare(step.pattern))) || !t.isIdentifier(step.call.callee)) return false;
  const hook = scope.file.hooks.get(step.call.callee.name);
  const key = nameOfKey(member.property, member.computed);
  const given = hook?.returns && key !== null ? memberWritten(bare(hook.returns), key) : null;
  if (!hook || !given) return false;
  return t.isIdentifier(given) ? hook.steps.some((s) => s.kind === 'function' && s.name === given.name && !s.deps) : t.isArrowFunctionExpression(given) || t.isFunctionExpression(given);
}

/** What stands for a member in a list or object written in place, when nothing else in it could be that member too. */
function memberWritten(of: t.Node, key: string): t.Node | null {
  if (t.isArrayExpression(of)) {
    const item = of.elements.some((e) => t.isSpreadElement(e)) ? null : of.elements[/^\d+$/.test(key) ? Number(key) : -1];
    return item ? bare(item) : null;
  }
  if (!t.isObjectExpression(of) || of.properties.some((p) => !t.isObjectProperty(p) || nameOfKey(p.key, p.computed) === null)) return null;
  const [given, ...more] = (of.properties as t.ObjectProperty[]).filter((p) => nameOfKey(p.key, p.computed) === key);
  return given && !more.length ? bare(given.value) : null;
}

const nameOfKey = (key: t.Node, computed: boolean): string | null =>
  t.isStringLiteral(key) || t.isNumericLiteral(key) ? String(key.value) : !computed && t.isIdentifier(key) ? key.name : null;
