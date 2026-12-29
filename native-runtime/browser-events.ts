import type { HostInstance } from 'react-native';

/** An event as a browser's listener is given it, with what a phone can tell. */
export interface BrowserEvent {
  readonly type: string;
  readonly target: HostInstance | null;
  readonly currentTarget: HostInstance | null;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface BrowserKeyEvent extends BrowserEvent {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly repeat: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

export interface BrowserPointerEvent extends BrowserEvent {
  readonly clientX: number;
  readonly clientY: number;
  readonly pageX: number;
  readonly pageY: number;
  /** from the corner of the element */
  readonly offsetX: number;
  readonly offsetY: number;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;
  readonly pressure: number;
  readonly movementX: number;
  readonly movementY: number;
  readonly button: number;
  readonly buttons: number;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

export function browserEvent<Fields extends object>(type: string, fields: Fields, target: HostInstance | null = null): BrowserEvent & Fields {
  let prevented = false;
  return {
    ...fields,
    type,
    target,
    currentTarget: null,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {},
  };
}

type Listener<Event> = ((event: Event) => unknown) | { handleEvent(event: Event): unknown };
type Options = boolean | { capture?: boolean; once?: boolean; passive?: boolean; signal?: unknown };

interface Entry<Event> {
  type: string;
  listener: Listener<Event>;
  capture: boolean;
  once: boolean;
}

const captures = (options?: Options): boolean => (typeof options === 'boolean' ? options : options?.capture === true);

/**
 * A browser's event target for something a phone tells in another way. `start` subscribes to the phone when the first
 * listener arrives and gives what ends that, which runs when the last one is gone. Listeners are added and removed as in
 * a browser, so the clean-up the component already has works.
 */
export class BrowserEvents<Event extends BrowserEvent = BrowserEvent> {
  private entries: Entry<Event>[] = [];
  private stop: (() => void) | null = null;
  private readonly watchers = new Set<() => void>();

  constructor(private readonly start?: (send: (event: Event) => void) => () => void) {}

  addEventListener(type: string, listener: Listener<Event> | null | undefined, options?: Options): void {
    if (!listener) return;
    const capture = captures(options);
    if (this.entries.some((e) => e.type === type && e.listener === listener && e.capture === capture)) return;
    const signal = typeof options === 'object' ? (options.signal as { aborted: boolean; addEventListener(type: string, done: () => void): void } | undefined) : undefined;
    if (signal?.aborted) return;
    signal?.addEventListener('abort', () => this.removeEventListener(type, listener, options));
    this.entries.push({ type, listener, capture, once: typeof options === 'object' && options.once === true });
    this.stop ??= this.start?.((event) => this.dispatchEvent(event)) ?? null;
    this.changed();
  }

  removeEventListener(type: string, listener: Listener<Event> | null | undefined, options?: Options): void {
    const capture = captures(options);
    const index = this.entries.findIndex((e) => e.type === type && e.listener === listener && e.capture === capture);
    if (index === -1) return;
    this.entries.splice(index, 1);
    if (!this.entries.length) {
      this.stop?.();
      this.stop = null;
    }
    this.changed();
  }

  dispatchEvent(given: { readonly type: string; readonly defaultPrevented?: boolean }): boolean {
    const event = given as Event;
    for (const entry of this.entries.filter((e) => e.type === event.type)) {
      if (!this.entries.includes(entry)) continue;
      if (entry.once) this.removeEventListener(entry.type, entry.listener, entry.capture);
      if (typeof entry.listener === 'function') entry.listener(event);
      else entry.listener.handleEvent(event);
    }
    return !event.defaultPrevented;
  }

  /** whether anything listens for one of these */
  listens(...types: string[]): boolean {
    return this.entries.some((e) => types.includes(e.type));
  }

  /** tells when listeners come and go, for useSyncExternalStore */
  watch = (told: () => void): (() => void) => {
    this.watchers.add(told);
    return () => void this.watchers.delete(told);
  };

  private changed(): void {
    for (const told of this.watchers) told();
  }
}

/** For an event a phone has nothing to tell: listeners are kept and removed, and never called. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- code reads what the browser's event has, in a listener that never runs
export const unheardEvents = new BrowserEvents<any>();

/** The events an app makes up and sends to itself through \`window\`, with \`new CustomEvent\`. */
export const customEvents = new BrowserEvents<never>();
