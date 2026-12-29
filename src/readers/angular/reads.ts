import * as t from '@babel/types';
import { isCall, isMember, memberKey } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { inScope, unwrap } from '../../form/scope.js';
import type { NameKind } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { isCalled } from './calls.js';
import { SCRIPT, type Site } from './site.js';

const STAYS = new Set<NameKind>(['element', 'box', 'id']);

/** Whether a call reads a signal, or something else the reader knows the value of. */
export function givesValue(call: t.Node, s: Site): boolean {
  const m = s.code.meaning(call, SCRIPT);
  return m !== null && (m.is === 'place' || m.is === 'value' || m.is === 'object');
}

/** Whether working an expression out reads something that can have another value later. */
export function readsState(node: t.Node, s: Site, how: Parameters<Site['code']['meaning']>[1] = SCRIPT): boolean {
  let found = false;
  walkCode(copy(node), {
    enter(n, place) {
      if (found || (t.isFunction(n) && !isCalled(n, place.parent))) return false;
      if ((!t.isIdentifier(n) && !isMember(n) && !isCall(n)) || (t.isIdentifier(n) && inScope(place.scope, n.name))) return undefined;
      // `{ size: 1 }`: a key is no name
      if (t.isObjectProperty(place.parent) && place.key === 'key' && !place.parent.computed) return undefined;
      const m = s.code.meaning(n, how, place.scope);
      if (!m) return undefined;
      if (m.is === 'place') found = !STAYS.has(m.cell.kind);
      // a function of the component may read anything
      else if (m.is === 'plain') found = s.table.kinds.get(m.name) === 'function';
      else if (m.is === 'attrs' || m.is === 'slot' || m.is === 'getter' || m.is === 'value') found = true;
      return found || !t.isIdentifier(n) ? (found || m.is !== 'object' ? false : undefined) : undefined;
    },
  });
  return found;
}

export interface Followed {
  /** the signals read, each once, as the code that reads them */
  signals: t.Expression[];
  /** whether every one of them is read each time the code runs */
  always: boolean;
  /** something was called or read whose own reads are not seen here */
  opaque: t.Node | null;
  /** a query of an element that is followed too */
  element: t.Node | null;
  /** whether some of the code is told not to be followed */
  untracked: boolean;
}

/**
 * The signals Angular follows while a piece of code runs: whatever is called outside `untracked`. A signal is followed as a
 * whole, so `user().name` runs again for another user with the same name.
 */
export function followedIn(body: t.Node, s: Site): Followed {
  const out: Followed = { signals: [], always: true, opaque: null, element: null, untracked: false };
  const visit = (node: t.Node, parent: t.Node | null, always: boolean): void => {
    if (t.isCallExpression(node) && s.names.api(node.callee) === 'untracked') {
      out.untracked = true;
      return;
    }
    if (t.isFunction(node) && parent && !isCalled(node, parent)) return;
    if (isCall(node) || isMember(node)) {
      const m = s.code.meaning(node, SCRIPT);
      const kind = m?.is === 'place' ? m.cell.kind : null;
      // a member of what a function is given may be a getter around a signal (`live`), so to read it is to follow it
      const isGiven = isMember(node) && m?.is === 'place' && kind === 'prop' && t.isIdentifier(unwrap(node.object as t.Expression));
      const isSignal = isCall(node) ? m?.is === 'place' || m?.is === 'value' : isGiven || (kind === 'hook' && m?.is === 'place' && m.path.length > 0);
      if (m && isCall(node) && m.is === 'object') return void (out.element ??= node);
      if (isSignal && kind === 'element') return void (out.element ??= node);
      if (isSignal && kind !== 'box') {
        if (!always) out.always = false;
        if (!out.signals.some((x) => codeKey(x) === codeKey(node))) out.signals.push(node);
        return;
      }
    }
    if (isCall(node)) {
      const callee = unwrap(node.callee as t.Expression);
      const m = s.code.meaning(callee, SCRIPT);
      const own = m?.is === 'plain' ? s.table.kinds.get(m.name) : null;
      const writes = isMember(callee) && s.code.meaning(callee.object, SCRIPT)?.is === 'ref';
      // a function of the component reads what it likes, and Angular follows that too
      if (!writes && own === 'function') out.opaque ??= node;
    }
    const maybe = t.isIfStatement(node) || t.isConditionalExpression(node) || t.isLogicalExpression(node) || t.isLoop(node) || t.isSwitchStatement(node) || t.isTryStatement(node) || t.isOptionalCallExpression(node) || t.isOptionalMemberExpression(node);
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      if ((key === 'property' && isMember(node) && !node.computed) || (key === 'key' && t.isObjectProperty(node) && !node.computed)) continue;
      const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
      const first = key === 'test' || key === 'left' || key === 'callee' || key === 'object';
      for (const c of Array.isArray(child) ? child : [child]) if (c) visit(c, node, always && (!maybe || first));
    }
  };
  // what comes after a way out is read only when that is not taken
  let reached = true;
  const statements = t.isBlockStatement(body) ? body.body : [body];
  for (const x of statements) {
    visit(x, t.isBlockStatement(body) ? body : null, reached);
    if (leaves(x)) reached = false;
  }
  return out;
}

function leaves(x: t.Node): boolean {
  let found = false;
  walkCode(copy(x), {
    enter(n) {
      if (t.isFunction(n)) return false;
      if (t.isReturnStatement(n) || t.isThrowStatement(n)) found = true;
      return undefined;
    },
  });
  return found;
}

/**
 * An expression that only reads: `this.count()`, `this.items().length`, `this.enabled() ?? true`. A call is a read when it
 * calls a member of the class or a name, and `reads` says that this one gives a value and does nothing.
 */
export function isRead(node: t.Expression, reads: (call: t.CallExpression | t.OptionalCallExpression) => boolean): boolean {
  let plain = true;
  t.traverseFast(node, (n) => {
    if (t.isAssignmentExpression(n) || t.isUpdateExpression(n) || t.isAwaitExpression(n) || t.isNewExpression(n) || t.isFunction(n) || t.isYieldExpression(n)) plain = false;
    if (isCall(n) && (n.arguments.length || !reads(n))) plain = false;
    if (isMember(n) && isCall(n.object) && memberKey(n) === null && !t.isLiteral(n.property)) plain = false;
  });
  return plain;
}
