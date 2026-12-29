import { added, only, scaled, sum, type Quantity } from '../css/quantity.js';
import { onlyWord } from '../css/value.js';
import type { Reading } from './reading.js';

/**
 * How much room there is around an element, where that can be told while converting: the screen for what is `fixed`, and
 * what is in a box whose own size is said. A share with points added, which a phone has no word for, is a length then.
 */

type Axis = 'width' | 'height';

const SIDES: Readonly<Record<Axis, readonly [string, string]>> = { width: ['left', 'right'], height: ['top', 'bottom'] };

/** The box shares of an element are shares of; null when its size shows only on the screen. */
export function roomAround(r: Reading, axis: Axis): Quantity | null {
  const position = r.word('position');
  if (position === 'fixed') return sum(axis === 'width' ? 'vw' : 'vh', 100);
  // out of the flow it is laid out in the nearest box that is placed, with the padding of that counted in
  if (position === 'absolute') return null;
  const box = r.around();
  return box && insideOf(box, axis);
}

function insideOf(box: Reading, axis: Axis): Quantity | null {
  const [from, to] = SIDES[axis];
  const size = box.quantity(axis);
  const fills = box.word('position') === 'fixed' && !box.winner(axis) && [from, to].every((side) => box.points(side) !== null);
  if (!size && !fills) return null;
  const taken = [`padding-${from}`, `padding-${to}`, ...[from, to].map((side) => `border-${side}-width`)].map((css) => (css.startsWith('border') && /^(?:none|hidden)$/.test(box.word(css.replace('width', 'style'))) ? 0 : box.points(css)));
  if (taken.some((one) => one === null)) return null;
  const edges = (taken as number[]).reduce((a, b) => a + b, 0);
  if (fills) return added(sum(axis === 'width' ? 'vw' : 'vh', 100), sum('px', -edges - (box.points(from) ?? 0) - (box.points(to) ?? 0)));
  if (!size || isElastic(box, axis) || !isKnown(size)) return null;
  return box.word('box-sizing') === 'content-box' ? size : added(size, sum('px', -edges));
}

/** Whether something else than its size decides how large a box is in the end. */
function isElastic(box: Reading, axis: Axis): boolean {
  if (['min', 'max'].some((limit) => box.winner(`${limit}-${axis}`) && !/^(?:none|auto)$/.test(onlyWord(box.value(`${limit}-${axis}`)) ?? '') && box.points(`${limit}-${axis}`) !== 0)) return true;
  const layout = box.at.parent(box.world);
  const along = axis === 'width' ? layout === 'row' : layout === 'column';
  return layout === 'unknown' ? (box.number('flex-grow') ?? 0) !== 0 || box.number('flex-shrink') !== 0 : along && ((box.number('flex-grow') ?? 0) !== 0 || box.number('flex-shrink') !== 0);
}

/** Points and shares of the window only. */
const isKnown = (q: Quantity): boolean => (q.kind === 'sum' ? !q.of['%'] && !q.of.em : q.of.every(isKnown));

/** A length with its shares taken of a room that is known. */
export function sharedOut(q: Quantity, room: Quantity): Quantity {
  if (q.kind !== 'sum') return { kind: q.kind, of: q.of.map((one) => sharedOut(one, room)) };
  const { '%': share = 0, ...rest } = q.of;
  return share ? added({ kind: 'sum', of: rest }, scaled(room, share / 100)) : q;
}

/** What is taken off a whole line, in points: 32 of `calc(100% - 2rem)`; null for any other length. */
export function lessThanAll(q: Quantity): number | null {
  if (q.kind !== 'sum' || q.of['%'] !== 100) return null;
  const less = only(added(q, sum('%', -100)), 'px');
  return less === null ? null : -less;
}
