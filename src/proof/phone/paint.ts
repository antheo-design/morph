import type { FormComponent, FormUnit } from '../../form/types.js';
import { DRAWN } from './page.js';
import { eachMarkup } from './press.js';
import type { LeftOut } from './reduce.js';

/** What a class can say of a drawing and a phone can only be told by an attribute (SVG 2, 6.6: presentation attributes). */
const PAINT: ReadonlySet<string> = new Set(
  ('fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity color stop-color stop-opacity flood-color flood-opacity ' +
    'transform transform-origin font-size font-family font-weight font-style letter-spacing text-anchor dominant-baseline visibility clip-rule vector-effect animatedProps').split(' '),
);

export const isPaint = (attribute: string): boolean => PAINT.has(attribute);

/** For each component of a page that has looks in classes or styles, the attributes it writes itself: `path fill`. */
export function paintOf(units: readonly FormUnit[]): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const c of units.flatMap((u) => u.components)) {
    const written = new Set<string>();
    let looks = false;
    eachMarkup(c, (n) => {
      if (n.kind !== 'element') return;
      for (const a of n.attrs) {
        looks ||= a.name === 'class' || a.name === 'style';
        // a spread may bring any of them
        for (const name of a.name === '...' ? PAINT : [a.name]) written.add(`${n.tag} ${name}`);
      }
    });
    // two components of one name may be either
    if (looks && !found.has(c.name)) found.set(c.name, written);
    else found.delete(c.name);
  }
  return found;
}

/**
 * `.van { fill: none; stroke: var(--ink) }` paints a drawing on a page, and a phone's drawing takes those words as
 * attributes. They are looks there as well, so they are left out where the page never writes them on such a shape. One
 * that the page writes is compared.
 */
export function withoutPaint(own: FormComponent, written: ReadonlySet<string> | undefined, left: LeftOut): void {
  if (!written) return;
  eachMarkup(own, (n) => {
    if (n.kind !== 'element' || !DRAWN.test(n.tag)) return;
    const { tag } = n;
    const isOnlyLook = (name: string): boolean => PAINT.has(name) && !written.has(`${tag} ${name}`);
    if (!n.attrs.some((a) => isOnlyLook(a.name))) return;
    left.paint = true;
    const place = [0];
    for (const a of n.attrs) place.push(place.at(-1)! + (isOnlyLook(a.name) ? 0 : 1));
    n.attrs = n.attrs.filter((a) => !isOnlyLook(a.name));
    n.events = n.events.map((e) => (e.after === undefined ? e : { ...e, after: place[e.after] ?? 0 }));
  });
}
