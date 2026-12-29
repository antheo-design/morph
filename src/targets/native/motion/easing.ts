import * as t from '@babel/types';
import type { Ease, NativeContext } from '../plan.js';

/** The easings of CSS that Reanimated knows by their name. */
const NAMED: ReadonlySet<string> = new Set(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end']);

const number = (text: string): t.Expression => {
  const value = Number(text);
  return value < 0 ? t.unaryExpression('-', t.numericLiteral(-value)) : t.numericLiteral(value);
};
const share = (text: string): number => (text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text));

/**
 * A CSS easing as Reanimated takes it: `ease-out` as it is, `cubic-bezier(0.4, 0, 0.2, 1)`, `linear(0, 0.5 20%, 1)` and
 * `steps(4, jump-start)` as calls of its own functions of those names.
 */
export function easingCode(ctx: NativeContext, css: Ease): t.Expression {
  if (typeof css !== 'string') return t.callExpression(t.identifier(ctx.helper('look-ease', 'cssEase')), [t.cloneNode(css.code)]);
  const text = css.trim().toLowerCase();
  if (NAMED.has(text)) return t.stringLiteral(text);
  const [, name = '', inside = ''] = /^([a-z-]+)\((.*)\)$/s.exec(text) ?? [];
  const parts = inside.split(',').map((part) => part.trim());
  const call = (fn: string, args: t.Expression[]): t.Expression => t.callExpression(t.identifier(ctx.use('react-native-reanimated', fn)), args);
  if (name === 'cubic-bezier' && parts.length === 4) return call('cubicBezier', parts.map(number));
  if (name === 'steps') return call('steps', [number(parts[0] ?? '1'), ...(parts[1] ? [t.stringLiteral(parts[1])] : [])]);
  if (name === 'linear') {
    return call(
      'linear',
      parts.map((part) => {
        // `0.5 20% 40%`: one value, and where on the way it is reached and left
        const words = part.split(/\s+/);
        const at = words.filter((word) => word.endsWith('%'));
        const [value = '0'] = words.filter((word) => !word.endsWith('%'));
        const y = number(String(share(value)));
        return at.length ? t.arrayExpression([y, ...at.map((one) => t.stringLiteral(one))]) : y;
      }),
    );
  }
  // `ease` is what CSS takes when nothing is said
  return t.stringLiteral('ease');
}
