import type { Look } from '../engine.js';
import { contentOf, draws, isInline } from '../native/content.js';
import { pageTag, type LookElement } from '../read/tree.js';
import { leavesOf, vary, World, type Settle, type Tree } from '../world.js';

export type PartName = 'before' | 'after';

/** A `::before` or an `::after` that shows, as an element of the output. */
export interface PartPlan {
  name: PartName;
  /** what it says, in every world; null where it is not there. An empty string is a box that is only painted. */
  content: Tree<string | null>;
  /** part of the sentence the element is */
  inline: boolean;
  /** where it is painted: under what is in the element, or over it */
  place: 'first' | 'last';
  /** out of the flow, so a grid does not lay it out */
  isOut: boolean;
}

/** Elements the browser draws by itself: nothing stands before or after what is in them. */
const REPLACED = /^(?:img|input|textarea|select|video|audio|canvas|iframe|svg|br|hr|meter|progress)$/;

/** The parts of an element that show, and how each stands. */
export function partsOf(look: Look, element: LookElement, settle: Settle): PartPlan[] {
  const tag = pageTag(element);
  if (!tag || REPLACED.test(tag)) return [];
  return (['before', 'after'] as const).flatMap((name): PartPlan[] => {
    if (!look.cascade.mentions(element, 'content', name)) return [];
    const world = World.open.settledBy(settle);
    const content = vary((w) => { const r = look.read(element, w, name); return draws(r) ? contentOf(r) : null; }, (a, b) => a === b, world);
    if (leavesOf(content).every((c) => c === null)) return [];
    const some = (holds: (r: ReturnType<Look['read']>) => boolean): boolean => leavesOf(vary((w) => holds(look.read(element, w, name)), (a, b) => a === b, world)).some(Boolean);
    const isOut = some((r) => /^(?:absolute|fixed)$/.test(r.word('position')));
    return [{ name, content, isOut, inline: !some((r) => draws(r) && !isInline(r)), place: placeOf(look, element, name, isOut, some((r) => Number(r.number('z-index')) < 0)) }];
  });
}

/**
 * On the web what is placed is painted over what is not, whatever comes first; on a phone what comes last is on top. A
 * `::before` that covers its element so lies over the words in it, unless they are placed too.
 */
function placeOf(look: Look, element: LookElement, name: PartName, isOut: boolean, isBehind: boolean): PartPlan['place'] {
  if (isBehind) return 'first';
  if (name === 'after' || !isOut) return name === 'after' ? 'last' : 'first';
  const inside = element.file?.childrenOf(element) ?? [];
  return inside.some((slot) => slot.element && look.words(slot.element, 'position').some((p) => p !== 'static')) ? 'first' : 'last';
}
