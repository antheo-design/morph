import type * as t from '@babel/types';
import { shownIn, isNothing } from '../elements/shows.js';
import { drawsWords } from '../libraries/drawn.js';
import type { Look } from './engine.js';
import { onlyWord } from './css/value.js';
import { PASSED, SOURCES, TEXT, TEXT_DEFAULTS } from './native/text.js';
import type { Lender } from './native/reading.js';
import { isAnyTag, type LookElement } from './read/tree.js';
import { leavesOf, vary, type World } from './world.js';
import { componentAround } from './write/asking.js';

/**
 * Where an element has a text property from: `set` by itself or by a box around it in its component; `open` when another
 * component around it may say, which is only known when the app runs; `page` when nobody does.
 */
export type Origin = 'set' | 'open' | 'page';

const NONE: ReadonlySet<string> = new Set();

/**
 * How text style passes between components. Inside one component the compiler sees which box says what, and writes it on
 * the text. A component that shows what it is given (`<Card>{children}</Card>`) says it to text it never sees: there the
 * output hands it on when it runs (native-runtime/text-scope). This tells the two apart.
 */
export class Inheritance {
  constructor(private readonly look: Look) {}

  origin(element: LookElement, name: string, world: World): Origin {
    for (let at: LookElement | null = element; at?.source; at = at.parent) {
      // whatever is drawn as `<Tag>`, what is said on that element itself is handed to it
      const given = at === element && isAnyTag(at) ? null : this.gives(at);
      if (given?.has(name) || (at !== element && this.handed(at).has(name))) return 'open';
      if (given) continue;
      if (at === element && this.takes(at).has(name)) return 'open';
      if (this.sets(at, name, world)) return 'set';
    }
    if (this.lent(element).has(name)) return 'open';
    return this.beyond(element).has(name) ? 'open' : 'page';
  }

  /** Whether the property is one another component may say, in any world. */
  isOpen(element: LookElement, name: string): boolean {
    return this.some((world) => this.origin(element, name, world) === 'open' || (name === 'fontSize' && this.shareOfSize(element, world) !== null));
  }

  /**
   * The size of the text in an element as a share of the size of the text around it (`font-size: 0.9em`, a heading by its
   * tag), where that is said by another component and nobody here can work it out. Null when the size is known, or all open.
   */
  shareOfSize(element: LookElement, world: World): number | null {
    let share: number | null = null;
    for (let at: LookElement | null = element; at?.source; at = at.parent) {
      // what stands in a box that hands its text style on is measured in that
      if (at !== element && (this.handsOn(at).has('fontSize') || isFilled(at))) return share !== null && (this.shareOfSize(at, world) !== null || this.origin(at, 'fontSize', world) === 'open') ? share : null;
      if (this.gives(at)?.has('fontSize') || this.handed(at).has('fontSize')) return share;
      const own = this.sizeSaid(at, world);
      if (own === 'fixed') return null;
      if (own !== null) share = (share ?? 1) * own;
    }
    return share !== null && (this.lent(element).has('fontSize') || this.beyond(element).has('fontSize')) ? share : null;
  }

  private readonly tellers = new Map<LookElement, boolean>();

  /**
   * Whether words have to tell what is put among them how large they are: a component shows `{value}` in large type, and
   * somewhere markup is written whose size is a share of that (`<>2.1<sup>%</sup></>`).
   */
  tellsSize(element: LookElement): boolean {
    let tells = this.tellers.get(element);
    if (tells === undefined) this.tellers.set(element, (tells = holdsUnseen(element) && mayHoldElement(element) && this.says(element).has('fontSize') && this.isShared()));
    return tells;
  }

  private shared: boolean | null = null;

  /** Whether the size of some text in the conversion is a share of a size another component says. */
  private isShared(): boolean {
    return (this.shared ??= [...this.look.conversion.files.values()].some((ctx) => this.look.file(ctx).elements.some((one) => one.tag !== null && this.some((world) => (this.shareOfSize(one, world) ?? 1) !== 1))));
  }

