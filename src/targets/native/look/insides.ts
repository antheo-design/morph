import type * as t from '@babel/types';
import { standsIn } from './cascade/match.js';
import type { Selector } from './css/selector.js';
import { bringsChildren } from './read/handed.js';
import type { LookElement } from './read/tree.js';
import { ownerOf } from './write/asking.js';
import { questionsOf, type Formula } from './world.js';

/** What the uses of one component say of what stands in them, by an attribute: `data-holds-card-action`. */
interface Asked {
  name: string;
  /** when each use holds it; the attribute goes on through a use that hands its own props on */
  uses: Map<LookElement, Formula>;
  open: boolean;
  /** some use holds it, or may hand it on */
  is: boolean;
}

/**
 * `has-[[data-slot=card-action]]:grid-cols-2` of `<div {...props} />`: what stands in the element is written where the
 * component is used, so each use tells it by an attribute that comes with the props.
 */
export class Insides {
  private readonly asked = new Map<t.Function, Map<string, Asked>>();
  private readonly names = new Map<string, string>();

  constructor(private readonly usesOf: (fn: t.Function) => readonly LookElement[]) {}

  of(element: LookElement, selector: Selector): { name: string | null; open: boolean } | null {
    const fn = element.source ? ownerOf(element.source.path) : null;
    const [only, ...more] = selector.compounds;
    if (!fn || !only || more.length) return null;
    const uses = this.usesOf(fn);
    if (!uses.length) return null;
    const name = this.nameOf(selector);
    const known = this.asked.get(fn) ?? new Map<string, Asked>();
    this.asked.set(fn, known);
    let asked = known.get(name);
    if (!asked) {
      // until it is known, a component that stands in itself holds none
      known.set(name, (asked = { name, uses: new Map(), open: false, is: false }));
      for (const use of uses) {
        // one that hands its own props on hands the attribute on with them
        const further = bringsChildren(use) ? this.of(use, selector) : undefined;
        if (further !== undefined) {
          asked.open ||= further === null || further.open;
          asked.is ||= !!further?.name;
          continue;
        }
        let isSure = true;
        const { fit, open } = standsIn(selector, use, () => void (isSure = false));
        // `:checked` is a prop there; what only the phone knows of an element, as a press, no attribute can say
        const isKnown = isSure && questionsOf(fit).every((question) => question.kind === 'test' || question.kind === 'equals');
        asked.uses.set(use, isKnown && fit);
        asked.open ||= open || !isKnown;
        asked.is ||= isKnown && fit !== false;
      }
    }
    return { name: asked.is ? name : null, open: asked.open };
  }

  /** What the uses in a file have to say, each with when. */
  *said(isHere: (use: LookElement) => boolean): Iterable<{ use: LookElement; name: string; fit: Formula }> {
    for (const known of this.asked.values()) for (const { name, uses } of known.values()) for (const [use, fit] of uses) if (fit !== false && isHere(use)) yield { use, name, fit };
  }

  private nameOf({ compounds: [only], leading }: Selector): string {
    const key = JSON.stringify([only, leading]);
    const known = this.names.get(key);
    if (known) return known;
    const words = only ? [only.tag, ...only.ids, ...only.classes, ...only.attributes.map(({ name, value }) => value || name), ...only.pseudos.map(({ name }) => name)] : [];
    const plain = `data-holds-${words.filter(Boolean).join('-').replace(/[^\w-]+/g, '-').toLowerCase() || 'one'}`;
    const taken = new Set(this.names.values());
    let name = plain;
    for (let n = 2; taken.has(name); n++) name = `${plain}-${n}`;
    this.names.set(key, name);
    return name;
  }
}
