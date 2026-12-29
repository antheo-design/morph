import type { HostInstance } from 'react-native';

/**
 * A Grid and a List put boxes of their own around what is given to them. On the web those are not there, so whoever asks
 * where an element stands among the others looks through them. They are known by their ref: a name (`nativeID`) would make
 * each a layer of its own, and a menu that opens in one would lie under the next.
 */
const cells = new WeakSet<object>();
/** the `ref` of such a box */
export const cell = (node: HostInstance | null): void => void (node && cells.add(node));
/** what a List draws before an item, which is no element of it */
export const MARK = 'morph-mark';

export type Side = 'previousElementSibling' | 'nextElementSibling';

/** The element right before or after one, as the author wrote them. */
export function beside(node: HostInstance, side: Side): HostInstance | null {
  for (let at: HostInstance | null = node; at; ) {
    for (let next = at[side] as HostInstance | null; next; next = next[side] as HostInstance | null) {
      const found = shownBy(next, side);
      if (found) return found;
    }
    const around: HostInstance | null = at.parentElement as HostInstance | null;
    at = around && cells.has(around) ? around : null;
  }
  return null;
}

/** What a tag of the page is drawn as. */
const VIEWS: Readonly<Record<string, RegExp>> = { svg: /RNSVGSvgView/ };

/** Whether what a tag is drawn as stands right in an element, as the author wrote them: `:has(> svg)`. */
export function standsIn(node: HostInstance, tag: string): boolean {
  return [...(node.children as unknown as Iterable<HostInstance>)].some((one) => (cells.has(one) ? standsIn(one, tag) : VIEWS[tag]?.test(one.tagName)));
}

/** An element itself, or what a cell holds that is nearest to the side it is seen from. */
function shownBy(node: HostInstance, side: Side): HostInstance | null {
  if (node.id === MARK) return null;
  if (!cells.has(node)) return node;
  const held = [...(node.children as unknown as Iterable<HostInstance>)];
  for (const one of side === 'previousElementSibling' ? held.reverse() : held) {
    const found = shownBy(one, side);
    if (found) return found;
  }
  return null;
}

type Kin = 'children' | 'childNodes' | 'childElementCount' | 'firstElementChild' | 'lastElementChild' | 'firstChild' | 'lastChild' | 'nextElementSibling' | 'previousElementSibling' | 'nextSibling' | 'previousSibling' | 'parentElement' | 'parentNode';

/** What the author wrote inside an element, in the order of the page. */
function heldBy(node: HostInstance): HostInstance[] {
  return [...(node.children as unknown as Iterable<HostInstance>)].flatMap((one) => (one.id === MARK ? [] : cells.has(one) ? heldBy(one) : [one]));
}

/** `element.children` and the like, as they are without the boxes of a Grid and a List. */
export function kin<Name extends Kin>(node: HostInstance, name: Name): HostInstance[Name];
export function kin<Name extends Kin>(node: HostInstance | null | undefined, name: Name): HostInstance[Name] | undefined;
export function kin(node: HostInstance | null | undefined, name: Kin): unknown {
  if (!node) return undefined;
  if (name === 'parentElement' || name === 'parentNode') {
    let around = node.parentElement as HostInstance | null;
    while (around && cells.has(around)) around = around.parentElement as HostInstance | null;
    return around;
  }
  if (name.startsWith('next')) return beside(node, 'nextElementSibling');
  if (name.startsWith('previous')) return beside(node, 'previousElementSibling');
  const all = heldBy(node);
  if (name === 'childElementCount') return all.length;
  if (name.startsWith('first')) return all[0] ?? null;
  if (name.startsWith('last')) return all[all.length - 1] ?? null;
  return Object.assign(all, { item: (at: number) => all[at] ?? null });
}
