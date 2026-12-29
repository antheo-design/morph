import * as t from '@babel/types';
import { unwrap } from '../scope.js';
import { isMember, memberKey } from './tree.js';

/** One place that names something, with the nodes around it, the nearest first. */
export interface Named {
  node: t.Identifier;
  above: t.Node[];
}

/** Methods that change a list, set or map where it stands. */
export const CHANGES_IN_PLACE: ReadonlySet<string> = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin', 'add', 'delete', 'clear', 'set']);

/** Whether a use gives the name itself another value (`x = 1`, `x++`), and not something inside it. */
export function replaces(use: Named): boolean {
  let node: t.Node = use.node;
  for (const up of use.above) {
    if (unwrap(up) === unwrap(node) && up !== node) {
      node = up;
      continue;
    }
    return (t.isAssignmentExpression(up) && up.left === node) || t.isUpdateExpression(up) || (t.isLVal(up) && t.isPattern(up) && isTarget(use)) || ((t.isObjectProperty(up) || t.isRestElement(up)) && isTarget(use)) || ((t.isForOfStatement(up) || t.isForInStatement(up)) && up.left === node);
  }
  return false;
}

/** Whether a pattern around the name is the left side of an assignment. */
function isTarget(use: Named): boolean {
  let node: t.Node = use.node;
  for (const up of use.above) {
    if (t.isAssignmentExpression(up)) return up.left === node;
    if (!t.isPattern(up) && !t.isObjectProperty(up) && !t.isRestElement(up)) return false;
    if (t.isObjectProperty(up) && up.value !== node) return false;
    if (t.isAssignmentPattern(up) && up.left !== node) return false;
    node = up;
  }
  return false;
}

/** The chain of members read from the name (`x.a.b` for `x`), with the node of the whole chain and what is around it. */
export function chainOf(use: Named): { keys: (string | null)[]; whole: t.Node; above: t.Node[] } {
  const keys: (string | null)[] = [];
  let whole: t.Node = use.node;
  let i = 0;
  for (; i < use.above.length; i++) {
    const up = use.above[i]!;
    if (isMember(up) && up.object === whole) {
      keys.push(memberKey(up));
      whole = up;
    } else if (up !== whole && unwrap(up) === unwrap(whole)) whole = up;
    else break;
  }
  return { keys, whole, above: use.above.slice(i) };
}

/** Whether a use changes something inside the value: `x.a = 1`, `x.push(y)`, `delete x.a`. */
export function changesInside(use: Named): boolean {
  const { keys, whole, above } = chainOf(use);
  const [up] = above;
  if (!keys.length || !up) return false;
  if ((t.isAssignmentExpression(up) && up.left === whole) || t.isUpdateExpression(up) || t.isUnaryExpression(up, { operator: 'delete' })) return true;
  const last = keys.at(-1);
  return (t.isCallExpression(up) || t.isOptionalCallExpression(up)) && up.callee === whole && typeof last === 'string' && CHANGES_IN_PLACE.has(last);
}
