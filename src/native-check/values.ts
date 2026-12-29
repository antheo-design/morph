import ts from 'typescript';
import { bare } from './bindings.js';
import { nextOf } from './follow.js';
import { once } from './once.js';
import type { NativeProgram } from './program.js';
import { HOLE } from './style-table.js';

/** A string or number an expression can be, and where it is written. A string may have a HOLE in it. */
export interface LiteralValue {
  node: ts.Expression;
  value: string | number;
}

/** The one value an expression can be, as text; a HOLE when there are several, or none that is written out. */
function known(program: NativeProgram, expression: ts.Expression): string {
  const [value, ...others] = literalValues(program, expression);
  return value === undefined || others.length ? HOLE : String(value.value);
}

/** The text of a template or of strings joined with `+`; null for any other expression. */
function joinedText(program: NativeProgram, expression: ts.Expression): string | null {
  const node = bare(expression);
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => known(program, s.expression) + s.literal.text).join('');
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
  const text = (side: ts.Expression): string | null => (ts.isStringLiteralLike(bare(side)) ? (bare(side) as ts.StringLiteralLike).text : joinedText(program, side));
  const [left, right] = [text(node.left), text(node.right)];
  return left === null && right === null ? null : (left ?? known(program, node.left)) + (right ?? known(program, node.right));
}

/** Every string and number an expression can be, as far as the emitted files write them out, joined text included. */
export const literalValues = once<ts.Expression, LiteralValue>((program, expression): LiteralValue[] => {
  const node = bare(expression);
  const all = (e: ts.Expression): readonly LiteralValue[] => literalValues(program, e);
  if (ts.isStringLiteralLike(node)) return [{ node, value: node.text }];
  if (ts.isNumericLiteral(node)) return [{ node, value: Number(node.text) }];
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return [{ node, value: -Number(node.operand.text) }];
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : all(ts.isSpreadElement(e) ? e.expression : e)));
  const joined = joinedText(program, node);
  return joined === null ? nextOf(program, node).flatMap(all) : [{ node, value: joined }];
});
