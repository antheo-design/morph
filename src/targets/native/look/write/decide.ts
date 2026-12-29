import * as t from '@babel/types';
import { kebabCase } from '../../../../ir/style.js';
import { growsTo } from '../../elements/autosize.js';
import { bare, attributeOf, valueOfAttribute, type FileView, type SourceElement } from '../../elements/file.js';
import { isNothing, shownIn } from '../../elements/shows.js';
import type { ElementPlan, ElementLook, NativeContext, WrapPlan } from '../../plan.js';
import { jsxNameOf } from '../../tree.js';
import { within, type Look, StyleTree, Styles } from '../engine.js';
import { layoutAround, behind, BOX, DEFAULTS, isOut, type NativeProperty } from '../native/box.js';
import { contentOf } from '../native/content.js';
import { isSketchedMask, layersTogether, maskList, maskPicture, masksTogether, placeIn, reflection, ringMask, wordsPicture } from '../native/paint.js';
import { lineHeight, SOURCES, TEXT, TEXT_DEFAULTS } from '../native/text.js';
import { codeValue, isCode, same, type NativeValue } from '../native/values.js';
import { readStyle, type InlineItem } from '../read/inline.js';
import { isAnyTag, type LookElement } from '../read/tree.js';
import type { Reading } from '../native/reading.js';
import { onlyWord, parseValue, round, word } from '../css/value.js';
import { hasPartStates } from '../cascade/match.js';
import { coversScreen, hangsOver, holdsOnly, isField, isPicture, partOf } from '../../libraries/drawn.js';
import { asGiven } from '../read/given.js';
import { bringsChildren } from '../read/handed.js';
import { varyStyle } from '../there.js';
import { atRest, leavesOf, sameTree, vary, World, type Formula, type Question, type Settle } from '../world.js';
import { componentAround, type Asking, type Spot } from './asking.js';
import { settledAround } from './branch.js';
import { printColour } from '../css/colour.js';
import { handsWords, type Moves } from '../moves.js';
import type { ClassBook } from './classes.js';
import { compose, togetherBy, type StylePart } from './compose.js';
import { HANDED, handedOn, notHandedOn } from './handed.js';
import { handedVars } from './vars.js';
import { nameOf } from './names.js';
import { besideCover, fillsScreen, fixedOf, isLaidOver } from './overlay.js';
import { partsOf, type PartPlan } from './parts.js';
import { hidesBars, SNAPS, snapping, sticking } from './scroll.js';
import { MEASURED } from './table.js';
import { DEEP, Scenes } from './scene.js';
import { SNAP } from './snap.js';
import { STICKY } from './sticky.js';
import { isRead, leftText, PAINT, READ_AS, textsIn, textsWithVariables, type HandedText } from './texts.js';
import { pascal, type StyleBook } from './sheet.js';
import { accent, CELL, DRAWN_WORDS, DRAWN_WORDS_DEFAULTS, FIELD, FIELD_KEEPS, GRID, GRID_BOX, GRID_INSIDE, ICON, IMAGE, INLINE, isAroundGrid, isBareControl, isFlex, LAID_OUT, linesOf, PLACE, SCROLL, SCROLL_DEFAULTS, SCROLL_FRAME, SCROLLED, SCROLLED_ACROSS, SHAPE, SIZED, STOP, SVG, TEXT_BOX, lineOf, pictureAt, type Properties } from './takes.js';
import { followsText } from '../read/icons.js';
import { hasFields } from '../../elements/leaving.js';
import { placeOfSpan } from './containers.js';
import type { Shapes } from './shapes.js';
import { hasMixed, loseSpare, spare } from '../native/spare.js';
import { isWideByItself, SPARE, ZOOM } from './zoom.js';

/** A class or a style that is only known when the app runs, in its place after what is known. */
export interface Open {
  kind: 'class' | 'style';
  code: t.Expression;
  when: Formula;
  /** only what it says about text */
  text: boolean;
  /** where the variables around the element are, when one of the classes may be a share of its container */
  place?: t.Identifier;
}

/** The classes that are handed to an element, and the styles, each with its place in the `style`. */
interface Opened {
  classes: Open[];
  styles: { at: number; open: Open }[];
}

/** What is only known at run time, or what the element's own `style` says after it, which wins over it. */
export type Later = Open | { kind: 'known'; parts: StylePart[] } | { kind: 'vars'; /** variables of CSS, by name */ entries: ReadonlyMap<string, StyleTree> };

/** One attribute the look pass writes. */
export type Written =
  | {
      kind: 'style';
      prop: string;
      name: string;
      spot: Spot;
      parts: StylePart[];
      /** what comes after it, in its order: each wins over the ones before */
      then: Later[];
    }
  | { kind: 'value'; prop: string; name: string; tree: StyleTree; spot: Spot }
  | { kind: 'flag'; prop: string };

export interface Decision {
  element: LookElement;
  /** attributes of the element itself */
  own: Written[];
  /** attributes of each Text that was made for words in it */
  words: Written[];
  /** attributes of each Content that was made for what may be words */
  content: Written[];
  /** the text style it hands to the components inside it; null when they need none */
  scope: Written[] | null;
  /** the words in it take over from another component too, or the drawing its colour */
  isOpen: boolean;
  /** attributes of a row that was made for inline boxes in it */
  line: Written[];
  /** what stands with it over everything else: elements beside it that belong into the same Modal */
  cover: t.JSXElement[];
  /** its `::before` and `::after` */
  parts: DecidedPart[];
  /** its children stand in another order than they are written in */
  isOrdered: boolean;
  /** attributes of a Grid around its children, where the element itself has to be something else; null for none */
  grid: Written[] | null;
  /** attributes of a View around what is in a `<fieldset>` besides its legend, which stands above it; null for none */
  fields: Written[] | null;
  /** how many lines the words may take that come with the props of the component: `<div className="truncate" {...props} />` */
  given: Written[];
  /** what else stands between it and its children, the innermost first: a ScrollView in one that cannot scroll itself, or that scrolls both ways */
  inner: Inner[];
  /** the texts with a variable in its attributes, and what they stand for */
  texts: HandedText[];
  /** the margins of words in a sentence, each as the style of an empty box beside them */
  beside: { before: Written[]; after: Written[] };
}

/** An element around what is in another one: a ScrollView of React Native, or the helper that gives words their Text. */
export interface Inner {
  name: 'ScrollView' | 'Content';
  attributes: Written[];
}

export interface DecidedPart {
  part: PartPlan;
  box: Written[];
  words: Written[];
  /** the space between it and the words it stands beside, in points, and the space on its other side */
  gap: number;
  end: number;
  /** the masked view that stands around it; null for none */
  mask: WrapPlan | null;
}

const NOTHING: Readonly<Record<string, string>> = {};
/** What the button in a file field can have: it stands beside the name of the file, so it has no place to say, and no margin. */
const IN_FIELD: Properties = new Map([...BOX, ...TEXT].filter(([name]) => !/^(?:alignSelf|margin|position|top|right|bottom|left|start|end|inset)/.test(name)));

/** How many boxes further out the table is, which is what the parts of one stay in. */
const OUT: Readonly<Record<string, number>> = { td: 3, th: 3, tr: 2 };

/** What a masked view is told to draw: undefined for nothing at all, null for what it cannot. */
type MaskPicture = (r: Reading) => NativeValue | null | undefined;

/** The helpers that stand around an element, where it is not that of the masks. */
/** Hands a mask what draws the layers of it that no style of a phone does. */
const sketching = (layers: string | null, wrap: WrapPlan | null): WrapPlan | null => (wrap && layers ? { ...wrap, props: new Map([...wrap.props, ['draws', t.identifier(layers)]]) } : wrap);

const WRAPS: Readonly<Record<string, string>> = { MaskLayers: 'helper:look-mask-layers', Reflected: 'helper:look-reflect' };

/** Properties to work out, which may depend on the part of an element that is known. */
type PropertiesOf = Properties | ((known: LookElement) => Properties);

/** How words are written: `alone` with everything they look like, `scoped` with what this component says, the rest being taken over when it runs. */
type Told = 'alone' | 'scoped';

/** Boxes that give the words among their props a Text. */
const HANDED_WORDS = /^(?:Box|Button|Anchor|Label|Summary)$/;

/** What can stand in a masked view: hosts whose style is one style object. */
const MASKABLE: ReadonlySet<string> = new Set(['View', 'ScrollView', 'Image', 'Text', 'ScopedText', 'Grid', 'Box']);

/** Values of `type` that make an <input> something else than a field for text. */
const NO_FIELD: ReadonlySet<string> = new Set(['hidden', 'submit', 'reset', 'button', 'image', 'color', 'checkbox', 'radio', 'range', 'file']);

const isNamed = (code: t.Expression, name: string): boolean => t.isIdentifier(code, { name }) || ((t.isMemberExpression(code) || t.isOptionalMemberExpression(code)) && t.isIdentifier(code.property, { name }));

/** Works out what the look pass writes on each element of a file, while the tree is still the source. */
export class Decider {
  constructor(
    private readonly ctx: NativeContext,
    private readonly view: FileView,
    private readonly look: Look,
    private readonly asking: Asking,
    private readonly classes: ClassBook,
    private readonly book: StyleBook,
    private readonly moves: Moves,
    private readonly shapes: Shapes,
  ) {
    this.scenes = new Scenes(look);
  }

  decide(element: LookElement): Decision | null {
    const { source } = element;
    if (!source) return null;
    const isIcon = this.look.isIcon(this.view, source);
    // an icon of a library moves and spins like the elements around it
    const plan = isIcon ? this.ctx.plan(source.node) : this.ctx.elements.get(element.start);
    const decision: Decision = { element, own: [], words: [], content: [], scope: null, isOpen: false, line: [], cover: [], parts: [], isOrdered: false, grid: null, fields: null, given: [], inner: [], texts: [], beside: { before: [], after: [] } };
    this.decided.set(element, decision);
    if (plan && element.tag !== null && !isIcon) this.place(element, source, plan, decision);
    else if (plan?.host?.part) this.placePart(element, source, plan);
    if (plan && (isIcon || isStyled(element))) {
      this.moves.animations(element, plan, this.name(element));
      this.moves.paints(element, plan);
    } else if (plan && hasPartStates(element)) this.moves.animations(element, plan, this.name(element));
    if (plan) this.texts(element, source, decision);
    if (!isIcon && plan?.host && mayBeSpared(plan)) this.look.spared.add(source);
    if (isIcon) this.icon(element, decision);
    else if (!plan?.host) {
      this.component(element, decision);
      if (element.tag === null) this.words(element, decision);
    } else {
      this.host(element, plan, decision);
      decision.isOrdered = plan.host.name !== 'Grid' && !decision.grid && this.look.some(element, isFlex) && this.order(element);
      if (element.tag !== null && HANDED_WORDS.test(plan.host.name) && bringsChildren(element)) decision.given = this.lines(element);
      this.parts(element, plan, decision);
      this.masked(element, plan);
      this.spare(element, source, plan, decision);
    }
    if (hasPartStates(element)) this.moves.stillPart(element);
    // `<Cards><p className="col-span-2">`: the grid is in the component, and what is said of its cells is said here
    if (element.parent?.tag === null && element.parent.source && this.look.boxesAround(element)?.some((box) => box.tag !== null && this.look.isGrid(box))) this.cell(element, source);
    return decision;
  }

