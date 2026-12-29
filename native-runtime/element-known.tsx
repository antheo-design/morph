import { useCallback, useLayoutEffect, useRef, type ReactElement, type ReactNode, type Ref } from 'react';
import type { GestureResponderEvent, HostInstance } from 'react-native';
import { onInner, within } from './element-around';
import { clickOn } from './element-events';
import { attach } from './element-ref';
import { matches as fits, type Subject } from './element-selector';

/**
 * React Native's elements know nothing of the tag, the classes and the attributes they were written with. The ones that
 * code looks for (`closest('button')`, `querySelector('[data-id="4"]')`, `getAttribute('data-id')`) stand in a Known, which
 * remembers them.
 */
export interface KnownProps {
  tag: string;
  /** the attributes code asks for, by their names in JSX, `className` among them */
  attributes?: { readonly [name: string]: unknown };
  /** the element itself */
  children: ReactElement<{ ref?: Ref<object> }>;
}

interface Facts {
  tag: string;
  attributes: { readonly [name: string]: unknown };
  /** the props of the native element, for a press that code makes */
  props: { readonly onPress?: unknown; readonly disabled?: unknown };
}

type Node = HostInstance;
/** An element that code asks, or none: a question to nothing is answered as one to an empty page. */
/** what may be an element: the target of an event is anything until it is asked */
type Maybe = unknown;

class Entry implements Subject {
  /** what code wrote over what React gives: it stays until React gives something else */
  private readonly written = new Map<string, { value: string | null; over: string | null }>();

  constructor(
    readonly node: Node,
    private readonly facts: { readonly current: Facts },
  ) {}

  get tag(): string {
    return this.facts.current.tag;
  }

  get props(): Facts['props'] {
    return this.facts.current.props;
  }

  get(name: string): string | null {
    const own = this.given(name);
    const written = this.written.get(name);
    return written && written.over === own ? written.value : own;
  }

  set(name: string, value: string | null): void {
    this.written.set(name, { value, over: this.given(name) });
  }

  /** The nearest element around it that is known too. */
  get around(): Entry | null {
    return entryAbove(viewOf(this.node).parentNode as Node | null);
  }

  private given(name: string): string | null {
    const { attributes } = this.facts.current;
    for (const [key, value] of Object.entries(attributes)) if (nameOf(key) === name) return textOf(name, value);
    return null;
  }
}

const RENAMED: { readonly [name: string]: string } = { className: 'class', htmlFor: 'for' };
const nameOf = (prop: string): string => RENAMED[prop] ?? prop.toLowerCase();

/** An attribute as React writes it into a page; null when it leaves it out. */
function textOf(name: string, value: unknown): string | null {
  if (value === null || value === undefined || typeof value === 'function' || typeof value === 'symbol') return null;
  if (typeof value === 'boolean') return /^(?:aria|data)-/.test(name) ? String(value) : value ? '' : null;
  return String(value);
}

const known = new WeakMap<object, Entry>();
/** those on the screen */
const all = new Set<Entry>();

/** The view itself: a shape of react-native-svg holds its own as `root`. */
function viewOf(node: object): Node {
  let view = node as { readonly root?: object };
  while (view.root) view = view.root;
  return view as unknown as Node;
}

const entryOf = (node: Maybe): Entry | null => (node ? (known.get(viewOf(node)) ?? null) : null);

function entryAbove(from: Node | null): Entry | null {
  for (let node = from; node; node = node.parentNode as Node | null) {
    const entry = known.get(node);
    if (entry) return entry;
  }
  return null;
}

export function Known({ tag, attributes = {}, children: element }: KnownProps): ReactNode {
  const own = within(element).props as Facts['props'] & { ref?: Ref<object> };
  const { ref } = own;
  const facts = useRef<Facts>({ tag, attributes, props: own });
  useLayoutEffect(() => {
    facts.current = { tag, attributes, props: own };
  });
  const leave = useRef<(() => void) | null>(null);
  const hold = useCallback(
    (node: object | null) => {
      // Reanimated and react-native-svg say that an element has gone with a null, and never call what a ref gave back
      leave.current?.();
      if (!node) return undefined;
      const entry = new Entry(node as Node, facts);
      const view = viewOf(node);
      known.set(view, entry);
      all.add(entry);
      const detach = attach(ref, node);
      const gone = (): void => {
        if (leave.current !== gone) return;
        leave.current = null;
        known.delete(view);
        all.delete(entry);
        detach();
      };
      leave.current = gone;
      return gone;
    },
    [ref],
  );
  return onInner(element, { ref: hold });
}

