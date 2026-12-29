import type { Ref } from 'react';
import type { GestureResponderEvent, HostInstance } from 'react-native';
import { attach } from './element-ref';

/** An event as React's web events are shaped, whatever native event it was made from. */
export interface SyntheticEvent<Target = HostInstance> {
  readonly type: string;
  readonly target: Target;
  readonly currentTarget: Target;
  readonly nativeEvent: object;
  readonly timeStamp: number;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly eventPhase: number;
  readonly isTrusted: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  isDefaultPrevented(): boolean;
  isPropagationStopped(): boolean;
  persist(): void;
}

/** A handler that may ask for a narrower event than it is sent, which React's own handler types allow too. */
export type EventHandler<Event> = { bivarianceHack(event: Event): unknown }['bivarianceHack'];

/** An event for a handler written for the browser. Preventing or stopping it is told to `native`, when there is one. */
export function syntheticEvent<Target>(type: string, target: Target, nativeEvent: unknown, native?: { preventDefault(): void; stopPropagation(): void }): SyntheticEvent<Target> {
  let prevented = false;
  let stopped = false;
  return {
    type,
    target,
    currentTarget: target,
    // a change of a field, or a press that code makes, has none here, and in a browser there always is one to ask
    nativeEvent: nativeEvent !== null && typeof nativeEvent === 'object' ? nativeEvent : { type, ...NO_KEYS },
    timeStamp: Date.now(),
    bubbles: true,
    cancelable: true,
    eventPhase: 2,
    isTrusted: true,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
      native?.preventDefault();
    },
    stopPropagation() {
      stopped = true;
      native?.stopPropagation();
    },
    isDefaultPrevented: () => prevented,
    isPropagationStopped: () => stopped,
    persist() {},
  };
}

/** Gives an event more fields; the getters it has stay getters. */
export function withFields<Event extends object, Fields extends object>(event: Event, fields: Fields): Event & Fields {
  return Object.defineProperties(event, Object.getOwnPropertyDescriptors(fields)) as Event & Fields;
}

/**
 * What a click handler written for the browser reads, made from a press. A finger has no buttons and no modifier keys, so
 * those hold what a plain click holds.
 */
export interface PressEvent extends SyntheticEvent {
  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  readonly screenX: number;
  readonly screenY: number;
  /** 1 for a press, 2 for a double press */
  readonly detail: number;
  readonly button: number;
  readonly buttons: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

export type PressHandler = EventHandler<PressEvent>;
type NativeHandler = (event: GestureResponderEvent) => void;
type Press = PressEvent & { currentTarget: HostInstance };

/** A finger holds no keys down. */
export const NO_KEYS = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false } as const;

function pressEvent(type: string, detail: number, native: GestureResponderEvent): Press {
  // a press made by a screen reader or a keyboard has no place
  const x = native.nativeEvent.pageX ?? 0;
  const y = native.nativeEvent.pageY ?? 0;
  const event = syntheticEvent(type, native.currentTarget as HostInstance, native.nativeEvent, native);
  return withFields(event, { target: native.target as HostInstance, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y, detail, button: 0, buttons: 0, ...NO_KEYS });
}

/** The handlers of elements that hear presses made on what is inside them, by their native view. */
const outer = new WeakMap<object, PressHandler>();
/** What a part of a library hears of the presses inside it, asked when there is one, as its handler changes. */
const parts = new WeakMap<object, (hasOwn: boolean) => PressHandler | null | undefined>();
let listening = 0;

/**
 * On the web a click on a button inside a clickable card runs both handlers, the button's first. A phone gives a press
 * to the innermost element only, so an element that has to hear the presses inside it says so with this, as its `ref`.
 */
export function hearPresses(handler: PressHandler | null | undefined, ref?: Ref<HostInstance>): (node: HostInstance) => () => void {
  return (node) => {
    const detach = attach(ref, node);
    if (!handler) return detach;
    outer.set(node, handler);
    listening++;
    return () => {
      outer.delete(node);
      listening--;
      detach();
    };
  };
}

