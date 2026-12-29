import { BrowserEvents, type BrowserEvent } from './browser-events';

/**
 * Listeners that code puts on an element itself: `box.addEventListener('scroll', place)`. An element of a phone takes none,
 * so the markup gives it the prop for the event, and that tells the listeners (`onScroll={tells(…)}`).
 */

type Options = Parameters<BrowserEvents['addEventListener']>[2];
type Heard = BrowserEvents<BrowserEvent>;
/** What a listener asks for is up to who wrote it, as with a listener of the page. */
type Listener = ((event: never) => unknown) | { handleEvent(event: never): unknown };

const heard = new WeakMap<object, Heard>();

export function listen(element: object | null | undefined, type: string, listener: Listener | null | undefined, options?: Options): void {
  if (!element) return;
  const events = heard.get(element) ?? new BrowserEvents<BrowserEvent>();
  heard.set(element, events);
  events.addEventListener(type, listener as Parameters<Heard['addEventListener']>[1], options);
}

export function unlisten(element: object | null | undefined, type: string, listener: Listener | null | undefined, options?: Options): void {
  if (element) heard.get(element)?.removeEventListener(type, listener as Parameters<Heard['removeEventListener']>[1], options);
}

interface Event {
  readonly type: string;
  readonly currentTarget: unknown;
  isPropagationStopped?(): boolean;
}

/** The handler of an element that has listeners: they hear first, and may keep the event from React's own, as on a page. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- it stands where a handler for any event may stand
export function tells(own?: ((event: any) => unknown) | null) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as above
  return (event: any): void => {
    const { currentTarget, isPropagationStopped } = event as Event;
    if (currentTarget) heard.get(currentTarget)?.dispatchEvent(event as Event);
    if (!isPropagationStopped?.()) own?.(event);
  };
}