  /** What an element says of the size of its text: a share of the size around, one that is the same everywhere, or nothing. */
  private sizeSaid(element: LookElement, world: World): number | 'fixed' | null {
    const won = this.look.cascade.winner(element, 'font-size', world);
    if (!won) return null;
    const key = onlyWord(won.value);
    if (key === 'inherit' || key === 'unset') return null;
    if (key === 'smaller' || key === 'larger') return key === 'smaller' ? 1 / 1.2 : 1.2;
    const [first, ...more] = won.value;
    if (first?.type !== 'number' || more.length) return 'fixed';
    return first.unit === 'em' ? first.value : first.unit === '%' ? first.value / 100 : 'fixed';
  }

  /** Whether what says a property when the app runs stands around the whole component, where one hook can ask for it. */
  lender(element: LookElement, name: string, world: World): Lender {
    if (this.origin(element, name, world) !== 'open') return 'known';
    for (let at: LookElement | null = element; at?.source; at = at.parent) if (this.gives(at)?.has(name) || (at !== element && this.handed(at).has(name))) return 'between';
    if (this.lent(element).has(name)) return 'between';
    return element.source && componentAround(element.source.path) ? 'outside' : 'between';
  }

  /** Whether another component could say the property if nobody in this one did: only then does a plain value have to be said. */
  isReached(element: LookElement, name: string): boolean {
    for (let at: LookElement | null = element; at?.source; at = at.parent) if (this.gives(at)?.has(name) || (at !== element && this.handed(at).has(name))) return true;
    return this.lent(element).has(name) || this.beyond(element).has(name);
  }

  private readonly lending = new Map<LookElement, ReadonlySet<string>>();

  /** What the elements say that held markup is shown in, where it has no one place: it hears of that when the app runs. */
  private lent(element: LookElement): ReadonlySet<string> {
    const top = topOf(element);
    if (!top.elsewhere) return NONE;
    let names = this.lending.get(top);
    if (names) return names;
    this.lending.set(top, NONE);
    const found = new Set<string>();
    for (const place of placesFor(top)) {
      for (let at: LookElement | null = place; at?.source; at = at.parent) for (const name of [...(this.gives(at) ?? this.tells(at)), ...this.handed(at)]) found.add(name);
      for (const name of this.lent(place)) found.add(name);
    }
    this.lending.set(top, (names = found));
    return names;
  }

  private some(holds: (world: World) => boolean): boolean {
    return leavesOf(vary(holds, (a, b) => a === b)).some(Boolean);
  }

  /** Whether an element says a text property itself, and not that it takes it over. */
  private sets(element: LookElement, name: string, world: World): boolean {
    return (SOURCES[name] ?? []).some((css) => {
      const won = this.look.cascade.winner(element, css, world);
      return won !== null && !/^(?:inherit|unset)$/.test(onlyWord(won.value) ?? '');
    });
  }

  private readonly said = new Map<LookElement, ReadonlySet<string>>();

  /** The text properties an element says at some time. */
  private says(element: LookElement): ReadonlySet<string> {
    let names = this.said.get(element);
    if (!names) {
      const { cascade } = this.look;
      names = new Set([...PASSED].filter((name) => (SOURCES[name] ?? []).some((css) => cascade.mentions(element, css)) && this.some((world) => this.sets(element, name, world))));
      this.said.set(element, names);
    }
    return names;
  }

  private readonly told = new Map<LookElement, ReadonlySet<string>>();

  /** The same without what it only sets back to plain, as a browser does for a button: that is news to nobody. */
  private tells(element: LookElement): ReadonlySet<string> {
    let names = this.told.get(element);
    if (!names) {
      const isPlain = (name: string): boolean => {
        const [property, plain] = [TEXT.get(name), TEXT_DEFAULTS[name]];
        return !!property && plain !== undefined && leavesOf(vary((world) => JSON.stringify(property(this.look.read(element, world))), (a, b) => a === b)).every((value) => value === plain);
      };
      names = new Set([...this.says(element)].filter((name) => !isPlain(name)));
      this.told.set(element, names);
    }
    return names;
  }