/** Lets a part hear the presses inside it. `ask` is told whether its element hears them with a handler of its own. */
export function hearAsPart(node: HostInstance, ask: (hasOwn: boolean) => PressHandler | null | undefined): () => void {
  parts.set(node, ask);
  listening++;
  let isOver = false;
  return () => {
    if (isOver) return;
    isOver = true;
    parts.delete(node);
    listening--;
  };
}

/** Takes a press to the elements around the one it was made on, from the inside out, until one stops it. */
function rise(event: Press): void {
  if (!listening) return;
  for (let node = event.currentTarget?.parentNode; node && !event.isPropagationStopped(); node = node.parentNode) {
    const own = outer.get(node);
    const part = parts.get(node)?.(!!own);
    if (!own && !part) continue;
    event.currentTarget = node as HostInstance;
    const was = event.defaultPrevented;
    own?.(event);
    // of the two on one element the author's decides whether the part's runs
    if (was || !event.defaultPrevented) part?.(event);
  }
}

/** Presses that were taken to the elements around, by what the phone sent: those hear one press once, whoever else is told of it. */
const taken = new WeakSet<object>();

function send(event: Press, handler: PressHandler | null | undefined, afterwards?: PressHandler): void {
  const { nativeEvent } = event;
  const isNew = !nativeEvent || !taken.has(nativeEvent);
  if (nativeEvent) taken.add(nativeEvent);
  handler?.(event);
  if (isNew) rise(event);
  if (!event.defaultPrevented) afterwards?.(event);
}

/**
 * A click handler as an `onPress`. `afterwards` is what the element itself does unless the handler prevents it: a link
 * opens its address, a submit button sends its form.
 */
export function press(handler: PressHandler | null | undefined, afterwards?: PressHandler): NativeHandler {
  return (native) => send(pressEvent('click', 1, native), handler, afterwards);
}

/** `onClickCapture` and `onClick` of one element: the second does not run when the first stops the event. */
export function inTurn(first: PressHandler | null | undefined, then: PressHandler | null | undefined): PressHandler {
  return (event: PressEvent) => {
    first?.(event);
    if (!event.isPropagationStopped()) then?.(event);
  };
}

/** For an element with several handlers of a press: the elements around it hear it when this is called, after all of them. */
export function holdBack(native: GestureResponderEvent): () => void {
  const isNew = !taken.has(native.nativeEvent);
  taken.add(native.nativeEvent);
  return () => {
    if (!isNew || native.isPropagationStopped()) return;
    const event = pressEvent('click', 1, native);
    if (native.isDefaultPrevented()) event.preventDefault();
    rise(event);
  };
}

/** A click made by code, not by a finger. */
export function clickOn(node: HostInstance, handler: PressHandler | null | undefined, afterwards?: PressHandler): void {
  const event = syntheticEvent('click', node, null);
  send(withFields(event, { target: node, currentTarget: node, clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0, detail: 0, button: 0, buttons: 0, ...NO_KEYS }), handler, afterwards);
}

/**
 * The props of a clickable element with other controls inside: it hears the presses made on them too. A screen reader
 * goes to those controls one by one, so it is not one element for it.
 */
export function pressArea(handler: PressHandler | null | undefined, ref?: Ref<HostInstance>): { accessible: false; ref: (node: HostInstance) => () => void; onPress: NativeHandler } {
  return { accessible: false, ref: hearPresses(handler, ref), onPress: press(handler) };
}

/** An `onContextMenu` handler as an `onLongPress`: a held finger is a phone's right click. */
export function holdPress(handler: PressHandler | null | undefined): NativeHandler {
  return (native) => send(pressEvent('contextmenu', 0, native), handler);
}

const DOUBLE = 300;
const lastPress = new WeakMap<object, number>();

/** An `onPress` that also runs `onDoubleClick` on the second of two quick presses, as the browser does after its click. */
export function doublePress(onDoubleClick: PressHandler | null | undefined, onClick?: PressHandler | null): NativeHandler {
  return (native) => {
    const node = native.currentTarget as HostInstance;
    const again = native.timeStamp - (lastPress.get(node) ?? -Infinity) < DOUBLE;
    lastPress.set(node, again ? -Infinity : native.timeStamp);
    send(pressEvent('click', again ? 2 : 1, native), onClick);
    if (again) send(pressEvent('dblclick', 2, native), onDoubleClick);
  };
}

