import type { GestureResponderEvent, ViewProps } from 'react-native';
import type { BrowserEvents } from './browser-events';
import { each, pointer, touch } from './element-pointer';

/** What a finger does to an element of a page, in the order a browser tells it. */
const START = ['pointerover', 'pointerenter', 'pointerdown', 'touchstart', 'mouseover', 'mouseenter', 'mousedown'];
const MOVE = ['pointermove', 'touchmove', 'mousemove'];
const LEAVE = ['pointerout', 'pointerleave', 'mouseout', 'mouseleave'];
const END = ['pointerup', 'touchend', 'mouseup'];
const CANCEL = ['pointercancel', 'touchcancel'];

/** How far a finger may slip and still click. */
const SLIP = 10;

type Handler = (native: GestureResponderEvent) => void;

/** The touches of a view for the listeners that code has put on its canvas with `addEventListener`. */
export function fingersFor(events: BrowserEvents): Required<Pick<ViewProps, 'onTouchStart' | 'onTouchMove' | 'onTouchEnd' | 'onTouchCancel'>> {
  const tell = (types: readonly string[]): Handler => {
    const handlers = types.map((type) => [type, (type.startsWith('touch') ? touch : pointer)(type, (event) => void events.dispatchEvent(event))] as const);
    return (native) => {
      for (const [type, handler] of handlers) if (events.listens(type)) handler?.(native);
    };
  };
  let from: { x: number; y: number } | null = null;
  const [down, up, click, leave] = [tell(START), tell(END), tell(['click']), tell(LEAVE)];
  return {
    onTouchStart(native) {
      const { pageX, pageY, touches } = native.nativeEvent;
      // two fingers click nothing
      from = (touches?.length ?? 0) > 1 ? null : { x: pageX, y: pageY };
      down(native);
    },
    onTouchMove: tell(MOVE),
    onTouchEnd(native) {
      const { pageX, pageY } = native.nativeEvent;
      const clicks = from && Math.hypot(pageX - from.x, pageY - from.y) <= SLIP;
      from = null;
      up(native);
      if (clicks) click(native);
      leave(native);
    },
    onTouchCancel: each(tell(CANCEL), leave) ?? leave,
  };
}
