import type { NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';
import { attributeOf, bare, isRendered, passesOn, valueOfAttribute, viewOf, type FileView, type SourceElement } from '../../elements/file.js';
import { all, not, type Formula, type StateOwner } from '../world.js';
import type { Compound, Selector } from '../css/selector.js';
import { ANY, mayBeTag } from '../../elements/dynamic.js';
import type { NativeContext, NativeConversion } from '../../plan.js';
import { conditionOf, Unreadable } from './conditions.js';
import type { Doubt } from '../cascade/match.js';
import { readClasses, type ClassItem } from './classes.js';
import { presenceOf } from './merge.js';
import { isMotionElement } from '../../motion/elements.js';
import { isMotionStyle } from '../../motion/values.js';
import { readStyle, type InlineItem } from './inline.js';
import { keptStyle } from './kept.js';
import { placeOf, wearing, type Place } from './place.js';
import { ownNames, reached, returnsOfBlock } from './lists.js';
import { handsToPage, isOnPage } from './portal.js';
import { meansTheSame, placesOf } from './shown.js';
import { isChildItself, partOf, tagOfPart } from '../../libraries/drawn.js';

/**
 * The elements of a file as a style sheet sees them: who stands in whom, who comes first, which classes each has and when.
 * A component is an element too, of a kind nobody knows: selectors that count or skip it still have to.
 */
export interface LookElement extends StateOwner {
  source: SourceElement | null;
  /** the web tag; an icon of a library is the `svg` it draws; null for any other component */
  tag: string | null;
  /** the tag a part of a library draws on the page (`button` for `<Dialog.Trigger>`), where it is not its child that is drawn */
  drawn: string | null;
  /** what it stands in, inside its component; the body of the page above a component's root */
  parent: LookElement | null;
  /** where markup is shown that is held by a name or made by a function and has no one place; `unseen`: also where nobody can follow it */
  elsewhere?: { at: readonly LookElement[]; unseen: boolean };
  /** the attribute that hands it to the component it stands in */
  through?: string;
  /** a portal puts it on the page itself, whatever it is written in: nothing is around it */
  isOnPage?: boolean;
  place: Place | null;
  classes: ReadonlyMap<string, Formula>;
  /** its class expression as it was read, before tailwind-merge */
  items: readonly ClassItem[];
  /** classes only known at run time: `className` from whoever uses the component */
  open: readonly Extract<ClassItem, { kind: 'open' }>[];
  /** what those can be, when it is among the classes of the element, each with the test for it */
  settled?: ReadonlySet<string>;
  /** parts of its class that nobody can read */
  unknown: readonly t.Node[];
  inline: readonly InlineItem[];
  /** the same of its `::before` or `::after`, which no attribute can say: a step of `@keyframes` on it */
  onPart?: { part: string; items: readonly InlineItem[] };
  /** what else can reach it: `{...props}` */
  spreads: readonly t.Expression[];
  file: LookFile | null;
  /** the page itself: what is known of the elements around a component, from where the conversion uses it */
  outside?: Outside;
  /** stands for any child in the middle of a parent, to ask what the parent does to its children */
  probe?: boolean;
}

/** `icon={<Star />}`, `render={(props) => <b {...props} />}`. */
function isMarkup(attribute: t.JSXAttribute): boolean {
  const value = bare(valueOfAttribute(attribute));
  return t.isJSXElement(value) || t.isJSXFragment(value) || t.isFunction(value);
}

/**
 * The part of a library an element is drawn in the place of, whatever happens: `<Sort render={<button />}>` is a button
 * on the page, and nothing is around it for Sort. Null for a component of the project, whose markup says what it does.
 */
export function standsFor({ parent, through }: LookElement): LookElement | null {
  if (through !== 'render' || !parent?.source || parent.tag !== null || parent.file?.outside?.isOurs(parent)) return null;
  const written = attributeOf(parent.source.node, through);
  const value = written ? bare(valueOfAttribute(written)) : null;
  return t.isJSXElement(value) || (t.isArrowFunctionExpression(value) && t.isJSXElement(value.body)) ? parent : null;
}

/** Whether two are the same element of the source: one of them may be a copy that is asked with other classes or styles. */
export function isSame(one: LookElement | null, other: LookElement): boolean {
  return one === other || (!!one?.source && one.source === other.source);
}

/** An element something stands in, or a component it is handed to, with the prop that does it when that is not its children. */
export interface Standing {
  in: LookElement;
  through: string | undefined;
}

/** What the files converted together say of an element beyond its own component. */
export interface Outside {
  /**
   * What an element at the top of its component stands in, once for each place that is used in: null where nothing is
   * around it. `open`: also in places nobody can see.
   */
  around(element: LookElement): { at: readonly (Standing | null)[]; open: boolean };
  /** the elements that stand for one at the top of its component, wherever that is used; null when some of them cannot be seen */
  usedAs(element: LookElement): readonly LookElement[] | null;
  /** Whether an element is a use of one component of the project. */
  componentIs(element: LookElement, fn: t.Node): boolean;
  /** whether a component of the project puts an element with these classes, or attributes, around what it is given */
  brings(component: LookElement, compound: Compound): boolean;
  /** whether a component of the project has an element that fits in what it draws itself, or `atTop` of it; null for one that is there at times. `givesNone`: the props it is given say nothing of what is asked */
  has(component: LookElement, compound: Compound, atTop: boolean, givesNone?: boolean): boolean | null;
  /** the elements in a component of the project that stand right around what it is given as its children, or `through` another prop; null when that cannot be told */
  holding(component: LookElement, through?: string): readonly LookElement[] | null;
  /** whether some element of the project can have each of these classes, and the project names each of the attributes */
  knows(compound: Compound): boolean;
  /** whether an element of another component than the one `inside` stands in may fit, and so may be handed to it; `isMade`: or one a function of its own makes */
  strangers(compound: Compound, inside: LookElement, isMade: boolean): boolean;
  /** whether some element that fits may have this one in it: one that has it in sight, or something that nobody can see from there */
  mayHold(compound: Compound, element: LookElement): boolean;
  /**
   * What the uses of a component say of what they put in it, for the element that all of it stands in: the attribute by
   * which each says that something there fits, null when none does; `open`: some use holds what nobody can see. Null
   * when the component is used nowhere, or a selector asks for more than one element.
   */
  holdsInside(element: LookElement, selector: Selector): { name: string | null; open: boolean } | null;
  /** whether an element is a component of the project */
  isOurs(component: LookElement): boolean;
  /** the variables of CSS that the `style` of an element may set, as far as that is only known when the app runs */
  variablesOf(element: LookElement): ReadonlySet<string>;
  /** the name a part of a selector is asked by when the app runs; null when nobody can answer */
  mark(compound: Compound): string | null;
  /** the parts of the classes of an element that come from where its component is used, and have this one at some use */
  handed(element: LookElement, name: string): readonly { code: t.Expression; when: Formula }[];
  /** the name what stands around an element beyond its component is asked by, up to one part of a selector; null when some place cannot tell */
  use(selector: Selector, index: number, asker: LookElement, isNear: boolean, isHanded: boolean): string | null;
  /** what each use of the component of an element answers for itself, asked by a name when the app runs; null when some use cannot tell */
  told(name: string, asker: LookElement, ask: (use: LookElement, hear: (doubt: Doubt) => void) => Formula): Formula | null;
  /** the name something inside an element is looked for by when the app runs; null when nobody can answer */
  held(selector: Selector): string | null;
  /** whether a component of the project is a field to type in, which takes the props it is given */
  isField(component: LookElement): boolean;
  /** whether the app switches its theme on an element of its own, so that the page has none that follows the phone */
  switchesTheme(): boolean;
}

/** The tag an element is on the page, also where a part of a library draws it. */
export const pageTag = ({ tag, drawn }: LookElement): string | null => tag ?? drawn;

/** Whether the tag of an element is a value: `<Tag>` with `as: Tag = 'div'`. */
export function isAnyTag(element: LookElement): boolean {
  const { file, source, tag, start } = element;
  if (tag !== null || !file || !source) return false;
  const host = file.ctx.elements.get(start)?.host;
  if (host) return host.name === ANY.name && host.from === ANY.from;
  // asked before the elements have what stands for them on a phone
  let is = anyTags.get(source.node);
  if (is === undefined) anyTags.set(source.node, (is = mayBeTag(file.view, source)));
  return is;
}
const anyTags = new WeakMap<t.Node, boolean>();

/** One place among the children of an element. */
export interface Slot {
  /** null for children nobody can see from here: `{children}`, a component's result held by a name */
  element: LookElement | null;
  /** when it is there */
  when: Formula;
  loop: Loop | null;
  /** the two parts of `when`: whether the whole list is there, and what is asked of each entry of it (`item.ok && <li/>`) */
  outer: Formula;
  each: Formula;
  /** where it is written; null for one that is made up */
  path: NodePath | null;
}

/** A list that is written out by `.map`. */
export interface Loop {
  fn: t.ArrowFunctionExpression | t.FunctionExpression;
  /** the name of its counter, made up when the source has none */
  index: string;
  /** how many there are, as code inside the function */
  total: t.Expression;
  /** the list itself, as code inside the function; null for one that only has a length */
  list: t.Expression | null;
  /** the names its function makes for itself */
  own: ReadonlySet<string>;
  /** it is written out once for each entry of another list, under the same parent */
  inAnother: boolean;
}

type Within = Pick<Slot, 'outer' | 'each' | 'loop'>;

/** Components that only hold what is in them. */
export const PASSES = /(?:^|\.)(?:Fragment|Suspense|StrictMode|Profiler|Activity|AnimatePresence|Provider)$/;

/** What an element of the page is when no component says: `html` and `body`. */
function pageElement(tag: string, parent: LookElement | null, classes: ReadonlyMap<string, Formula>): LookElement {
  return { start: -1, source: null, tag, drawn: null, parent, place: null, classes, items: [], open: [], unknown: [], inline: [], spreads: [], file: null };
}

const DARK: Formula = { kind: 'dark', key: 'dark' };

const THEMES: ReadonlyMap<string, Formula> = new Map([['dark', DARK], ['dark-mode', DARK], ['theme-dark', DARK], ['light', not(DARK)], ['theme-light', not(DARK)]]);
const NO_CLASSES: ReadonlyMap<string, Formula> = new Map();

const pages = new WeakMap<NativeConversion, LookElement>();

/** The body of the page every component of a conversion stands on. */
export function bodyOf(conversion: NativeConversion): LookElement {
  const known = pages.get(conversion);
  if (known) return known;
  const html: LookElement = {
    ...pageElement('html', null, NO_CLASSES),
    // the root carries the class of the theme when there is one; asked late, when every pass has said what the elements are
    get classes() {
      return body.outside?.switchesTheme() ? NO_CLASSES : THEMES;
    },
  };
  const body = pageElement('body', html, NO_CLASSES);
  pages.set(conversion, body);
  return body;
}

/** The names a theme goes by on an element: a class, or an attribute with `dark` in it. */
export const THEME_CLASSES: readonly string[] = [...THEMES.keys()];
export const THEME_ATTRIBUTES = ['data-theme', 'data-mode', 'data-color-scheme', 'data-color-mode', 'data-bs-theme'] as const;

export class LookFile {
  readonly elements: LookElement[] = [];
  private readonly byNode = new Map<t.Node, LookElement>();
  private readonly slots = new Map<LookElement, Slot[]>();
  /** lists whose function needs a counter or the list itself added to its parameters */
  readonly counted = new Map<t.Function, { index: string; list: string | null }>();

  /** what is known beyond its components */
  get outside(): Outside | undefined {
    return bodyOf(this.ctx.conversion).outside;
  }

  constructor(readonly ctx: NativeContext, readonly view: FileView, iconTag: (element: SourceElement) => string | null, settled: Settled) {
    for (const source of view.elements) {
      const element = this.make(source, source.tag ?? iconTag(source), settled.get(source.node));
      this.elements.push(element);
      this.byNode.set(source.node, element);
    }
    const held: LookElement[] = [];
    const body = bodyOf(ctx.conversion);
    for (const element of this.elements) {
      const { source } = element;
      if (!source) continue;
      const own = view.parentOf(source);
      element.parent = body;
      if (own) element.parent = this.boxAt(this.of(own.node)) ?? body;
      else {
        const { at, root, unseen, through } = placesOf(view, source.path);
        if (!at.size && !unseen) continue;
        element.elsewhere = { at: [...at].flatMap((place) => this.of(place.node) ?? []), unseen: unseen || root };
        const [prop = null, ...more] = through;
        if (prop !== null && !more.length) element.through = prop;
        held.push(element);
      }
    }
    for (const element of held) this.settle(element);
    this.sendToPage(body);
  }

  /** Takes what a portal puts on the page itself out of what it is written in. */
  private sendToPage(body: LookElement): void {
    const onPage = { parent: body, elsewhere: { at: [], unseen: false }, isOnPage: true };
    const portals = this.elements.filter(({ source }) => source && isOnPage(this.view, source));
    for (const element of portals) Object.assign(element, onPage);
    // the component around it has a place of its own: only what it is given is on the page
    const apart = new Map<LookElement, LookElement>();
    for (const element of this.elements) {
      const { parent } = element;
      if (!parent?.source || parent.tag !== null || parent.isOnPage || element.elsewhere || !handsToPage(this.view, parent.source, element.through ?? 'children')) continue;
      const around = apart.get(parent) ?? { ...parent, ...onPage };
      apart.set(parent, around);
      element.parent = around;
    }
  }

  /** Puts held markup under the one element it is shown in, if what that one's style asks means the same where the markup is written. */
  private settle(element: LookElement): void {
    const [place, more] = element.elsewhere?.at ?? [];
    const path = element.source?.path;
    if (!place || more || !path || element.elsewhere?.unseen) return;
    for (let up: LookElement | null = place; up?.source; up = up.parent) {
      const { scope, node } = up.source;
      // markup that holds itself has no end
      if (up === element) return;
      for (const attribute of node.openingElement.attributes) {
        // no selector asks for a handler, or for the markup in `render={<div>…</div>}`
        const asks = t.isJSXSpreadAttribute(attribute) || !t.isJSXIdentifier(attribute.name) || !(/^(?:on[A-Z]|key$|ref$)/.test(attribute.name.name) || isMarkup(attribute));
        if (asks && !meansTheSame(t.isJSXSpreadAttribute(attribute) ? attribute.argument : valueOfAttribute(attribute), scope, path)) return;
      }
    }
    element.parent = this.boxAt(place);
    delete element.elsewhere;
  }

  /** The first element from here up that is something on the page: what stands in a `<Suspense>` stands in what is around it. */
  private boxAt(element: LookElement | null): LookElement | null {
    let at = element;
    // one that is held elsewhere itself has no parent to go on to
    while (at?.source && at.parent && !at.elsewhere && this.passes(at)) at = at.parent;
    return at;
  }

  /** Whether an element is nothing on the page, and what is in it stands in what is around it. */
  passes({ source, tag }: LookElement): boolean {
    if (!source || tag !== null) return false;
    if (this.ctx.elements.get(source.node.openingElement.start ?? -1)?.isNoElement) return true;
    // `<Dialog.Trigger asChild>` is the button in it, which stands where the part is written
    if (isChildItself(this.view, source) && !['className', 'class', 'style'].some((name) => attributeOf(source.node, name)) && !source.node.openingElement.attributes.some((a) => t.isJSXSpreadAttribute(a))) return true;
    // a component of the project with such a name may draw a box
    return PASSES.test(source.name) && !(/^Provider$/.test(source.name) && !this.view.originOf(source.name, source.scope));
  }

  /** The part of a library whose place on the page an element takes, with what the page says of that part: `<Dialog.Trigger asChild>` around it, the outermost of several. */
  slotOf(element: LookElement): LookElement | null {
    let part: SourceElement | null = null;
    for (let up = element.source && this.view.parentOf(element.source); up && isChildItself(this.view, up); up = this.view.parentOf(up)) part = up;
    return part && this.of(part.node);
  }

  of(node: t.Node): LookElement | null {
    return this.byNode.get(node) ?? null;
  }

  private make(source: SourceElement, tag: string | null, settled: ReadonlySet<string> | undefined): LookElement {
    const { node, scope } = source;
    // what a class of a part asks of it is asked of the element this makes
    const self = { start: node.openingElement.start ?? -1 } as LookElement;
    const place = { ...placeOf(this.view, scope), part: this.partFor(source, self) };
    let items: ClassItem[] = [];
    const unknown: t.Node[] = [];
    const inline: InlineItem[] = [];
    for (const name of ['class', 'className']) {
      const written = attributeOf(node, name);
      if (!written) continue;
      const value = readClasses(valueOfAttribute(written), place);
      items.push(...value.items);
      unknown.push(...value.unknown);
    }
    // an attribute that says a style, as `dir` does of the direction, counts for less than what the style itself says
    const dir = tag === null ? undefined : attributeOf(node, 'dir');
    if (dir) inline.push(...readStyle(t.objectExpression([t.objectProperty(t.identifier('direction'), valueOfAttribute(dir))]), place));
    const style = attributeOf(node, 'style');
    // what a component is given stays the same object as long as its author keeps it, for one in `memo`
    const isPart = this.ctx.plan(node).host?.from.startsWith('helper:lib-') ?? false;
    const kept = style && tag === null && !isPart && !isMotionElement(source) && !mayBeTag(this.view, source) ? keptStyle(valueOfAttribute(style), place) : null;
    if (kept) inline.push({ kind: 'open', code: kept, when: true });
    else if (style) inline.push(...readStyle(valueOfAttribute(style), place, isMotionElement(source) ? (key, value, at) => isMotionStyle(key, value, at.scope) : undefined));
    // a part of a library takes a style as a tag does, so one that is handed on to it counts too
    if (tag !== null || mayBeTag(this.view, source) || isPart) this.fromSpreads(source, items, inline);
    if (settled) items = items.flatMap((item): ClassItem[] => (item.kind === 'open' ? [item, ...[...settled].map((text): ClassItem => ({ kind: 'word', text, when: all(item.when, wearing(item.code, place, text)), merged: item.merged }))] : [item]));
    return Object.assign(self, {
      ...(settled && { settled }),
      source,
      tag,
      drawn: tag === null ? tagOfPart(this.view, source) : null,
      parent: null,
      place,
      classes: presenceOf(items, this.ctx.project.root),
      items,
      open: items.filter((i): i is Extract<ClassItem, { kind: 'open' }> => i.kind === 'open'),
      unknown,
      inline,
      spreads: node.openingElement.attributes.flatMap((a) => (t.isJSXSpreadAttribute(a) ? [a.argument] : [])),
      file: this,
    });
  }

  /** The part a class of an element may ask what it is in: the element itself, or the part it is drawn in the place of. */
  private partFor(source: SourceElement, self: LookElement): LookElement {
    const up = source.tag === null && partOf(this.view, source) ? null : this.view.parentOf(source);
    return (up && isChildItself(this.view, up) && this.of(up.node)) || self;
  }

  /** `{...props}` can hold a class and a style too. Of each the one that is written last counts. */
  private fromSpreads({ node, scope }: SourceElement, items: ClassItem[], inline: InlineItem[]): void {
    const { attributes } = node.openingElement;
    const written = attributes.findIndex((a) => t.isJSXAttribute(a) && (a.name.name === 'className' || a.name.name === 'class'));
    const own = attributes.findLastIndex((a) => t.isJSXAttribute(a) && a.name.name === 'style');
    attributes.forEach((a, i) => {
      if (!t.isJSXSpreadAttribute(a)) return;
      // what a pattern takes by name is not in its rest, whatever the types can say
      const may = (name: string): boolean => !takenFrom(scope, a.argument, name) && this.ctx.oracle.mayHoldProperty(this.ctx.file, a.argument.loc, name) !== false;
      const member = (name: string): t.Expression => t.memberExpression(t.cloneNode(a.argument), t.identifier(name));
      const isName = t.isIdentifier(a.argument) || t.isMemberExpression(a.argument);
      if (!isName) return;
      if (i > written && may('className')) items.push({ kind: 'open', code: member('className'), when: true, merged: [], list: false });
      // React takes the last `style`: one after the spread is all there is, one before it counts while the spread has none
      if (i < own || !may('style')) return;
      const given = member('style');
      if (own !== -1) for (const [at, item] of inline.entries()) inline[at] = { ...item, when: all(item.when, not(conditionOf(given, placeOf(this.view, scope)))) };
      inline.push({ kind: 'open', code: given, when: true });
    });
  }

  /** Whether an expression can only be words: no element comes with it. */
  isWords(node: t.Node): boolean {
    const type = this.ctx.oracle.typeOfExpression(this.ctx.file, node.loc);
    const isWord = (one: t.TSType): boolean => /^TS(?:String|Number|Boolean|Undefined|Null|Literal|BigInt)(?:Keyword|Type)$/.test(one.type) || (one.type === 'TSUnionType' && one.types.every(isWord));
    return !!type && isWord(type);
  }

  /** The children of an element in their order, through fragments, conditions and lists. */
  childrenOf(parent: LookElement): readonly Slot[] {
    const known = this.slots.get(parent);
    if (known) return known;
    const out: Slot[] = [];
    this.slots.set(parent, out);
    if (parent.source) for (const child of parent.source.path.get('children')) this.slot(child, { outer: true, each: true, loop: null }, out, parent);
    return out;
  }

  /** What a component is drawn as, where it is given that: `<Input render={<input className="field" />} />`. An element is drawn as itself. */
  drawnAs(element: LookElement): readonly LookElement[] {
    if (element.tag !== null) return [element];
    return this.elements.filter((other) => /^(?:render|as)$/.test(other.through ?? '') && [other.parent, ...(other.elsewhere?.at ?? [])].includes(element));
  }

  /** `outer`: when the whole list is there, or the element itself when it stands in none; `each`: what is asked of every entry. */
  private slot(path: NodePath, { outer, each, loop }: Within, out: Slot[], parent: LookElement): void {
    const { node } = path;
    const into = (next: NodePath, test: Formula = true): void => this.slot(next, loop ? { outer, each: all(each, test), loop } : { outer: all(outer, test), each, loop }, out, parent);
    const put = (element: LookElement | null): void => void out.push({ element, when: all(outer, each), outer, each, loop, path });
    if (path.isJSXText()) return;
    if (path.isJSXElement()) {
      const element = this.byNode.get(node) ?? null;
      if (passesOn(node) || (element && this.passes(element))) for (const child of path.get('children')) into(child);
      else put(element);
      return;
    }
    if (path.isJSXFragment()) {
      for (const child of path.get('children')) into(child);
      return;
    }
    if (path.isJSXExpressionContainer()) return into(path.get('expression'));
    if (path.isJSXEmptyExpression() || path.isNullLiteral() || path.isBooleanLiteral() || path.isStringLiteral() || path.isTemplateLiteral() || path.isNumericLiteral()) return;
    const holdsIn = (scope: Scope) => (test: t.Expression): Formula => {
      try {
        return conditionOf(test, placeOf(this.view, scope));
      } catch (error) {
        if (error instanceof Unreadable) return false;
        throw error;
      }
    };
    const holds = holdsIn(path.scope);
    // `{(slide) => <div />}` of an element that shows what its function makes
    if ((path.isArrowFunctionExpression() || path.isFunctionExpression()) && isRendered(path)) {
      const body = path.get('body') as NodePath<t.BlockStatement | t.Expression>;
      if (!body.isBlockStatement()) return into(body);
      const given = body.get('body').at(-1);
      const value = given?.isReturnStatement() ? given.get('argument') : null;
      if (value?.node) return into(value as NodePath);
    }
    if (path.isConditionalExpression()) {
      const test = holds(path.node.test);
      into(path.get('consequent'), test);
      into(path.get('alternate'), not(test));
      return;
    }
    const named = path.isIdentifier() ? this.heldIn(path, parent) : null;
    if (named) return into(named);
    if (path.isLogicalExpression() && path.node.operator === '&&') return into(path.get('right'), holds(path.node.left));
    if (path.isTSAsExpression() || path.isTSNonNullExpression() || path.isParenthesizedExpression()) return into(path.get('expression') as NodePath);
    if (path.isCallExpression()) {
      const listed = this.loopOf(path, loop !== null);
      if (listed) {
        const { fn, loop: own, some } = listed;
        const body = fn.get('body') as NodePath;
        const list = (next: NodePath, early: Formula): void => this.slot(next, { outer: all(outer, each, some), each: early, loop: own }, out, parent);
        if (body.isExpression()) return list(body, true);
        // `if (!item.ok) return null` leaves an entry out as `item.ok && …` does
        const returned = body.isBlockStatement() ? returnsOfBlock(body.node).filter((r) => r.argument && !t.isNullLiteral(r.argument) && !t.isBooleanLiteral(r.argument) && !t.isIdentifier(r.argument, { name: 'undefined' })) : [];
        const [only, more] = returned;
        const early = only && !more && body.isBlockStatement() ? reached(body.node.body, only, holdsIn(fn.scope)) : null;
        let shown: NodePath | null = null;
        if (early !== null) body.traverse({ ReturnStatement: (r) => void (r.node === only && (shown = r.get('argument') as NodePath)) });
        if (shown && early !== null) return list(shown, early);
      }
    }
    put(null);
  }

  /** Whether a function makes what stands in a place: `{row('One')}`, or a name for that. */
  isMade({ path }: Slot): boolean {
    if (!path) return true;
    const held = path.isIdentifier() ? this.view.valueOf(path.node.name, path.scope) : path.node;
    let calls = false;
    if (held) t.traverseFast(held, (node) => void (calls ||= t.isCallExpression(node) || t.isOptionalCallExpression(node)));
    return calls;
  }

  /** What a name shows in an element that is shown in others too, as if it stood here alone; null when nobody can follow it, or it means something else here. */
  heldBy({ path }: Slot, parent: LookElement): readonly Slot[] | null {
    if (!path?.isIdentifier()) return null;
    const init = this.heldIn(path, null);
    if (!init || !meansTheSame(init.node as t.Expression, init.scope, path)) return null;
    const out: Slot[] = [];
    this.slot(init, { outer: true, each: true, loop: null }, out, parent);
    return out;
  }

  /** The markup a constant holds, when it is shown nowhere but in this element, or wherever it is for no `parent`. */
  private heldIn(path: NodePath<t.Identifier>, parent: LookElement | null): NodePath | null {
    const binding = path.scope.getBinding(path.node.name);
    if (!binding?.constant || !binding.path.isVariableDeclarator() || !this.view.valueOf(path.node.name, path.scope)) return null;
    const init = binding.path.get('init') as NodePath;
    const roots: LookElement[] = [];
    const root = (inner: NodePath<t.JSXElement>): void => {
      const element = this.of(inner.node);
      if (element) roots.push(element);
      inner.skip();
    };
    if (init.isJSXElement()) return !parent || this.of(init.node)?.parent === parent ? init : null;
    init.traverse({ JSXElement: root });
    return roots.length && roots.every((element) => !parent || element.parent === parent) ? init : null;
  }

  /** `items.map((item, index) => …)` and `Array.from(…, (_, index) => …)`, with how to tell the first and the last. */
  private loopOf(path: NodePath<t.CallExpression>, inAnother: boolean): { fn: NodePath<t.ArrowFunctionExpression | t.FunctionExpression>; loop: Loop; some: Formula } | null {
    const { callee, arguments: args } = path.node;
    if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.property) || !t.isExpression(callee.object)) return null;
    const from = callee.property.name === 'from' && t.isIdentifier(callee.object, { name: 'Array' });
    if (callee.property.name !== 'map' && !from) return null;
    const at = from ? 1 : 0;
    const fn = path.get('arguments')[at];
    if (!fn || !(fn.isArrowFunctionExpression() || fn.isFunctionExpression())) return null;
    const list = from ? args[0] : callee.object;
    if (!t.isExpression(list)) return null;
    const second = fn.node.params[1];
    const named = t.isIdentifier(second) ? second.name : null;
    if (second && !named) return null;
    const index = named ?? free('index', fn.scope);
    const length = lengthOf(list);
    let total = length;
    let listName: string | null = null;
    if (!total) {
      if (from) return null;
      const third = fn.node.params[2];
      listName = t.isIdentifier(third) ? third.name : free('all', fn.scope);
      total = t.memberExpression(t.identifier(listName), t.identifier('length'));
    }
    this.needs.set(fn.node, { index, list: listName, hasIndex: named !== null });
    const some: Formula = t.isNumericLiteral(total) ? total.value > 0 : { kind: 'test', key: `${path.node.start} has any`, code: t.binaryExpression('>', t.memberExpression(list, t.identifier('length')), t.numericLiteral(0)) };
    return { fn: fn as NodePath<t.ArrowFunctionExpression | t.FunctionExpression>, loop: { fn: fn.node, index, total, list: from ? null : listName ? t.identifier(listName) : list, own: ownNames(fn), inAnother }, some };
  }

  private readonly needs = new Map<t.Function, { index: string; list: string | null; hasIndex: boolean }>();

  /** Says that the output asks for a list's counter, so that its function gets the parameters it lacks. */
  countIn(loop: Loop, wantsTotal: boolean): void {
    const need = this.needs.get(loop.fn);
    if (!need) return;
    const known = this.counted.get(loop.fn);
    this.counted.set(loop.fn, { index: need.index, list: (wantsTotal ? need.list : null) ?? known?.list ?? null });
  }
}

