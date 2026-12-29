import type { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import type { FileView } from '../../elements/file.js';
import { conditionOf, isConstant, Unreadable } from '../read/conditions.js';
import { placeOf } from '../read/place.js';
import { agreed, all, casesOf, not, World, type Formula, type Question } from '../world.js';

/**
 * What the conditions around a piece of markup have settled by the time it is shown: in `{status === 'done' && <Check />}`
 * the status is "done", so nothing the check wears has to ask for it again. TypeScript knows it too, and calls such a
 * question a mistake.
 */

/** The answer to a question for markup that stands here, when every case the conditions leave open gives the same one. */
export const settledAround = (view: FileView, path: NodePath, question: Question): boolean | undefined => agreed(casesAt(view, path), question);

const known = new WeakMap<t.Node, readonly World[]>();

function casesAt(view: FileView, path: NodePath): readonly World[] {
  let cases = known.get(path.node);
  if (!cases) {
    const found = casesOf(all(...conditionsAround(view, path)), true, [World.open]);
    // none is left where nothing is ever shown, or where there are too many: then nothing is said
    known.set(path.node, (cases = found?.length ? found : []));
  }
  return cases;
}

function conditionsAround(view: FileView, path: NodePath): Formula[] {
  const out: Formula[] = [];
  let isInside = true;
  const add = (test: t.Node | null | undefined, holds: boolean, at: NodePath): void => {
    // around a function only what never changes is still so when the function runs
    if (!t.isExpression(test) || (!isInside && !isConstant(test, at.scope))) return;
    try {
      const formula = conditionOf(test, placeOf(view, at.scope));
      out.push(holds ? formula : not(formula));
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
    }
  };
  for (let at = path; at.parentPath; at = at.parentPath) {
    const { parentPath: up } = at;
    if (up.isLogicalExpression() && at.key === 'right' && up.node.operator !== '??') add(up.node.left, up.node.operator === '&&', up);
    else if (up.isConditionalExpression() && at.key !== 'test') add(up.node.test, at.key === 'consequent', up);
    else if (up.isIfStatement() && at.key !== 'test' && isConstant(up.node.test, up.scope)) add(up.node.test, at.key === 'consequent', up);
    else if (up.isBlockStatement() && typeof at.key === 'number') {
      // `if (status === 'done') return <Done />;` before it
      for (const before of up.node.body.slice(0, at.key)) if (t.isIfStatement(before) && !before.alternate && leaves(before.consequent) && isConstant(before.test, up.scope)) add(before.test, false, up);
    }
    if (up.isFunction()) isInside = false;
  }
  return out;
}

function leaves(statement: t.Statement): boolean {
  if (t.isBlockStatement(statement)) return statement.body.some(leaves);
  return t.isReturnStatement(statement) || t.isThrowStatement(statement);
}
