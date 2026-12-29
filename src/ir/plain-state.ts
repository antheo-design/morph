import * as t from '@babel/types';

/**
 * Whether a state never holds an object: numbers, texts, yes or no, or nothing. `mayHoldObject` is what TypeScript says of
 * it; where that cannot tell, only a state that starts as a plain value and is declared as nothing else counts.
 */
export function isPlainState({ init, type }: { init: t.Expression | null; type?: t.TSType | null }, mayHoldObject: boolean | null): boolean {
  if (mayHoldObject !== null) return !mayHoldObject;
  return type ? isPlainType(type) : isPlainValue(init);
}

const isPlainValue = (node: t.Expression | null): boolean =>
  t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) || t.isTemplateLiteral(node) || (t.isUnaryExpression(node) && isPlainValue(node.argument));

function isPlainType(type: t.TSType): boolean {
  if (t.isTSUnionType(type)) return type.types.every(isPlainType);
  if (t.isTSParenthesizedType(type)) return isPlainType(type.typeAnnotation);
  return t.isTSStringKeyword(type) || t.isTSNumberKeyword(type) || t.isTSBooleanKeyword(type) || t.isTSBigIntKeyword(type) || t.isTSSymbolKeyword(type) || t.isTSNullKeyword(type) || t.isTSUndefinedKeyword(type) || t.isTSLiteralType(type);
}