  private always(element: LookElement, name: string): boolean {
    const isFixed = (world: World): boolean => this.sets(element, name, world) && (name !== 'fontSize' || this.sizeSaid(element, world) === 'fixed');
    return !this.takes(element).has(name) && this.says(element).has(name) && !this.some((world) => !isFixed(world));
  }

  /** What a style only known at run time says is as it is around the element: `color: 'inherit'`. */
  private takes(element: LookElement): ReadonlySet<string> {
    return element.tag === null ? NONE : this.look.takesReaches.names(element);
  }

  /** What classes and styles only known at run time say about the text in an element. */
  private handed(element: LookElement): ReadonlySet<string> {
    if (element.tag === null) return NONE;
    return union(element.open.length ? this.look.classes.textOn(element) : NONE, this.look.styleReaches.names(element));
  }

  private readonly standing = new Map<LookElement, readonly t.Function[]>();

  /** The components of the project an element may be: one, some of a table, or any that is handed on. */
  private componentsOf(element: LookElement): readonly t.Function[] {
    if (!element.source || !element.file || element.tag !== null) return [];
    let all = this.standing.get(element);
    if (!all) {
      const { known, open } = this.look.componentsOf(element.file.view, element.source);
      this.standing.set(element, (all = open ? [...new Set([...known, ...this.look.handedOver])] : known));
    }
    return all;
  }

  /** What a component of the project may say to the elements it is given; null for any other element. */
  private gives(element: LookElement): ReadonlySet<string> | null {
    const all = this.componentsOf(element);
    // its classes are part of what it says, wherever it puts them
    return all.length ? all.reduce((names, fn) => union(names, this.givenBy(fn)), this.tells(element)) : null;
  }

  private readonly given = new Map<t.Function, ReadonlySet<string>>();

  private givenBy(fn: t.Function): ReadonlySet<string> {
    const known = this.given.get(fn);
    if (known) return known;
    // a component inside itself adds nothing
    this.given.set(fn, NONE);
    const names = new Set<string>();
    for (const element of this.elementsOf(fn)) {
      if (!holdsUnseen(element)) continue;
      for (let at: LookElement | null = element; at?.source; at = at.parent) for (const name of [...(this.gives(at) ?? this.tells(at)), ...this.handed(at)]) names.add(name);
    }
    this.given.set(fn, names);
    return names;
  }

  private byFunction: Map<t.Node | null, LookElement[]> | null = null;

  private elementsOf(fn: t.Function): readonly LookElement[] {
    if (!this.byFunction) {
      this.byFunction = new Map();
      for (const ctx of this.look.conversion.files.values()) {
        for (const element of this.look.file(ctx).elements) {
          const around = functionOf(element);
          const list = this.byFunction.get(around);
          if (list) list.push(element);
          else this.byFunction.set(around, [element]);
        }
      }
    }
    return this.byFunction.get(fn) ?? [];
  }

  private readonly around = new Map<t.Function | null, ReadonlySet<string>>();

  /** What may be said to an element from outside of its component. What a portal puts on the page hears of nothing. */
  private beyond(element: LookElement): ReadonlySet<string> {
    return topOf(element).isOnPage ? NONE : this.outside(functionOf(element));
  }

  /** What the places a component is used in may say to it. */
  private outside(fn: t.Function | null): ReadonlySet<string> {
    const known = this.around.get(fn);
    if (known) return known;
    this.around.set(fn, NONE);
    const uses = fn ? [...this.look.usesOf(fn), ...(this.look.handedOver.has(fn) ? this.look.openElements : [])] : [];
    const names = new Set<string>();
    for (const use of uses) {
      for (let at = use.parent; at?.source; at = at.parent) for (const name of [...(this.gives(at) ?? this.tells(at)), ...this.handed(at)]) names.add(name);
      if (functionOf(use) !== fn) for (const name of this.beyond(use)) names.add(name);
    }
    // nobody is seen to use it: whatever a component of the conversion says to what it is given can reach it
    if (!uses.length) for (const ctx of this.look.conversion.files.values()) for (const element of this.look.file(ctx).elements) {
      const other = functionOf(element);
      if (other && other !== fn) for (const name of this.givenBy(other)) names.add(name);
    }
    this.around.set(fn, names);
    return names;
  }

