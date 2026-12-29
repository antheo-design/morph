import * as t from '@babel/types';
import { isFromElsewhere, isOfPage } from './receivers.js';
import { ALWAYS_THERE, CALLBACK_METHODS, CHANGING_METHODS, DATA_ONLY_METHODS, FIRES, METHOD_RESULTS, QUIET_METHODS, READING_METHODS, SCHEDULERS, SCHEDULING_METHODS, SHARED_WORDS, WINDOW_NAMES } from './standard.js';
import { LATEST } from '../form/names.js';
import { bare, codeOf, eachViewCode, isLatestCall, isUse, isWriteCall, walk } from './forms.js';
import { asNewest } from './newest-refs.js';
import { heldBy, localValues, rootOf, type Values, withValues } from './local-values.js';
import type { Scope } from './scope.js';

/** Which of the component's state a piece of code can read and write, functions it calls included. */
export interface Touch {
  /** read plainly: the render's value in React, the value of that moment elsewhere */
  reads: Set<string>;
  /** read as the newest value on every side (`$latest`, `ref.current`) */
  latest: Set<string>;
  writes: Set<string>;
  /** what comes from outside and is read (`prop:label`, `context:theme`), by the names of `State.still` */
  given: Set<string>;
  /** calls that may lead to code outside the component */
  calls: boolean;
}

const none = (): Touch => ({ reads: new Set(), latest: new Set(), writes: new Set(), given: new Set(), calls: false });
const join = (into: Touch, from: Touch): void => {
  for (const key of ['reads', 'latest', 'writes', 'given'] as const) for (const n of from[key]) into[key].add(n);
  into.calls ||= from.calls;
};

/**
 * Whom the component hands its functions to, and so what can happen to its state while other code runs.
 *
 * `onChange?.(next)` runs code nobody here can see. What can that code do to this component before it returns?
 * - It can call every function the component gave away: what `expose` puts on a ref, what a context provides, what was
 *   passed as an argument to unknown code. Each of those may write state, so after the call the newest value of that
 *   state is unknown (`after…` in run.ts). React still reads its render's value afterwards; Vue, Svelte and Angular read
 *   the unknown one. The two differ, and a live read there is never proved.
 * - It can also look: a function given away that reads state sees what was just written on the live side and the old
 *   render's value in React. So a call records what such functions would see at that moment (`Outcome.seen`), and the two
 *   sides must agree on it.
 * - In Svelte it can change the component's props at once, since a prop reads the parent's own state. In Vue and Angular
 *   new props arrive with the parent's next render, after the turn.
 * - It cannot reach the component's state in any other way than by making the browser fire an event at one of the
 *   component's own elements while it runs. The proof takes for granted that a function prop does not do that; when the
 *   component's own code does it (`ref.current.focus()`), the handlers for those events count as called.
 */
export interface Reach {
  /** functions unknown code holds */
  outside: Touch;
  /** functions given to components in the view; a component's ref can call them */
  children: Touch;
  /** handlers by event name, of elements and of listeners added in code */
  events: ReadonlyMap<string, Touch>;
  /** refs that hold a component's handle, not an element */
  handles: ReadonlySet<string>;
  /** every cell and box that is written anywhere */
  written: ReadonlySet<string>;
  /** what the values a hook gives back are made of. They are no functions, so only the code that has them can look (looks.ts) */
  shown: ReadonlySet<string>;
}

const NO_LOCALS: Values = new Map();
const cache = new WeakMap<Scope, Reach>();

