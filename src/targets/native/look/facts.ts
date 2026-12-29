import * as t from '@babel/types';
import { attributeOf, bare, type FileView } from '../elements/file.js';
import { returnsOf } from '../elements/shows.js';
import { lookOf, type Look } from './engine.js';
import { isFlex } from './native/box.js';
import { isRowOfColumns } from './native/grid.js';
import type { Reading } from './native/reading.js';
import { functionCalled, heldBy, keyOf, type Place } from './read/place.js';
import type { LookElement } from './read/tree.js';
import { partsOf } from './write/parts.js';
import { atRest, leavesOf, vary, World } from './world.js';

/**
 * What an element's classes and style say about the kind of box it is. The elements pass needs this before anything is
 * laid out: a `span` with a border is a box, one without is part of the sentence around it. What a browser does by itself
 * is not counted, and only what holds on a phone at rest is, so `md:flex` and `hover:block` do not; what depends on a
 * condition of the source counts when it can hold.
 */
export class LayoutFacts {
  constructor(
    private readonly look: Look,
    private readonly element: LookElement | null,
  ) {}

  private readonly known = new Map<string, unknown>();

  private once<T>(name: string, find: () => T): T {
    if (!this.known.has(name)) this.known.set(name, find());
    return this.known.get(name) as T;
  }

  /** What a reading gives in each world a phone at rest can be in; `anyWidth`: also one that is turned, and a tablet. */
  private each<T>(read: (r: Reading) => T, anyWidth = false): T[] {
    const { element, look } = this;
    if (!element) return [];
    return leavesOf(vary((world) => read(look.read(element, world)), (a, b) => a === b, World.open.settledBy((question) => (question.kind === 'test' || question.kind === 'equals' || (anyWidth && question.kind === 'least' && question.of === null && question.side === 'width') ? undefined : atRest(question)))));
  }

  private some(name: string, holds: (r: Reading) => boolean): boolean {
    return this.once(name, () => this.each(holds).some(Boolean));
  }

  /** The same for what decides which elements there are: those are the same at every width. */
  private atSome(name: string, holds: (r: Reading) => boolean): boolean {
    return this.once(name, () => this.each(holds, true).some(Boolean));
  }

  /** Its `display`, when the project's styles say so and it is shown. */
  private get displays(): string[] {
    return this.once('display', () => this.each((r) => said(r, 'display'), true).filter((d) => d !== '' && d !== 'none'));
  }

  /** how it stands among others, when the styles say so */
  get outer(): 'inline' | 'block' | null {
    const { displays } = this;
    return !displays.length ? null : displays.every((d) => /^inline|^contents$/.test(d)) ? 'inline' : 'block';
  }

  /** how its children stand: `items` in a flex or grid box */
  get inner(): 'items' | 'flow' | null {
    const { displays } = this;
    if (displays.some((d) => /flex|grid/.test(d)) || (this.element?.open.length && this.once('row', () => this.element && this.look.classes.makesRow(this.element)))) return 'items';
    return displays.length ? 'flow' : null;
  }

  /** `absolute` or `fixed`: out of the flow of what is around it */
  get out(): boolean {
    return this.atSome('out', (r) => /^(?:absolute|fixed)$/.test(said(r, 'position')));
  }

  /** it draws a shape of its own: a border, a shadow, a filled box with corners or space around its text */
  get drawn(): boolean {
    return (
      this.atSome('edge', (r) => SIDES.some((side) => isAuthored(r, `border-${side}-width`) && r.points(`border-${side}-width`) !== 0 && !/^(?:none|hidden)$/.test(r.word(`border-${side}-style`)))) ||
      this.atSome('glass', (r) => isAuthored(r, 'backdrop-filter') && r.word('backdrop-filter') !== 'none') ||
      this.atSome('shadow', (r) => isAuthored(r, 'box-shadow') && r.word('box-shadow') !== 'none') ||
      this.atSome('filled', (r) => isFilled(r) && (isSpaced(r) || CORNERS.some((corner) => isAuthored(r, corner) && r.points(corner) !== 0))) ||
      this.atSome('shape', (r) => isSized(r, 'width') && isSized(r, 'height')) ||
      this.once('parts', () => !!this.element && partsOf(this.look, this.element, (question) => (question.kind === 'test' || question.kind === 'equals' ? undefined : atRest(question))).some((part) => !part.inline))
    );
  }

  /** it has padding or a size, which text in the middle of a sentence cannot have on a phone */
  get spaced(): boolean {
    return this.atSome('spaced', isSpaced);
  }