  /** The element as if this were all of its style. */
  private wearing(element: LookElement, property: string, value: t.Expression): LookElement {
    const inline = element.place ? readStyle(t.objectExpression([t.objectProperty(t.identifier(property), value)]), element.place) : [];
    return { ...element, classes: new Map(), open: [], spreads: [], inline };
  }

  private texts(element: LookElement, source: SourceElement, out: Decision): void {
    for (const { node, attribute } of textsWithVariables(element, source)) {
      const written = attributeOf(source.node, attribute);
      if (element.tag !== null) {
        // an attribute of a shape is looked up as a whole, as its style is; those that are a style too are painted
        if (written && !SHAPE.has(attribute)) out.own.push(...this.value(this.wearing(element, 'color', valueOfAttribute(written)), attribute, (r) => r.colour('color')));
        continue;
      }
      const read = READ_AS.map(({ name, property }) => {
        const only = this.wearing(element, name, node);
        return { name, tree: varyStyle((world) => property(this.look.read(only, world)), World.open.settledBy(this.settle(only, 'inside'))) };
      }).find(({ name, tree }) => isRead(tree, name, attribute));
      if (read) out.texts.push({ node, attribute, name: `${this.name(element)}${pascal(attribute)}`, tree: read.tree });
      else this.ctx.report('native-style', 'warning', leftText(this.ctx, attribute, node), node);
    }
  }

  /** What a place where an element stands can ask, less what the conditions around it have answered; what it cannot ask is noted, and counts as no. */
  settle(element: LookElement, spot: Spot): Settle {
    const isField = this.ctx.elements.get(element.start)?.host?.name === 'TextField';
    return (question, later) => {
      // the look a browser gives `type="submit"` is not one of a field that text is typed in
      if (isField && question.kind === 'equals' && NO_FIELD.has(question.value) && isNamed(question.subject.code, 'type')) return false;
      if (this.asking.can(question, element, spot)) return element.source && (question.kind === 'test' || question.kind === 'equals') ? settledAround(this.view, element.source.path, question) : undefined;
      const note = (): void => this.unasked(element, question);
      // `* + *` of a distance that is there already asks for something that changes nothing
      if (later && question.kind === 'state') later.set(question.key, { question, note });
      else note();
      return false;
    };
  }

  private readonly unknownStates = new Map<LookElement, Set<string>>();

  private unasked(element: LookElement, question: Question): void {
    let set = this.unknownStates.get(element);
    if (!set) this.unknownStates.set(element, (set = new Set()));
    set.add(question.kind === 'state' ? question.state : question.kind);
  }

  /** What could not be asked at an element, for the messages. */
  unaskedOf(element: LookElement): ReadonlySet<string> {
    return this.unknownStates.get(element) ?? new Set();
  }

  private styles(element: LookElement, properties: Properties, spot: Spot, defaults: Readonly<Record<string, string>>, part = ''): Styles {
    return this.look.styles(element, properties, { settle: this.settle(element, spot), defaults, part });
  }

  /** A `style` attribute from some properties; `extra` are ones worked out elsewhere. */
  private style(element: LookElement, prop: string, from: PropertiesOf, options: { spot?: Spot; defaults?: Readonly<Record<string, string>>; name?: string; extra?: Styles; open?: 'all' | 'text' | 'none'; part?: string; of?: 'box' | 'words' | null } = {}): Written | null {
    const { spot = 'style', defaults = DEFAULTS, name = this.name(element), extra, open = prop === 'style' ? 'all' : 'none', part = '', of = 'box' } = options;
    const known = this.knownPart(element);
    const properties = typeof from === 'function' ? from(known) : from;
    const all = this.styles(known, properties, spot, defaults, part);
    const plan = part ? undefined : this.ctx.elements.get(element.start);
    if (plan && prop === 'style' && isStyled(element) && of) {
      this.moves.changes(element, plan, all, name, of);
      this.moves.opened(element, plan, of);
    }
    // a part of a library says what moves, and what draws it is handed in (motion/css.ts)
    else if (plan && (hasPartStates(element) ? prop === 'style' || prop === 'textStyle' : prop === 'textStyle' && handsWords(plan))) this.moves.changes(element, plan, all, name, prop === 'style' ? 'box' : 'words');
    else if (prop === 'textStyle') for (const [property, tree] of togetherBy(all)) this.moves.still(element, property, tree);
    for (const [property, tree] of extra ?? []) all.set(property, tree);
    const certain = (property: string): NativeValue | undefined => this.look.certain(known, property, properties, part, defaults);
    const { parts, then } = this.layered(known, all, properties, spot, part, certain, open === 'none' ? null : this.openOf(element, open === 'text'));
    // `<Tag {...rest}>` brings the style of `rest` along; by itself its type is one that nobody can say for every tag
    const [only, ...others] = then;
    if (isAnyTag(element) && prop === 'style' && !parts.length && !others.length && only?.kind === 'style' && only.when === true && element.spreads.some((s) => isStyleOf(s, only.code))) return null;
    return this.written(prop, name, spot, parts, then);
  }

  /** The style of an element as it is known, with what is only known at run time where it stands in the source. */
  private layered(element: LookElement, all: Styles, properties: Properties, spot: Spot, part: string, certain: (property: string) => NativeValue | undefined, open: Opened | null): { parts: StylePart[]; then: Later[] } {
    if (!open?.classes.length && !open?.styles.length) return { parts: compose(all, certain), then: [] };
    const { classes, styles } = open;
    // `style` on the element wins over every class, and in it what is written later over what is written before
    const slots = this.slots(element, properties, spot, part);
    const own = new Map<number, Styles>();
    const base: Styles = new Map();
    for (const [property, tree] of all) {
      const at = slots(property);
      const into = at === null || (at === 0 && !classes.length) ? base : (own.get(at) ?? new Map<string, StyleTree>());
      into.set(property, tree);
      if (into !== base && at !== null) own.set(at, into);
    }
    const then: Later[] = [...classes];
    const count = element.inline.filter((i) => i.kind === 'open').length;
    for (let at = 0; at <= count; at++) {
      const style = at ? styles.find((s) => s.at === at)?.open : undefined;
      if (style) then.push(style);
      const said = own.get(at);
      if (said) then.push({ kind: 'known', parts: compose(said, certain) });
    }
    return { parts: compose(base, certain), then };
  }

  /**
   * Where the `style` of an element says a property: 0 before everything in it that is only known at run time, 1 after
   * the first of that, and so on; null when only its classes do.
   */
  private slots(element: LookElement, properties: Properties, spot: Spot, part: string): (property: string) => number | null {
    const between: InlineItem[][] = [[]];
    for (const item of element.inline) {
      if (item.kind === 'open') between.push([]);
      else between[between.length - 1]?.push(item);
    }
    const parts = between.map((inline) => (inline.length ? { ...element, inline } : null));
    return (property) => {
      const at = parts.findLastIndex((one) => one !== null && this.isInline(one, properties.get(property), spot, part));
      return at === -1 ? null : at;
    };
  }

  /** The element with what is written of it here: when its class string is looked up as one, only what it is by itself. */
  private knownPart(element: LookElement): LookElement {
    return element.open.length && this.classes.of(element).mode === 'whole' ? { ...element, classes: new Map() } : element;
  }

  private written(prop: string, name: string, spot: Spot, parts: StylePart[], then: Later[]): Written | null {
    return parts.length || then.length ? { kind: 'style', prop, name, spot, parts, then } : null;
  }

  /** Whether a property comes from the `style` of the element at some time, told by what the place it is written in can ask. */
  private isInline(element: LookElement, property: NativeProperty | undefined, spot: Spot, part = ''): boolean {
    if (!property) return false;
    let inline = false;
    vary((world) => {
      const reading = this.look.read(element, world, part);
      property(reading);
      if (reading.at.inline) inline = true;
      return null;
    }, () => true, World.open.settledBy(this.settle(element, spot)));
    return inline;
  }

  /** What is only known when it runs: classes that are handed over, and `style` that is, each with its place in the `style`. For text, only what says something of it. */
  private openOf(element: LookElement, text: boolean): Opened {
    const handed = element.open.length ? this.classes.of(element) : null;
    const written = element.source && (attributeOf(element.source.node, 'className') ?? attributeOf(element.source.node, 'class'));
    const isWhole = handed?.mode === 'whole' && written;
    const saysNothing = text && handed && !handed.text.size && !(isWhole && this.saysText(element));
    const place = handed?.isMeasured ? { place: placeOfSpan(this.look, element) } : {};
    const classes: Open[] = !handed || saysNothing ? [] : isWhole ? [{ kind: 'class', code: valueOfAttribute(written), when: true, text, ...place }] : element.open.map(({ code, when }): Open => ({ kind: 'class', code: element.settled ? t.callExpression(t.identifier(this.ctx.helper('look-said', 'without')), [t.stringLiteral([...element.settled].join(' ')), t.cloneNode(code)]) : code, when, text, ...place }));
    const styles = element.inline.filter((i) => i.kind === 'open').map(({ code, when }, i): { at: number; open: Open } => ({ at: i + 1, open: { kind: 'style', code, when, text } }));
    if (!text) return { classes, styles };
    for (const { open } of styles) if (this.look.styleReaches.isUnseen(open.code, element)) this.sayUnseen(element);
    return { classes, styles: styles.filter(({ open }) => this.look.styleReaches.of(open.code, element).size > 0) };
  }

  private readonly unseen = new Set<t.Node | null>();

  private sayUnseen({ source }: LookElement): void {
    const fn = source ? (componentAround(source.path)?.node ?? null) : null;
    if (this.unseen.has(fn)) return;
    this.unseen.add(fn);
    this.ctx.report('native-style', 'info', 'The colour and the font in a style that others give this component stay on its box, because nothing in this conversion gives it one: convert the files that use it with it, and its words take them over.', source?.node.openingElement);
  }

  private saysText(element: LookElement): boolean {
    return [...TEXT.keys()].some((name) => (SOURCES[name] ?? []).some((css) => this.look.cascade.mentions(element, css)));
  }

  private value(element: LookElement, prop: string, property: NativeProperty, spot: Spot = 'inside', part = ''): Written[] {
    const tree = varyStyle((world) => property(this.look.read(element, world, part)), World.open.settledBy(this.settle(element, spot)));
    return 'value' in tree && tree.value === undefined ? [] : [{ kind: 'value', prop, name: `${this.name(element)}${part && pascal(part)}${pascal(prop)}`, tree, spot }];
  }

  private readonly scenes: Scenes;
  private readonly names = new Map<LookElement, string>();