/** A focus or blur event. A phone does not say where focus came from or goes to. */
export interface FocusEvent<Target = HostInstance> extends SyntheticEvent<Target> {
  readonly relatedTarget: HostInstance | null;
}

export function focusEvent<Target>(type: 'focus' | 'blur', target: Target, nativeEvent: unknown): FocusEvent<Target> {
  return withFields(syntheticEvent(type, target, nativeEvent), { relatedTarget: null });
}

/** A box was scrolled: how far is asked of the box itself, `event.currentTarget.scrollTop`. */
export type UIEvent<Target = HostInstance> = SyntheticEvent<Target>;

/** `onScroll` for a handler that reads its event. The box is the target, as in a browser. */
export function whenScrolled(handler: EventHandler<UIEvent> | null | undefined) {
  if (!handler) return undefined;
  return (native: { currentTarget: unknown; nativeEvent: unknown; preventDefault(): void; stopPropagation(): void }): void => {
    handler(syntheticEvent('scroll', native.currentTarget as HostInstance, native.nativeEvent, native));
  };
}

/** A focus or blur handler given its event as the browser shapes it. */
export function focus(type: 'focus' | 'blur', handler: EventHandler<FocusEvent> | null | undefined) {
  if (!handler) return undefined;
  return (native: { currentTarget: unknown; target: unknown; nativeEvent: unknown; preventDefault(): void; stopPropagation(): void }): void => {
    const event = syntheticEvent(type, native.currentTarget as HostInstance, native.nativeEvent, native);
    handler(withFields(event, { target: native.target as HostInstance, relatedTarget: null }));
  };
}

/** A key, as a text field reports it: the character typed, `Enter` or `Backspace`. */
export interface KeyEvent<Target = HostInstance> extends SyntheticEvent<Target> {
  /** a phone does not say when a word is still being put together (Japanese, Chinese): it never is, here */
  readonly nativeEvent: { readonly isComposing: false };
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly repeat: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

/** What was pasted. A phone only pastes text into a field. */
export interface PasteEvent<Target = HostInstance> extends SyntheticEvent<Target> {
  readonly clipboardData: {
    readonly types: readonly string[];
    readonly files: readonly File[];
    readonly items: readonly { readonly kind: 'string' | 'file'; readonly type: string; getAsString(take: (text: string) => void): void; getAsFile(): File | null }[];
    getData(type: string): string;
  };
}

/** `event.clipboardData.getData('text')`, for a text that came into a field all at once. */
export function pasteEvent<Target>(text: string, target: Target, nativeEvent: unknown): PasteEvent<Target> {
  const type = 'text/plain';
  const items = [{ kind: 'string' as const, type, getAsString: (take: (text: string) => void) => take(text), getAsFile: () => null }];
  return withFields(syntheticEvent('paste', target, nativeEvent), { clipboardData: { types: [type], files: [], items, getData: (asked: string) => (/^(?:text|text\/plain)$/i.test(asked) ? text : '') } });
}

/**
 * The handlers of a field and of the elements around it, for one event: from the inside out, as a browser runs them,
 * until one stops it. A phone's field tells nobody else about its keys.
 */
export function upward<Event extends { isPropagationStopped(): boolean }>(...handlers: (((event: Event) => unknown) | null | undefined)[]): (event: Event) => void {
  return (event) => {
    for (const handler of handlers) {
      handler?.(event);
      if (event.isPropagationStopped()) return;
    }
  };
}

const KEY_CODES: Readonly<Record<string, number>> = { Backspace: 8, Tab: 9, Enter: 13 };

export function keyEvent<Target>(type: 'keydown' | 'keyup', key: string, target: Target, nativeEvent: unknown): KeyEvent<Target> {
  const keyCode = KEY_CODES[key] ?? (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
  return withFields(syntheticEvent(type, target, nativeEvent), { nativeEvent: { ...(nativeEvent as object), isComposing: false as const }, key, code: key.length === 1 ? '' : key, keyCode, repeat: false, ...NO_KEYS });
}