/** The length of a list that can be asked for by its name again. */
function lengthOf(list: t.Expression): t.Expression | null {
  const node = bare(list);
  if (t.isArrayExpression(node) && node.elements.every((e) => t.isExpression(e))) return t.numericLiteral(node.elements.length);
  if (t.isObjectExpression(node)) {
    const length = node.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'length' }));
    return length && t.isExpression(length.value) ? length.value : null;
  }
  const plain = (n: t.Expression): boolean => t.isIdentifier(n) || (t.isMemberExpression(n) && !n.computed && t.isExpression(n.object) && plain(n.object));
  return plain(node) ? t.memberExpression(node, t.identifier('length')) : null;
}

function free(name: string, scope: { hasBinding: (name: string) => boolean }): string {
  let made = name;
  for (let i = 2; scope.hasBinding(made); i++) made = `${name}${i}`;
  return made;
}

/** The classes that are handed to some elements and count as their own, by the element. */
export type Settled = ReadonlyMap<t.Node, ReadonlySet<string>>;

const files = new WeakMap<NativeContext, LookFile>();

export function lookFileOf(ctx: NativeContext, iconTag: (element: SourceElement) => string | null, settled: Settled): LookFile {
  let file = files.get(ctx);
  if (!file) files.set(ctx, (file = new LookFile(ctx, viewOf(ctx), iconTag, settled)));
  return file;
}

/** The files of a conversion are read once more, when they are asked for next. */
export function readAgain(conversion: NativeConversion): void {
  for (const ctx of conversion.files.values()) files.delete(ctx);
}

/** Whether `{ className, ...rest }` is where a spread comes from, so that it cannot hold `className`. */
function takenFrom(scope: Scope, spread: t.Expression, name: string): boolean {
  if (!t.isIdentifier(spread)) return false;
  const at = scope.getBinding(spread.name)?.path;
  let found = false;
  const look = (pattern: t.Node): void => {
    if (!t.isObjectPattern(pattern)) return;
    if (!pattern.properties.some((p) => t.isRestElement(p) && t.isIdentifier(p.argument, { name: spread.name }))) return;
    found = pattern.properties.some((p) => t.isObjectProperty(p) && !p.computed && t.isIdentifier(p.key, { name }));
  };
  if (at?.isFunction()) at.node.params.forEach(look);
  else if (at?.isVariableDeclarator()) look(at.node.id);
  else if (at) look(at.node);
  return found;
}