  name(element: LookElement): string {
    let name = this.names.get(element);
    if (!name) {
      const row = this.look.words(element, 'display').some((d) => /flex$/.test(d)) && this.look.words(element, 'flex-direction').every((d) => d.startsWith('row'));
      name = nameOf(element, { row, text: this.ctx.elements.get(element.start)?.isText ?? false });
      this.names.set(element, name);
    }
    return name;
  }

  private host(element: LookElement, plan: ElementPlan, out: Decision): void {
    const isGrid = !plan.isText && this.look.isGrid(element) && this.grid(element, plan, out);
    const isApart = !isGrid && this.look.legendOf(element) !== null && this.look.some(element, isFlex);
    if (isApart) out.fields = this.inBox(element, LAID_OUT, 'Fields');
    // something inside it lays its children out
    const isInside = isGrid || isApart;
    const { name, from } = plan.host ?? { name: '', from: '' };
    const put = (...list: (Written | null)[]): void => void out.own.push(...list.filter((w) => w !== null));
    if (from === 'react-native-svg') return void put(...this.drawing(element, name, out));
    if (plan.host?.part && plan.isText) return this.text(element, plan, put);
    if (plan.host?.part && element.source && isField(partOf(this.view, element.source))) return this.field(element, plan, put);
    if (plan.host?.part && element.source && isPicture(partOf(this.view, element.source))) return put(this.style(element, 'style', IMAGE, { defaults: SIZED }), ...this.value(element, 'at', pictureAt));
    if (from.startsWith('helper:') || from === 'react-native') {
      // a part of a library may have the name of a tag's own component
      switch (plan.host?.part ? '' : name) {
        case 'Text':
          out.beside = this.margins(element);
          return this.text(element, plan, put);
        case 'ScrollView': {
          put(this.style(element, 'style', SCROLL, { defaults: { ...DEFAULTS, ...SCROLL_DEFAULTS } }));
          // a phone scrolls one way at a time: across in what scrolls down
          if (plan.scroll === 'both') {
            put(...this.scrollBars(element, 'y'), ...this.snap(element, 'y'));
            out.inner.push({ name: 'ScrollView', attributes: this.scrolled(element, plan, 'x', isInside) });
          } else put(...this.scrolled(element, plan, plan.scroll ?? 'y', isInside));
          this.words(element, out);
          return;
        }
        case 'TextInput':
        case 'TextField':
          return this.field(element, plan, put);
        case 'Image':
        case 'Picture': {
          const style = this.style(element, 'style', IMAGE, { defaults: SIZED });
          // a style that others give may be one of a box or of a text, which the Image of React Native does not take
          if (name === 'Image' && plan.host && style?.kind === 'style' && style.then.some((one) => one.kind !== 'known')) plan.host = { ...plan.host, name: 'Picture', from: 'helper:element-image' };
          const at = plan.host && plan.host.from !== 'helper:element-image-at' ? this.value(element, 'at', pictureAt) : [];
          if (at.length && plan.host) plan.host = { ...plan.host, name: 'PictureAt', from: 'helper:element-image-at' };
          put(style, ...at);
          return;
        }
        case 'Checkbox':
        case 'Radio': {
          const isBare = this.look.some(element, isBareControl);
          put(this.style(element, 'style', isBare ? BOX : PLACE), ...(isBare ? [{ kind: 'flag', prop: 'bare' } as const] : this.value(element, 'color', accent)));
          return;
        }
        case 'Range':
        case 'Meter':
          put(this.style(element, 'style', name === 'Meter' ? BOX : PLACE), ...this.value(element, 'color', accent));
          return;
        case 'Hidden':
        case 'Option':
        case 'OptionGroup':
          return;
        case 'FileField': {
          // Tailwind's own style sheet leaves nothing of the look a browser gives the button in it
          if (this.look.preflight) put({ kind: 'flag', prop: 'plain' });
          put(this.style(element, 'buttonStyle', IN_FIELD, { spot: 'inside', name: `${this.name(element)}Button`, part: 'file-selector-button', defaults: this.look.preflight ? { ...DEFAULTS, ...TEXT_DEFAULTS } : NOTHING }));
          break;
        }
        case 'List': {
          const own = new Map([...TEXT].filter(([property]) => (SOURCES[property] ?? []).some((css) => this.look.cascade.mentions(element, css, 'marker'))));
          if (own.size) put(this.style(element, 'markerStyle', own, { spot: 'inside', name: `${this.name(element)}Marker`, part: 'marker', defaults: NOTHING }));
          break;
        }
        case 'Dialog':
          put(this.style(element, 'backdropStyle', BOX, { spot: 'inside', name: `${this.name(element)}Backdrop`, part: 'backdrop' }));
          break;
        default:
      }
      const extra: Styles = plan.scroll || name === 'Grid' ? new Map() : new Map([...this.asLine(element, plan), ...this.raised(element)]);
      if (name === 'Grid') put(this.style(element, 'style', GRID_BOX), ...this.gridProps(element));
      else if (plan.scroll) {
        put(this.style(element, 'style', SCROLL_FRAME));
        const inside = this.scrolled(element, plan, plan.scroll === 'y' || (name === 'List' && plan.scroll === 'both') ? 'y' : 'x', isInside);
        // a list puts its markers beside its items itself, so it holds the ScrollView too
        if (name === 'List') put(...inside.map((w): Written => (w.prop === 'contentContainerStyle' ? { ...w, prop: 'scrolledStyle' } : w)), { kind: 'flag', prop: 'scrolls' });
        else out.inner.push({ name: 'ScrollView', attributes: inside });
        if (name !== 'List' && plan.scroll === 'both') out.inner.push({ name: 'ScrollView', attributes: [...this.scrollBars(element, 'y'), ...this.snap(element, 'y')] });
      } else if (isAnyTag(element) && !this.look.preflight) {
        // `margin: 0` takes away the space a browser gives a paragraph, which the helper adds to an element of any tag
        put(this.style(element, 'style', new Map([...BOX, ...AWAY]), { extra, defaults: Object.fromEntries(Object.entries(DEFAULTS).filter(([side]) => !AWAY.has(side))) }));
      } else put(this.style(element, 'style', isInside ? new Map([...BOX].filter(([n]) => isAroundGrid(n))) : BOX, { extra }));
      if (plan.host?.from.startsWith('helper:')) {
        // it gives its content a text style itself; what a part of UI SDK holds is only known where it is made
        if (this.mayHoldWords(element) || this.look.inherits.handsOn(element).size || name === 'Select' || name === 'DateField' || name === 'FileField' || from === 'helper:sdk-parts') put(...this.textOf(element, 'textStyle', 'scoped', false, hasPartStates(element) ? 'style' : 'inside'));
        if (/^(?:Box|Button|Label|Element|Anchor)$/.test(name) && this.look.inside(element, World.certain) === 'row') put({ kind: 'flag', prop: 'row' });
        if (name === 'Element' && !this.look.preflight) put({ kind: 'flag', prop: 'plain' });
        const lines = name === 'Element' || (plan.host.part && this.mayHoldWords(element)) ? this.lines(element) : [];
        if (name === 'Element') put(...lines);
        else if (lines.length) out.inner.push({ name: 'Content', attributes: lines });
      }
      this.words(element, out, plan.host?.from.startsWith('helper:'));
      return;
    }
    // a host of another package: what it takes is a style like a View's
    put(this.style(element, 'style', BOX));
    this.words(element, out);
  }

  /** A mask, and words that are cut out of a gradient: a masked view of its size around the element draws both. */
  private masked(element: LookElement, plan: ElementPlan): void {
    const { look, host } = plan;
    const mirror = look && host?.form === 'native' && host.name === 'View' && !plan.source.includes('.') && !plan.inSentence ? this.wrapped(element, look, '-webkit-box-reflect', 'Reflected', 'by', reflection, []) : null;
    if (mirror) plan.wraps.push(mirror);
    const isPicture = host?.name === 'Picture' && host.from === 'helper:element-image';
    if (!look || (!isPicture && (host?.form !== 'native' || !MASKABLE.has(host.name))) || plan.inSentence || plan.source.includes('.')) return;
    // what runs or moves on the box itself would leave the mask where it was
    if (look.animations.length || look.changes.some((change) => change.of === 'box' && !/color$|^(?:opacity|box-shadow)$/.test(change.property))) return;
    if (plan.isText && this.standsAlone(element)) {
      const laid = (css: 'background-size' | 'background-position') => (r: Reading): NativeValue | undefined => {
        const drawn = wordsPicture(r);
        const at = drawn ? behind(r, css, drawn) : undefined;
        return at === 'auto' || at === '0% 0%' ? undefined : at;
      };
      const more = look.paints.some((paint) => paint.property === 'background-clip') ? [...this.value(element, 'size', laid('background-size')), ...this.value(element, 'position', laid('background-position'))] : [];
      // an outline keeps its own colour, so what cuts the words has to know of it
      const words = look.paints.some(({ paint }) => paint?.kind === 'outline') ? null : this.wrapped(element, look, 'background-clip', 'GradientText', 'gradient', wordsPicture, more);
      if (words) return void plan.wraps.push(words);
    }
    if (plan.isText && !this.standsAlone(element)) return;
    const mask = this.maskOf(element, look, isPicture ? this.value(element, 'sized', (): true => true) : []);
    if (mask) plan.wraps.push(mask);
  }

  /** The masked view that draws the mask of an element, or of its `::before` or `::after`; null where it has none, or one no view draws. */
  private maskOf(element: LookElement, look: ElementLook, more: Written[], part = ''): WrapPlan | null {
    const value = (prop: string, property: NativeProperty): Written[] => this.value(element, prop, property, 'inside', part);
    const wrap = (name: string, prop: string, picture: MaskPicture, also: Written[]): WrapPlan | null => this.wrapped(element, look, 'mask-image', name, prop, picture, [...also, ...more], part);
    if (!look.paints.some((paint) => paint.property === 'mask-image' && paint.part === part)) return null;
    const isSketched = this.look.some(element, (r) => !!isSketchedMask(r), part);
    return (
      wrap('Faded', 'ring', ringMask, []) ??
      wrap('Faded', 'mask', maskPicture, value('all', masksTogether)) ??
      sketching(isSketched ? this.ctx.helper('skin-layers', 'Layers') : null, wrap('MaskLayers', 'image', (r) => maskList(r, 'image'), [...(['size', 'position', 'repeat'] as const).flatMap((one) => value(one, (r) => maskList(r, one) ?? undefined)), ...value('all', layersTogether)]))
    );
  }

  /** A view around an element that takes over what some property of it paints; null where that says nothing, or something the view cannot draw. */
  private wrapped(element: LookElement, look: ElementLook, property: string, name: string, prop: string, picture: MaskPicture, more: Written[], part = ''): WrapPlan | null {
    const paints = look.paints.filter((paint) => paint.property === property && paint.part === part);
    if (!paints.length) return null;
    let canDraw = true;
    const [drawn] = this.value(element, prop, (r) => {
      const made = picture(r);
      if (made === null) canDraw = false;
      return made ?? undefined;
    }, 'inside', part);
    if (!canDraw || drawn?.kind !== 'value') return null;
    const props = [drawn, ...more].flatMap((one) => (one.kind === 'value' ? [[one.prop, this.book.choice(one.tree, one.name, this.asking.site(element, one.spot))] as const] : []));
    for (const paint of paints) paint.takenBy = 'look';
    return { by: 'look', name, from: WRAPS[name] ?? 'helper:look-mask', props: new Map(props) };
  }

