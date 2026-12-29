import * as t from '@babel/types';
import type { NativeContext } from '../plan.js';
import { jsxNameOf, renameElement } from '../tree.js';
import { attributeOf, valueOfAttribute } from './file.js';

/** The shapes whose line can be measured from their attributes. */
const MEASURED: ReadonlySet<string> = new Set(['path', 'circle', 'ellipse', 'line', 'rect', 'polygon', 'polyline']);

const lines = new WeakMap<NativeContext, t.JSXElement[]>();

/** Whether `pathLength` on a shape changes how its dashes are measured. Such a shape is remembered for `measureLines`. */
export function isMeasured(ctx: NativeContext, tag: string, node: t.JSXElement): boolean {
  if (!MEASURED.has(tag)) return false;
  const known = lines.get(ctx);
  if (known) known.push(node);
  else lines.set(ctx, [node]);
  return true;
}

/** Motion's own props, which may move the dashes past what measures the line. */
const MOVES = /^(?:initial|animate|exit|variants|while[A-Z]\w*)$/;

function movesDashes({ openingElement }: t.JSXElement): boolean {
  return openingElement.attributes.some((one) => {
    if (!t.isJSXAttribute(one) || !t.isJSXIdentifier(one.name) || !MOVES.test(one.name.name)) return false;
    const value = valueOfAttribute(one);
    let isSeen = t.isObjectExpression(value) || t.isLiteral(value);
    t.traverseFast(value, (node) => {
      if (t.isIdentifier(node) && /^strokeDash/.test(node.name)) isSeen = false;
    });
    return !isSeen;
  });
}

/**
 * Draws shapes with a `pathLength` through what measures their line. Last of all, because what a shape is drawn by
 * (`Path`, or a `MovingPath` for one that moves) is only settled once every pass is done.
 */
export function measureLines(ctx: NativeContext): void {
  for (const node of lines.get(ctx) ?? []) {
    const { openingElement } = node;
    const length = attributeOf(node, 'pathLength');
    if (!length) continue;
    // one that is told what to draw has a way of its own to move it
    const isTurned = !t.isJSXIdentifier(openingElement.name) || attributeOf(node, 'as') !== undefined;
    if (isTurned || movesDashes(node)) {
      openingElement.attributes = openingElement.attributes.filter((one) => one !== length);
      ctx.report('native-svg', 'warning', isTurned ? 'pathLength is not read here, because this shape also turns: give `strokeDasharray` and `strokeDashoffset` in the units of the drawing, or turn a <g> around the shape.' : 'pathLength is not read here, because Motion moves the dashes: animate `pathLength` itself, which draws the line without dashes.', length);
      continue;
    }
    openingElement.attributes.unshift(t.jsxAttribute(t.jsxIdentifier('as'), t.jsxExpressionContainer(t.identifier(jsxNameOf(openingElement.name)))));
    renameElement(node, ctx.helper('look-line', 'MeasuredLine'));
  }
}