  private readonly wanted = new Map<t.Function, ReadonlySet<string>>();

  /** The text properties that show in a component and that it does not say itself. */
  private wants(fn: t.Function): ReadonlySet<string> {
    const known = this.wanted.get(fn);
    if (known) return known;
    this.wanted.set(fn, NONE);
    const names = new Set<string>();
    for (const element of this.elementsOf(fn)) {
      const isOther = this.isOther(element);
      for (const name of this.asks(element)) if (!names.has(name) && this.reachesRoot(isOther ? element.parent : element, name)) names.add(name);
    }
    this.wanted.set(fn, names);
    return names;
  }

  /** Whether what an element shows is made elsewhere: by a component, or by the helper that makes an element of any tag. */
  private isOther(element: LookElement): boolean {
    return this.componentsOf(element).length > 0 || isAnyTag(element);
  }

  /** The text properties an element shows, or a component it may be. */
  private asks(element: LookElement): ReadonlySet<string> {
    const all = this.componentsOf(element);
    return all.reduce((names, fn) => union(names, this.wants(fn)), all.length && !isAnyTag(element) ? NONE : shownNames(element));
  }

  /** Whether a property can come from outside of the component an element is in. */
  private reachesRoot(element: LookElement | null, name: string, seen = new Set<LookElement>()): boolean {
    for (let at = element; at?.source; at = at.parent) if (!this.componentsOf(at).length && this.always(at, name)) return false;
    const top = element?.source ? topOf(element) : null;
    if (!top?.elsewhere || seen.has(top)) return true;
    seen.add(top);
    return top.elsewhere.unseen || top.elsewhere.at.some((place) => this.reachesRoot(place, name, seen));
  }

  private readonly handing = new WeakMap<object, ReadonlyMap<LookElement, ReadonlySet<string>>>();

  /** The text properties a box has to tell the components inside it, because one of them, or text given to one, shows them. */
  handsOn(box: LookElement): ReadonlySet<string> {
    const { file } = box;
    if (!file) return NONE;
    let boxes = this.handing.get(file);
    if (!boxes) {
      // what is worked out for it may ask this again: until then no box hands anything on
      this.handing.set(file, new Map());
      this.handing.set(file, (boxes = this.providers(file.elements)));
    }
    return boxes.get(box) ?? NONE;
  }

  private providers(elements: readonly LookElement[]): ReadonlyMap<LookElement, ReadonlySet<string>> {
    const boxes = new Map<LookElement, Set<string>>();
    const provide = (box: LookElement, name: string): void => {
      const names = boxes.get(box);
      if (names) names.add(name);
      else boxes.set(box, new Set([name]));
    };
    for (const element of elements) {
      const isOther = this.isOther(element) || showsItsOwn(element);
      const names = this.isOther(element) ? this.asks(element) : [...shownNames(element)].filter((name) => isOther || this.isOpen(element, name));
      // text beside its own box is told in the source; what stands beyond another component is told by the box around that
      for (const name of names) this.tellFrom(element.parent, element, name, isOther || this.takes(element).has(name), provide, new Set());
      // `<li>{cloneElement(item)}</li>`: the element shown here has words this component never sees
      if (!isOther && holdsMarkup(element)) for (const name of PASSED) this.tellFrom(element, element, name, true, provide, new Set());
    }
    return boxes;
  }

  /** Goes up from what shows a property to the boxes that have to hand it on. */
  private tellFrom(from: LookElement | null, below: LookElement, name: string, isCrossed: boolean, provide: (box: LookElement, name: string) => void, seen: Set<LookElement>): void {
    let crossed = isCrossed;
    let last = below;
    for (let at = from; at?.source; at = at.parent) {
      last = at;
      const given = this.gives(at);
      if (given) {
        crossed ||= given.has(name);
        continue;
      }
      if (at.tag === null && !isPart(at)) continue;
      if (isWordsHost(at)) return;
      const isHanded = this.handed(at).has(name);
      const box = at;
      if (isHanded || (crossed && this.some((world) => this.origin(box, name, world) === 'set'))) provide(box, name);
      crossed ||= isHanded;
      if (this.always(at, name) || (crossed && !this.isOpen(at, name))) return;
    }
    if (!last.elsewhere || seen.has(last)) return;
    seen.add(last);
    for (const place of placesFor(last)) this.tellFrom(place, last, name, true, provide, seen);
  }
}

