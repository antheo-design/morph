import * as t from '@babel/types';
import { milliseconds } from '../../motion/css.js';
import type { Ease, LookAnimation, NativeContext } from '../../plan.js';

/** A curve as the text it is in CSS; what is no text is `ease` to those that read it. */
export const textOfEase = (ease: Ease): t.Expression => (typeof ease === 'string' ? t.stringLiteral(ease) : t.callExpression(t.identifier('String'), [t.cloneNode(ease.code)]));

/** When an animation runs, for a helper that plays it (`RunTimes` of native-runtime/look-times): `duration: 1500, ease: 'linear', times: 'infinite'`. */
export function timesOf(ctx: NativeContext, run: Pick<LookAnimation, 'seconds' | 'delay' | 'ease' | 'times' | 'direction' | 'fill'>): t.ObjectProperty[] {
  const entry = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(name), value);
  return [
    entry('duration', milliseconds(ctx, run.seconds)),
    ...(run.delay ? [entry('delay', milliseconds(ctx, run.delay))] : []),
    entry('ease', textOfEase(run.ease)),
    ...(run.times === 1 ? [] : [entry('times', run.times === 'infinite' ? t.stringLiteral('infinite') : t.numericLiteral(run.times))]),
    ...(run.direction === 'normal' ? [] : [entry('direction', t.stringLiteral(run.direction))]),
    ...(run.fill === 'none' ? [] : [entry('fill', t.stringLiteral(run.fill))]),
  ];
}
