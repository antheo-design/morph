import * as t from '@babel/types';
import { sameCode } from '../same.js';
import { camelize } from './attributes.js';
import { declarations, type Piece } from './style.js';
import { keyOf } from './tree.js';

/**
 * What Framer Motion corrects while a layout animation scales an element, so that its corners and its shadow keep their
 * form. It reads them from the style. Morph's helpers cannot, so they are told them once more.
 */
const CORRECTED = new Set(['borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius', 'boxShadow']);

/**
 * Whether the helper of a layout animation is told just what the style of its element says: nothing else, and nothing
 * left out. The form has these values once, in the style, and that is only all there is to say while this holds.
 */
export function repeatsCorners(styles: readonly Piece[], told: t.Expression | null): boolean {
  const style = members(styles);
  const again = members(told ? [told] : []);
  return !!style && !!again && [...again].every(([name, value]) => isSame(value, style.get(name))) && [...style.keys()].every((name) => !CORRECTED.has(name) || again.has(name));
}

// React adds the unit to a number, and a converted style has it written out
const isSame = (value: t.Expression, there: t.Expression | undefined): boolean =>
  !!there && (sameCode(value, there) || (t.isNumericLiteral(value) && t.isStringLiteral(there, { value: `${value.value}px` })));

/** What styles set, by the names React has; null where that cannot be seen. */
function members(styles: readonly Piece[]): Map<string, t.Expression> | null {
  const out = new Map<string, t.Expression>();
  for (const piece of styles) {
    if (typeof piece === 'string') {
      for (const [name, value] of declarations(piece)) out.set(camelize(name), t.stringLiteral(value));
      continue;
    }
    if (!t.isObjectExpression(piece)) return null;
    for (const p of piece.properties) {
      const name = t.isObjectProperty(p) ? keyOf(p) : null;
      if (name === null || !t.isObjectProperty(p) || !t.isExpression(p.value)) return null;
      out.set(camelize(name), p.value);
    }
  }
  return out;
}
