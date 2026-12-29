import * as t from '@babel/types';
import type { Look } from '../engine.js';
import type { Reading } from '../native/reading.js';
import type { LookElement } from '../read/tree.js';
import { atRest, leavesOf, vary, World } from '../world.js';

/**
 * How `position: fixed` is done. `cover`: a box over the whole screen, which takes every touch while it is there.
 * `over`: something smaller, or something that only covers the screen at times: the rest of the app stays in reach.
 */
export type Fixed = 'cover' | 'over';

/**
 * Null for an element that is not fixed. One that is only fixed at times stays in its place when it is not. `behind`: the
 * page is drawn over it (`-z-10`), so it belongs in the box it is in and never in front of the app.
 */
export function fixedOf(look: Look, element: LookElement): Fixed | 'behind' | 'at times' | null {
  if (!look.cascade.mentions(element, 'position')) return null;
  const world = World.open.settledBy((q) => (q.kind === 'test' || q.kind === 'equals' ? undefined : atRest(q)));
  const each = <T>(read: (r: Reading) => T): T[] => leavesOf(vary((w) => read(look.read(element, w)), (a, b) => a === b, world));
  const positions = each((r) => (r.word('display') === 'none' ? 'none' : r.word('position')));
  if (!positions.includes('fixed')) return null;
  if (positions.some((p) => p !== 'fixed' && p !== 'none')) return 'at times';
  if (each((r) => r.word('position') !== 'fixed' || Number(r.number('z-index')) < 0).every(Boolean)) return 'behind';
  if (each((r) => covers(r)).every(Boolean)) return 'cover';
  // it lets touches through itself, and a box in it that takes them all is as large as it is
  const isLarge = each((r) => covers(r, false)).every(Boolean);
  return isLarge && backdropIn(element, (one) => leavesOf(vary((w) => fillsAndTakes(look.read(one, w)), (a, b) => a === b, world)).every(Boolean)) ? 'cover' : 'over';
}

/** Whether an element that is always in this one is what is asked for. */
function backdropIn({ file, source }: LookElement, isOne: (element: LookElement) => boolean): boolean {
  return !!file && !!source && source.node.children.some((child) => {
    const inside = t.isJSXElement(child) ? file.of(child) : null;
    return !!inside && inside.tag !== null && isOne(inside);
  });
}

const fillsAndTakes = (r: Reading): boolean => /^(?:absolute|fixed)$/.test(r.word('position') ?? '') && !!r.winner('pointer-events') && r.word('pointer-events') !== 'none' && covers(r);

/** Whether an element is at least as high as the screen, so that a box laid over it covers what is seen. */
export const fillsScreen = (look: Look, element: LookElement): boolean =>
  ['height', 'min-height'].some((property) => {
    const own = look.read(element, World.open.settledBy(atRest)).quantity(property);
    return own?.kind === 'sum' && (own.of.vh ?? 0) >= 100;
  });

/** Whether an element is no box of its own, or always one as large as what it is placed in. */
export const isLaidOver = (look: Look, element: LookElement): boolean =>
  !look.some(element, (r) => r.word('display') !== 'contents' && !(/^(?:absolute|fixed)$/.test(r.word('position') ?? '') && covers(r, false)));

function covers(r: Reading, takes = true): boolean {
  if (r.word('display') === 'none' || (takes && r.winner('pointer-events') && r.word('pointer-events') === 'none') || r.word('visibility') === 'hidden') return false;
  const fills = (from: string, to: string, size: string, side: 'vw' | 'vh'): boolean => {
    if (r.points(from) === 0 && r.points(to) === 0) return true;
    const own = r.quantity(size);
    return own?.kind === 'sum' && (own.of[side] === 100 || own.of['%'] === 100) && (r.points(from) === 0 || r.points(to) === 0);
  };
  return fills('left', 'right', 'width', 'vw') && fills('top', 'bottom', 'height', 'vh');
}

/**
 * The elements that belong over a box that covers the screen: a backdrop and, beside it, the panel. They go into one
 * Modal, as a second one would keep touches from the first.
 */
export function besideCover(look: Look, element: LookElement): t.JSXElement[] {
  const { file, source } = element;
  const around = source?.path.parentPath?.node;
  if (!file || !source || !(t.isJSXFragment(around) || t.isJSXElement(around))) return [];
  const after = around.children.slice(around.children.indexOf(source.node) + 1);
  return after.filter((c): c is t.JSXElement => {
    const other = t.isJSXElement(c) ? file.of(c) : null;
    return !!other && other.tag !== null && ['over', 'cover'].includes(fixedOf(look, other) ?? '');
  });
}
