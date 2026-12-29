import * as t from '@babel/types';
import type { ElementPlan } from '../../plan.js';
import type { Look } from '../engine.js';
import type { Reading } from '../native/reading.js';
import { codeValue, isCode, same, type NativeValue } from '../native/values.js';
import { printValue, round, word } from '../css/value.js';
import type { LookElement, Slot } from '../read/tree.js';
import { atRest, leavesOf, vary, World } from '../world.js';

/** What a ScrollView is told so that it scrolls as the box on the web does. */
export type ScrollProps = [string, NativeValue][];

const rest = World.open.settledBy(atRest);
const EDGES = { x: ['left', 'right'], y: ['top', 'bottom'] } as const;

/** The bars, when the style hides them: `scrollbar-width: none`, or the older `::-webkit-scrollbar { display: none }`. */
export function hidesBars(look: Look, element: LookElement): boolean {
  return look.words(element, 'scrollbar-width').includes('none') || look.cascade.applied(element, 'display', '-webkit-scrollbar').some((a) => a.value.some((p) => p.type === 'word' && p.text === 'none'));
}

/** `measured`: where it stops is measured (native-runtime/look-snap.tsx), as `child` says it. */
export type Snapping = { props: ScrollProps; measured?: LookElement } | { lost: string } | null;

/**
 * `scroll-snap-type`. A ScrollView stops by itself at every so many points from the start of what is in it. That is
 * enough for children at the very start that are as wide as each other, by a size that is known before anything is laid
 * out, and for pages as wide as the box. Any other stops are measured.
 */
export function snapping(look: Look, element: LookElement, way: 'x' | 'y'): Snapping {
  const types = leavesOf(vary((w) => look.read(element, w).value('scroll-snap-type'), (a, b) => JSON.stringify(a) === JSON.stringify(b)));
  const [axis, how] = types.find(([one]) => one && word(one) !== 'none') ?? [];
  if (!axis || !SNAPS[way].test(word(axis) ?? '')) return null;
  const isAcross = way === 'x';
  const [size, gap] = isAcross ? (['width', 'column-gap'] as const) : (['height', 'row-gap'] as const);
  const inside = (element.file?.childrenOf(element) ?? []).filter((s): s is Slot & { element: LookElement } => !!s.element?.source);
  const children = inside.filter((s) => leavesOf(vary((w) => /^(?:absolute|fixed)$/.test(look.read(s.element, w).word('position')), (a, b) => a === b)).every((out) => !out));
  const readings = children.map((slot) => look.read(slot.element, rest));
  const aligned = readings.find((r) => !/^(?:none|)$/.test(r.word('scroll-snap-align')));
  if (!aligned) return { lost: 'nothing in it says where to stop (snap-start, snap-center), so it scrolls freely' };
  const fast: ScrollProps = how && word(how) === 'mandatory' ? [['decelerationRate', 'fast']] : [];
  const once: ScrollProps = aligned.word('scroll-snap-stop') === 'always' ? [['disableIntervalMomentum', true]] : [];
  /** what an element says of a property at all times; null when it changes */
  const always = <T>(one: LookElement, read: (r: Reading) => T, isSame: (a: T, b: T) => boolean): T | null => {
    const all = leavesOf(vary((w) => read(look.read(one, w)), isSame));
    return all.length === 1 ? (all[0] ?? null) : null;
  };
  const [first, ...others] = children.map((slot) => always(slot.element, (r) => extent(r, size), (a, b) => a === b || (a !== null && b !== null && same(a, b))));
  const between = always(element, (r) => r.points(gap) ?? 0, Object.is);
  const isEven = first !== undefined && first !== null && others.every((s) => s !== null && same(s, first)) && between !== null;
  const [start, end] = EDGES[way];
  const isNone = (one: LookElement, space: string): boolean => [start, end].every((side) => always(one, (r) => /^(?:0(?:px)?|auto|)$/.test(printValue(r.value(`${space}-${side}`))), Object.is) === true);
  const isBare = types.length === 1 && isNone(element, 'padding') && isNone(element, 'scroll-padding') && children.every(({ element: one }) => isNone(one, 'margin') && isNone(one, 'scroll-margin'));
  if (isEven && isBare && first === '100%' && !between) return { props: [['pagingEnabled', true]] };
  if (isEven && isBare && children.every(({ element: one }) => always(one, (r) => r.word('scroll-snap-align'), Object.is) === 'start')) {
    const interval = isCode(first) ? codeValue(between ? t.binaryExpression('+', first.code, t.numericLiteral(between)) : first.code) : typeof first === 'number' ? round(first + between) : null;
    if (interval !== null) return { props: [['snapToInterval', interval], ['snapToAlignment', 'start'], ...fast, ...once] };
  }
  // what is measured is every child, so all of them have to say the same
  const says = (one: LookElement): string | null => always(one, (r) => ['scroll-snap-align', ...[start, end].map((side) => `scroll-margin-${side}`)].map((name) => printValue(r.value(name))).join(), Object.is);
  const [said, ...more] = inside.map(({ element: one }) => says(one));
  const [child] = inside;
  if (!child || children.length < inside.length || said === null || more.some((one) => one !== said)) return { lost: 'it scrolls freely here, because not all that stands in it says where to stop, or says it at all times: give each child of the box the same snap-start, snap-center or snap-end' };
  if (look.isGrid(element)) return { lost: 'it scrolls freely here, because a grid is laid out by a component of its own: put its children into a row with flex' };
  return { props: [...fast, ...once], measured: child.element };
}

