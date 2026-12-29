import * as t from '@babel/types';
import type { StyleTree } from '../engine.js';
import { leavesOf, type Formula, type Tree } from '../world.js';
import type { Site, StyleBook } from './sheet.js';

/** The condition under which a tree gives a certain value, as code for a place; null when it always does. */
export function whenever<T>(book: StyleBook, site: Site, tree: Tree<T>, is: (value: T) => boolean): t.Expression | null {
  if (leavesOf(tree).every(is)) return null;
  const asked = (node: Tree<T>): StyleTree => {
    if ('value' in node) return { value: is(node.value) };
    const [yes, no] = [asked(node.yes), asked(node.no)];
    return 'value' in yes && 'value' in no && yes.value === no.value ? yes : { question: node.question, yes, no };
  };
  return book.choice(asked(tree), '', site);
}

/** `when && value`; a condition nobody can ask counts as no. */
export function guarded(when: Formula, value: t.Expression, site: Site): t.Expression {
  const test = codeOf(when, site);
  return t.isBooleanLiteral(test, { value: true }) ? value : t.logicalExpression('&&', test, value);
}

function codeOf(f: Formula, site: Site): t.Expression {
  if (typeof f === 'boolean') return t.booleanLiteral(f);
  if ('kind' in f) return site.ask(f) ?? t.booleanLiteral(false);
  if ('not' in f) return t.unaryExpression('!', codeOf(f.not, site));
  const [list, operator] = 'all' in f ? [f.all, '&&' as const] : [f.any, '||' as const];
  return list.map((one) => codeOf(one, site)).reduce((a, b) => t.logicalExpression(operator, a, b));
}
