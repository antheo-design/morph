import { useInsertionEffect, useLayoutEffect, useReducer, useState, type ReactElement, type Ref } from 'react';
import { attach } from './element-ref';

/** What code writes: which of the texts its component knows for the name, and the numbers in it. 0 takes a write back. */
export type Said = readonly [which: number, ...numbers: (number | string)[]];

/** Stands for a text the component knows nothing of, which is then said whole. */
const ANY = -1;

const NOTHING: Said = [0];

/** What the component itself says for the names that code writes. */
export type Own = { readonly [name: string]: unknown };

/**
 * What code has written over the style and the attributes of an element that other styles hang on: a variable
 * (`el.style.setProperty('--x', …)`), `data-open`, a property that a view cannot be told by itself. The markup asks for it
 * while it renders, so a render of the component changes nothing of it, as in a browser. Only a new value of the component's
 * own takes its place, as React sets what has changed.
 */
export class Hand {
  constructor(
    private readonly said: ReadonlyMap<string, Said>,
    /** for an element that has no ref of its own */
    readonly ref: (element: object | null) => void,
    /** for an element whose ref is that of somebody else, who gets it as well: `ref={hand.refWith(ref)}` */
    readonly refWith: <T extends object>(ref: Ref<T> | undefined) => (element: T | null) => (() => void) | undefined,
  ) {}

  /** Which of the texts that stand in the component was written for a name; 0 when none is. */
  at(name: string): number {
    return this.said.get(name)?.[0] ?? 0;
  }

  /** All that was written, where the component does not know the texts there are. */
  text(name: string): string {
    return String(this.said.get(name)?.[1] ?? '');
  }

  /**
   * The number that was written, where nothing but numbers are; what the component itself says while there is none. Where
   * it says nothing that is undefined, which the markup asks before it counts with it.
   */
  number(name: string): number;
  number<T>(name: string, own: T): T | number;
  number(name: string, own?: unknown): unknown {
    const [, value] = this.said.get(name) ?? NOTHING;
    return value === undefined ? own : Number(value);
  }

  /** A number in what was written. */
  value(name: string, index: number): number {
    return Number(this.said.get(name)?.[index + 1] ?? 0);
  }
}

class Writer {
  private said: ReadonlyMap<string, Said> = new Map();
  private element: object | null = null;
  /** what the component said when it was last shown */
  private own: Own = {};

  constructor(private readonly draw: () => void) {}

  readonly hold = (element: object | null): void => {
    if (element === null || element === this.element) return;
    writers.set(element, this);
    // an element that is made anew has nothing written on it
    const isOther = this.element !== null && this.said.size > 0;
    this.element = element;
    if (!isOther) return;
    this.said = new Map();
    this.draw();
  };

  private readonly shared = new WeakMap<object, unknown>();

  /** The same function for the same ref, so that React does not take the element away and give it again with every render. */
  readonly holdWith = <T extends object>(ref: Ref<T> | undefined): ((element: T | null) => (() => void) | undefined) => {
    const make = () => (element: T | null): (() => void) | undefined => {
      this.hold(element);
      return element ? attach(ref, element) : undefined;
    };
    if (!ref) return this.hold as unknown as ReturnType<typeof make>;
    const known = this.shared.get(ref) as ReturnType<typeof make> | undefined;
    const made = known ?? make();
    if (!known) this.shared.set(ref, made);
    return made;
  };

  write(name: string, said: Said | null): void {
    if (!said) return;
    const before = this.said.get(name) ?? NOTHING;
    if (before.length === said.length && before.every((one, i) => one === said[i])) return;
    // a browser leaves out what it cannot read
    if (said[0] !== ANY && said.slice(1).some((one) => !Number.isFinite(Number(one)))) return;
    this.said = new Map(this.said).set(name, said);
    this.draw();
  }

  /** What stands for a name now: what code wrote last, or what the component says. */
  now(name: string): Said | string {
    return this.said.get(name) ?? wordOf(this.own[name]);
  }

