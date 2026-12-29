/** The places `useScroll` counts between, worked out as Motion does. */

export interface Axis {
  /** how far it is scrolled, how long the content is, and how much of it shows */
  at: number;
  content: number;
  seen: number;
}

/** Where something has to be: `'start end'` is its start at the end of what shows; a number is a share of the length. */
export type ScrollOffset = string | number | readonly [string | number, string | number];

/** Points along a length: a share of it, and what is added in points. */
export interface Edge {
  share: number;
  add: number;
}
const EDGES: { [name: string]: number } = { start: 0, center: 0.5, end: 1 };

interface Size {
  width: number;
  height: number;
}

function edgeOf(edge: string | number, window: Size): Edge {
  if (typeof edge === 'number') return { share: edge, add: 0 };
  const named = EDGES[edge];
  if (named !== undefined) return { share: named, add: 0 };
  const number = parseFloat(edge) || 0;
  if (edge.endsWith('px')) return { share: 0, add: number };
  if (edge.endsWith('vw')) return { share: 0, add: (number / 100) * window.width };
  if (edge.endsWith('vh')) return { share: 0, add: (number / 100) * window.height };
  return { share: edge.endsWith('%') ? number / 100 : number, add: 0 };
}

/** `'start end'` as the point of the target and the point of the container that meet. */
export function meetingOf(offset: ScrollOffset, window: Size): { target: Edge; container: Edge } {
  const [target = 0, container = 0] = typeof offset === 'number' ? [offset, offset] : typeof offset === 'string' ? (offset.includes(' ') ? offset.trim().split(/\s+/) : [offset, offset in EDGES ? offset : '0']) : offset;
  return { target: edgeOf(target, window), container: edgeOf(container, window) };
}

/** How far the target is between the points of its way, from 0 to 1. */
export function progressOf({ at, content, seen }: Axis, place: { at: number; size: number } | null, meetings: readonly { target: Edge; container: Edge }[]): number {
  'worklet';
  const { at: start, size } = place ?? { at: 0, size: content };
  // nothing is known before the first layout
  if (!content) return 0;
  const points = meetings.map(({ target, container }) => start + target.share * size + target.add - (container.share * seen + container.add));
  const last = points.length - 1;
  if (last < 1) return 0;
  const isBack = (points[0] ?? 0) > (points[last] ?? 0);
  if (isBack) points.reverse();
  const point = (i: number): number => points[i] ?? 0;
  let share = 0;
  if (point(0) !== point(1) || at >= point(0)) {
    let i = 0;
    while (i < last - 1 && at >= point(i + 1)) i++;
    const length = point(i + 1) - point(i);
    share = Math.min(1, Math.max(0, (i + (length ? (at - point(i)) / length : 1)) / last));
  }
  return isBack ? 1 - share : share;
}