  /** it stands in the line as a box of its own, which on the web can be moved, turned and sized as text cannot */
  get boxed(): boolean {
    return this.atSome('boxed', (r) => /^inline-/.test(said(r, 'display')));
  }

  /** the same, moved or turned from where it stands, or run by `@keyframes`: words in the middle of a text can do neither on a phone */
  get turned(): boolean {
    return (this.boxed && ['transform', 'translate', 'rotate', 'scale', 'animation-name'].some((property) => this.gives(property))) || (this.gives('animation-name') && this.isOfList);
  }

  /** one of a list among words: a text that comes word by word. Each is short, so nothing breaks elsewhere when it stands in the line as a box. */
  private get isOfList(): boolean {
    const { element } = this;
    return this.once('of-list', () => !!element?.file && !!element.parent?.source && element.file.childrenOf(element.parent).some((slot) => slot.element === element && slot.loop !== null));
  }

  /** its size in points, where the styles give one */
  get width(): number | null {
    return this.size('width');
  }
  get height(): number | null {
    return this.size('height');
  }

  private size(axis: 'width' | 'height'): number | null {
    return this.once(axis, () => {
      const sizes = this.each((r) => (isAuthored(r, axis) ? r.points(axis) : null));
      return sizes.every((size) => size === sizes[0]) ? (sizes[0] ?? null) : null;
    });
  }

  /** whether its width and height are given at all, also as a share of what is around it */
  get sized(): { width: boolean; height: boolean } {
    return this.once('sized', () => {
      const [width, height] = [this.each((r) => isSized(r, 'width') || isBetween(r, 'left', 'right')), this.each((r) => isSized(r, 'height') || isBetween(r, 'top', 'bottom'))];
      const isGiven = (list: boolean[]): boolean => list.length > 0 && list.every(Boolean);
      return { width: isGiven(width), height: isGiven(height) };
    });
  }

  /** as wide as what is around it, so nothing stands beside it */
  get full(): boolean {
    return this.some('full', (r) => {
      const size = isAuthored(r, 'width') ? r.quantity('width') : null;
      return size?.kind === 'sum' && (size.of['%'] === 100 || size.of.vw === 100);
    });
  }

  /** not to be seen: `hidden`, or only there for a screen reader */
  get unseen(): boolean {
    return this.some('unseen', (r) => said(r, 'display') === 'none' || /^(?:hidden|collapse)$/.test(said(r, 'visibility')) || (said(r, 'position') === 'absolute' && r.points('width') === 1 && r.points('height') === 1));
  }

  /** how it shows by itself, for code that hides it or fades it and takes that back; null when that hangs on something */
  get shows(): Shows | null {
    return this.once('shows', () => {
      const { element } = this;
      if (!element || element.open.length || element.unknown.length || element.inline.some((item) => item.kind === 'open' && !(element.place && isSilent(item.code, element.place)))) return null;
      const all = this.each((r): Shows | null => {
        const opacity = r.winner('opacity') ? r.number('opacity') : 1;
        const [isHidden, isNone] = [/^(?:hidden|collapse)$/.test(said(r, 'visibility')), said(r, 'pointer-events') === 'none'];
        return { opacity: typeof opacity === 'number' ? opacity : null, isHidden, touches: isNone ? (r.at.takesAgain(element) ? 'box-none' : 'none') : 'auto' };
      });
      const [first] = all;
      if (!first || !all.every((one) => one !== null && one.isHidden === first.isHidden && one.touches === first.touches)) return null;
      return all.every((one) => one?.opacity === first.opacity) ? first : { ...first, opacity: null };
    });
  }

  /** whether its classes or its style say a property */
  gives(property: string): boolean {
    return this.some(`gives ${property}`, (r) => isAuthored(r, property) && r.word(property) !== 'none');
  }

  /**
   * Whether a place or a size of it can be a share and points at once (`left: calc(40% - 8px)`): its margin there takes the
   * points, which nothing else may hang on, so it is out of the flow; a size is said by the end that is free.
   */
  addsUp(property: string): boolean {
    const [start, end] = property === 'width' ? ['left', 'right'] : property === 'height' ? ['top', 'bottom'] : [null, property];
    if (!/^(?:left|right|top|bottom)$/.test(end)) return false;
    const is = this.each((r) => /^(?:absolute|fixed)$/.test(said(r, 'position')) && (!isAuthored(r, `margin-${end}`) || r.points(`margin-${end}`) === 0) && (!start || (isAuthored(r, start) && r.word(start) !== 'auto' && (!isAuthored(r, end) || r.word(end) === 'auto'))));
    return is.length > 0 && is.every(Boolean);
  }

