import * as t from '@babel/types';
import { domAttributeName } from '../../../ir/dom.js';
import { attributeName, hasSpread, valueOfAttribute, type FileView, type SourceElement } from './file.js';
import { SVG_TAGS, UNDRAWN } from './svg.js';

/**
 * Drawings with a filter step react-native-svg does not draw: noise, displacement, light. The SVG reader of Skia does, so
 * such a drawing is handed to it whole, as the text it is on the web (native-runtime/element-sketch). Only one whose text
 * can be written here, and that is a picture and no more: nothing in it is pressed, moved or styled from outside.
 */

/** What Skia's reader has no element for, or draws in letters of its own. */
const NOT_READ = new Set(['feConvolveMatrix', 'feTile', 'feDropShadow', 'text', 'tspan', 'textPath', 'foreignObject', 'image', 'marker', 'symbol']);
const DRAWS_NOTHING = new Set(['defs', 'filter', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'pattern']);
/** Attributes of the `<svg>` itself that its element on the phone keeps. */
export const OF_THE_VIEW: ReadonlySet<string> = new Set(['className', 'style', 'key', 'width', 'height', 'role', 'title', 'aria-label', 'aria-hidden', 'aria-labelledby']);
const SAYS_NOTHING = /^(?:data-|xmlns|key$|focusable$|version$)/;

type Piece = string | t.Expression;

const found = new WeakMap<t.Node, t.Expression | null>();

/** The text of a drawing that Skia has to draw; null for one that react-native-svg draws, or whose text is not known here. */
export function sketchOf(view: FileView, element: SourceElement): t.Expression | null {
  const { node, tag } = element;
  if (tag !== 'svg') return null;
  let source = found.get(node);
  if (source === undefined) found.set(node, (source = written(view, node)));
  return source;
}

/** Whether an element is a part of such a drawing, which has no elements on the phone. */
export function isInSketch(view: FileView, element: SourceElement): boolean {
  for (let around = view.parentOf(element); around; around = view.parentOf(around)) if (around.tag === 'svg' && sketchOf(view, around)) return true;
  return false;
}

function written(view: FileView, root: t.JSXElement): t.Expression | null {
  let [isNeeded, isSeen] = [false, false];
  const element = (node: t.JSXElement, inFilter: boolean): Piece[] | null => {
    const { name } = node.openingElement;
    if (!t.isJSXIdentifier(name) || hasSpread(node)) return null;
    const tag = name.name;
    if (!SVG_TAGS.has(tag) || NOT_READ.has(tag) || (tag === 'svg' && node !== root)) return null;
    if (UNDRAWN.has(tag)) isNeeded = true;
    if (!inFilter && node !== root && tag !== 'g' && !DRAWS_NOTHING.has(tag)) isSeen = true;
    const out: Piece[] = [`<${tag}`];
    if (node === root) out.push(' xmlns="http://www.w3.org/2000/svg"');
    for (const one of node.openingElement.attributes) {
      if (!t.isJSXAttribute(one)) return null;
      const attribute = attributeName(one);
      if (SAYS_NOTHING.test(attribute) || (node === root && OF_THE_VIEW.has(attribute))) continue;
      if (/^on[A-Z]/.test(attribute) || ['ref', 'style', 'className', 'children', 'transformOrigin'].includes(attribute)) return null;
      const value = textIn(view, valueOfAttribute(one), /^(?:fill|stroke|.*Color)$/.test(attribute));
      if (!value) return null;
      out.push(` ${domAttributeName(attribute)}="`, ...value, '"');
    }
    const inside = children(node.children, inFilter || DRAWS_NOTHING.has(tag));
    if (!inside) return null;
    return inside.length ? [...out, '>', ...inside, `</${tag}>`] : [...out, '/>'];
  };
  const children = (nodes: readonly t.Node[], inFilter: boolean): Piece[] | null => {
    const out: Piece[] = [];
    for (const node of nodes) {
      const made = part(node, inFilter);
      if (!made) return null;
      out.push(...made);
    }
    return out;
  };
  const part = (node: t.Node, inFilter: boolean): Piece[] | null => {
    if (t.isJSXElement(node)) return element(node, inFilter);
    if (t.isJSXFragment(node)) return children(node.children, inFilter);
    if (t.isJSXText(node)) return node.value.trim() ? null : [];
    if (t.isJSXExpressionContainer(node)) return part(node.expression, inFilter);
    if (t.isParenthesizedExpression(node)) return part(node.expression, inFilter);
    if (t.isJSXEmptyExpression(node) || t.isNullLiteral(node) || t.isBooleanLiteral(node)) return [];
    const [test, yes, no] = t.isConditionalExpression(node) ? [node.test, node.consequent, node.alternate] : t.isLogicalExpression(node, { operator: '&&' }) ? [node.left, node.right, t.nullLiteral()] : [];
    if (!test || !yes || !no) return null;
    const sides = [part(yes, inFilter), part(no, inFilter)] as const;
    return sides[0] && sides[1] ? [t.conditionalExpression(t.cloneNode(test), joined(sides[0]), joined(sides[1]))] : null;
  };
  const text = element(root, false);
  return text && isNeeded && isSeen ? joined(text) : null;
}

const escaped = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The value of an attribute as text; null when it may be missing, or is a colour only the elements around know. */
function textIn(view: FileView, value: t.Expression, isColour: boolean): Piece[] | null {
  if (t.isStringLiteral(value)) return /currentColor|var\(/i.test(value.value) ? null : [escaped(value.value)];
  if (t.isNumericLiteral(value)) return [String(value.value)];
  if (t.isUnaryExpression(value, { operator: '-' }) && t.isNumericLiteral(value.argument)) return [`-${value.argument.value}`];
  if (t.isTemplateLiteral(value)) {
    if (value.quasis.some((one) => /currentColor|var\(/i.test(one.value.cooked ?? ''))) return null;
    return value.quasis.flatMap((one, i): Piece[] => [escaped(one.value.cooked ?? ''), ...value.expressions.slice(i, i + 1).map((code) => t.cloneNode(code as t.Expression))]);
  }
  // a colour may be `currentColor`, and what has a type with undefined in it may be left out
  const type = view.ctx.oracle.typeOfExpression(view.ctx.file, value.loc);
  return t.isTSNumberKeyword(type) || (!isColour && t.isTSStringKeyword(type)) ? [t.cloneNode(value)] : null;
}

/** Pieces of text and code as one text. */
function joined(pieces: readonly Piece[]): t.Expression {
  const texts = [''];
  const codes: t.Expression[] = [];
  for (const piece of pieces) {
    if (typeof piece === 'string') texts[texts.length - 1] += piece;
    else {
      codes.push(piece);
      texts.push('');
    }
  }
  if (!codes.length) return t.stringLiteral(texts[0] ?? '');
  return t.templateLiteral(texts.map((cooked, i) => t.templateElement({ raw: cooked.replace(/[\\`]|\$\{/g, '\\$&'), cooked }, i === texts.length - 1)), codes);
}