  /** Whether words have a box of their own here: they are no part of a sentence, which a phone draws as one. */
  private standsAlone(element: LookElement): boolean {
    const { parent, source } = element;
    if (!parent?.source || !source) return true;
    if (this.ctx.elements.get(parent.start)?.isText) return false;
    if (this.look.words(element, 'display').every((one) => !one.startsWith('inline')) || this.look.words(parent, 'display').every((one) => /flex$|grid$/.test(one))) return true;
    const { node } = source.path.parentPath ?? {};
    return !!node && t.isJSXElement(node) && node.children.every((child) => child === source.node || (t.isJSXText(child) && !child.value.trim()) || (t.isJSXExpressionContainer(child) && t.isJSXEmptyExpression(child.expression)));
  }

  private readonly decided = new Map<LookElement, Decision>();
  /** elements that stand in the Modal of another one */
  private readonly covered = new Set<t.Node>();

  /** What takes an element out of its place: `fixed`, `sticky`; and what a table does to its columns. */
  private place(element: LookElement, source: SourceElement, plan: ElementPlan, out: Decision): void {
    const say = (code: string, message: string): void => this.ctx.report(code, 'warning', message, source.node.openingElement);
    const written = (): string => this.look.cascade.applied(element, 'position').find((a) => a.origin !== 'browser')?.written ?? 'position';
    const fixed = fixedOf(this.look, element);
    if (fixed === 'cover' || fixed === 'over') plan.isOver = true;
    if (fixed === 'at times') say('native-overlay', `${written()}: the element is fixed at times only, and stays in the box it is in here: show another element while it is fixed.`);
    else if (fixed === 'behind') {
      if (!element.parent?.source || !fillsScreen(this.look, element.parent)) say('native-overlay', `${written()}: what stands behind the page is laid out in the box it is in here: put it in one that is as large as the screen and does not scroll.`);
    } else if (fixed && this.isOverCover(element)) {
      if (this.isBoxedIn(element)) say('native-overlay', `${written()}: it is placed in the box it is in here, and not on the screen: put it beside that box, in the element that covers the screen.`);
    } else if (fixed && !this.covered.has(source.node)) {
      const beside = fixed === 'cover' ? besideCover(this.look, element) : [];
      for (const node of beside) this.covered.add(node);
      if (beside.length) out.cover = beside;
      else plan.wraps.unshift({ by: 'look', name: 'Overlay', from: 'helper:look-overlay', props: new Map(fixed === 'cover' ? [['cover', t.booleanLiteral(true)]] : []) });
      if (fixed === 'over') say('native-overlay', `${written()}: it stands over the whole app once <OverlayHost> of morph-native/look-overlay is around the app; without that it is placed in the box it is in.`);
    }
    if (this.look.words(element, 'position').includes('sticky')) this.sticky(element, out, say, written());
    if (this.leavesItsPlace(element)) this.held(element, plan);
    this.measured(element, source, plan, out);
    this.deep(element, out, say);
    this.zoomed(element, out, say);
  }

  /** The same for a part of a library that stands where it is written, and not in a layer over the app. */
  private placePart(element: LookElement, source: SourceElement, plan: ElementPlan): void {
    const part = partOf(this.view, source);
    if (!part || hangsOver(part, source.node)) return;
    if (this.look.words(element, 'position').includes('fixed') && !this.isOverCover(element)) this.ctx.report('native-overlay', 'warning', `fixed: <${element.source?.name}> is placed in the box it is in here, and not on the screen: put it in an element that is fixed itself.`, source.node.openingElement);
    if (this.leavesItsPlace(element)) this.held(element, plan);
  }

  /**
   * `absolute` without a `top` or a `bottom`: in a block the web leaves such a box under what comes before it (a menu under
   * its button), where a phone puts it at the top of the box around it.
   */
  private leavesItsPlace(element: LookElement): boolean {
    if (element.isOnPage || !this.look.words(element, 'position').includes('absolute')) return false;
    const isLoose = (r: Reading): boolean => r.word('position') === 'absolute' && r.word('display') !== 'none' && r.word('top') === 'auto' && r.word('bottom') === 'auto' && layoutAround(r) === 'block';
    return this.look.some(element, isLoose) && this.mayFollow(element);
  }

  /** Whether something that takes room may stand before an element in its box. */
  private mayFollow(element: LookElement): boolean {
    const { parent, file, source } = element;
    if (!parent?.source || !file || !source) return true;
    const slots = file.childrenOf(parent);
    const before = slots.slice(0, Math.max(0, slots.findIndex((slot) => slot.element === element)));
    const takesRoom = (one: LookElement): boolean => this.look.some(one, (r) => !isOut(r) && r.word('display') !== 'none');
    if (before.some((slot) => !slot.element || takesRoom(slot.element))) return true;
    const { children } = parent.source.node;
    const at = children.findIndex((child) => within(child, source.node));
    return children.slice(0, Math.max(0, at)).some((child) => t.isJSXText(child) && !!child.value.trim());
  }

  /** A box without a height holds the place of an element that is out of the flow; the element is placed in what is around that box. */
  private held(element: LookElement, plan: ElementPlan): void {
    const style = [t.objectProperty(t.identifier('position'), t.stringLiteral('static'))];
    // the box is one more child for the distance that its parent puts between them
    const gap = varyStyle((world) => {
      const given = this.look.read(element, world).at.given();
      return given?.gap === 'row-gap' ? -given.points : undefined;
    }, World.open.settledBy(this.settle(element, 'inside')));
    if (!('value' in gap) || gap.value !== undefined) style.push(t.objectProperty(t.identifier('marginBottom'), this.book.choice(gap, `${this.name(element)}Gap`, this.asking.site(element, 'inside'))));
    const isLine = element.parent?.source && this.ctx.elements.get(element.parent.start)?.children === 'line';
    if (isLine && !this.look.words(element, 'display').every((display) => display.startsWith('inline'))) style.push(t.objectProperty(t.identifier('width'), t.stringLiteral('100%')));
    plan.wraps.unshift({ by: 'look', name: 'View', from: 'react-native', props: new Map([['style', t.objectExpression(style)]]) });
  }

  /** `zoom`: a box around the element has the room it is drawn in. */
  private zoomed(element: LookElement, out: Decision, say: (code: string, message: string) => void): void {
    if (!this.look.some(element, isZoomed)) return;
    if (this.look.some(element, (r) => isZoomed(r) && !isWideByItself(r))) return say('native-style', 'zoom: this element is as wide as what is in it, and a phone cannot tell how much room that takes when it is zoomed: give it a width, or use scale.');
    out.own.push(...this.value(element, ZOOM, (r) => (isZoomed(r) ? r.number('zoom') : undefined)));
  }

  /** Sizes that are a share with points added: a box around the element makes up for them, where nothing else is around it that has its place. */
  private spare(element: LookElement, source: SourceElement, plan: ElementPlan, out: Decision): void {
    if (!this.look.spared.has(source) || !this.look.some(element, hasMixed)) return;
    const changes = plan.look?.changes.some((change) => change.of === 'box' && /(?:width|height|flex-basis)$/.test(change.property)) || plan.look?.animations.length;
    const isTaken = plan.wraps.some((wrap) => wrap.by === 'look' && wrap.from !== 'helper:look-overlay') || out.own.some((one) => one.prop === ZOOM) || ['layout', 'layoutId'].some((name) => attributeOf(source.node, name));
    out.own.push(...this.value(element, SPARE, changes || isTaken ? loseSpare : spare));
  }

  /** Whether an element stands inside one that covers the screen, so that its place there is the same as on the screen. */
  private isOverCover({ parent }: LookElement): boolean {
    for (let at = parent; at?.source; at = at.parent) {
      if (at.tag !== null && fixedOf(this.look, at) === 'cover') return true;
      const part = at.tag === null ? partOf(this.view, at.source) : null;
      if (part && coversScreen(part, at.source.node)) return true;
    }
    return false;
  }

  /** Whether a box that does not fill it stands between a fixed element and the cover it is in: a phone places the element in that box. */
  private isBoxedIn({ parent }: LookElement): boolean {
    for (let at = parent; at?.source; at = at.parent) {
      if (at.tag === null) {
        const part = partOf(this.view, at.source);
        if (part && coversScreen(part, at.source.node)) return false;
        if (!part || holdsOnly(part)) continue;
      } else if (fixedOf(this.look, at) === 'cover') return false;
      if (!isLaidOver(this.look, at)) return true;
    }
    return false;
  }

  private sticky(element: LookElement, out: Decision, say: (code: string, message: string) => void, written: string): void {
    const { parent } = element;
    const around = parent ? this.decided.get(parent) : undefined;
    const found = sticking(this.look, element, (one) => this.ctx.elements.get(one.start));
    if (!found) return;
    if ('lost' in found) return say('native-sticky', `${written}: ${found.lost}.`);
    if ('ways' in found) return this.follows(element, out, found, say, written);
    if (!around || around.scope || around.grid) return say('native-sticky', `${written}: it scrolls away with the rest here, because the box that scrolls hands a text style to components in it: put that style on an element inside it.`);
    const known = around.own.find((w): w is Extract<Written, { kind: 'value' }> => w.kind === 'value' && w.prop === 'stickyHeaderIndices');
    if (known && 'value' in known.tree) known.tree = { value: [...(known.tree.value as readonly number[]), found.index] };
    else around.own.push({ kind: 'value', prop: 'stickyHeaderIndices', name: '', tree: { value: [found.index] }, spot: 'inside' });
  }

  /** An element that follows what scrolls: where it stops, what it lies over, and the box it stays in. */
  private follows(element: LookElement, out: Decision, { ways, scroller }: { ways: readonly ('x' | 'y')[]; scroller: LookElement }, say: (code: string, message: string) => void, written: string): void {
    const around = this.decided.get(scroller);
    if (!around) return;
    const isNow = (r: Reading): boolean => r.word('position') === 'sticky';
    const edge = (css: string) => (r: Reading): NativeValue | undefined => {
      if (!isNow(r) || r.word(css) === 'auto') return undefined;
      const at = r.length(css);
      return typeof at === 'number' || isCode(at) ? at : null;
    };
    const stops = ways.flatMap((way) => Object.entries(STICKY[way]).flatMap(([css, prop]) => this.value(element, prop, edge(css))));
    if (stops.some((stop) => stop.kind === 'value' && leavesOf(stop.tree).includes(null))) return say('native-sticky', `${written}: it scrolls away with the rest here, because where it stops is a share of the box that scrolls: say it in points.`);
    if (!stops.length) return;
    const over = this.value(element, STICKY.over, (r) => (isNow(r) && r.word('z-index') !== 'auto' ? r.number('z-index') : undefined));
    const up = OUT[element.tag ?? ''] ?? 1;
    out.own.push(...stops, ...over, ...(up > 1 ? [{ kind: 'value', prop: STICKY.up, name: '', tree: { value: up }, spot: 'inside' } as const] : []));
    const hold = (list: Written[]): void => void (list.some((w) => w.prop === STICKY.holds) || list.push({ kind: 'flag', prop: STICKY.holds }));
    if (this.ctx.elements.get(scroller.start)?.host?.name === 'ScrollView') hold(around.own);
    for (const one of around.inner) hold(one.attributes);
  }

