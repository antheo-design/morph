import { createRef } from 'react';
import { ScrollView, type ScrollViewProps } from 'react-native';
import { browserEvent, BrowserEvents } from './browser-events';

const page = createRef<React.ComponentRef<typeof ScrollView>>();
const at = { x: 0, y: 0 };

/** `scroll` of the window: told by the page's `PageScroll`. */
export const scrollEvents = new BrowserEvents();

export const scrollX = (): number => at.x;
export const scrollY = (): number => at.y;

/** `window.scrollTo`, both ways of writing it. */
export function scrollPage(to: number | { top?: number; left?: number; behavior?: string }, y?: number): void {
  const target = typeof to === 'number' ? { x: to, y: y ?? 0, animated: false } : { x: to.left ?? at.x, y: to.top ?? at.y, animated: to.behavior === 'smooth' };
  page.current?.scrollTo(target);
}

/**
 * The page of a browser scrolls by itself; an app has to say what scrolls. Put this around the screen that holds
 * components which follow or move the page's scroll.
 */
export function PageScroll({ onScroll, children, ...props }: Omit<ScrollViewProps, 'children'> & { children?: React.ReactElement | React.ReactElement[] }) {
  return (
    <ScrollView
      {...props}
      ref={page}
      scrollEventThrottle={16}
      onScroll={(event) => {
        at.x = event.nativeEvent.contentOffset.x;
        at.y = event.nativeEvent.contentOffset.y;
        scrollEvents.dispatchEvent(browserEvent('scroll', {}));
        onScroll?.(event);
      }}
    >
      {children}
    </ScrollView>
  );
}