export function reachOf(scope: Scope): Reach {
  const known = cache.get(scope);
  if (known) return known;
  const outside = none();
  const children = none();
  const events = new Map<string, Touch>();
  const all = none();
  const handles = new Set<string>();
  const shown = new Set<string>();
  const event = (name: string, code: t.Node): void => {
    const touch = events.get(name) ?? none();
    join(touch, touchOf(code, scope));
    events.set(name, touch);
  };
  const givenAway = (root: t.Node): void => {
    const locals = localValues(root);
    const out = (value: t.Node, to = outside): void => {
      if (holdsFunction(value, scope, locals)) for (const code of withValues(value, locals)) join(to, touchOf(code, scope));
    };
    walk(root, (node) => {
      if (t.isAssignmentExpression(node) && t.isMemberExpression(node.left)) {
        const start = rootOf(node.left);
        const { kind } = t.isIdentifier(start) ? scope.lookup(start.name) : { kind: null };
        // what the component's own ref holds is only read by its own code, unless the ref itself is handed on
        if (kind !== 'box' && kind !== 'element') out(node.right);
      }
      if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node) && !t.isNewExpression(node)) return;
      if (isWriteCall(node) || isLatestCall(node) || asNewest(node)) return;
      const callee = bare(node.callee);
      const method = (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) ? callee.property.name : null;
      const [first, second] = node.arguments;
      const page = method !== null && isOfPage((callee as t.MemberExpression).object, scope, locals);
      if (method === 'addEventListener' && t.isStringLiteral(first) && second) {
        event(first.value, second);
        // what keeps the listener may be somebody's own emitter, which any call of theirs can set off
        return page ? undefined : out(second);
      }
      const later = method !== null && (SCHEDULERS.has(method) || (SCHEDULING_METHODS.has(method) && (page || !SHARED_WORDS.has(method))));
      const atOnce = method !== null && CALLBACK_METHODS.has(method) && !isFromElsewhere((callee as t.MemberExpression).object, scope);
      if (t.isNewExpression(node) ? t.isIdentifier(callee) && /Observer$/.test(callee.name) : later || atOnce || (t.isIdentifier(callee) && SCHEDULERS.has(callee.name))) return;
      for (const arg of node.arguments) out(arg);
    });
  };
  for (const step of scope.steps) {
    for (const code of codeOf(step)) {
      join(all, touchOf(code, scope));
      givenAway(code);
    }
    if (step.kind === 'expose') join(outside, touchOf(step.members, scope));
    if (step.kind === 'provide') join(outside, touchOf(step.value, scope));
  }
  if ('returns' in scope.of && scope.of.returns) {
    join(all, touchOf(scope.of.returns, scope));
    for (const part of partsGiven(scope.of.returns, scope)) {
      const touch = touchOf(part, scope);
      if (holdsFunction(part, scope)) join(outside, touch);
      else for (const n of [...touch.reads, ...touch.latest]) shown.add(n);
    }
  }
  if ('view' in scope.of) {
    eachViewCode([scope.of.view], (code, use) => {
      const touch = touchOf(code, scope);
      join(all, touch);
      if (use.kind === 'ref' && use.node.kind === 'component') for (const n of touch.latest) handles.add(n);
      if (use.kind === 'ref' && use.node.kind === 'component' && t.isIdentifier(bare(code))) handles.add(scope.common((bare(code) as t.Identifier).name));
      if (use.kind === 'event' && use.node.kind === 'element') event(use.name, code);
      else if (use.node.kind === 'component' && (use.kind === 'event' || use.kind === 'attr') && holdsFunction(code, scope)) join(children, touch);
      if (use.kind !== 'event') givenAway(code);
      else walk(code, (node) => void (t.isFunction(node) && givenAway(node.body)));
    });
  }
  const reach: Reach = { outside, children, events, handles, written: all.writes, shown };
  cache.set(scope, reach);
  return reach;
}

/** The members of what a hook gives back, one by one where it is a list or object written out: a value is no function because another member is one. */
function partsGiven(code: t.Expression, scope: Scope, depth = 0): t.Node[] {
  const node = bare(code);
  const inside = (all: (t.Node | null)[]): t.Node[] => all.flatMap((x) => (x === null ? [] : t.isExpression(x) ? partsGiven(x, scope, depth + 1) : [x]));
  if (t.isArrayExpression(node)) return inside(node.elements);
  if (t.isObjectExpression(node) && node.properties.every((p) => t.isObjectProperty(p))) return inside(node.properties.map((p) => (p as t.ObjectProperty).value));
  const named = t.isIdentifier(node) && depth < 8 ? scope.lookup(node.name) : null;
  return named?.kind === 'derived' ? partsGiven(named.step.value, scope, depth + 1) : [node];
}

/**
 * Whether a value is a function of the component, or may hold one: by the names it goes through, the objects it is put
 * in, or as what a function of the component gives back. `locals` are the names of the code the value stands in. What a
 * list method gives back is data.
 */
export function holdsFunction(node: t.Node, scope: Scope, locals: Values = NO_LOCALS): boolean {
  const seen = new Set<t.Node>();
  const held = heldBy(scope);
  // every node is looked at once; one that leads back to itself holds what its other ways lead to
  const look = (at: t.Node): boolean => {
    if (seen.has(at)) return false;
    seen.add(at);
    let found = false;
    walk(at, (n, parent) => {
      if (t.isFunction(n)) found = true;
      else if (t.isIdentifier(n) && isUse(n, parent)) {
        const named = scope.lookup(n.name);
        if (named.kind === 'function' || named.kind === 'dispatch') found = true;
        else if (named.kind === 'derived' || named.kind === 'taken') found = look(named.step.value);
        found ||= [...(locals.get(n.name) ?? []), ...(held.get(n.name) ?? [])].some(look);
      } else if (isWriteCall(n) || isLatestCall(n)) {
        // the newest state is what the state holds; a write gives nothing
        if (t.isIdentifier(n.callee, { name: LATEST })) found = n.arguments.some(look);
        return false;
      } else if (t.isCallExpression(n) || t.isOptionalCallExpression(n)) {
        const callee = bare(n.callee);
        const named = t.isIdentifier(callee) ? scope.lookup(callee.name) : null;
        const own = t.isFunction(callee) ? callee : named?.kind === 'function' ? named.node : null;
        if (own) {
          // calling a function hands on what it gives, not the function
          found = look(own.body) || n.arguments.some(look);
          return false;
        }
        const method = (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property) ? callee.property.name : null;
        // the browser keeps the function and gives back a number to stop it by
        if (SCHEDULERS.has(method ?? (t.isIdentifier(callee) && named?.kind === 'global' ? callee.name : ''))) return false;
        if (!method || !CALLBACK_METHODS.has(method)) return !found;
        // the function given to `filter` is called at once and not kept; only what it is called on goes on
        found = look((callee as t.MemberExpression).object);
        return false;
      }
      return !found;
    });
    return found;
  };
  return look(node);
}