  /** whether its classes say a property, which is what shows once code takes back what it wrote over it */
  isClassed(property: string): boolean {
    return this.some(`classed ${property}`, ({ at, world }) => at.cascade.applied(at.element, property).some((one) => one.origin === 'author' && world.holds(one.when)));
  }

  /**
   * The way it scrolls. `overflow: auto` allows both, and a browser scrolls where something in the box is larger than it:
   * words wrap at its edge, so that is down, unless what is in it stays wider than the box.
   */
  get scroll(): 'x' | 'y' | 'both' | null {
    const [x, y] = (['x', 'y'] as const).map((axis) => this.some(`scroll-${axis}`, (r) => /^(?:auto|scroll)$/.test(said(r, `overflow-${axis}`))));
    if (x && y) return !this.isOverWide ? 'y' : this.isAsHigh ? 'x' : 'both';
    return x ? 'x' : y ? 'y' : null;
  }

  /** what is in it can be wider than it: words that do not wrap, a row of many, or something with a width of its own */
  private get isOverWide(): boolean {
    if (this.some('unwrapped', isUnwrapped) || this.some('columns', isRowOfColumns)) return true;
    const slots = this.inFlow;
    const is = (holds: (r: Reading) => boolean) => ({ facts }: { facts: LayoutFacts }): boolean => facts.each(holds).some(Boolean);
    const isKept = slots.some(is((r) => isAuthored(r, 'flex-shrink') && r.number('flex-shrink') === 0)) || slots.some(({ loop }) => loop) || (this.isAsHigh && slots.length > 1);
    if (isKept && this.some('row', (r) => isFlex(r) && !r.word('flex-direction').startsWith('column') && !r.word('flex-wrap').startsWith('wrap'))) return true;
    // a title that does not wrap among other things says nothing of them, lines of code do
    if (slots.some(is((r) => (slots.length === 1 ? isUnwrapped(r) : r.word('white-space') === 'pre')))) return true;
    return this.holdsWider(this.width ?? NARROW_PHONE);
  }

  /** whether something in it is given more points across than the box shows, or never wraps in a table */
  private holdsWider(points: number): boolean {
    return this.inFlow.some(({ facts }) => {
      if (facts.each((r) => isWider(r, points) || (/^t[dh]$/.test(facts.element?.tag ?? '') && isUnwrapped(r))).some(Boolean)) return true;
      return !facts.some('cut', (r) => /^(?:hidden|clip|auto|scroll)$/.test(said(r, 'overflow-x'))) && facts.holdsWider(points);
    });
  }

  /** the elements in it that take part in its layout */
  private get inFlow(): { facts: LayoutFacts; loop: boolean }[] {
    const { element, look } = this;
    return this.once('in-flow', () => (element?.file?.childrenOf(element) ?? []).flatMap((slot) => (slot.element ? [{ facts: new LayoutFacts(look, slot.element), loop: !!slot.loop }] : [])).filter(({ facts }) => !facts.out));
  }

  /** nothing keeps it from being as high as what is in it */
  private get isAsHigh(): boolean {
    return !this.some('bounded', (r) => (['height', 'max-height'] as const).some((name) => isAuthored(r, name) && !/^(?:auto|none|(?:min|max|fit)-content)$/.test(r.word(name))) || isBetween(r, 'top', 'bottom') || (isAuthored(r, 'flex-grow') && r.number('flex-grow') !== 0));
  }

  /** white space is kept as it is written, also by what is around it: `<pre><code>` */
  get pre(): boolean {
    return this.some('pre', (r) => /^(?:pre|break-spaces)/.test(r.word('white-space')));
  }

  /** fingers do not scroll or zoom from it (`touch-action: none`) */
  get noTouchAction(): boolean {
    return this.some('touch', (r) => said(r, 'touch-action') === 'none');
  }

  /** the markers of a list: those its styles name, or the browser's own; none where its items are no list items */
  get marker(): 'none' | 'disc' | 'decimal' | null {
    return this.once('marker', () => {
      const [first] = this.each((r) => r.word('list-style-type')).filter(Boolean);
      if (first === undefined) return null;
      if (first === 'none' || !this.hasItems) return 'none';
      return /decimal/.test(first) ? 'decimal' : 'disc';
    });
  }

