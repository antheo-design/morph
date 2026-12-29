import type { Look } from './engine.js';
import { fitsBySelf, hasPartStates, isHand } from './cascade/match.js';
import type { Compound, Selector } from './css/selector.js';
import { Reaches } from './read/reach.js';
import type { LookElement } from './read/tree.js';
import type { Formula } from './world.js';

/**
 * What a style sheet asks of an element around another one, wherever that stands: `.frame[data-paused] .dot`,
 * `[style*="--speed"] i`, `.is-open .panel`. When both are in different components, the one tells the other when the app
 * runs, as a `group` of Tailwind does (native-runtime/look-group). What each element of the conversion answers is worked
 * out before any pass has changed its attributes.
 */
export class Marks {
  private readonly worn = new Map<string, ReadonlyMap<LookElement, Formula> | null>();
  /** the elements that fit what a style looks for inside others (`:has([data-state="checked"])`), when it is asked */
  private readonly held = new Map<string, ReadonlyMap<LookElement, Formula> | null>();
  private isRead = false;
  private found: Reaches | null = null;

  constructor(private readonly look: Look) {}

  /** made when it is asked for: the look has no conversion yet while it makes this */
  get reaches(): Reaches {
    return (this.found ??= new Reaches(this.look.conversion, (fn) => this.look.usesOf(fn)));
  }

  /** The name a part of a selector goes by; null when some element of the conversion cannot tell whether it fits. */
  nameOf(compound: Compound): string | null {
    this.read();
    const name = printed(compound);
    return this.worn.get(name) ? name : null;
  }

  /** The elements that fit a part of a selector, and when. */
  wornBy(name: string): ReadonlyMap<LookElement, Formula> {
    return this.worn.get(name) ?? new Map();
  }

  /** The name something inside an element is looked for by when the app runs; null when nothing is certain to answer. */
  heldName(selector: Selector): string | null {
    const [only, ...more] = selector.compounds;
    if (!only || more.length || (selector.leading && selector.leading !== ' ')) return null;
    const name = `has ${printed(only)}`;
    let held = this.held.get(name);
    if (held === undefined) this.held.set(name, (held = this.fitting(only, this.elements, true)));
    return held?.size ? name : null;
  }

  /** The elements that answer to such a name, and when. */
  heldBy(name: string): ReadonlyMap<LookElement, Formula> {
    return this.held.get(name) ?? new Map();
  }

  private get elements(): readonly LookElement[] {
    return [...this.look.conversion.files.values()].flatMap((ctx) => this.look.file(ctx).elements);
  }

  /** Works all of it out once, while the elements are still as they are written. */
  read(): void {
    if (this.isRead) return;
    this.isRead = true;
    const asked = new Map<string, Compound>();
    for (const { selector, origin } of this.look.cascade.sheets.rules) if (origin === 'author') outermost(selector, asked);
    if (!asked.size) return;
    for (const [name, compound] of asked) this.worn.set(name, this.fitting(compound, this.elements));
  }

  /** `withParts`: also the parts of a library, which are in states of their own. */
  private fitting(compound: Compound, elements: readonly LookElement[], withParts = false): Map<LookElement, Formula> | null {
    const found = new Map<LookElement, Formula>();
    for (const element of elements) {
      // the class of a component of the project counts where that puts it
      if (element.tag === null && !(withParts && hasPartStates(element))) continue;
      const fits = fitsBySelf(compound, element, withParts ? isHand : undefined);
      if (fits === null) return null;
      if (fits !== false) found.set(element, fits);
    }
    return found;
  }
}

/** The outermost part of a selector, when all it asks is what an element is given: no state, and no place among others. */
function outermost({ compounds, combinators }: Selector, into: Map<string, Compound>): void {
  const [first] = compounds;
  if (first && isAskable(first) && combinators[0] === ' ') into.set(printed(first), first);
}

export const isAskable = (compound: Compound): boolean => compound.pseudos.length === 0 && compound.ids.length === 0 && compound.classes.length + compound.attributes.length > 0;

/** A part of a selector as it is written, with what its states ask. */
export const printed = ({ tag, ids, classes, attributes, pseudos }: Compound): string =>
  `${tag ?? ''}${ids.map((id) => `#${id}`).join('')}${classes.map((name) => `.${name}`).join('')}${attributes.map(({ name, operator, value, ignoreCase }) => `[${name}${operator ? `${operator}"${value}"${ignoreCase ? ' i' : ''}` : ''}]`).join('')}${pseudos.map(({ name, of, argument }) => `:${name}${of ? `(${of.map(printedWhole).join(', ')})` : argument === null ? '' : `(${argument})`}`).join('')}`;

export const printedWhole = (selector: Selector): string => `${selector.leading ?? ''}${printedUpTo(selector, selector.compounds.length)}`;

/** The first so many parts of a selector as they are written. */
export const printedUpTo = ({ compounds, combinators }: Selector, count: number): string => compounds.slice(0, count).map((one, i) => `${i ? ` ${combinators[i - 1]} `.replace(/ {2,}/, ' ') : ''}${printed(one)}`).join('');
