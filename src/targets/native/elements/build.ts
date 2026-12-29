import * as t from '@babel/types';
import { renameElement } from '../tree.js';

/** Small constructors for the code the elements pass writes. */

export const id = (name: string): t.Identifier => t.identifier(name);

/** `press(handler)`, with trailing arguments that were not given left out. */
export function call(name: string, ...args: (t.Expression | null)[]): t.CallExpression {
  const given = [...args];
  while (given.length && given[given.length - 1] === null) given.pop();
  return t.callExpression(id(name), given.map((a) => a ?? id('undefined')));
}

/** `!value` */
export const not = (value: t.Expression): t.UnaryExpression => t.unaryExpression('!', value);

/** `() => value` */
export const arrow = (value: t.Expression): t.ArrowFunctionExpression => t.arrowFunctionExpression([], value);

/** `{ a: 1, ...rest }` from entries and spreads, in their order. */
export function object(entries: readonly ([string, t.Expression] | t.SpreadElement)[]): t.ObjectExpression {
  return t.objectExpression(
    entries.map((entry) => {
      if (!Array.isArray(entry)) return entry;
      const [name, value] = entry;
      const plain = /^[A-Za-z_$][\w$]*$/.test(name);
      return t.objectProperty(plain ? id(name) : t.stringLiteral(name), value, false, plain && t.isIdentifier(value, { name }));
    }),
  );
}

/** An attribute; `true` is written as the name alone and a plain string in quotes. */
export function attribute(name: string, value: t.Expression | true): t.JSXAttribute {
  const at = t.jsxIdentifier(name);
  if (value === true || t.isBooleanLiteral(value, { value: true })) return t.jsxAttribute(at, null);
  // a string with a quote, a backslash, a line break or an entity reads differently in an attribute
  if (t.isStringLiteral(value) && !/["\\\n&]/.test(value.value)) return t.jsxAttribute(at, t.stringLiteral(value.value));
  return t.jsxAttribute(at, t.jsxExpressionContainer(value));
}

type Child = t.JSXElement['children'][number];

export function element(name: string, attributes: (t.JSXAttribute | t.JSXSpreadAttribute)[], children: Child[] = []): t.JSXElement {
  const made = t.jsxElement(t.jsxOpeningElement(t.jsxIdentifier(name), attributes, !children.length), children.length ? t.jsxClosingElement(t.jsxIdentifier(name)) : null, children);
  if (name.includes('.')) renameElement(made, name);
  return made;
}

/** An expression as a child; markup stands there as it is. */
export function child(value: t.Expression): Child {
  return t.isJSXElement(value) || t.isJSXFragment(value) ? value : t.jsxExpressionContainer(value);
}

/** Text as JSX writes it, or in braces where JSX would read it another way. A space at an end stays beside a sibling. */
export function words(text: string): Child {
  return /[{}<>&\\]|^\s*$|\s\s|[\u00a0\u200b\n]/.test(text) ? t.jsxExpressionContainer(t.stringLiteral(text)) : t.jsxText(text);
}
