import * as t from '@babel/types';
import { bare, textOfAttribute } from '../../elements/file.js';
import { componentAround } from './asking.js';
import type { LookElement } from '../read/tree.js';
import { pascal } from './sheet.js';

/** Names for style entries, as a person gives them: by what an element is in its component, not by its tag alone. */

const camel = (text: string): string => {
  const name = pascal(text);
  return name.charAt(0).toLowerCase() + name.slice(1);
};

const BY_TAG: Readonly<Record<string, string>> = {
  a: 'link', b: 'strong', strong: 'strong', em: 'emphasis', i: 'emphasis', code: 'code', pre: 'code', p: 'text', h1: 'title', h2: 'title', h3: 'title', h4: 'title', h5: 'title', h6: 'title',
  ul: 'list', ol: 'list', li: 'item', img: 'image', svg: 'icon', path: 'shape', button: 'button', input: 'input', textarea: 'input', select: 'select', label: 'label', table: 'table', thead: 'head', tbody: 'rows', tr: 'row', td: 'cell', th: 'headCell',
  hr: 'line', nav: 'nav', header: 'header', footer: 'footer', main: 'main', section: 'section', article: 'article', aside: 'aside', form: 'form', fieldset: 'fields', figure: 'figure', figcaption: 'caption', dialog: 'dialog', small: 'note', time: 'time', blockquote: 'quote', dl: 'list', dt: 'term', dd: 'detail',
};

/** Names that would read as a word of JavaScript or of React Native's own style sheets. */
const TAKEN = /^(?:default|class|new|delete|in|function|return|children|key|style|props|value|item|data)$/;

export function nameOf(element: LookElement, kind: { row: boolean; text: boolean }): string {
  const { source, tag } = element;
  if (!source) return 'box';
  const slot = textOfAttribute(source.node, 'data-slot');
  if (slot) return camel(slot);
  if (!element.parent?.source && !element.isOnPage) {
    const around = componentAround(source.path);
    const name = around && nameOfFunction(around.node, around.parent);
    if (name) return camel(name);
  }
  const said = saidBefore(source.node, source.path.container);
  if (said) return said;
  if (tag === null || !/^[a-z]/.test(source.name)) return camel(source.name.split('.').pop() ?? 'box') || 'box';
  const own = tag.startsWith('h') || /^(?:p|span|td|th|label|dt|dd|strong|a|button)$/.test(tag) ? shownName(source.node) : null;
  if (own) return own;
  const known = BY_TAG[tag];
  if (known) return known;
  return kind.text ? 'text' : kind.row ? 'row' : 'box';
}

/** A comment right before an element, such as "Stats row", is what its author calls it. */
function saidBefore(node: t.JSXElement, among: unknown): string | null {
  if (!Array.isArray(among)) return null;
  const before = among.slice(0, among.indexOf(node)).findLast((n: t.Node) => !t.isJSXText(n) || n.value.trim()) as t.Node | undefined;
  if (!t.isJSXExpressionContainer(before) || !t.isJSXEmptyExpression(before.expression)) return null;
  const words = (before.expression.innerComments?.at(-1)?.value ?? '').trim();
  return /^[A-Za-z][A-Za-z-]*(?: [A-Za-z-]+){0,2}$/.test(words) ? camel(words.toLowerCase()) : null;
}

/** `<p>{plan.description}</p>` is the description. */
function shownName(node: t.JSXElement): string | null {
  const children = node.children.filter((c) => !t.isJSXText(c) || c.value.trim());
  const [only] = children;
  if (children.length !== 1 || !t.isJSXExpressionContainer(only) || t.isJSXEmptyExpression(only.expression)) return null;
  const value = bare(only.expression);
  const name = t.isIdentifier(value) ? value.name : (t.isMemberExpression(value) || t.isOptionalMemberExpression(value)) && !value.computed && t.isIdentifier(value.property) ? value.property.name : null;
  return name && !TAKEN.test(name) ? camel(name) : null;
}

export function nameOfFunction(fn: t.Function, parent: t.Node): string | null {
  if ((t.isFunctionDeclaration(fn) || t.isFunctionExpression(fn)) && fn.id) return fn.id.name;
  return t.isVariableDeclarator(parent) && t.isIdentifier(parent.id) ? parent.id.name : null;
}
