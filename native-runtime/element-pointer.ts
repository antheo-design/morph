import type { GestureResponderEvent, HostInstance, NativeTouchEvent, ViewProps } from 'react-native';
import { NO_KEYS, syntheticEvent, withFields, type EventHandler, type PressEvent, type SyntheticEvent } from './element-events';

/**
 * What a pointer or mouse handler written for the browser reads, made from a touch. React Native 0.88 does not send
 * pointer events, but its touch events keep what a pointer's do on a touch screen: they go to the element the finger went
 * down on until it is lifted, wherever it moves, and end with a cancel when a scroll view takes the finger over.
 */
export interface PointerEvent extends PressEvent {
  readonly nativeEvent: NativeTouchEvent;
  readonly relatedTarget: null;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;
  readonly pressure: number;
  /** from the corner of the element the finger went down on */
  readonly offsetX: number;
  readonly offsetY: number;
  /** how far the finger has come since the event before */
  readonly movementX: number;
  readonly movementY: number;
}

export type PointerHandler = EventHandler<PointerEvent>;
type NativeHandler = (event: GestureResponderEvent) => void;

const LIFTED = /(?:up|end|cancel|leave|out)$/;

const place = (t: NativeTouchEvent) => ({ clientX: t.pageX, clientY: t.pageY, pageX: t.pageX, pageY: t.pageY, screenX: t.pageX, screenY: t.pageY });

const last = { id: -1, at: -1, x: 0, y: 0, by: { movementX: 0, movementY: 0 } };

/** How far a finger moved since its event before this one; the same for every element that hears of the same event. */
function movement(t: NativeTouchEvent, moves: boolean): { movementX: number; movementY: number } {
  const id = Number(t.identifier);
  if (last.id === id && last.at === t.timestamp) return last.by;
  const by = moves && last.id === id ? { movementX: t.pageX - last.x, movementY: t.pageY - last.y } : { movementX: 0, movementY: 0 };
  Object.assign(last, { id, at: t.timestamp, x: t.pageX, y: t.pageY, by });
  return by;
}

const touched = new WeakSet<HostInstance>();

/** `el.matches(':hover')`: whether a finger is on an element, for one that is told as fingers come and go. */
export const isTouched = (element: unknown): boolean => touched.has(element as HostInstance);

/**
 * A pointer or mouse handler as a touch handler: `onTouchStart={pointer('pointerdown', onPointerDown)}`. Undefined for no
 * handler, so an optional one can be passed on.
 */
export function pointer(type: string, handler: PointerHandler | null | undefined): NativeHandler | undefined {
  if (!handler) return undefined;
  const lifted = LIFTED.test(type);
  const told = type.endsWith('enter') ? 'add' : type.endsWith('leave') ? 'delete' : null;
  return (native) => {
    const touch = native.nativeEvent;
    if (told) touched[told](native.currentTarget as HostInstance);
    const event = syntheticEvent(type, native.currentTarget as HostInstance, touch, native);
    handler(
      withFields(event, {
        ...place(touch),
        ...movement(touch, type.endsWith('move')),
        ...NO_KEYS,
        nativeEvent: touch,
        target: native.target as HostInstance,
        relatedTarget: null,
        pointerId: Number(touch.identifier) + 1,
        pointerType: 'touch',
        isPrimary: Number(touch.identifier) === 0,
        pressure: lifted ? 0 : touch.force || 0.5,
        offsetX: touch.locationX,
        offsetY: touch.locationY,
        detail: 0,
        button: type.endsWith('move') ? -1 : 0,
        buttons: lifted ? 0 : 1,
      }),
    );
  };
}

/**
 * A finger has no hover. What an element does while the mouse is on it, it does while a finger is: `enter` as the finger
 * comes down, `leave` as it goes.
 */
export function whileTouched(enter: PointerHandler | null | undefined, leave?: PointerHandler | null): Pick<ViewProps, 'onTouchStart' | 'onTouchEnd' | 'onTouchCancel'> {
  const left = pointer('pointerleave', leave);
  return { onTouchStart: pointer('pointerenter', enter), onTouchEnd: left, onTouchCancel: left };
}

export interface TouchPoint {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  readonly screenX: number;
  readonly screenY: number;
  readonly force: number;
}

/** What a touch handler written for the browser reads. */
export interface TouchEvent extends SyntheticEvent {
  /** every finger on the screen */
  readonly touches: readonly TouchPoint[];
  /** the fingers that went down on the same element */
  readonly targetTouches: readonly TouchPoint[];
  readonly changedTouches: readonly TouchPoint[];
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

export type TouchHandler = EventHandler<TouchEvent>;

const touchPoint = (t: NativeTouchEvent): TouchPoint => ({ identifier: Number(t.identifier), force: t.force ?? 0, ...place(t) });

/** A touch handler written for the browser, given its event as the browser shapes it. */
export function touch(type: string, handler: TouchHandler | null | undefined): NativeHandler | undefined {
  if (!handler) return undefined;
  return (native) => {
    const { touches, changedTouches, target } = native.nativeEvent;
    const event = syntheticEvent(type, native.currentTarget as HostInstance, native.nativeEvent, native);
    handler(
      withFields(event, {
        ...NO_KEYS,
        target: native.target as HostInstance,
        touches: touches.map(touchPoint),
        targetTouches: touches.filter((t) => t.target === target).map(touchPoint),
        changedTouches: changedTouches.map(touchPoint),
      }),
    );
  };
}

/** One handler that runs several, in order: a touch stands for a pointer, a mouse and a finger event at once. */
export function each<Event>(...handlers: (((event: Event) => unknown) | null | undefined)[]): ((event: Event) => void) | undefined {
  const given = handlers.filter((handler) => !!handler);
  if (!given.length) return undefined;
  return (event) => {
    for (const handler of given) handler?.(event);
  };
}
