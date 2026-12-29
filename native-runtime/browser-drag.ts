import type { GestureResponderEvent, ViewProps } from 'react-native';
import { BrowserEvents } from './browser-events';
import { pointer, touch, type PointerEvent, type TouchEvent } from './element-pointer';

/** What a browser tells the window while something is dragged. A finger on a phone is all of a mouse, a pointer and a touch. */
interface Told {
  pointermove: PointerEvent;
  mousemove: PointerEvent;
  touchmove: TouchEvent;
  pointerup: PointerEvent;
  mouseup: PointerEvent;
  touchend: TouchEvent;
  pointercancel: PointerEvent;
  touchcancel: TouchEvent;
}

type Listener<K extends keyof Told> = (event: Told[K]) => unknown;
type Options = Parameters<BrowserEvents['addEventListener']>[2];
type Handlers = Required<Pick<ViewProps, 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel'>>;

export interface WindowDrag {
  addEventListener<K extends keyof Told>(type: K, listener: Listener<K> | null | undefined, options?: Options): void;
  removeEventListener<K extends keyof Told>(type: K, listener: Listener<K> | null | undefined, options?: Options): void;
  /** for an element that is dragged: tells the listeners, and keeps the page from scrolling under the finger */
  readonly held: Handlers & Required<Pick<ViewProps, 'onStartShouldSetResponder' | 'onResponderGrant' | 'onResponderTerminationRequest'>>;
  /** for one that listens to touches: tells the listeners until the page takes the finger over, as in a browser */
  readonly followed: Handlers;
}

/**
 * The window, for a component that follows a drag there: `window.addEventListener('pointermove', move)` in what an
 * element's `onPointerDown` starts. A finger's events go on to the element it went down on wherever it moves, so that
 * element tells the listeners, with the numbers a browser gives them.
 */
export function createWindowDrag(): WindowDrag {
  const events = new BrowserEvents<PointerEvent & TouchEvent>();
  const send = (event: { readonly type: string }): void => void events.dispatchEvent(event);
  // an element in another one that is dragged too: both hear of a touch, and the window is told once
  let last: object | null = null;

  /** While fingers and pointers are listened for, a browser sends no mouse for a finger. */
  const tell = (pointerType: string, touchType: string, mouseType: string) => {
    const [asPointer, asTouch, asMouse] = [pointer(pointerType, send), touch(touchType, send), pointer(mouseType, send)];
    return (native: GestureResponderEvent): void => {
      if (native.nativeEvent === last) return;
      last = native.nativeEvent;
      if (!events.listens(pointerType, touchType)) return asMouse?.(native);
      asPointer?.(native);
      asTouch?.(native);
    };
  };

  const followed: Handlers = {
    onTouchMove: tell('pointermove', 'touchmove', 'mousemove'),
    onTouchEnd: tell('pointerup', 'touchend', 'mouseup'),
    // a mouse is never taken away: for a component that only knows one, it is let go
    onTouchCancel: tell('pointercancel', 'touchcancel', 'mouseup'),
  };
  return {
    addEventListener: (type, listener, options) => events.addEventListener(type, listener, options),
    removeEventListener: (type, listener, options) => events.removeEventListener(type, listener, options),
    followed,
    // `true` from the grant is what keeps a scroll view of Android from taking the finger
    held: { ...followed, onStartShouldSetResponder: () => true, onResponderGrant: () => true, onResponderTerminationRequest: () => false },
  };
}
