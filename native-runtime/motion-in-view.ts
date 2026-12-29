import { useEffect, useState, type RefObject } from 'react';
import { Dimensions, type HostInstance } from 'react-native';
import type { ViewportOptions } from './motion-types';

/** How often places are looked at, in milliseconds. */
const EVERY = 100;

interface Watcher {
  look: () => void;
}
const watchers = new Set<Watcher>();
let timer: ReturnType<typeof setInterval> | null = null;

interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** `0px 0px -100px 0px` as numbers; percentages are of the box they stand around. */
function marginOf(text: string | undefined, width: number, height: number): Edges {
  const parts = (text ?? '0').trim().split(/\s+/);
  const [top = '0', right = top, bottom = top, left = right] = parts;
  const points = (part: string, whole: number): number => (parseFloat(part) || 0) * (part.endsWith('%') ? whole / 100 : 1);
  return { top: points(top, height), right: points(right, width), bottom: points(bottom, height), left: points(left, width) };
}

/** Whether as much of a view as asked for is inside the window, or inside `root`. */
function isIn(view: HostInstance, { root, margin, amount = 'some' }: ViewportOptions): boolean {
  const box = view.getBoundingClientRect();
  const window = Dimensions.get('window');
  const around = root?.current?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.width, bottom: window.height, width: window.width, height: window.height };
  const edges = marginOf(margin, around.width, around.height);
  const [left, right] = [Math.max(box.left, around.left - edges.left), Math.min(box.right, around.right + edges.right)];
  const [top, bottom] = [Math.max(box.top, around.top - edges.top), Math.min(box.bottom, around.bottom + edges.bottom)];
  if (right < left || bottom < top) return false;
  const area = box.width * box.height;
  // something with no size is seen when its place is
  if (!area) return true;
  const share = ((right - left) * (bottom - top)) / area;
  return amount === 'some' ? share > 0 : share >= (amount === 'all' ? 0.999 : amount);
}

/**
 * Tells when a view comes into sight and when it leaves. A phone has no IntersectionObserver, so places are looked at
 * ten times a second, by one timer for all that wait; it stops when nobody does.
 */
export function watchView(view: HostInstance, options: ViewportOptions, tell: (isInView: boolean) => void): () => void {
  let was = false;
  const watcher: Watcher = {
    look: () => {
      const is = isIn(view, options);
      if (is === was) return;
      was = is;
      tell(is);
      if (is && options.once) stop();
    },
  };
  const stop = (): void => {
    watchers.delete(watcher);
    if (watchers.size || timer === null) return;
    clearInterval(timer);
    timer = null;
  };
  watchers.add(watcher);
  timer ??= setInterval(() => {
    for (const one of [...watchers]) if (watchers.has(one)) one.look();
  }, EVERY);
  return stop;
}

/** Motion's `useInView`: whether the element of a ref is on the screen. */
export function useInView(ref: RefObject<HostInstance | null>, { root, margin, amount, once = false, initial = false }: ViewportOptions & { initial?: boolean } = {}): boolean {
  const [isInView, setInView] = useState(initial);
  const isOver = once && isInView;
  useEffect(() => {
    const view = ref.current;
    if (!view || isOver) return undefined;
    return watchView(view, { once, ...(root ? { root } : {}), ...(margin ? { margin } : {}), ...(amount === undefined ? {} : { amount }) }, setInView);
  }, [ref, root, margin, amount, once, isOver]);
  return isInView;
}