  read(own: Own): Hand {
    return new Hand(this.left(own), this.hold, this.holdWith);
  }

  /** The component is shown with what it says now. */
  settle(own: Own): void {
    this.said = this.left(own);
    this.own = own;
  }

  /** What is still written once the component says this: a value that is new there wins over what code wrote before. */
  private left(own: Own): ReadonlyMap<string, Said> {
    const isNew = ([name]: readonly [string, Said]): boolean => name in own && !Object.is(own[name], this.own[name]);
    return [...this.said].some(isNew) ? new Map([...this.said].filter((one) => !isNew(one))) : this.said;
  }
}

const writers = new WeakMap<object, Writer>();

const NO_OWN: Own = {};

/** What code has written to the element of a ref; without one, the element takes the `ref` it gives. */
export function useHand(of?: { readonly current: object | null } | null, own: Own = NO_OWN): Hand {
  const [, draw] = useReducer((times: number) => times + 1, 0);
  const [writer] = useState(() => new Writer(draw));
  // as React sets its values: before any effect, so that what an effect writes stands over them
  useInsertionEffect(() => writer.settle(own));
  // before any effect of the component writes
  useLayoutEffect(() => {
    if (of) writer.hold(of.current);
  });
  return writer.read(own);
}

/**
 * The markup that hangs on what code writes to an element. It alone is drawn again for a write: the component it stands in
 * is not, and its effects do not run, as in a browser.
 */
export function Handed({ of, own, children }: { of?: { readonly current: object | null }; own?: Own; children: (hand: Hand) => ReactElement }): ReactElement {
  return children(useHand(of, own));
}

/** For markup that cannot be told what code writes. */
export const NO_HAND = new Hand(new Map(), () => {}, (ref) => (element) => (element ? attach(ref, element) : undefined));

const wordOf = (value: unknown): string => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** `el.style.getPropertyValue('--x')`, of an element that code writes `--x` to: the text a browser gives. */
export function readBack(element: object | null | undefined, name: string, texts: { readonly [which: number]: string }): string {
  const now = element ? (writers.get(element)?.now(name) ?? '') : '';
  if (typeof now === 'string') return now;
  const [which, ...numbers] = now;
  if (which === ANY) return String(numbers[0] ?? '');
  return (texts[which] ?? '').split('{}').reduce((text, part, i) => text + String(numbers[i - 1] ?? '') + part);
}

/** A text that is only known now: `el.style.setProperty('--tone', tone)`. Nothing takes back what was written, as in a browser. */
export function anyText(value: string | number | boolean | null | undefined, isAttribute = false): Said {
  // an attribute is there with any text: `null` is one as well
  if (isAttribute) return [ANY, String(value)];
  const text = String(value ?? '').trim();
  return text ? [ANY, text] : NOTHING;
}

/** `el.style.setProperty('--x', `${x}px`)`, where `${…}px` is the first text the component knows for `--x`: `write(el, '--x', [1, x])`. */
export function write(element: object | null | undefined, name: string, said: Said | null): void {
  if (element) writers.get(element)?.write(name, said);
}

/**
 * Which of the texts a component knows a function of its own gave, and the numbers in it: `40%` is `[2, 40]` of
 * `{ 1: '{}px', 2: '{}%' }`. Null for a text that is none of them, such as one with NaN in it, which a browser leaves out.
 */
export function saidIn(text: string | number | null | undefined, texts: { readonly [which: number]: string }): Said | null {
  const given = String(text ?? '').trim();
  if (!given) return NOTHING;
  for (const [which, known] of Object.entries(texts)) {
    const parts = known.trim().split('{}').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const found = new RegExp(`^${parts.join('([-+]?[\\d.]+(?:e[-+]?\\d+)?)')}$`).exec(given);
    if (found) return [Number(which), ...found.slice(1)];
  }
  return null;
}
