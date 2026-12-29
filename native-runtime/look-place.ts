import { createContext, createElement, memo, useContext, useLayoutEffect, useState, type ComponentProps, type ComponentType, type FunctionComponent, type ReactElement, type ReactNode, type Ref } from 'react';
import type { HostInstance } from 'react-native';
import { attach } from './element-ref';
import { beside, standsIn, type Side } from './look-cell';

/** Where an element stands among those beside it, for styles by `:first-child`, `:last-child` and `:nth-child()`. */
export interface Place {
  first: boolean;
  last: boolean;
  /** how many stand before it, and after it; 0 unless the component counts them */
  before: number;
  after: number;
  /** whether the one before it, or with `far` any before it, is of a kind: `.item` for `.item + .item` */
  follows: (kind: string, far?: boolean) => boolean;
  /** whether a tag stands right in it, also when a component draws that: `svg` for `:has(> svg)` */
  holds: (tag: string) => boolean;
  /** whether it has been looked at: what is only found out then is no change to move for */
  readonly settled: boolean;
  /** goes to the element's `ref`, with the one it has besides */
  ref: (other?: Ref<any>) => (node: HostInstance | null) => (() => void) | undefined;
}

/** `next` and `far`: the kinds the element has right before it, and anywhere before it, of those it asks for; `inside`: the tags in it. */
type Where = Omit<Place, 'ref' | 'follows' | 'holds'> & { next: string; far: string; inside: string };

const UNPLACED: Where = { first: false, last: false, before: 0, after: 0, next: '[]', far: '[]', inside: '[]', settled: false };
/** `> svg`: a kind that is asked of what stands in the element, not beside it. */
const INSIDE = '> ';
const SIDES: readonly Side[] = ['previousElementSibling', 'nextElementSibling'];

/** Who asks where an element stands, by the element. */
const askers = new WeakMap<object, Held>();

const others = (node: HostInstance, side: Side): number => {
  let count = 0;
  for (let at = beside(node, side); at; at = beside(at, side)) count++;
  return count;
};

/** The element a component holds on to. Its ref stays the same function for as long as the other one does. */
class Held {
  node: HostInstance | null = null;
  counts = false;
  /** what it is to those after it, and asks of those before it */
  kinds: readonly string[] = [];
  asksSettled = false;
  private where = UNPLACED;
  private made: { other: unknown; take: ReturnType<Place['ref']> } | null = null;

  constructor(private readonly show: (where: Where) => void) {}

  readonly ref: Place['ref'] = (other) => {
    if (this.made && this.made.other === other) return this.made.take;
    const take = (node: HostInstance | null): (() => void) | undefined => {
      this.node = node;
      const leave = attach(other, node as any);
      if (!node) return undefined;
      askers.set(node, this);
      return () => {
        if (this.node === node) this.node = null;
        leave();
      };
    };
    this.made = { other, take };
    return take;
  };

  /** Looks where the element stands, and says whether that is another place than before. */
  readonly look = (): boolean => {
    const { node, counts, where } = this;
    if (!node) return false;
    const now = { first: !beside(node, 'previousElementSibling'), last: !beside(node, 'nextElementSibling'), before: counts ? others(node, 'previousElementSibling') : 0, after: counts ? others(node, 'nextElementSibling') : 0, next: this.found(node, false), far: this.found(node, true), inside: this.inside(node), settled: this.asksSettled };
    if (where.inside === now.inside && where.settled === now.settled && where.next === now.next && where.far === now.far && where.first === now.first && where.last === now.last && where.before === now.before && where.after === now.after) return false;
    this.show((this.where = now));
    return true;
  };

  private found(node: HostInstance, far: boolean): string {
    if (!this.kinds.length) return '[]';
    const there = new Set<string>();
    for (let at = beside(node, 'previousElementSibling'); at; at = far ? beside(at, 'previousElementSibling') : null) for (const kind of askers.get(at)?.kinds ?? []) there.add(kind);
    return JSON.stringify(this.kinds.filter((kind) => !kind.startsWith(INSIDE) && there.has(kind)));
  }

