import * as t from '@babel/types';
import type { WebContext } from '../shared/module.js';

/**
 * `Pick<CardProps, 'value' | 'className'>` where CardProps takes React's HTML attributes (`extends
 * React.HTMLAttributes<HTMLDivElement>`): Svelte's attribute types (svelte/elements) name the class attribute `class`,
 * so the key React wrote as `className` is `class` there, in Pick and in Omit alike (an Omit of `className` would
 * otherwise leave `class` in). Only when the type does not declare a `className` of its own.
 */
export function svelteHtmlKeys<T extends t.Node>(node: T, ctx: WebContext): T {
  t.traverseFast(node, (n) => {
    if (!t.isTSTypeReference(n) || !t.isIdentifier(n.typeName) || (n.typeName.name !== 'Pick' && n.typeName.name !== 'Omit')) return;
    const [base, keys] = n.typeParameters?.params ?? [];
    if (!base || !keys || !hasClassName(keys)) return;
    if (!ctx.types.extendsHtml(base, ctx.sourceFile)) return;
    const own = ctx.types.members(base, ctx.sourceFile);
    if (!own || own.has('className') || own.has('class')) return;
    const rename = (k: t.TSType): void => {
      if (t.isTSLiteralType(k) && t.isStringLiteral(k.literal, { value: 'className' })) k.literal = t.stringLiteral('class');
      else if (t.isTSUnionType(k)) k.types.forEach(rename);
      else if (t.isTSParenthesizedType(k)) rename(k.typeAnnotation);
    };
    rename(keys);
  });
  return node;
}

function hasClassName(k: t.TSType): boolean {
  if (t.isTSLiteralType(k)) return t.isStringLiteral(k.literal, { value: 'className' });
  if (t.isTSUnionType(k)) return k.types.some(hasClassName);
  if (t.isTSParenthesizedType(k)) return hasClassName(k.typeAnnotation);
  return false;
}
