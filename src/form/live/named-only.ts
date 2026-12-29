import * as t from '@babel/types';
import { inScope, unwrap } from '../scope.js';
import { walkCode, type Place } from '../walk.js';
import { isCall, isMember, memberKey } from './tree.js';
import { chainOf } from './uses.js';

export interface Whole {
  cell: string;
  how: 'named' | 'handed' | 'through';
}

/**
 * Where code that a framework follows reads a whole list or object. `named`: without looking into it, as `items;` on a line
 * of its own. `handed`: `save(items)`, of which only the function knows. `through`: every entry of it, and of each only what is
 * read there. Vue and Svelte run such code again for another list and for what it read; in the form every change is a
 * new list.
 */
export function readWhole(
  code: t.Node,
  /** the state a chain of members stands for as a whole, or null */
  cellOf: (whole: t.Node) => string | null,
  /** code in it that is not followed */
  isApart: (node: t.Node, parent: t.Node | null) => boolean,
): Whole[] {
  const above: t.Node[] = [];
  const out: Whole[] = [];
  walkCode(code, {
    enter: (n) => {
      if (n !== code && isApart(n, above[0] ?? null)) return false;
      return void above.unshift(n);
    },
    leave: () => void above.shift(),
    name: (n, place: Place) => {
      if (place.role !== 'read' || !t.isIdentifier(n) || inScope(place.scope, n.name)) return;
      const { whole, above: [up, over] } = chainOf({ node: n, above: above[0] === n ? above.slice(1) : above });
      const calls = isCall(up) && up.callee === whole && isMember(whole) && THROUGH.has(memberKey(whole) ?? '') ? cellOf(whole.object) : null;
      if (calls !== null) return void out.push({ cell: calls, how: 'through' });
      const cell = cellOf(whole);
      if (cell === null) return;
      if (t.isSpreadElement(up) || (t.isForOfStatement(up) && up.right === whole)) return void out.push({ cell, how: 'through' });
      if (t.isExpressionStatement(up) || t.isUnaryExpression(up, { operator: 'void' }) || (t.isSequenceExpression(up) && up.expressions.at(-1) !== whole) || (t.isArrayExpression(up) && t.isExpressionStatement(over))) out.push({ cell, how: 'named' });
      else if (isCall(up) && up.callee !== whole && !looksInside(up)) out.push({ cell, how: 'handed' });
    },
  });
  return out;
}

/** Methods that call a function with each entry. */
const THROUGH = new Set(['every', 'filter', 'find', 'findIndex', 'findLast', 'flatMap', 'forEach', 'map', 'reduce', 'some', 'sort', 'toSorted']);

/** Calls that are known to read all of what they are given. */
function looksInside(call: t.CallExpression | t.OptionalCallExpression): boolean {
  const callee = unwrap(call.callee);
  if (t.isIdentifier(callee)) return callee.name === 'structuredClone';
  return isMember(callee) && t.isIdentifier(callee.object) && ['JSON', 'Object', 'Array'].includes(callee.object.name);
}
