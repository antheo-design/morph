import * as t from '@babel/types';
import { attributeName, bare, valueOfAttribute, type SourceElement } from '../../elements/file.js';
import type { NativeContext } from '../../plan.js';
import type { StyleTree } from '../engine.js';
import { isCode } from '../native/values.js';
import type { NativeProperty } from '../native/box.js';
import { alternativesOf, Unreadable } from '../read/conditions.js';
import type { LookElement } from '../read/tree.js';
import { leavesOf } from '../world.js';

/**
 * A variable of CSS in a text that is handed on: `<Drawing accent="var(--brand)" />`, `<path stroke="var(--line)" />`. In a
 * browser whoever gets the text puts it into a style, where the variable is looked up. On a phone nobody can, so what it
 * stands for is worked out where the text is written, as it is for `style={{ color: 'var(--brand)' }}`.
 */
export interface HandedText {
  /** the text in the source, or the name that holds it */
  node: t.Expression;
  attribute: string;
  /** what its style would be called */
  name: string;
  tree: StyleTree;
}

const VARIABLE = /\bvar\(\s*--/;
/** Attributes of a shape that are a colour. */
export const PAINT = /^(?:fill|stroke|color|stopColor|floodColor|lightingColor)$/;
/** Names of props that hold a colour, for a variable of which nothing is known here. */
const COLOURED = /colou?r|accent|tone|tint|ink|fill|stroke|shade|background/i;
const NOT_HANDED = /^(?:className|class|style|ref|key|id|on[A-Z].*)$/;

/** The texts with a variable in what an element is given; what they stand for is still to be worked out. */
export function* textsWithVariables(element: LookElement, source: SourceElement): Generator<{ node: t.Expression; attribute: string }> {
  for (const one of source.node.openingElement.attributes) {
    if (!t.isJSXAttribute(one)) continue;
    const attribute = attributeName(one);
    if (NOT_HANDED.test(attribute) || (element.tag !== null && !PAINT.test(attribute))) continue;
    for (const node of textsIn(valueOfAttribute(one), element)) yield { node, attribute };
  }
}

export function* textsIn(value: t.Node | null | undefined, element: LookElement): Generator<t.Expression> {
  if (!value || !t.isExpression(value)) return;
  const node = bare(value);
  if (t.isStringLiteral(node)) {
    if (VARIABLE.test(node.value)) yield node;
  } else if (t.isIdentifier(node) || t.isMemberExpression(node)) {
    if (standsFor(node, element).some((one) => t.isStringLiteral(one) && VARIABLE.test(one.value))) yield node;
  } else if (t.isConditionalExpression(node)) {
    yield* textsIn(node.consequent, element);
    yield* textsIn(node.alternate, element);
  } else if (t.isLogicalExpression(node)) {
    yield* textsIn(node.left, element);
    yield* textsIn(node.right, element);
  } else if (t.isArrayExpression(node)) for (const one of node.elements) yield* textsIn(one, element);
  else if (t.isObjectExpression(node)) for (const one of node.properties) if (t.isObjectProperty(one)) yield* textsIn(one.value, element);
}

/** `ACCENT` of `const ACCENT = 'var(--brand)'`, `TONES[tone]`: what a name can be. */
function standsFor(node: t.Expression, { place }: LookElement): t.Expression[] {
  try {
    return place ? alternativesOf(node, place).map((one) => one.node) : [];
  } catch (error) {
    if (error instanceof Unreadable) return [];
    throw error;
  }
}

/** How such a text is read: as a colour, or as a length where the variable is one. A colour of a box is none where the variable is missing, while one of text would be that of the text around it. */
export const READ_AS: readonly { name: string; property: NativeProperty }[] = [
  { name: 'backgroundColor', property: (r) => (r.winner('background-color') ? r.colour('background-color') : undefined) },
  { name: 'width', property: (r) => r.length('width') },
];

/** Whether what was worked out is what the text stands for. What only shows when the app runs may be anything, so it counts where the prop says that it is a colour. */
export const isRead = (tree: StyleTree, property: string, attribute: string): boolean =>
  leavesOf(tree).every((value) => (isCode(value) ? property !== 'width' && COLOURED.test(attribute) : property === 'width' ? typeof value === 'number' : typeof value === 'string'));

/** The message for one that stays as it is. */
export const leftText = ({ code }: NativeContext, attribute: string, { start, end }: t.Node): string =>
  `${attribute}: ${code.slice(start ?? 0, end ?? 0)} is a variable of CSS, which nothing on a phone looks up, and what it stands for cannot be told here: hand the value itself over.`;

/** Puts what a text stands for in its place; false when the text is no longer there. */
export function putText(attributes: readonly t.Node[], node: t.Expression, value: t.Expression): boolean {
  const visit = (at: t.Node): boolean => {
    for (const key of t.VISITOR_KEYS[at.type] ?? []) {
      const slot = at as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>;
      const held = slot[key];
      if (held === node) {
        slot[key] = t.isJSXAttribute(at) && !t.isStringLiteral(value) ? t.jsxExpressionContainer(value) : value;
        return true;
      }
      if (Array.isArray(held)) {
        const index = held.indexOf(node);
        if (index !== -1) {
          held[index] = value;
          return true;
        }
        if (held.some((child) => child && visit(child))) return true;
      } else if (held && visit(held)) return true;
    }
    return false;
  };
  return attributes.some((one) => t.isJSXAttribute(one) && visit(one));
}