  /** A row, or the head of a table, whose cells follow what scrolls: they come to lie over the rows that are written after it. */
  private raised(element: LookElement): Styles {
    if (!/^(?:tr|thead|tfoot)$/.test(element.tag ?? '')) return new Map();
    const holds = (one: LookElement): boolean =>
      one.file?.childrenOf(one).some(({ element: inside }) => !!inside && /^(?:tr|td|th)$/.test(inside.tag ?? '') && ((this.look.words(inside, 'position').includes('sticky') && ['top', 'bottom'].some((edge) => this.look.words(inside, edge).some((at) => at !== 'auto'))) || holds(inside))) ?? false;
    return holds(element) ? new Map([['zIndex', { value: 1 }]]) : new Map();
  }

  /** A table, a row or a cell: what measures the columns lays it out, also where the three are in components of their own. */
  private measured(element: LookElement, source: SourceElement, plan: ElementPlan, out: Decision): void {
    const shows = this.look.words(element, 'display');
    const [prop] = ([['table', MEASURED.table], ['table-row', MEASURED.row], ['table-cell', MEASURED.cell]] as const).flatMap(([display, mark]) => (shows.includes(display) ? [mark] : []));
    if (!prop) return;
    out.own.push({ kind: 'flag', prop });
    if (prop === MEASURED.table) out.own.push(...this.value(element, 'fixed', (r) => (r.word('table-layout') === 'fixed' ? true : undefined)));
    if (prop !== MEASURED.cell) return;
    // `block md:table-cell`: a cell at times only
    out.own.push(...this.value(element, 'isCell', (r) => (/^(?:table-cell|none)$/.test(r.word('display')) ? undefined : false)));
    const span = attributeOf(source.node, 'colSpan');
    if (span) plan.attrs.set('colSpan', valueOfAttribute(span));
  }

  /** An element of a scene in three dimensions: what stands in it is seen from a point before it, or turned with it. */
  private deep(element: LookElement, out: Decision, say: (code: string, message: string) => void): void {
    const role = this.scenes.roleOf(element);
    if (!role) return;
    const from = role.isLookedInto ? this.value(element, DEEP.perspective, (r) => (onlyWord(r.value('perspective')) === 'none' ? undefined : r.length('perspective'))) : [];
    out.own.push({ kind: 'flag', prop: DEEP.mark }, ...from);
    if (role.isLookedInto) out.own.push(...this.value(element, DEEP.eye, (r) => placeIn(r, 'perspective-origin')));
    if (role.turns) out.own.push({ kind: 'flag', prop: DEEP.turns });
    const still = this.scenes.stillIn(element, role.turns);
    if (still) say('native-still', `transform: ${still}`);
    if (!role.isLookedInto && !role.turns) return;
    const what = role.isLookedInto ? 'perspective' : 'transform-style';
    if (role.turns && this.scenes.hasWords(element)) say('native-style', `${what}: the words right in this box are not turned with it: put them in an element.`);
    if (this.scenes.unknownIn(element).length) say('native-style', `${what}: what a component of a package or {children} puts in this box lies flat here, because it cannot be seen while converting: put a box around it that is turned.`);
  }

  private parts(element: LookElement, plan: ElementPlan, out: Decision): void {
    for (const part of partsOf(this.look, element, this.settle(element, 'inside'))) {
      const name = `${this.name(element)}${pascal(part.name)}`;
      const own = { spot: 'inside', part: part.name, open: 'none', of: null } as const;
      const box = part.inline ? null : this.style(element, 'style', BOX, { ...own, name });
      if (part.inline) this.moves.stillWords(element, part.name);
      else {
        this.moves.animations(element, plan, name, part.name);
        this.moves.changes(element, plan, this.styles(element, BOX, 'inside', DEFAULTS, part.name), name, 'box', part.name);
      }
      if (leavesOf(part.content).some(Boolean)) for (const [property, tree] of this.styles(element, TEXT, 'inside', TEXT_DEFAULTS, part.name)) this.moves.still(element, property, tree, part.name);
      let text = this.style(element, 'style', new Map([...(part.inline ? INLINE : []), ...TEXT]), { ...own, name: `${name}Text`, defaults: { ...DEFAULTS, ...TEXT_DEFAULTS } });
      if (text?.kind === 'style' && part.inline) {
        // it takes over from the words it stands among, so only what differs is said
        const theirs = this.styles(element, TEXT, 'inside', NOTHING);
        const mine = [...this.look.styles(element, new Map([...INLINE, ...TEXT]), { settle: this.settle(element, 'inside'), part: part.name, defaults: NOTHING })];
        const differs: Styles = new Map(mine.filter(([property, tree]) => !sameTree(tree, theirs.get(property) ?? { value: property === 'backgroundColor' ? 'transparent' : undefined }, same)));
        text = this.written('style', `${name}Text`, 'inside', compose(differs, () => undefined), []);
      }
      const space = (r: Reading, beside: 'left' | 'right'): number => (contentOf(r) === null ? 0 : (r.points(`margin-${beside}`) ?? 0) + (r.points(`padding-${beside}`) ?? 0));
      const most = (beside: 'left' | 'right'): number => (part.inline ? Math.max(0, ...leavesOf(vary((world) => space(this.look.read(element, world, part.name), beside), (a, b) => a === b, World.open.settledBy(this.settle(element, 'inside'))))) : 0);
      const [gap, end] = part.name === 'before' ? [most('right'), most('left')] : [most('left'), most('right')];
      const holdsWords = leavesOf(part.content).some((content) => !!content);
      this.moves.paints(element, plan, part.name);
      for (const paint of plan.look?.paints ?? []) if (paint.part === part.name) paint.isBox = !part.inline;
      const mask = plan.look && !part.inline ? this.maskOf(element, plan.look, [], part.name) : null;
      out.parts.push({ part, box: box ? [box] : [], words: text && holdsWords ? [text] : [], gap, end, mask });
    }
  }

  /**
   * Has the output's Grid lay out what is in an element, and says what each child covers. A plain box becomes the Grid;
   * one that is pressed, scrolls, moves or hands its text style on holds it.
   */
  private grid(element: LookElement, plan: ElementPlan, out: Decision): true {
    const { source } = element;
    const isPlain = plan.host?.name === 'View' && plan.host.from === 'react-native' && !this.look.legendOf(element) && source?.name === source?.tag && !this.look.inherits.handsOn(element).size;
    if (isPlain) plan.host = { name: 'Grid', from: 'helper:look-grid', form: 'native' };
    else out.grid = [...this.gridProps(element), ...this.inBox(element, GRID_INSIDE, 'Grid')];
    const legend = this.look.legendOf(element);
    for (const { element: child } of element.file?.childrenOf(element) ?? []) if (child?.source && child !== legend) this.cell(child, child.source);
    const presence = source?.node.children.find((c): c is t.JSXElement => t.isJSXElement(c) && /AnimatePresence$/.test(jsxNameOf(c.openingElement.name)));
    if (presence) this.ctx.report('native-grid', 'warning', 'The items of this grid come through <AnimatePresence>, which is one item to the grid of the output, so they stand in one cell: give the items a width in a row that wraps instead.', presence.openingElement);
    return true;
  }

  /** elements whose place among the others is said to what lays them out */
  readonly ordered = new Set<LookElement>();

  /** `order` of what stands in a flex box, also in a box that is none itself (`display: contents`). */
  private order(element: LookElement): boolean {
    let isOrdered = false;
    for (const { element: child } of element.file?.childrenOf(element) ?? []) {
      const [drawn, ...more] = child?.source ? (element.file?.drawnAs(child) ?? []) : [];
      if (!child?.source || !drawn || more.length) continue;
      if (this.look.words(drawn, 'display').includes('contents')) isOrdered = this.order(child) || isOrdered;
      const at = this.cellValue(drawn, 'order');
      if (!at) continue;
      this.ctx.plan(child.source.node).wraps.unshift({ by: 'look', name: 'Cell', from: 'helper:look-grid', props: new Map([['order', at]]) });
      this.ordered.add(drawn);
      isOrdered = true;
    }
    return isOrdered;
  }

  /** The style of what lays out the children of a box inside it: as high as the box, when that may be higher than they are. */
  private inBox(element: LookElement, properties: Properties, called: string): Written[] {
    const isHigher = this.look.some(element, (r) => this.look.mayBeHigher(r));
    const style = this.style(element, 'style', properties, { spot: 'inside', name: `${this.name(element)}${called}`, extra: isHigher ? new Map([['flexGrow', { value: 1 }]]) : undefined, open: 'none', of: null });
    return style ? [style] : [];
  }

  private gridProps(element: LookElement): Written[] {
    // one column is what a Grid has when nothing is said
    const props = [...GRID].flatMap(([name, property]) => this.value(element, name, property)).filter((w) => w.prop !== 'columns' || w.kind !== 'value' || !('value' in w.tree) || w.tree.value !== 1);
    const said = props.flatMap((w) => (w.kind === 'value' && /^(?:rows|columns)$/.test(w.prop) ? [w] : []));
    const plan = this.ctx.elements.get(element.start);
    const [row] = said;
    // `0fr` and `1fr`: one row that opens and closes, which is a height and can move; other tracks have nothing in between
    const share = row?.prop === 'rows' && said.length === 1 && this.canClose(element) ? shareOf(row.tree) : null;
    if (plan) this.moves.changes(element, plan, share ? new Map([['unfold', share]]) : new Map(said.map((w) => [w.prop, w.tree])), this.name(element), 'box');
    return props;
  }

  /** Whether what is in a row lets it get lower than itself: a box in it says that it hides what does not fit, or may be as low as nothing. */
  private canClose(element: LookElement): boolean {
    const isLow = (one: LookElement): boolean => this.look.some(one, (r) => r.word('overflow-y') !== 'visible' || (r.winner('min-height') !== null && r.points('min-height') === 0));
    return isLow(element) || (element.file?.childrenOf(element) ?? []).some(({ element: child }) => child !== null && [child, ...(element.file?.drawnAs(child) ?? [])].some(isLow));
  }

