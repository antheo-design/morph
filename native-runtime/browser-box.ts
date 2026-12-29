import type { HostInstance, ScrollView } from 'react-native';

/** Scrolling a box of its own, which on a phone is a ScrollView, asked in a browser's words. */
type Scroller = React.ComponentRef<typeof ScrollView>;

type ScrollTo = { top?: number; left?: number; behavior?: string };

const animated = (behavior?: string): boolean => behavior === 'smooth';

export function scrollBox(box: unknown, to: ScrollTo): void {
  (box as Scroller | null)?.scrollTo({ ...(to.left === undefined ? {} : { x: to.left }), ...(to.top === undefined ? {} : { y: to.top }), animated: animated(to.behavior) });
}

/** `box.scrollBy({ left: 200 })`, and `box.scrollLeft += 200`: from where it stands, no further than there is to scroll. */
export function scrollBoxBy(box: unknown, by: ScrollTo): void {
  const node = box as HostInstance | null | undefined;
  if (!node) return;
  const to = (now: number, way: number | undefined, most: number): number | undefined => (way === undefined ? undefined : Math.max(0, Math.min(Math.max(0, most), now + way)));
  scrollBox(box, { left: to(node.scrollLeft, by.left, node.scrollWidth - node.clientWidth), top: to(node.scrollTop, by.top, node.scrollHeight - node.clientHeight), behavior: by.behavior });
}

/** `box.scrollTop = box.scrollHeight`: to where the newest line is. */
export function scrollToEnd(box: unknown, behavior?: string): void {
  (box as Scroller | null)?.scrollToEnd({ animated: animated(behavior) });
}

type Into = boolean | { behavior?: string; block?: string; inline?: string };

interface Span {
  start: number;
  size: number;
}

/** How far a box has to scroll one way so that a thing in it stands where it is asked to; within what there is to scroll. */
function wayTo(how: string, thing: Span, view: Span, content: Span): number {
  const [before, after] = [thing.start - view.start, thing.start + thing.size - view.start - view.size];
  // all of it is seen, or it fills all that is seen
  const isThere = before >= 0 === after <= 0;
  const nearest = isThere ? 0 : thing.size > view.size === before < 0 ? after : before;
  const way = how === 'nearest' ? nearest : how === 'end' ? after : how === 'center' ? (before + after) / 2 : before;
  const now = view.start - content.start;
  return Math.max(0, Math.min(Math.max(0, content.size - view.size), now + way)) - now;
}

/**
 * `element.scrollIntoView()`: every ScrollView around the element scrolls as far as is needed, the innermost first. The
 * instance of a ScrollView has its methods on it, so that one is found on the way up.
 */
export function scrollIntoView(element: unknown, options?: Into): void {
  const node = element as HostInstance | null | undefined;
  if (!node) return;
  const asked = typeof options === 'object' ? options : {};
  const block = asked.block ?? (options === false ? 'end' : 'start');
  const inline = asked.inline ?? 'nearest';
  const { top, left, width, height } = node.getBoundingClientRect();
  // how far it has gone with the boxes that have scrolled already
  let [goneX, goneY] = [0, 0];
  for (let around = node.parentElement; around; around = around.parentElement) {
    const scroller = around as unknown as Scroller;
    if (typeof scroller.scrollTo !== 'function' || typeof scroller.getInnerViewRef !== 'function') continue;
    const inner = scroller.getInnerViewRef() as HostInstance | null;
    if (!inner) continue;
    const [view, content] = [around.getBoundingClientRect(), inner.getBoundingClientRect()];
    const x = wayTo(inline, { start: left - goneX, size: width }, { start: view.left, size: view.width }, { start: content.left, size: content.width });
    const y = wayTo(block, { start: top - goneY, size: height }, { start: view.top, size: view.height }, { start: content.top, size: content.height });
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
    scroller.scrollTo({ x: view.left - content.left + x, y: view.top - content.top + y, animated: animated(asked.behavior) });
    goneX += x;
    goneY += y;
  }
}