const functionOf = (element: LookElement): t.Function | null => (element.source ? (componentAround(element.source.path)?.node ?? null) : null);

/** The outermost element of the markup an element is in. */
function topOf(element: LookElement): LookElement {
  let top = element;
  while (top.parent?.source) top = top.parent;
  return top;
}

/** The elements held markup is shown in; every one of the file that shows something nobody can see here, when it cannot be followed. */
const placesFor = ({ elsewhere, file }: LookElement): readonly LookElement[] => [...(elsewhere?.at ?? []), ...(elsewhere?.unseen && file ? file.elements.filter(holdsUnseen) : [])];

const union = (a: ReadonlySet<string>, b: ReadonlySet<string>): ReadonlySet<string> => (a.size && b.size ? new Set([...a, ...b]) : a.size ? a : b);

const hostOf = ({ file, start }: LookElement): { name: string; isText: boolean } | null => {
  const plan = file?.ctx.elements.get(start);
  return plan?.host ? { name: plan.host.name, isText: plan.isText } : null;
};
/** A part of a library that is a box here: what is said on it of the text in it, it hands on. */
const isPart = (element: LookElement): boolean => !!element.file?.ctx.elements.get(element.start)?.host?.part;
/** A part that shows words nobody wrote in it: the chosen item of a select. */
const showsItsOwn = ({ file, source, tag }: LookElement): boolean => tag === null && !!file && !!source && drawsWords(file.view, source);
const isWordsHost = (element: LookElement): boolean => hostOf(element)?.isText ?? false;

/** Whether an element made elsewhere may be among what an element shows. */
function mayHoldElement({ file, source }: LookElement): boolean {
  const shows = file && source && shownIn(file.view).children(source.node, source.scope);
  return !!shows && (shows.open || shows.markup);
}

/** Whether a box hands its text style to all that stands in it, because some of that is text or an element, no telling which. */
function isFilled(element: LookElement): boolean {
  const { file, source, tag } = element;
  return !!file && !!source && tag !== null && !isWordsHost(element) && shownIn(file.view).children(source.node, source.scope).open;
}

/** Whether an element shows something its component is given: `{children}`, `{...props}`. */
export function holdsUnseen(element: LookElement): boolean {
  const { file, source } = element;
  if (!file || !source) return false;
  return file.childrenOf(element).some((slot) => !slot.element) || (!source.node.children.length && shownIn(file.view).children(source.node, source.scope).open);
}

const COLOUR: ReadonlySet<string> = new Set(['color']);

/** The text properties an element shows itself: all of them for words and fields, the colour for a drawing. */
function shownNames(element: LookElement): ReadonlySet<string> {
  const { file, source, tag } = element;
  if (!file || !source) return NONE;
  if (showsItsOwn(element)) return PASSED;
  if (tag === null && !isAnyTag(element)) return NONE;
  if (tag === 'svg') return COLOUR;
  if (tag !== null && /^(?:input|textarea|select)$/.test(tag)) return PASSED;
  const shows = shownIn(file.view).children(source.node, source.scope);
  return !isNothing(shows) && (shows.text || shows.open || holdsMarkup(element)) ? PASSED : NONE;
}

/** Whether what an element shows is nothing but an element made elsewhere: `cloneElement(item)`, a prop that holds one. */
function holdsMarkup(element: LookElement): boolean {
  const { file, source, tag } = element;
  if (!file || !source || tag === null) return false;
  const { markup, text, open } = shownIn(file.view).children(source.node, source.scope);
  return markup && !text && !open && holdsUnseen(element);
}