/** The axes `scroll-snap-type` can name that count for a box that scrolls across, or down. */
export const SNAPS = { x: /^(?:x|inline|both)$/, y: /^(?:y|block|both)$/ } as const;

function extent(r: Reading, axis: 'width' | 'height'): NativeValue | null {
  // `shrink-0 basis-full` is a width too
  const basis = r.size('flex-basis');
  const made = basis ? r.print(basis, 'flex-basis') : r.size(axis) ? r.length(axis) : undefined;
  return made ?? null;
}

/** `index`: the ScrollView keeps it itself. `ways`: it follows what scrolls (native-runtime/look-sticky.tsx), on these axes. */
export type Sticking = { index: number } | { ways: readonly ('x' | 'y')[]; scroller: LookElement } | { lost: string } | null;

/** The edges an element may stop at, by the styles it has at one time or another. */
const stops = (look: Look, element: LookElement, way: 'x' | 'y'): boolean => EDGES[way].some((edge) => look.words(element, edge).some((at) => at !== 'auto'));

/**
 * `sticky`: what scrolls around it, and on which axes it stays in sight. A ScrollView keeps those of its own children at
 * its very top that it is told the number of, which takes nothing else; everything else follows it.
 */
export function sticking(look: Look, element: LookElement, planOf: (element: LookElement) => ElementPlan | undefined): Sticking {
  const ways = (['x', 'y'] as const).filter((way) => stops(look, element, way));
  if (!ways.length) return null;
  let scroller = element.parent;
  while (scroller?.source && !planOf(scroller)?.scroll) {
    // what cuts off what is in it counts as what scrolls, and never does
    const box = scroller;
    if (box.tag !== null && ways.every((way) => look.words(box, `overflow-${way}`).every((how) => how === 'hidden'))) return null;
    scroller = scroller.parent;
  }
  const plan = scroller?.source ? planOf(scroller) : undefined;
  if (!scroller || !plan) return { lost: 'it scrolls away with the rest here, because what scrolls is in another component, and a phone has no page that scrolls by itself: put it in the same component as the box that scrolls' };
  if (plan.host?.name === 'List') return { lost: 'it scrolls away with the rest here, because a list with markers holds what scrolls: put the list into a box that scrolls' };
  const kept = ways.filter((way) => plan.scroll === 'both' || plan.scroll === way);
  // a box that scrolls only one way holds it on the other as well, where nothing moves
  if (!kept.length) return null;
  const index = scroller === element.parent && plan.host?.name === 'ScrollView' && plan.scroll === 'y' && !look.some(element, (r) => r.points('top') !== 0) && look.words(element, 'position').every((at) => at === 'sticky') ? childOf(element) : null;
  return index === null ? { ways: kept, scroller } : { index };
}

/** The number of an element among the children of its parent; null when what stands before it comes and goes. */
function childOf({ parent, source }: LookElement): number | null {
  const children = parent?.source?.node.children.filter((c) => !t.isJSXText(c) || c.value.trim()) ?? [];
  const at = children.indexOf(source?.node as t.JSXElement);
  return at === -1 || !children.slice(0, at).every((c) => t.isJSXElement(c)) ? null : at;
}