  /** A child of a grid that covers more than one cell, stands in a certain one, or is out of the flow. */
  private cell(element: LookElement, source: SourceElement): void {
    // what is inside a component of the project may say it, by what the component is given here
    const inside = element.tag === null && ![...CELL.keys()].some((name) => this.cellValue(element, name)) ? this.look.topsOf(this.view, source) : null;
    const props = new Map<string, t.Expression>();
    let isUnseen = false;
    for (const [name, property] of CELL) {
      const value = inside ? null : this.cellValue(element, name);
      if (value && name === 'order') this.ordered.add(element);
      if (value) props.set(name, value);
      if (!inside?.tops.some((top) => this.look.some(top, (r) => property(r) !== undefined))) continue;
      const root = this.look.rootOf(this.view, source);
      const tree = root && asGiven(varyStyle((world) => property(this.look.read(root, world)), World.open.settledBy((question) => (/^(?:test|equals|state)$/.test(question.kind) ? undefined : this.settle(element, 'inside')(question)))), inside.fn, root, this.view, source);
      if (!tree) isUnseen ||= name !== 'out';
      else if (!('value' in tree) || tree.value !== undefined) props.set(name, this.book.choice(tree, `${this.name(element)}${pascal(name)}`, this.asking.site(element, 'inside')));
    }
    if (isUnseen) this.ctx.report('native-grid', 'warning', `<${source.name}> works out by itself how much of the grid it covers, from what it is given, and the grid cannot see that: put the class that says it on a <div> around <${source.name}>.`, source.node.openingElement);
    if (props.size) this.ctx.plan(source.node).wraps.unshift({ by: 'look', name: 'Cell', from: 'helper:look-grid', props });
  }

  private cellValue(element: LookElement, name: string): t.Expression | null {
    const property = CELL.get(name);
    if (!property) return null;
    const tree = varyStyle((world) => property(this.look.read(element, world)), World.open.settledBy(this.settle(element, 'inside')));
    return 'value' in tree && tree.value === undefined ? null : this.book.choice(tree, `${this.name(element)}${pascal(name)}`, this.asking.site(element, 'inside'));
  }

  /** A box whose children all stand in one line: it is laid out as that line. */
  private asLine(element: LookElement, plan: ElementPlan): Styles {
    return plan.children === 'line' ? this.styles(element, lineOf(plan.spaced), 'style', DEFAULTS) : new Map();
  }

  private mayHoldWords({ source }: LookElement): boolean {
    if (!source) return false;
    const shows = shownIn(this.view).children(source.node, source.scope);
    return shows.text || shows.inline || shows.open || shows.space;
  }

  /** The style of the words a box holds itself, of the line its inline boxes stand in, and of text in components inside it. */
  private words(element: LookElement, out: Decision, tellsItself = false): void {
    const { source } = element;
    if (!source || isNothing(shownIn(this.view).children(source.node, source.scope))) return;
    const scoped = element.tag !== null && !tellsItself && this.look.inherits.handsOn(element).size > 0;
    const holdsWords = this.mayHoldWords(element);
    // a change of the style is told once: by the words of the element, or by the scope when it has none
    if (scoped) out.scope = this.textOf(element, 'style', 'scoped', !holdsWords);
    if (holdsWords) {
      out.isOpen = this.isOpen(element);
      const lines = this.lines(element);
      out.words.push(...this.textOf(element, 'style', out.isOpen ? 'scoped' : 'alone', true), ...lines);
      if (!scoped) out.content.push(...this.textOf(element, 'style', 'scoped'));
      out.content.push(...lines);
    }
    const line = this.style(element, 'style', lineOf(true), { spot: 'inside', name: `${this.name(element)}Line`, open: 'none', of: null });
    if (line) out.line.push(line);
  }

  /** Whether words in an element take over something another component says. */
  private isOpen(element: LookElement): boolean {
    return [...TEXT.keys()].some((name) => this.look.inherits.isOpen(element, name));
  }

  /** The style of the text in an element, for the words in it or for those it hands it to. */
  private textOf(element: LookElement, prop: string, told: Told, isOfWords = false, spot: Spot = 'inside'): Written[] {
    const style = this.style(element, prop, told === 'scoped' ? (known) => this.said(known, prop === 'style') : TEXT, { spot, defaults: told === 'scoped' ? NOTHING : TEXT_DEFAULTS, name: `${this.name(element)}Text`, open: 'text', of: told === 'scoped' && !isOfWords ? null : 'words' });
    const leading = told === 'scoped' && prop === 'style' ? this.value(element, 'leading', this.share(element), 'inside') : [];
    return [...(style ? [style] : []), ...leading, ...(told === 'scoped' && prop === 'style' ? this.sized(element, 'inside') : [])];
  }

  /** The text properties as far as this component says them. `canLead`: a line height that is a share of an unknown size is told as that share. */
  private said(element: LookElement, canLead: boolean): Properties {
    const { inherits } = this.look;
    return new Map([...TEXT].map(([name, property]): [string, NativeProperty] => {
      const isReached = inherits.isReached(element, name);
      return [
        name,
        (r) => {
          if (name === 'fontSize' && inherits.shareOfSize(element, r.world) !== null && (canLead || inherits.shareOfSize(element, r.world) === 1)) return undefined;
          if (inherits.origin(element, name, r.world) !== 'set' || (name === 'lineHeight' && canLead && this.isShareOfUnknown(element, r))) return undefined;
          const value = property(r);
          return !isReached && JSON.stringify(value) === TEXT_DEFAULTS[name] ? undefined : value;
        },
      ];
    }));
  }

  private isShareOfUnknown(element: LookElement, r: Reading): boolean {
    const line = lineHeight(r);
    return !!line && 'factor' in line && (this.look.inherits.origin(element, 'fontSize', r.world) === 'open' || this.look.inherits.shareOfSize(element, r.world) !== null);
  }

  /** The size of a text as a share of the text around it, where the size of that is said elsewhere. */
  private sized(element: LookElement, spot?: Spot): Written[] {
    return this.value(element, 'size', (r) => {
      const share = this.look.inherits.shareOfSize(element, r.world);
      return share === null || share === 1 ? undefined : round(share, 4);
    }, spot);
  }

  /** The height of a line as a share of its text, where the size of that is said elsewhere. */
  private share(element: LookElement): NativeProperty {
    return (r) => {
      if (this.look.inherits.origin(element, 'lineHeight', r.world) !== 'set' || !this.isShareOfUnknown(element, r)) return undefined;
      const line = lineHeight(r);
      return line && 'factor' in line ? round(line.factor, 3) : undefined;
    };
  }

  private text(element: LookElement, plan: ElementPlan, put: (...list: (Written | null)[]) => void): void {
    const around = element.parent?.source ? this.ctx.elements.get(element.parent.start) : undefined;
    if (this.look.inherits.tellsSize(element) && plan.host?.name === 'Text' && plan.host.from === 'react-native') {
      plan.host = { ...plan.host, name: 'ScopedText', from: 'helper:text-scope' };
      put({ kind: 'flag', prop: 'tells' });
    }
    if (!around?.isText || !element.parent) {
      if (!this.isOpen(element)) return put(this.style(element, 'style', new Map([...TEXT_BOX, ...TEXT]), { defaults: { ...DEFAULTS, ...TEXT_DEFAULTS } }), ...this.lines(element));
      if (plan.host) plan.host = { ...plan.host, name: 'ScopedText', from: 'helper:text-scope' };
      return put(this.style(element, 'style', (known) => new Map([...TEXT_BOX, ...this.said(known, true)])), ...this.value(element, 'leading', this.share(element)), ...this.sized(element), ...this.lines(element));
    }
    // a Text takes over from the Text around it, so only what differs is said
    const { parent } = element;
    const [texts, boxes] = [new Map([...TEXT].map(([name, read]) => [name, name === 'color' ? this.faded(read, true) : read])), new Map([...INLINE].map(([name, read]) => [name, this.faded(read, false)]))];
    const own = this.styles(element, texts, 'style', NOTHING);
    const theirs = this.styles(parent, texts, 'inside', NOTHING);
    const differs: Styles = new Map();
    for (const [name, tree] of own) {
      const other = theirs.get(name) ?? { value: undefined };
      if (sameTree(tree, other, same) || (name === 'lineHeight' && !this.look.cascade.mentions(element, 'line-height')) || name === 'textAlign') continue;
      differs.set(name, tree);
    }
    const size = (plan.host?.name === 'Text' && plan.host.from === 'react-native') || plan.host?.from === 'helper:text-scope' ? this.sized(element) : [];
    if (size.length && plan.host) {
      differs.delete('fontSize');
      plan.host = { ...plan.host, name: 'ScopedText', from: 'helper:text-scope' };
      put(...size);
    }
    const box = this.styles(element, boxes, 'style', DEFAULTS);
    this.moves.changes(element, plan, new Map([...box, ...differs]), this.name(element), 'box');
    const { parts, then } = this.layered(element, new Map([...box, ...differs]), new Map([...boxes, ...texts]), 'style', '', (name) => this.look.certain(element, name, texts.has(name) ? texts : boxes, '', NOTHING), this.openOf(element, false));
    put(this.written('style', this.name(element), 'style', parts, then));
  }

  /** Words in a sentence cannot be seen through on a phone, but their colour can: `opacity` of theirs, and of the words around them, is in it. */
  private faded(colour: NativeProperty, isText: boolean): NativeProperty {
    return (r) => {
      const value = colour(r);
      let alpha = 1;
      for (let at: typeof r | null = r; at; at = at.around()) {
        const { parent } = at.at.element;
        // the outermost is a view of its own, which can be seen through
        if (!parent?.source || !this.ctx.elements.get(parent.start)?.isText) break;
        const own = at.winner('opacity') ? at.number('opacity') : 1;
        if (typeof own !== 'number' && own !== undefined) {
          r.lose('opacity', 'words in a sentence cannot be seen through on a phone, and how far is only known when it runs: give them a colour that can');
          return value;
        }
        alpha *= own ?? 1;
      }
      if (alpha === 1 || value === undefined || value === 'transparent') return value;
      const known = typeof value === 'string' && !(isText && this.look.inherits.isOpen(r.at.element, 'color')) ? r.colourOf(parseValue(value)) : null;
      if (known) return printColour({ ...known, a: known.a * Math.min(1, Math.max(0, alpha)) });
      r.lose('opacity', 'words in a sentence cannot be seen through on a phone, and their colour is only known when it runs: give them a colour that can');
      return value;
    };
  }

  /** What stands beside words that may be in a sentence: a Text inside another Text has no margin on a phone. */
  private margins(element: LookElement): Decision['beside'] {
    const side = (name: 'left' | 'right'): Written[] => {
      if (!this.look.cascade.mentions(element, `margin-${name}`)) return [];
      const width: NativeProperty = (r) => {
        const points = r.points(`margin-${name}`) ?? 0;
        return points > 0 ? round(points) : undefined;
      };
      const style = this.style(element, 'style', new Map([['width', width]]), { spot: 'inside', name: `${this.name(element)}Gap`, open: 'none', of: null });
      return style ? [style] : [];
    };
    return { before: side('left'), after: side('right') };
  }

  /** `truncate`, `line-clamp-2` and `whitespace-nowrap`. */
  private lines(element: LookElement): Written[] {
    const lines = this.value(element, 'numberOfLines', (r) => linesOf(r)?.lines);
    if (!lines.length) return [];
    return [...lines, ...this.value(element, 'ellipsizeMode', (r) => (linesOf(r)?.clip ? 'clip' : undefined))];
  }

