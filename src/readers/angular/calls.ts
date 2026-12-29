import * as t from '@babel/types';
import { isMember, memberKey } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';

const AT_ONCE = /^(?:map|filter|find|findLast|findIndex|findLastIndex|some|every|reduce|reduceRight|flatMap|forEach|sort|toSorted|from)$/;

/** `(() => {…})()`, `list.map((x) => …)`: whether a function runs while the code around it does. */
export function isCalled(fn: t.Node, parent: t.Node | null): boolean {
  if (!t.isCallExpression(parent) && !t.isOptionalCallExpression(parent)) return false;
  const callee = unwrap(parent.callee as t.Expression);
  return callee === fn || (isMember(callee) && AT_ONCE.test(memberKey(callee) ?? ''));
}