/** Whether a node calls code that is not the component's own and not the language's. */
function leadsOutside(node: t.Node, scope: Scope): boolean {
  if (t.isNewExpression(node)) return !t.isIdentifier(node.callee) || scope.lookup(node.callee.name).kind !== 'global';
  if (t.isTaggedTemplateExpression(node)) return true;
  if (!t.isCallExpression(node) && !t.isOptionalCallExpression(node)) return false;
  let at = bare(node.callee);
  if ((t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) && !at.computed && t.isIdentifier(at.property)) {
    const { name } = at.property;
    if (QUIET_METHODS.has(name) && !SHARED_WORDS.has(name)) return false;
    if (SHARED_WORDS.has(name) && isOfPage(at.object, scope, new Map())) return FIRES.has(name);
    // an object from elsewhere may have a function of its own by such a name (`router.push`, `api.get`)
    const elsewhere = isFromElsewhere(at.object, scope);
    if (METHOD_RESULTS.has(name) && !(elsewhere && DATA_ONLY_METHODS.has(name))) return false;
    if ((CHANGING_METHODS.has(name) || READING_METHODS.has(name)) && !elsewhere) return false;
  }
  while (t.isMemberExpression(at) || t.isOptionalMemberExpression(at)) at = bare(at.object);
  if (!t.isIdentifier(at)) return !t.isFunction(at);
  const { kind } = scope.lookup(at.name);
  // a local of the code may hold anything, also what a parent gave
  return kind === 'global' ? !WINDOW_NAMES.has(at.name) && !ALWAYS_THERE.has(at.name) : kind !== 'function' && kind !== 'dispatch';
}

const touched = new WeakMap<Scope, Map<t.Node, Touch>>();

/** What a piece of code touches, with the component's functions and derived values it uses followed. */
export function touchOf(node: t.Node, scope: Scope): Touch {
  const mine = touched.get(scope) ?? new Map<t.Node, Touch>();
  touched.set(scope, mine);
  const known = mine.get(node);
  if (known) return known;
  const out = none();
  const seen = new Set<string>();
  // a function that is kept in state, in a ref or under a name of the view is used wherever that is read
  const kept = (name: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const v of heldBy(scope).get(name) ?? []) if (holdsFunction(v, scope)) visit(v);
  };
  const visit = (root: t.Node): void =>
    walk(root, (n, parent) => {
      if (isWriteCall(n) || isLatestCall(n)) {
        const cell = n.arguments[0];
        if (t.isIdentifier(cell)) (isWriteCall(n) ? out.writes : out.latest).add(scope.common(cell.name));
        for (const rest of n.arguments.slice(1)) visit(rest);
        return false;
      }
      if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.property, { name: 'current' }) && t.isIdentifier(n.object)) {
        const named = scope.lookup(n.object.name);
        if (named.kind === 'box' || named.kind === 'element') {
          const target = (t.isAssignmentExpression(parent) && parent.left === n) || t.isUpdateExpression(parent);
          if (target) out.writes.add(named.name);
          if (!target || t.isUpdateExpression(parent) || (t.isAssignmentExpression(parent) && parent.operator !== '=')) out.latest.add(named.name);
          if (!target) kept(n.object.name);
          return false;
        }
      }
      if (!asNewest(n) && leadsOutside(n, scope)) out.calls = true;
      if (!t.isIdentifier(n) || !isUse(n, parent)) return true;
      const named = scope.lookup(n.name);
      if (named.kind === 'prop' || named.kind === 'rest' || named.kind === 'context' || named.kind === 'hook') out.given.add(`${named.kind}:${named.name}`);
      if (named.kind === 'cell') out.reads.add(named.name);
      if (named.kind === 'dispatch') {
        out.writes.add(named.name);
        out.latest.add(named.name);
      }
      if (seen.has(n.name)) return true;
      kept(n.name);
      if (named.kind === 'function') visit(named.node);
      else if (named.kind === 'derived' || named.kind === 'taken') visit(named.step.value);
      return true;
    });
  visit(node);
  mine.set(node, out);
  return out;
}

/** What several pieces of code touch together. */
export const touchesOf = (codes: readonly t.Node[], scope: Scope): Touch => {
  const out = none();
  for (const c of codes) join(out, touchOf(c, scope));
  return out;
};

/**
 * What the component's own handlers do when a call of a DOM method makes the browser fire events at once. A component
 * around the element, or in place of it, can hear them too, and call what it was given.
 */
export function firedBy(method: string, reach: Reach): Touch | null {
  const names = FIRES.get(method);
  if (method === 'dispatchEvent') {
    const every = none();
    join(every, reach.children);
    for (const touch of reach.events.values()) join(every, touch);
    return every;
  }
  if (!names) return null;
  const out = none();
  join(out, reach.children);
  for (const n of names) {
    const touch = reach.events.get(n);
    if (touch) join(out, touch);
  }
  return out;
}
