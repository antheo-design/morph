import * as t from '@babel/types';
import type { WebContext } from './module.js';

/**
 * A value drawn as text that a template would write differently. React shows nothing for a boolean and a list's members
 * one after another; the others print `false` and `a,b` (Vue `[ "a", "b" ]`). By the value's React type, as the checker
 * prints it: a boolean, maybe beside text (`string | false`), or a list of text (`string[]`, `(string | number)[]`).
 * A boolean is asked for before the value is read, so only for one that reading twice computes nothing. Null: text only,
 * or a type not known that exactly.
 */
export function textForm(e: t.Expression, ctx: Pick<WebContext, 'oracle' | 'sourceFile'>): 'boolean' | 'list' | 'maybe-list' | 'mixed-list' | null {
  if (!e.loc || t.isJSXElement(e) || t.isLiteral(e) || t.isBinaryExpression(e)) return null;
  const type = ctx.oracle?.typeOfExpression(ctx.sourceFile, e.loc);
  if (!type) return null;
  const bare = (x: t.TSType): t.TSType => (t.isTSParenthesizedType(x) ? bare(x.typeAnnotation) : x);
  const members = (x: t.TSType): t.TSType[] => {
    const b = bare(x);
    return t.isTSUnionType(b) ? b.types.flatMap(members) : [b];
  };
  const nothing = (m: t.TSType): boolean => t.isTSNullKeyword(m) || t.isTSUndefinedKeyword(m);
  const text = (m: t.TSType): boolean => t.isTSStringKeyword(m) || t.isTSNumberKeyword(m) || (t.isTSLiteralType(m) && (t.isStringLiteral(m.literal) || t.isNumericLiteral(m.literal) || t.isTemplateLiteral(m.literal)));
  const bool = (m: t.TSType): boolean => t.isTSBooleanKeyword(m) || (t.isTSLiteralType(m) && t.isBooleanLiteral(m.literal));
  const list = (m: t.TSType): boolean => t.isTSArrayType(m) && members(m.elementType).every((x) => text(x) || nothing(x));
  // (`['a', on && 'b']`: a member that shows nothing)
  const mixed = (m: t.TSType): boolean => t.isTSArrayType(m) && members(m.elementType).every((x) => text(x) || nothing(x) || bool(x));
  const all = members(type);
  if (all.some(bool) && all.every((m) => bool(m) || text(m) || nothing(m))) return isRead(e) ? 'boolean' : null;
  if (all.some(list) && all.every((m) => list(m) || nothing(m))) return all.some(nothing) ? 'maybe-list' : 'list';
  if (all.some(mixed) && all.every((m) => mixed(m) || nothing(m))) return 'mixed-list';
  return null;
}

/** A name, or a chain of members of one: `row.note`, `steps[i]!.body`, `list[i + 1]`. */
export function isRead(e: t.Node): boolean {
  if (t.isTSNonNullExpression(e) || t.isTSAsExpression(e) || t.isParenthesizedExpression(e)) return isRead(e.expression);
  if (t.isMemberExpression(e) || t.isOptionalMemberExpression(e)) return isRead(e.object) && (!e.computed || isRead(e.property));
  return t.isIdentifier(e) || t.isLiteral(e) || (t.isBinaryExpression(e) && isRead(e.left) && isRead(e.right));
}
