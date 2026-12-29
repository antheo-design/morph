import * as t from '@babel/types';
import { isUse, walk } from './forms.js';
import type { Term } from './term.js';
import type { Env } from './scope.js';
import type { Kept } from './follow.js';

export type FunctionNode = t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration | t.ObjectMethod;

/** A function value: its code with the names it can see. */
export interface Closure {
  id: number;
  node: FunctionNode;
  env: Env;
  /** what the local names it captured held; later writes to a shared one are found through the state instead */
  vars: ReadonlyMap<number, Term>;
  /** the component's own name for it, when it is one of the component's functions */
  name: string | null;
  /** what it sees of the component as it was at another moment (follow.ts) */
  kept: Kept;
}

/**
 * Whether two functions were made from one piece of code and see the same, so that they do the same: a callback that
 * calls the function which made it gets a new one each time. A local that is written again counts only as the very same
 * local, since what it holds is looked up when the function runs.
 */
export function madeAgain(a: Closure, b: Closure): boolean {
  if (a.node !== b.node || a.env.scope !== b.env.scope || a.name !== b.name || a.kept !== b.kept) return false;
  let same = true;
  walk(a.node, (n, parent) => {
    if (!t.isIdentifier(n) || !isUse(n, parent)) return same;
    const [x, y] = [a.env.find(n.name), b.env.find(n.name)];
    if (x === y && (!x || x.shared)) return same;
    const [vx, vy] = [x && a.vars.get(x.id), y && b.vars.get(y.id)];
    return (same = same && !!x && !!y && !x.shared && !y.shared && vx === vy && (x === y || !!vx));
  });
  return same;
}
