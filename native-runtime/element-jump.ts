import type { HostInstance } from 'react-native';
import { scrollIntoView } from './browser-box';

interface Scrolls {
  scrollTo?: (to: { x: number; y: number; animated: boolean }) => void;
}

/** What `<a href="#prices">` does: the ScrollViews around the element with that id go to it. `#top` is the top where nothing has that id. */
export const jumpTo =
  (id: string) =>
  ({ currentTarget }: { readonly currentTarget: unknown }): void => {
    const target = (currentTarget as HostInstance | null)?.ownerDocument?.getElementById(id);
    if (target) return scrollIntoView(target);
    if (id.toLowerCase() !== 'top') return;
    let outermost: Scrolls | null = null;
    for (let around = (currentTarget as HostInstance | null)?.parentElement; around; around = around.parentElement) if (typeof (around as Scrolls).scrollTo === 'function') outermost = around as Scrolls;
    outermost?.scrollTo?.({ x: 0, y: 0, animated: true });
  };