  private inside(node: HostInstance): string {
    return JSON.stringify(this.kinds.filter((kind) => kind.startsWith(INSIDE) && standsIn(node, kind.slice(INSIDE.length))));
  }

  /** Has the component render once more, and so look when what is being changed now is done. */
  lookLater(): void {
    this.show((this.where = { ...this.where }));
  }
}

/** Those beside an element look too, up to the first for which nothing has changed. */
function tellOthers(node: HostInstance): void {
  for (const side of SIDES) for (let at = beside(node, side); at; at = beside(at, side)) if (askers.get(at)?.look() === false) break;
}

/** An element is about to go: the next ones that ask, on both sides, look again once it has gone. */
function tellGone(node: HostInstance): void {
  for (const side of SIDES) {
    let at = beside(node, side);
    while (at && !askers.has(at)) at = beside(at, side);
    if (at) askers.get(at)?.lookLater();
  }
}

/** What looks again when the list around a component of `memo` renders, though the component itself does not. */
const Inside = createContext<Set<() => unknown> | null>(null);

/**
 * What stands around a component is only known on the screen, so its element looks there, before it is painted: each time
 * the component renders, and when an element beside it that asks the same comes, goes or moves. `counts` for a style that
 * asks for a number; the first and the last need no counting. `kinds`: what it asks for before it, or in it (`> svg`).
 */
export function usePlace(counts = false, ...kinds: string[]): Place {
  const [where, show] = useState(UNPLACED);
  const [held] = useState(() => new Held(show));
  const inside = useContext(Inside);
  held.counts = counts;
  held.kinds = kinds;
  useLayoutEffect(() => {
    if (held.look() && held.node) tellOthers(held.node);
  });
  useLayoutEffect(() => {
    const { node } = held;
    if (!node) return undefined;
    tellOthers(node);
    return () => tellGone(node);
  }, [held]);
  useLayoutEffect(() => {
    inside?.add(held.look);
    return () => void inside?.delete(held.look);
  }, [inside, held]);
  const { next, far, inside: within, settled, ...place } = where;
  const isIn = (kinds: string, kind: string): boolean => (JSON.parse(kinds) as string[]).includes(kind);
  return {
    ...place,
    follows: (kind, isFar = false) => isIn(isFar ? far : next, kind),
    holds: (tag) => isIn(within, `${INSIDE}${tag}`),
    get settled() {
      held.asksSettled = true;
      return settled;
    },
    ref: held.ref,
  };
}

/** Around what a Grid or a List shows: which boxes are theirs is known once all of it is on the screen, so who asked before asks again. */
export function AskAgain({ children }: { children?: ReactNode }): ReactElement {
  const [inside] = useState(() => new Set<() => unknown>());
  useLayoutEffect(() => {
    for (const look of inside) look();
  });
  return createElement(Inside.Provider, { value: inside }, children);
}

/** Tells one entry of a list where it stands: a component has no hook for each of its rows. */
export function AtPlace({ counts = false, kinds = [], children }: { counts?: boolean; kinds?: readonly string[]; children: (place: Place) => ReactElement }): ReactElement {
  return children(usePlace(counts, ...kinds));
}

/**
 * `memo` for a component that asks where it stands. A list that is put in another order gives its rows the same props, so
 * `memo` leaves them as they are; what is around them renders, and has them look.
 */
export function memoPlaced<P extends object>(Component: FunctionComponent<P>, same?: (before: Readonly<P>, now: Readonly<P>) => boolean): FunctionComponent<P>;
export function memoPlaced<C extends ComponentType<any>>(Component: C, same?: (before: Readonly<ComponentProps<C>>, now: Readonly<ComponentProps<C>>) => boolean): FunctionComponent<ComponentProps<C>>;
export function memoPlaced(Component: ComponentType<any>, same?: (before: any, now: any) => boolean): FunctionComponent<any> {
  const Kept = memo(Component, same);
  return function Placed(props) {
    const [inside] = useState(() => new Set<() => unknown>());
    useLayoutEffect(() => {
      for (const look of inside) look();
    });
    return createElement(Inside.Provider, { value: inside }, createElement(Kept, props));
  };
}
