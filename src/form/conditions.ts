import * as t from '@babel/types';
import { copy } from './rename.js';

const OPPOSITE: Partial<Record<t.BinaryExpression['operator'], t.BinaryExpression['operator']>> = { '===': '!==', '!==': '===', '==': '!=', '!=': '==' };

/** When a test does not hold. An ordering has no plain opposite (`!(a < b)` is not `a >= b` for NaN), so it keeps its `!`. */
export function negated(test: t.Expression): t.Expression {
  if (t.isUnaryExpression(test, { operator: '!' })) return copy(test.argument);
  const opposite = t.isBinaryExpression(test) ? OPPOSITE[test.operator] : undefined;
  if (opposite && t.isBinaryExpression(test)) return t.binaryExpression(opposite, copy(test.left), copy(test.right));
  return t.unaryExpression('!', copy(test));
}

/** All of them, or null for none. */
export function allOf(tests: readonly t.Expression[]): t.Expression | null {
  return tests.length ? tests.map((x) => copy(x)).reduce((a, b) => t.logicalExpression('&&', a, b)) : null;
}