  /** What a ScrollView is told besides the frame it shows its content in. */
  private scrolled(element: LookElement, plan: ElementPlan, way: 'x' | 'y', isInside: boolean): Written[] {
    const across = way === 'x';
    const snaps = this.snap(element, way);
    const pads = across && !isInside && snaps.some(({ prop }) => prop === SNAP.align) ? this.ownPads(element) : new Map<string, Written>();
    const flat: Properties = new Map([...(across ? SCROLLED_ACROSS : SCROLLED)].filter(([n]) => (!isInside || isAroundGrid(n)) && !pads.has(n)));
    const style = this.style(element, 'contentContainerStyle', flat, { spot: 'inside', name: `${this.name(element)}Content`, extra: this.asLine(element, plan), ...(across ? { defaults: { ...DEFAULTS, flexDirection: '"row"' } } : {}) });
    return [...(style ? [style] : []), ...(across ? [{ kind: 'flag', prop: 'horizontal' } as const] : []), ...this.keepsTaps(), ...this.scrollBars(element, way), ...snaps, ...pads.values()];
  }

  /**
   * `padding-inline: calc(50% - 64px)` of a box whose stops are measured: the share is one of the box around it, which is
   * as wide as the box itself, and that is measured anyway.
   */
  private ownPads(element: LookElement): Map<string, Written> {
    const pads = new Map<string, Written>();
    const read = (world: World): Reading => this.look.read(element, world);
    if (!leavesOf(vary((w) => (isWideByItself(read(w)) || (layoutAround(read(w)) === 'unknown' && !/^(?:absolute|fixed)$/.test(read(w).word('position')))) && ['left', 'right'].every((side) => read(w).points(`margin-${side}`) === 0), Object.is)).every(Boolean)) return pads;
    for (const [side, prop, name] of [['left', 'paddingLeft', SNAP.start], ['right', 'paddingRight', SNAP.end]] as const) {
      const all = leavesOf(vary((w) => read(w).quantity(`padding-${side}`), (a, b) => JSON.stringify(a) === JSON.stringify(b)));
      const [only] = all;
      if (all.length !== 1 || only?.kind !== 'sum' || !Object.entries(only.of).every(([unit, value]) => unit === '%' || unit === 'px' || value === 0) || !only.of['%'] || !only.of.px) continue;
      pads.set(prop, { kind: 'value', prop: name, name: '', tree: { value: [round(only.of['%'] / 100), round(only.of.px)] }, spot: 'inside' });
    }
    return pads;
  }

  /** With the keyboard open, a ScrollView takes the first press on a button in it for itself, to put the keyboard away. */
  private keepsTaps(): Written[] {
    return hasFields(this.ctx.conversion) ? [{ kind: 'value', prop: 'keyboardShouldPersistTaps', name: '', tree: { value: 'handled' }, spot: 'inside' }] : [];
  }

  private scrollBars(element: LookElement, way: 'x' | 'y'): Written[] {
    if (!hidesBars(this.look, element)) return [];
    return [{ kind: 'value', prop: way === 'x' ? 'showsHorizontalScrollIndicator' : 'showsVerticalScrollIndicator', name: '', tree: { value: false }, spot: 'inside' }];
  }

  /** `scroll-snap-type`: where a ScrollView stops by itself. */
  private snap(element: LookElement, way: 'x' | 'y'): Written[] {
    const snaps = this.look.cascade.mentions(element, 'scroll-snap-type') ? snapping(this.look, element, way) : null;
    if (!snaps) return [];
    if ('lost' in snaps) {
      this.ctx.report('native-snap', 'warning', `${this.look.cascade.applied(element, 'scroll-snap-type')[0]?.written ?? 'scroll-snap-type'}: ${snaps.lost}.`, element.source?.node.openingElement);
      return [];
    }
    const props = snaps.props.map(([prop, value]): Written => (value === true ? { kind: 'flag', prop } : { kind: 'value', prop, name: '', tree: { value }, spot: 'inside' }));
    if (!snaps.measured) return props;
    const child = this.look.read(snaps.measured, World.open.settledBy(atRest));
    const [start, end] = way === 'x' ? ['left', 'right'] : ['top', 'bottom'];
    const align = child.word('scroll-snap-align');
    const inset = (side: string): NativeProperty => (r) => round((r.points(`scroll-padding-${side}`) ?? 0) + (child.points(`scroll-margin-${side}`) ?? 0)) || undefined;
    return [...this.value(element, SNAP.align, (r) => (SNAPS[way].test(word(r.value('scroll-snap-type')[0]) ?? '') ? align : undefined)), ...this.value(element, SNAP.before, inset(start)), ...this.value(element, SNAP.after, inset(end)), ...props];
  }

  /** A field of text: its box, and the style of what is written in it. */
  private field(element: LookElement, plan: ElementPlan, put: (...list: (Written | null)[]) => void): void {
    // iOS moves the words of a field of one line off its middle when the line has a height
    const text = (from: Properties): Properties => (element.tag === 'textarea' ? from : new Map([...from].filter(([name]) => name !== 'lineHeight')));
    const isOpen = this.isOpen(element);
    if (isOpen && plan.host?.name === 'TextInput') plan.host = { ...plan.host, name: 'ScopedInput', from: 'helper:text-scope' };
    // a TextField takes over what is around it in any case
    const scoped = isOpen || plan.host?.name === 'TextField' || !!plan.host?.part;
    const defaults = scoped ? DEFAULTS : { ...DEFAULTS, ...TEXT_DEFAULTS };
    put(
      this.style(element, 'style', (known) => new Map([...FIELD, ...text(scoped ? this.said(known, false) : TEXT)]), { defaults: Object.fromEntries(Object.entries(defaults).filter(([name]) => !FIELD_KEEPS.has(name))) }),
      ...this.value(element, 'placeholderTextColor', placeholder, 'inside', 'placeholder'),
      ...(element.tag === 'textarea' && plan.host?.name === 'TextField' && !growsTo(plan) ? this.value(element, 'grows', (r) => (r.word('field-sizing') === 'content' ? 'content' : undefined)) : []),
    );
  }

  /** An icon of a library: its size, its colour, and where it stands. */
  private icon(element: LookElement, out: Decision): void {
    const { source } = element;
    if (!source) return;
    const side = (name: 'width' | 'height'): StyleTree => vary((world) => (this.look.cascade.mentions(element, name) ? BOX.get(name)?.(this.look.read(element, world)) : undefined), same, World.open.settledBy(this.settle(element, 'inside')));
    const [width, height] = [side('width'), side('height')];
    const given = (tree: StyleTree): boolean => !('value' in tree) || (tree.value !== undefined && tree.value !== 'auto');
    // an icon is a square, so that a side that is `auto` is as long as the other one
    const isAuto = (tree: StyleTree): boolean => 'value' in tree && tree.value === 'auto';
    const both = given(width) && (sameTree(width, height, same) || isAuto(height)) ? width : given(height) && isAuto(width) ? height : null;
    if (both) out.own.push({ kind: 'value', prop: 'size', name: `${this.name(element)}Size`, tree: both, spot: 'inside' });
    else for (const [prop, tree] of [['width', width], ['height', height]] as const) if (given(tree)) out.own.push({ kind: 'value', prop, name: `${this.name(element)}${pascal(prop)}`, tree, spot: 'inside' });
    const isSized = (name: string): boolean => {
      const written = attributeOf(source.node, name);
      const value = written && valueOfAttribute(written);
      return t.isNumericLiteral(value) || (t.isStringLiteral(value) && !/em$/.test(value.value));
    };
    const isOfTheWeb = followsText(this.view, source);
    if (isOfTheWeb && !given(width) && !given(height) && !['size', 'width', 'height'].some(isSized)) {
      const [em] = this.value(element, 'em', (r) => r.ofText(1, 'font-size'));
      if (em?.kind === 'value' && !('value' in em.tree && em.tree.value === 16)) out.own.push(em);
    }
    if (attributeOf(source.node, 'color')) out.isOpen = false;
    else if (this.look.inherits.isOpen(element, 'color')) {
      out.isOpen = true;
      out.own.push(...this.value(element, 'color', this.said(element, false).get('color') ?? nothing));
    } else {
      const [colour] = this.value(element, 'color', (r) => r.colour('color'));
      if (colour?.kind === 'value' && !('value' in colour.tree && colour.tree.value === '#000000')) out.own.push(colour);
    }
    // Lucide is drawn in lines: without a fill of its own it has none, and `undefined` would fill it with black
    for (const [name, property] of SHAPE) if (/^(?:fill|strokeWidth)$/.test(name)) out.own.push(...this.painted(element, source, name, property, name === 'fill' && !isOfTheWeb ? 'none' : undefined));
    this.drawn(element, out.own);
    const style = this.style(element, 'style', ICON);
    if (style) out.own.push(style);
  }

  /** What an SVG, or an icon, is drawn with, when that changes by a transition. */
  private drawn(element: LookElement, values: readonly Written[]): void {
    const plan = this.ctx.elements.get(element.start);
    const said: Styles = new Map(values.flatMap((w) => (w.kind === 'value' && (w.prop === 'color' || SHAPE.has(w.prop)) ? [[w.prop, w.tree] as const] : [])));
    if (plan && said.size) this.moves.changes(element, plan, said, this.name(element), 'box');
  }

  /**
   * `fill`, `stroke` and the like: attributes on the web, which any class goes over. While no class says anything
   * (`liked ? 'fill-red-500' : ''`) the attribute that is written stands, or else what the drawing has by itself.
   */
  private painted(element: LookElement, source: SourceElement, name: string, property: NativeProperty, itself?: NativeValue): Written[] {
    const said = this.value(element, name, property);
    const written = attributeOf(source.node, name);
    // `stroke="var(--line)"` is looked up as a style is
    const [variable] = written && PAINT.test(name) ? textsIn(valueOfAttribute(written), element) : [];
    const mixed = written && !variable && PAINT.test(name) ? this.mixedPaint(valueOfAttribute(written), source) : null;
    if (!said.length && !variable && !mixed) return said;
    const otherwise = written ? codeValue(valueOfAttribute(written)) : itself;
    if (otherwise === undefined) return said;
    const only = variable && written ? this.wearing(element, 'color', valueOfAttribute(written)) : null;
    // the whole of it can come to what the drawing does anyway
    return this.value(element, name, (r) => property(r) ?? (only ? this.look.read(only, r.world).colour('color') : mixed ? this.mixedIn(element, r.world, name, mixed) : otherwise)).filter((w) => written || w.kind !== 'value' || !('value' in w.tree) || w.tree.value !== itself);
  }