/** What a library's part gives the element inside it goes past this, to the element (lib-part.tsx). */
Known.isAround = true;

/** `element.closest(selector)`: the element or the nearest one around it that fits. */
export function closest<Found extends object = HostInstance>(element: Maybe, selector: string): Found | null {
  for (let entry = element ? entryAbove(viewOf(element)) : null; entry; entry = entry.around) if (fits(entry, selector)) return entry.node as unknown as Found;
  return null;
}

/** `element.matches(selector)` */
export function matches(element: Maybe, selector: string): boolean {
  const entry = entryOf(element);
  return !!entry && fits(entry, selector);
}

const FOLLOWING = 4;

/** `element.querySelectorAll(selector)`, in the order they stand on the screen. */
export function queryAll<Found extends object = HostInstance>(element: Maybe, selector: string): Found[] {
  if (!element) return [];
  const root = viewOf(element);
  const found = [...all].filter((entry) => fits(entry, selector) && viewOf(entry.node) !== root && root.contains(viewOf(entry.node)));
  return found.sort((a, b) => (viewOf(a.node).compareDocumentPosition(viewOf(b.node)) & FOLLOWING ? -1 : 1)).map((entry) => entry.node as unknown as Found);
}

/** `element.querySelector(selector)` */
export function query<Found extends object = HostInstance>(element: Maybe, selector: string): Found | null {
  return queryAll<Found>(element, selector)[0] ?? null;
}

/** `document.getElementById(id)` */
export function byId<Found extends object = HostInstance>(id: string): Found | null {
  for (const entry of all) if (entry.get('id') === id) return entry.node as unknown as Found;
  return null;
}

/** `document.elementFromPoint(x, y)`, of those that code looks for: what is inside another, or after it, lies over it. */
export function atPoint(x: number, y: number): HostInstance | null {
  let found: Entry | null = null;
  for (const entry of all) {
    const { left, top, right, bottom } = viewOf(entry.node).getBoundingClientRect();
    if (x < left || x >= right || y < top || y >= bottom) continue;
    if (!found || viewOf(found.node).compareDocumentPosition(viewOf(entry.node)) & FOLLOWING) found = entry;
  }
  return (found?.node as unknown as HostInstance | undefined) ?? null;
}

/** `element.getAttribute(name)` */
export const readAttribute = (element: Maybe, name: string): string | null => entryOf(element)?.get(name.toLowerCase()) ?? null;

/** `element.dataset.name` */
export const readData = (element: Maybe, name: string): string | undefined => readAttribute(element, dataName(name)) ?? undefined;

/** `element.style.getPropertyValue('--name')`, of a variable its component gives it */
export const readStyle = (element: Maybe, name: string): string => readAttribute(element, `style:${name}`) ?? '';

const dataName = (name: string): string => `data-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/** `element.setAttribute(name, value)`, and `removeAttribute(name)` with null, for one that changes nothing on the screen. */
export function writeAttribute(element: Maybe, name: string, value: unknown): void {
  entryOf(element)?.set(name.toLowerCase(), value === null ? null : String(value));
}

/** `element.dataset.name = value` */
export const writeData = (element: Maybe, name: string, value: unknown): void => writeAttribute(element, dataName(name), value);

/** `element.toggleAttribute(name, on)` */
export function toggleAttribute(element: Maybe, name: string, on?: boolean): boolean {
  const isOn = on ?? readAttribute(element, name) === null;
  if (isOn !== (readAttribute(element, name) !== null)) writeAttribute(element, name, isOn ? '' : null);
  return isOn;
}

/** `button.disabled` */
export const isDisabled = (element: Maybe): boolean => readAttribute(element, 'disabled') !== null;

/**
 * `element.click()`: what a press of a finger does, on the element and on those around it that hear it. One that is
 * disabled does nothing.
 */
export function click(element: Maybe): void {
  if (!element) return;
  const node = element as Node & { click?: () => void };
  const { onPress, disabled } = entryOf(element)?.props ?? {};
  if (disabled === true) return;
  if (typeof node.click === 'function') node.click();
  else if (typeof onPress === 'function') onPress(pressBy(node));
  else clickOn(node, null);
}

/** A press that no finger made: it has no place. */
const pressBy = (node: Node): GestureResponderEvent => ({ nativeEvent: {}, currentTarget: node, target: node, timeStamp: Date.now(), type: 'press', preventDefault() {}, stopPropagation() {} }) as unknown as GestureResponderEvent;
