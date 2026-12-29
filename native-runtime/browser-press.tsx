import { useSyncExternalStore } from 'react';
import { Pressable, type GestureResponderEvent, type HostInstance } from 'react-native';
import { browserEvent, BrowserEvents, type BrowserPointerEvent } from './browser-events';

/** Presses that `document` is told of. They come from `OutsidePress`, which stands behind what the listener guards. */
export const pressEvents = new BrowserEvents<BrowserPointerEvent>();

const DOWN = ['pointerdown', 'mousedown', 'touchstart'];
const UP = ['pointerup', 'mouseup', 'touchend', 'click'];

function send(types: string[], native: GestureResponderEvent): void {
  const x = native.nativeEvent.pageX ?? 0;
  const y = native.nativeEvent.pageY ?? 0;
  const finger = { offsetX: native.nativeEvent.locationX ?? 0, offsetY: native.nativeEvent.locationY ?? 0, pointerId: 1, pointerType: 'touch', isPrimary: true, pressure: 0.5, movementX: 0, movementY: 0 };
  const fields = { clientX: x, clientY: y, pageX: x, pageY: y, ...finger, button: 0, buttons: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
  for (const type of types) pressEvents.dispatchEvent(browserEvent(type, fields, native.currentTarget as HostInstance));
}

// far past the edges of any screen
const REACH = { position: 'absolute', top: -4000, bottom: -4000, left: -4000, right: -4000 } as const;

/**
 * A layer under the element written after it, there only while something listens for presses outside. A press on it is
 * a press on the page outside the element: the listener's own `ref.contains(event.target)` says so.
 */
export function OutsidePress() {
  const listening = useSyncExternalStore(pressEvents.watch, () => pressEvents.listens(...DOWN, ...UP));
  if (!listening) return null;
  return <Pressable testID="outside-press" accessible={false} style={REACH} onPressIn={(e) => send(DOWN, e)} onPress={(e) => send(UP, e)} />;
}