  private get hasItems(): boolean {
    const { element, look } = this;
    const items = (element?.file?.childrenOf(element) ?? []).flatMap((slot) => (slot.element?.tag === 'li' ? [slot.element] : []));
    const shows = (r: Reading): boolean => r.word('display') === 'list-item' && r.word('list-style-type') !== 'none';
    return !items.length || items.some((item) => new LayoutFacts(look, item).each(shows).some(Boolean));
  }

  /** some class or style is given at all */
  get styled(): boolean {
    const node = this.element?.source?.node;
    return !!node && ['className', 'class', 'style'].some((name) => attributeOf(node, name)?.value);
  }
}

/** Whether a style that is worked out when it runs says nothing of how much is seen of an element: every object it can be is written out, without such an entry. */
function isSilent(style: t.Expression, place: Place, depth = 0): boolean {
  const node = bare(style);
  const again = (one: t.Expression, at = place): boolean => depth < 6 && isSilent(one, at, depth + 1);
  if (isNothing(node)) return true;
  if (t.isObjectExpression(node)) return node.properties.every((p) => (t.isSpreadElement(p) ? again(p.argument) : !/^(?:opacity|visibility|pointerEvents|)$/.test(keyOf(p) ?? '')));
  if (t.isConditionalExpression(node)) return again(node.consequent) && again(node.alternate);
  if (t.isLogicalExpression(node)) return (node.operator === '&&' || again(node.left)) && again(node.right);
  if (t.isIdentifier(node)) {
    const held = heldBy(node.name, place);
    return !!held && t.isExpression(held.node) && held.node !== node && again(held.node, held.place);
  }
  const called = t.isCallExpression(node) && t.isExpression(node.callee) ? functionCalled(node.callee, place) : null;
  const given = called ? returnsOf(called.fn) : [];
  return given.length > 0 && given.every((one) => again(one, called?.place));
}

const isNothing = (node: t.Expression): boolean => t.isNullLiteral(node) || t.isBooleanLiteral(node) || t.isIdentifier(node, { name: 'undefined' });

/** How an element shows when nobody hides it. */
export interface Shows {
  /** null when it hangs on something */
  opacity: number | null;
  touches: 'auto' | 'none' | 'box-none';
  isHidden: boolean;
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const CORNERS = ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'] as const;

/** Whether the project's own styles say a property, not only the browser's. */
const isAuthored = (r: Reading, property: string): boolean => (r.winner(property)?.applied.origin ?? 'browser') !== 'browser';
/** A word the project's own styles set a property to. */
const said = (r: Reading, property: string): string => (isAuthored(r, property) ? r.word(property) : '');

/** Whether a size is given: `auto` and those of its content are what it has anyway. */
const isSized = (r: Reading, axis: 'width' | 'height'): boolean => isAuthored(r, axis) && !r.word(axis) && r.points(axis) !== 0;
const isBetween = (r: Reading, from: string, to: string): boolean => /^(?:absolute|fixed)$/.test(said(r, 'position')) && [from, to].every((side) => isAuthored(r, side) && r.word(side) !== 'auto');
/** Points a box is wide on the narrowest phones in use, for one that is as wide as the screen. */
const NARROW_PHONE = 360;
const isUnwrapped = (r: Reading): boolean => !/^(?:hidden|clip)$/.test(said(r, 'overflow-x')) && (/^(?:nowrap|pre)$/.test(r.word('white-space')) || r.word('text-wrap') === 'nowrap');
const isWider = (r: Reading, than: number): boolean => (['width', 'min-width'] as const).some((name) => isAuthored(r, name) && (/^(?:max-content|fit-content)$/.test(name === 'width' && r.word(name) === 'fit-content' ? '' : r.word(name)) || (r.points(name) ?? 0) > than));
const isSpaced = (r: Reading): boolean => SIDES.some((side) => isAuthored(r, `padding-${side}`) && r.points(`padding-${side}`) !== 0) || (['width', 'height'] as const).some((axis) => isSized(r, axis) || (isAuthored(r, `min-${axis}`) && !r.word(`min-${axis}`) && r.points(`min-${axis}`) !== 0));
const isFilled = (r: Reading): boolean => (isAuthored(r, 'background-color') && r.colour('background-color') !== 'transparent') || (isAuthored(r, 'background-image') && r.word('background-image') !== 'none');

const known = new WeakMap<t.JSXElement, LayoutFacts>();

/** The facts of an element, from its `className` and `style`. */
export function layoutFacts(view: FileView, element: t.JSXElement): LayoutFacts {
  let facts = known.get(element);
  if (!facts) {
    const look = lookOf(view.ctx.conversion);
    known.set(element, (facts = new LayoutFacts(look, look.element(view.ctx, element))));
  }
  return facts;
}