  /** `outline ?? 'color-mix(in srgb, currentColor 32%, #000)'`, also under a name of its own: a paint that is mixed with the colour of the text around. */
  private mixedPaint(value: t.Expression, { scope }: SourceElement): t.Expression | null {
    const at = bare(value);
    const paint = t.isIdentifier(at) ? this.view.valueOf(at.name, scope) : at;
    let mixes = false;
    if (paint) t.traverseFast(paint, (n) => void (mixes ||= /\(.*\bcurrentcolor\b/i.test(t.isStringLiteral(n) ? n.value : t.isTemplateLiteral(n) ? n.quasis.map((q) => q.value.cooked ?? '').join('0') : '')));
    return mixes && t.isExpression(paint) ? paint : null;
  }

  /** The same with the colour of the text put in, wherever a text of it says so. */
  private mixedIn(element: LookElement, world: World, name: string, paint: t.Expression): NativeValue {
    const read = (value: t.Expression): t.Expression => {
      const node = bare(value);
      if (t.isLogicalExpression(node)) return t.logicalExpression(node.operator, node.operator === '&&' ? node.left : read(node.left), read(node.right));
      if (t.isConditionalExpression(node)) return t.conditionalExpression(node.test, read(node.consequent), read(node.alternate));
      if (!t.isStringLiteral(node) && !t.isTemplateLiteral(node)) return node;
      const made = this.look.read(this.wearing(element, name, node), world).colour(name);
      return made === undefined ? node : isCode(made) ? made.code : (t.valueToNode(made) as t.Expression);
    };
    return codeValue(read(paint));
  }

  /** An `<svg>` written in the source, and the shapes in it. */
  private drawing(element: LookElement, host: string, out: Decision): (Written | null)[] {
    const { source } = element;
    if (!source) return [];
    if (host === 'Stop') return this.stop(element, source);
    const words = /^(?:Text|TSpan|TextPath)$/.test(host) ? this.drawnWords(element, source, host) : [];
    const shape = [...SHAPE].flatMap(([name, property]) => (name === 'opacity' && host === 'Svg' ? [] : this.painted(element, source, name, property)));
    const plan = this.ctx.elements.get(element.start);
    if (host !== 'Svg') {
      const said: Styles = new Map(shape.flatMap((w) => (w.kind === 'value' ? [[w.prop, w.tree] as const] : [])));
      if (plan) {
        this.moves.changes(element, plan, said, this.name(element), 'box');
        this.moves.attributes(element, plan, [...SHAPE.keys()].filter((property) => !said.has(property)));
        this.shapes.decide(element, plan);
      }
      // what only runs knows (`style={{ pathLength: progress }}`) stays a style, which a shape reads over its attributes
      const { styles } = this.openOf(element, false);
      const [only] = styles;
      const isBrought = styles.length === 1 && only?.open.when === true && element.spreads.some((s) => isStyleOf(s, only.open.code));
      return [...shape, ...words, isBrought ? null : this.written('style', this.name(element), 'style', [], styles.map(({ open }) => open))];
    }
    const uses = saysCurrentColor(source.node) || shape.some((w) => w.kind === 'value' && 'value' in w.tree && w.tree.value === 'currentColor');
    const written = attributeOf(source.node, 'color');
    const isAsked = uses && !written;
    const isFree = isAsked && this.look.inherits.isOpen(element, 'color');
    const own = isFree ? (this.said(element, false).get('color') ?? nothing) : (r: Reading) => r.colour('color');
    const colour = isAsked ? this.value(element, 'color', own).filter((w) => w.kind !== 'value' || !('value' in w.tree) || w.tree.value !== '#000000') : [];
    // `color={tone}` with a tone of 'currentColor': the colour around, which only the drawing's place knows
    const given = colour.flatMap((w) => (w.kind === 'value' ? leavesOf(w.tree).flatMap((one) => (isCode(one) ? [one.code] : [])) : []));
    out.isOpen = isFree || (written && uses ? [valueOfAttribute(written)] : given).some((value) => this.mayBeAround(value));
    this.drawn(element, [...colour, ...shape]);
    if (plan) plan.isSizedByStyle = !this.isSizedAlone(element, source);
    return [...colour, ...shape, this.style(element, 'style', SVG, plan?.isSizedByStyle ? { defaults: SIZED } : {})];
  }

  /** Whether the SVG of react-native-svg has the size a drawing has on the page: both sides by its attributes, or both by its style. */
  private isSizedAlone(element: LookElement, { node }: SourceElement): boolean {
    if (element.open.length || element.unknown.length || element.spreads.length) return false;
    const written = (['width', 'height'] as const).filter((side) => attributeOf(node, side));
    const styled = (['width', 'height'] as const).filter((side) => this.look.cascade.mentions(element, side));
    if (!styled.length) return written.length === 2 || (!written.length && this.look.some(element, isOut));
    return !written.length && !this.look.some(element, (r) => !r.size('width') || !r.size('height'));
  }

  /**
   * The type words of a drawing are in. A drawing takes over none from the page, and its own size is another than a
   * browser's; what an attribute says, here or around it in the drawing, react-native-svg hands down itself.
   */
  private drawnWords(element: LookElement, source: SourceElement, host: string): Written[] {
    return [...DRAWN_WORDS].flatMap(([name, property]) => {
      const css = kebabCase(name);
      for (let at: LookElement | null = element; at?.source && at.tag !== 'svg'; at = at.parent) {
        if (this.look.some(at, (r) => r.winner(css) !== null)) break;
        if (attributeOf(at.source.node, name) || at.spreads.length || (host !== 'Text' && at.tag === 'text')) return [];
      }
      return this.value(element, name, property).filter((w) => w.kind !== 'value' || !('value' in w.tree) || w.tree.value !== DRAWN_WORDS_DEFAULTS[name] || host !== 'Text' || !!attributeOf(source.node, name));
    });
  }

  /** A colour of a gradient, which is given by attributes and follows no text on a phone. */
  private stop(element: LookElement, source: SourceElement): Written[] {
    const written = attributeOf(source.node, 'stopColor');
    const follows = !!written && t.isStringLiteral(valueOfAttribute(written)) && /^currentcolor$/i.test((valueOfAttribute(written) as t.StringLiteral).value);
    const asks = follows || this.look.some(element, (r) => onlyWord(r.value('stop-color')) === 'currentcolor');
    if (asks && this.look.inherits.isOpen(element, 'color')) this.ctx.report('native-svg', 'warning', 'A colour of a gradient that is the colour of the text around the drawing is not drawn: react-native-svg follows that only in fill and stroke. Give the colour itself.', source.node.openingElement);
    return [...STOP].flatMap(([name, property]) => this.value(element, name, name === 'stopColor' && follows ? (r) => property(r) ?? r.colour('color') : property));
  }

  /** Whether a colour may be the word for the one around when it runs: a string of which its type names no other values. */
  private mayBeAround(value: t.Expression): boolean {
    if (t.isConditionalExpression(value)) return this.mayBeAround(value.consequent) || this.mayBeAround(value.alternate);
    if (t.isTemplateLiteral(value) && value.quasis.some((part) => part.value.raw)) return false;
    const { oracle, file } = this.ctx;
    const said = t.isStringLiteral(value) ? new Set([value.value]) : oracle.literalValues(file, value.loc, true);
    if (said) return [...said].some((one) => /^(?:currentcolor|inherit)$/i.test(String(one)));
    const type = oracle.typeOfExpression(file, value.loc);
    return !type || (t.isTSUnionType(type) ? type.types : [type]).some((one) => t.isTSStringKeyword(one));
  }

  /** A component of the project keeps its classes, which are part of what it is given; its `style` is put in native terms. */
  private component(element: LookElement, out: Decision): void {
    if (!element.source || !element.inline.length) return;
    const { inline, losses, assumed } = handedOn(element.inline, this.look.componentOf(this.view, element.source) !== null);
    const only: LookElement = { ...element, classes: new Map(), open: [], inline };
    const said = this.look.styles(only, HANDED, { settle: this.settle(only, 'style'), defaults: NOTHING });
    for (const name of assumed) said.delete(name);
    this.look.lossesOf(element).push(...losses, ...notHandedOn(this.look, only));
    const { parts, then } = this.layered(only, said, HANDED, 'style', '', () => undefined, this.openOf(only, false));
    const entries = handedVars(this.look, element, element.inline);
    if (entries.size) {
      const isLast = element.inline.findLastIndex((item) => item.kind === 'set' && entries.has(item.name)) > element.inline.findLastIndex((item) => item.kind === 'open');
      then.splice(isLast ? then.length : 0, 0, { kind: 'vars', entries });
    }
    out.own.push({ kind: 'style', prop: 'style', name: `${this.name(element)}Style`, spot: 'style', parts, then });
  }
}

const nothing: NativeProperty = () => undefined;

/** The sides a browser gives space by the tag alone, only where the page says something of them itself. */
const AWAY: Properties = new Map(
  [...BOX].filter(([name]) => /^(?:margin|padding)(?:Top|Right|Bottom|Left)$/.test(name)).map(([name, read]): [string, NativeProperty] => [name, (r) => (r.winner(kebabCase(name)) ? read(r) : undefined)]),
);

/** `props.style` where `{...props}` is written: the spread brings it along. */
const isStyleOf = (spread: t.Expression, code: t.Expression): boolean => (t.isMemberExpression(code) || t.isOptionalMemberExpression(code)) && t.isIdentifier(code.property, { name: 'style' }) && t.isNodesEquivalent(spread, code.object);

/** Whether the styles of an element are its own here: a tag, or one whose tag is a value (`<Tag className="…">`), but no component. */
/** Whether `currentColor` is written on a drawing or in it. */
function saysCurrentColor(node: t.JSXElement): boolean {
  let says = false;
  t.traverseFast(node, (n) => void (says ||= /currentcolor/i.test(t.isStringLiteral(n) || t.isJSXText(n) ? n.value : t.isTemplateElement(n) ? n.value.raw : '')));
  return says;
}

const isStyled = (element: LookElement): boolean => element.tag !== null || isAnyTag(element);

/** A row's tracks as how much of it shows, when every one is `0fr` or `1fr`. */
function shareOf(tree: StyleTree): StyleTree | null {
  if ('question' in tree) {
    const [yes, no] = [shareOf(tree.yes), shareOf(tree.no)];
    return yes && no && { question: tree.question, yes, no };
  }
  const track = Array.isArray(tree.value) && tree.value.length === 1 ? (tree.value[0] as unknown) : null;
  return track === '0fr' ? { value: 0 } : track === '1fr' ? { value: 1 } : null;
}

const placeholder: NativeProperty = (r) => {
  const [value, opacity] = [r.value('color'), r.number('opacity')];
  const made = r.colourOf(value);
  return made && typeof opacity === 'number' ? printColour({ ...made, a: made.a * opacity }) : r.colour('color');
};

const isZoomed = (r: Reading): boolean => r.value('zoom').length > 0 && !/^(?:normal|reset)$/.test(onlyWord(r.value('zoom')) ?? '');

/** Whether a box can stand around an element: not around a shape of an SVG, or around words in a line. */
const mayBeSpared = (plan: ElementPlan): boolean => (plan.host?.from !== 'react-native-svg' || plan.host.name === 'Svg') && !plan.inSentence;
