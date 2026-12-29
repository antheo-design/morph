import type * as t from '@babel/types';
import { ownerOf } from './write/asking.js';
import { fitsUpTo, isHand, type Doubt } from './cascade/match.js';
import type { Look } from './engine.js';
import { printedUpTo } from './marks.js';
import type { Selector } from './css/selector.js';
import type { LookElement } from './read/tree.js';
import { any, type Formula } from './world.js';

/** One answer: at the place an element stands in, or of the element for what it holds. */
export interface Answer {
  element: LookElement;
  fits: Formula;
  isAround: boolean;
}

/** One question to what is around an element, wherever that turns out to be. */
interface Asked {
  selector: Selector;
  index: number;
  isNear: boolean;
  /** by the element: the uses of components that ask it, or stand between one that does and what it stands in */
  uses: Map<LookElement, Formula>;
  /** the elements that show what they are handed; null as long as nothing that asks is handed over */
  holders: Map<LookElement, Formula> | null;
  walked: Set<t.Node>;
  /** some place cannot tell whether it is what is asked for */
  isLost: boolean;
}

/**
 * What a style asks of the elements around a component, or around markup that is handed over: `.icon > svg`, for an
 * `<Art />` that is in an icon at one place and in a page at another, or comes as `icon={<Art />}`. Each place answers
 * for itself when the app runs, and the nearest one counts (native-runtime/look-group).
 */
export class Uses {
  private readonly asked = new Map<string, Asked>();

  constructor(private readonly look: Look) {}

  /**
   * The name a question goes by; null when some place cannot tell. `isNear`: only the box right around it is meant.
   * `isHanded`: the element that asks is handed to a component, and not the root of one.
   */
  nameOf(selector: Selector, index: number, asker: LookElement, isNear: boolean, isHanded: boolean): string | null {
    const name = `${printedUpTo(selector, index + 1)}${isNear ? ' >' : ''}`;
    let asked = this.asked.get(name);
    if (!asked) this.asked.set(name, (asked = { selector, index, isNear, uses: new Map(), holders: null, walked: new Set(), isLost: false }));
    if (isHanded) this.askHolders(asked);
    else this.askUses(asked, asker);
    return asked.isLost ? null : name;
  }

  private readonly told = new Map<string, Map<LookElement, Formula>>();

  /** A question that each use of the component of an element answers for itself, as what stands before it there. */
  toldBy(name: string, asker: LookElement, ask: (use: LookElement, hear: (doubt: Doubt) => void) => Formula): Formula | null {
    const fn = asker.source ? ownerOf(asker.source.path) : null;
    const uses = fn && !this.look.handedOver.has(fn) ? this.look.usesOf(fn) : [];
    let isLost = !uses.length;
    const answers = uses.map((use) => [use, ask(use, (doubt) => void (isLost ||= !isHand(doubt)))] as const);
    if (isLost) return null;
    for (const always of [false, true]) if (answers.every(([, fits]) => fits === always)) return always;
    this.told.set(name, new Map([...(this.told.get(name) ?? []), ...answers]));
    return { kind: 'state', key: `use ${name} ${asker.start}`, of: asker, state: `use ${name}` };
  }

  /** Who has something to say to a question. */
  answersTo(name: string): readonly Answer[] {
    const told = [...(this.told.get(name) ?? [])].filter(([use, fits]) => fits !== false || this.isInAnother(use)).map(([element, fits]) => ({ element, fits, isAround: true }));
    if (told.length) return told;
    const asked = this.asked.get(name);
    if (!asked) return [];
    const says = (list: ReadonlyMap<LookElement, Formula> | null, isAround: boolean): Answer[] => [...(list ?? [])].map(([element, fits]) => ({ element, fits, isAround }));
    return [...says(asked.uses, true), ...says(asked.holders, false)].filter(({ element, fits }) => fits !== false || (asked.isNear && this.isInAnother(element)));
  }

  /** The places a component is used in, by one of the elements in it. */
  private askUses(asked: Asked, inside: LookElement): void {
    const fn = inside.source ? ownerOf(inside.source.path) : null;
    if (!fn || asked.walked.has(fn)) return;
    asked.walked.add(fn);
    for (const use of this.look.usesOf(fn)) {
      const { parent } = use;
      const isHeld = !!parent?.source && !this.isOurs(parent);
      if (isHeld || !asked.isNear) asked.uses.set(use, this.around(asked, use));
      if (isHeld && asked.isNear) continue;
      const { top, isHanded } = this.topOf(use);
      if (isHanded) this.askHolders(asked);
      if (!top.elsewhere) this.askUses(asked, top);
    }
  }

  /** Every element that shows something it is handed: its children, an icon, an entry of a list. */
  private askHolders(asked: Asked): void {
    if (asked.holders) return;
    asked.holders = new Map();
    for (const ctx of this.look.conversion.files.values()) {
      const file = this.look.file(ctx);
      for (const element of file.elements) {
        if (!element.source || this.isOurs(element)) continue;
        if (!file.childrenOf(element).some(({ element: shown, path }) => !shown && path && !file.isWords(path.node))) continue;
        asked.holders.set(element, this.around(asked, element, true));
        if (!asked.isNear) this.askUses(asked, element);
      }
    }
  }

  /** Whether what a use of a component stands in fits, or, with `itself`, an element with what it stands in. */
  private around(asked: Asked, element: LookElement, itself = false): Formula {
    const hear = (doubt: Doubt): void => void (asked.isLost ||= !isHand(doubt));
    const found: Formula[] = [];
    for (let up = itself ? element : element.parent; up?.source; up = up.parent) {
      if (!this.isOurs(up)) found.push(fitsUpTo(asked.selector, asked.index, up, hear));
      if (asked.isNear) break;
    }
    return any(...found);
  }

  private topOf(element: LookElement): { top: LookElement; isHanded: boolean } {
    let top = element;
    let isHanded = false;
    for (let up = element.parent; up?.source; up = up.parent) {
      top = up;
      isHanded ||= this.isOurs(up);
    }
    return { top, isHanded: isHanded || !!top.elsewhere };
  }

  /** Whether an element may be shown in one that says yes, so that a no has to be said as well. */
  private isInAnother(element: LookElement): boolean {
    const { top, isHanded } = this.topOf(element);
    const fn = top.source && ownerOf(top.source.path);
    return isHanded || !fn || this.look.usesOf(fn).length > 0;
  }

  private isOurs(element: LookElement): boolean {
    return element.tag === null && !!element.source && !!element.file && this.look.componentOf(element.file.view, element.source) !== null;
  }
}
