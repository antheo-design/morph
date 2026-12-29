import * as t from '@babel/types';
import type { Cascade, Winner } from '../cascade/cascade.js';
import { colour, printColour, type Colour } from '../css/colour.js';
import type { Rule } from '../css/sheet.js';
import { only, quantity, scaled, strangeUnit, sum, type Measures, type Quantity } from '../css/quantity.js';
import { longhandValue } from '../css/shorthand.js';
import { byComma, onlyWord, round, WORDED, type Part } from '../css/value.js';
import type { LookElement } from '../read/tree.js';
import type { NativeConversion } from '../../plan.js';
import type { World } from '../world.js';
import { running, said } from './running.js';
import { split, type Split } from './linear.js';
import { AROUND, AROUND_HERE, arithmetic, codeValue, hasCode, isCode, mayHaveUnit, plainCode, sizeOf, SPAN, TEXT_SIZE, windowCode, withUnit, type NativeValue, type Size, hasAround } from './values.js';

/** Something of a style that a phone does not do. */
export interface Loss {
  /** the CSS property */
  property: string;
  /** the class it comes from, or the property */
  written: string;
  why: string;
  severity: 'info' | 'warning';
  line: number;
}

/**
 * Who says a text property of an element when the app runs: `known` when this component or the page does, `outside` when
 * all of it comes from around the component, `between` when a component that this one shows has a say in it.
 */
export type Lender = 'known' | 'outside' | 'between';

export interface Lookup {
  cascade: Cascade;
  element: LookElement;
  world: World;
  /** `before`, `after`, `placeholder`: a part of the element; empty for itself */
  part: string;
  /** how the parent of the element lays out its children, when it is asked in a world */
  parent: (world: World) => ParentLayout;
  losses: Loss[];
  /** whether what it stands in is as high as something says, and not as what is in it */
  isHeld: () => boolean;
  /** it stands between a box out of the flow and the box that one is placed in */
  isBetween: () => boolean;
  /** it is painted over plain elements that come after it, or after one that is */
  isRaised: () => boolean;
  /** what is painted over others in it stays in it */
  isApart: () => boolean;
  /** the distance it puts between its children, and the one that what it stands in puts around it */
  gives: () => Spacing | null;
  given: () => Spacing | null;
  /** who says the colour of its text when it runs */
  lender: () => Lender;
  /** the element right before it, when that is always the same one */
  before: () => LookElement | null;
  /** whether nothing is ever before it, and nothing after it, in what it stands in */
  ends: () => { first: boolean; last: boolean };
  /** whether something in an element takes touches although it takes none itself */
  takesAgain: (element: LookElement) => boolean;
  /** how wide the box around the element is once it is laid out, as code; null when nothing there can say */
  room: () => t.Expression | null;
  /** how large the container around the element is once it is laid out, as code */
  span: (side: 'width' | 'height') => t.Expression;
  /** whether what is in the element is words that are parts of a row at other times, and so boxes here also when they stand in a line */
  isLine: () => boolean;
  /** whether a box around the element makes up for sizes that are a share with points added (see spare.ts) */
  spares: () => boolean;
  /** what was read while working a property out: something its own classes say, and something its `style` says */
  touched: boolean;
  inline: boolean;
}

/** Margins a parent gives all its children but one (`space-y-4`), which on a phone are its `gap`. */
export interface Spacing {
  gap: 'row-gap' | 'column-gap';
  points: number;
  rules: ReadonlySet<Rule>;
}

/**
 * How what an element stands in lays it out. `grid`: in cells beside each other; `stack`: in a grid of one column, and
 * `rows` in one that may be higher than what is in it. `unknown`: whoever uses the component decides.
 */
export type ParentLayout = 'row' | 'column' | 'grid' | 'stack' | 'rows' | 'block' | 'text' | 'unknown';

/** Tags that show something of their own without children. */
const HOLDS_ITSELF = /^(?:img|picture|svg|canvas|video|audio|iframe|embed|object|input|textarea|select|button|progress|meter|hr|br)$/;

/** Reads the computed style of one element in one world, in the terms React Native uses. */
export class Reading {
  constructor(
    readonly at: Lookup,
    /** what an em is where the size of the text itself is read: the size around it */
    private readonly em?: Quantity | null,
  ) {}

  get world(): World {
    return this.at.world;
  }

  with(element: LookElement): Reading {
    return new Reading({ ...this.at, element, part: '', isHeld: () => true, isBetween: () => false, spares: () => false, isRaised: () => false, isApart: () => false, gives: () => null, given: () => null, before: () => null, ends: () => ({ first: false, last: false }) });
  }

  /** Whether it is a box of its own with nothing in it, so that its background is all that is seen of it. */
  isEmpty(): boolean {
    const { element, part } = this.at;
    const { source, tag, file } = element;
    // a `::before` holds what its `content` says
    if (part) {
      const [only, ...more] = this.value('content');
      return only?.type === 'string' && !only.text && !more.length;
    }
    if (!source || !tag || !file || HOLDS_ITSELF.test(tag) || element.spreads.length) return false;
    return !file.childrenOf(element).length && !source.node.children.some((c) => !t.isJSXText(c) || c.value.trim()) && !source.node.openingElement.attributes.some((a) => t.isJSXAttribute(a) && (a.name.name === 'children' || a.name.name === 'dangerouslySetInnerHTML'));
  }

  /** The box around it in its component. */
  around(): Reading | null {
    const { parent } = this.at.element;
    return parent?.source ? this.with(parent) : null;
  }

  value(property: string): readonly Part[] {
    const { cascade, element, world, part } = this.at;
    this.touch(cascade.winner(element, property, world, part));
    const own = this.stands(cascade.value(element, property, world, part));
    const [, limit, side] = /^(?:(min|max)-)?(width|height)$/.exec(property) ?? [];
    if (!side) return own;
    // `width: min(${width}px, 100%)` is 100% with a widest size, and a phone takes the two apart
    if (!limit) return (shareAndLimit(own, 'min') ?? shareAndLimit(own, 'max'))?.share ?? own;
    return (cascade.winner(element, property, world, part) ? null : shareAndLimit(this.stands(cascade.value(element, side, world, part)), limit === 'max' ? 'min' : 'max')?.limit) ?? own;
  }

  /** A value with what holds where nobody sets a variable from around, written beside each: `vars['--tone'] ?? '#18181b'`. */
  private stands(value: readonly Part[]): readonly Part[] {
    if (!hasAround(value)) return value;
    return value.map((part): Part => {
      if (part.type === 'call') return { ...part, args: [...this.stands(part.args)] };
      if (part.type !== 'code' || !part.around?.otherwise) return part;
      const { otherwise } = part.around;
      return { ...part, code: t.logicalExpression('??', part.code, said(this, this.stands(otherwise))), around: { ...part.around, otherwise: null, sample: otherwise } };
    });
  }

  /** A value as the text or the number that says it, for whoever reads it when the app runs. */
  text(value: readonly Part[]): t.Expression {
    return said(this, this.stands(value), true);
  }

  winner(property: string): Winner | null {
    const { cascade, element, world, part } = this.at;
    const won = cascade.winner(element, property, world, part);
    this.touch(won);
    return won && { ...won, value: this.stands(won.value) };
  }

  /** Whether something else than these rules sets a property. */
  isSetWithout(property: string, rules: ReadonlySet<Rule>): boolean {
    const { cascade, element, world, part } = this.at;
    return cascade.applied(element, property, part).some((one) => !(one.rule && rules.has(one.rule)) && world.holds(one.when));
  }

  private touch(won: Winner | null): void {
    if (won?.applied.origin === 'inline') this.at.inline = true;
    else if (won?.applied.origin === 'author' && won.applied.written !== won.applied.name) this.at.touched = true;
  }

  word(property: string): string {
    const value = this.value(property);
    if (WORDED.test(property) && hasAround(value)) this.lose(property, 'which word it is comes in a variable from around the component, and a phone has other words for it: say it by a prop instead');
    else if (WORDED.test(property) && hasCode(value)) this.lose(property, 'which word it is shows only when it runs, and a phone has other words for it: give the value a type that names the few it can be');
    return onlyWord(value) ?? '';
  }

  lose(property: string, why: string, severity: Loss['severity'] = 'warning'): undefined {
    const won = this.winner(property);
    const { losses } = this.at;
    const written = won?.applied.written ?? property;
    if (!losses.some((l) => l.property === property && l.written === written)) losses.push({ property, written, why, severity, line: won?.applied.line ?? 0 });
    return undefined;
  }

  /** The size of the text of an element, which `em` is measured in; null when it is something that may be no number. */
  private textSize(element: LookElement | null = this.at.element, own = this.at.part): TextSize | null {
    const { cascade, world } = this.at;
    if (!element) return PAGE_SIZE;
    // a part of an element is measured in the element's own size, not in that of what is around it
    const above = (): TextSize | null => (element.parent || own ? this.textSize(own ? element : element.parent, '') : PAGE_SIZE);
    const by = (share: number): TextSize | null => {
      const around = above();
      return around && { ...around, q: scaled(around.q, share) };
    };
    const won = cascade.winner(element, 'font-size', world, own);
    if (!won) return above();
    const value = hasAround(won.value) ? new Reading(this.at, above()?.q ?? null).stands(won.value) : won.value;
    const [first] = value;
    const key = onlyWord(value);
    if (key) {
      if (key === 'inherit' || key === 'unset') return above();
      if (key === 'smaller' || key === 'larger') return by(key === 'smaller' ? 1 / 1.2 : 1.2);
      return { ...PAGE_SIZE, q: sum('px', KEYWORD_SIZES[key] ?? 16) };
    }
    // em and % are shares of the size around
    if (first?.type === 'number' && first.unit === '%') return by(first.value / 100);
    const around = above();
    const measures: Measures = { em: around?.q ?? null, rem: this.rem() };
    if (hasCode(value)) {
      const written = first?.type === 'code' && !first.unit && !first.number && !first.around ? null : arithmetic(first, measures);
      if (!written || !around) return written && !this.usesEm(first) ? { q: sum('em', 1), code: written } : null;
      const [own, other] = [filled(written, around.code), windowCode(around.q)];
      const mayLack = first?.type === 'code' && first.number === 'or nothing' && other;
      return { q: sum('em', 1), code: this.spanned(mayLack ? t.logicalExpression('??', own, filled(other, around.code)) : own) };
    }
    const q = quantity(first, measures);
    return q && { q, code: around?.code ?? null };
  }

  private usesEm(part: Part | undefined): boolean {
    return part?.type === 'number' || part?.type === 'code' ? /^(?:em|ch|ex|lh)$/.test(part.unit ?? '') : part?.type === 'call' && part.args.some((a) => this.usesEm(a));
  }

  /** The size of the text, times a number: `lineHeight: size * 1.5` where the size is only known when the app runs. */
  ofText(times: number | t.Expression, property: string): NativeValue | undefined {
    const size = this.textSize();
    if (!size) return this.lose(property, 'the size of its text is only known when it runs, and may be something else than a number: give that a type of number');
    if (typeof times !== 'number') {
      const code = windowCode(size.q);
      return code ? codeValue(t.binaryExpression('*', this.spanned(filled(code, size.code)), times)) : undefined;
    }
    const made = sizeOf(scaled(size.q, times));
    // half points draw sharp on every phone; finer steps only make lines uneven
    return 'points' in made ? round(made.points, 2) : 'code' in made ? codeValue(this.spanned(filled(made.code, size.code))) : undefined;
  }

  /** The element that says a property which is taken over, read there: an em in it is measured in the text of that one. */
  setBy(property: string): Reading {
    const { cascade, element, world, part } = this.at;
    if (part && cascade.winner(element, property, world, part)) return this;
    const setter = cascade.setter(element, property, world);
    return setter && setter !== element ? this.with(setter) : this;
  }

  /** The size of the text of the page, which `rem` is measured in. */
  private rem(): number {
    const { cascade, element, world } = this.at;
    let root: LookElement = element;
    while (root.parent) root = root.parent;
    const won = root === element ? null : cascade.winner(root, 'font-size', world);
    const [first] = won?.value ?? [];
    if (first?.type === 'number' && first.unit === '%') return (first.value / 100) * 16;
    return first?.type === 'number' && first.unit === 'px' ? first.value : 16;
  }

  /** An expression with the size of the text of the element, and that of the container around it, where it asks for them. */
  sized(code: t.Expression): t.Expression {
    return this.spanned(filled(code, this.textSize()?.code ?? null));
  }

  private spanned(code: t.Expression): t.Expression {
    const asks = (name: string): boolean => {
      let isAsked = false;
      t.traverseFast(code, (node) => void (isAsked ||= t.isIdentifier(node, { name })));
      return isAsked;
    };
    const wide = asks(SPAN.cqw) ? put(code, SPAN.cqw, this.at.span('width')) : code;
    return asks(SPAN.cqh) ? put(wide, SPAN.cqh, this.at.span('height')) : wide;
  }

  measures(): Measures {
    return { em: this.em === undefined ? (this.textSize()?.q ?? null) : this.em, rem: this.rem() };
  }

  /** A length; null for a word such as `auto`, or when it is not one. */
  size(property: string): Size | null {
    return this.sizeOf(this.value(property)[0], property);
  }

  sizeOf(given: Part | undefined, property: string): Size | null {
    if (!given || given.type === 'word') return null;
    const part = this.onScreen(given, property);
    if (part.type === 'code' && part.unit === '%') return { code: withUnit(part.code, '%') };
    if (hasCode([part])) {
      // `width?: number | string`: a phone takes 12 and '50%', and not '12px'
      const isRead = part.type === 'code' ? part.text && !part.unit : mayHaveUnit(part) && (!usesShare(part) || (hasAround([part]) && !addsUp(part)));
      if (isRead) {
        const made = running(this, property, [part], /^(?:font-size|line-height|letter-spacing)$/.test(property) ? 'cssPoints' : 'cssLength');
        return isCode(made) ? { code: made.code } : null;
      }
      const code = arithmetic(part, this.measures());
      if (code) return { code: this.sized(code) };
      const parts = split(part, this.measures());
      if (parts) return parts.points === 0 && typeof parts.share !== 'number' ? { code: withUnit(parts.share, '%') } : { split: parts };
      this.lose(property, 'its value is put together when it runs, from parts a phone cannot add');
      return null;
    }
    const q = quantity(part, this.measures());
    if (!q && this.usesEm(part)) this.lose(property, 'it is measured in the size of the text, which is only known when it runs and may be something else than a number');
    const strange = q ? null : strangeUnit(part);
    if (strange) this.lose(property, `a phone has nothing that is measured in ${strange}`);
    const size = q && sizeOf(q);
    return size && 'code' in size ? { code: this.sized(size.code) } : size;
  }

  /** `width: calc(100% - 32px)` of an element that is `fixed`: the share is one of the screen, whose size is known. */
  private onScreen(part: Part, property: string): Part {
    const [, side] = /^(?:min-|max-)?(width|height)$/.exec(property) ?? [];
    if (!side || part.type !== 'call' || !usesShare(part) || this.word('position') !== 'fixed') return part;
    // a share alone is one of what lays it over the screen
    const q = hasCode([part]) ? null : quantity(part, this.measures());
    if (q && 'share' in (sizeOf(q) ?? {})) return part;
    const unit = side === 'width' ? 'vw' : 'vh';
    const settle = (one: Part): Part => (one.type === 'number' && one.unit === '%' ? { ...one, unit } : one.type === 'call' ? { ...one, args: one.args.map(settle) } : one);
    return settle(part);
  }

  /** A length that is a share and points together, for a property that can have the two apart. */
  split(property: string): Split | null {
    const size = this.size(property);
    if (!size) return null;
    if ('split' in size) return size.split;
    return 'mixed' in size ? split(this.value(property)[0], this.measures()) : null;
  }

  quantity(property: string): Quantity | null {
    const [part] = this.value(property);
    return part && !hasCode([part]) ? quantity(part, this.measures()) : null;
  }

  /** A length as React Native writes it. */
  length(property: string): NativeValue | undefined {
    const size = this.size(property);
    return size ? this.print(size, property) : undefined;
  }

  print(size: Size, property: string): NativeValue | undefined {
    if ('points' in size) return Number.isFinite(size.points) ? round(size.points) : size.points > 0 ? 9999 : -9999;
    if ('share' in size) return `${round(size.share)}%`;
    if ('code' in size) return codeValue(this.sized(size.code));
    // a share of a padding or a margin is one of the width around it, on every side
    const q = /^(?:padding|margin)-/.test(property) ? this.quantity(property) : null;
    const room = q && this.at.room();
    const code = q && room ? windowCode(q, room) : null;
    if (code) return codeValue(this.sized(code));
    const close = this.closeTo(property);
    if (close) {
      this.lose(property, `it is a share of what is around it between ${round(close.least)} and ${round(close.most)} points, and is ${close.taken} here`, 'info');
      return close.taken;
    }
    return this.lose(property, 'it adds points to a share of what is around it, which a phone lays out only one at a time');
  }

  /** `clamp(9px, 7%, 12px)`: wherever it stands it is about as long, and the window says which end it is nearer to; null for any other length. */
  private closeTo(property: string): { least: number; most: number; taken: number } | null {
    const mixed = this.quantity(property);
    const [none, all] = mixed ? [inPoints(mixed, 0), inPoints(mixed, 1e6)] : [null, null];
    if (!mixed || none === null || all === null || Math.abs(all - none) > CLOSE) return null;
    return { least: Math.min(none, all), most: Math.max(none, all), taken: round(inPoints(mixed, WINDOW_WIDTH) ?? all) };
  }

  /** A share with points added or taken away that no single value of a phone is close to; null for any other length. */
  apart(property: string): Split | null {
    const made = this.split(property);
    return made && made.share !== 0 && made.points !== 0 && !this.closeTo(property) ? made : null;
  }

  /** The points of a length, when it is known now. */
  points(property: string): number | null {
    const size = this.size(property);
    return size && 'points' in size ? size.points : null;
  }

  number(property: string): NativeValue | undefined {
    const [part] = this.value(property);
    if (!part) return undefined;
    // a text that says a number, as code that writes a variable leaves it
    if (hasAround([part]) || (part.type === 'code' && part.text && !part.unit)) return running(this, property, [part], 'cssNumber');
    if (hasCode([part])) {
      const code = plainCode(part, this.measures());
      return code ? codeValue(code) : this.lose(property, 'its value is put together when it runs, from parts a phone cannot add');
    }
    if (part.type === 'number') return round(part.unit === '%' ? part.value / 100 : part.value);
    const plain = only(quantity(part, this.measures()), '');
    return plain === null ? undefined : round(plain);
  }

  colourOf(value: readonly Part[]): Colour | null {
    return colour(value, { current: this.current(), dark: this.isDark(value) });
  }

  /** Whether the dark side of `light-dark()` shows; asked only where one is written. */
  isDark(value: readonly Part[]): boolean {
    return value.some(asksForDark) && this.at.world.ask({ kind: 'dark', key: 'dark' });
  }

  /** What `currentcolor` is at the element; `color: currentcolor` itself is the colour around. */
  current(): Colour | null {
    const said = this.currentSaid();
    return said ? colour(said, { current: null, dark: this.isDark(said) }) : { r: 0, g: 0, b: 0, a: 1 };
  }

  /** The value that says so; null where nothing does, and text is black. */
  private currentSaid(): readonly Part[] | null {
    const { cascade, element, world, part } = this.at;
    for (let up: LookElement | null = element, own = part; up; own ? (own = '') : (up = up.parent)) {
      const won = cascade.winner(up, 'color', world, own);
      const key = won ? onlyWord(won.value) : 'unset';
      if (!won || key === 'inherit' || key === 'unset' || key === 'currentcolor') continue;
      return won.value;
    }
    return null;
  }

  colour(property: string): NativeValue | undefined {
    const value = this.value(property);
    const [first] = value;
    if (value.length === 1 && first?.type === 'code') return this.runningColour(value, property);
    const lender = property !== 'color' && value.some(asksForCurrent) ? this.at.lender() : 'known';
    if (lender !== 'known') {
      const around = lender === 'outside' ? AROUND : AROUND_HERE;
      // `border` in the colour of text that a component around this one says: asked for when it runs
      if (value.length === 1 && first?.type === 'word') return { code: t.identifier(around), key: around };
      // `color-mix(in oklab, currentColor 28%, transparent)` is mixed when that is known
      return running(this, property, value.map((part) => withAround(part, around)), 'cssColor');
    }
    const made = this.colourOf(value);
    if (made) return printColour(made);
    // mixed with a colour that is only known when the app runs: `color={tone}`
    const [current, ...more] = property !== 'color' && value.some(asksForCurrent) ? (this.currentSaid() ?? []) : [];
    if (current?.type === 'code' && !more.length && !current.around) return running(this, property, value.map((part) => withCurrent(part, current)), 'cssColor');
    return hasCode(value) ? running(this, property, value, 'cssColor') : undefined;
  }

  /** A colour that is only known when the app runs. */
  runningColour(value: readonly Part[], property: string): NativeValue | undefined {
    const [first] = value;
    return first?.type === 'code' && !first.around && !this.mixesColours() ? codeValue(first.code) : running(this, property, value, 'cssColor');
  }

  /**
   * `background: fill`, where a text that is only known when it runs may be a colour or a gradient: it is asked for both
   * when some file here writes a gradient into a text. Null where the background is known, or can only be a colour. A
   * `backgroundColor` after it is the colour then, and the picture stays.
   */
  openBackground(property: 'background-color' | 'background-image'): readonly Part[] | null {
    const won = this.winner(property);
    if (won?.applied.name !== 'background' || !this.writes(GRADIENTS)) return null;
    // the shorthand gives a text nobody can read yet to the colour
    const { cascade, element, world, part } = this.at;
    const whole = cascade.whole(won.applied, element, world, part);
    const value = whole && longhandValue('background', whole, 'background-color');
    return value?.length === 1 && value[0]?.type === 'code' ? this.stands(value) : null;
  }

  /** Whether some file here writes a colour React Native does not know into a text, so that one in a variable may be such a colour. */
  private mixesColours(): boolean {
    return this.writes(COLOURS);
  }

  private writes(kind: Written): boolean {
    const { place } = this.at.element;
    if (!place) return false;
    const { conversion } = place.view.ctx;
    let does = kind.known.get(conversion);
    if (does === undefined) kind.known.set(conversion, (does = [...conversion.files.values()].some(({ code }) => kind.test.test(code))));
    return does;
  }
}

/** Whether a share of what is around is in a sum, with points beside it as far as anybody knows. */
export const usesShare = (part: Part): boolean => (part.type === 'number' || part.type === 'code' ? part.unit === '%' : part.type === 'call' && part.args.some(usesShare));

/** Whether a sum has more than one thing to add, and not only a product. */
const addsUp = (part: Part): boolean => part.type === 'call' && part.args.some((a) => (a.type === 'sign' ? a.text !== '*' : addsUp(a)));

/** A kind of value that stands in a text somewhere in the files of a conversion. */
interface Written {
  test: RegExp;
  known: WeakMap<NativeConversion, boolean>;
}

const COLOURS: Written = { test: /[`'"][^`'"\n]*(?:color-mix|okl(?:ab|ch)|lab|lch|color)\(|\b(?:rgb|hsl)\([^,)]*\/[^,)]*\)/, known: new WeakMap() };
const GRADIENTS: Written = { test: /[`'"][^`'"\n]*(?:linear|radial)-gradient\(/, known: new WeakMap() };

/** A value with the colour of the text around the component where it says `currentcolor`. */
const withAround = (part: Part, around: string): Part => withCurrent(part, { type: 'code', code: t.identifier(around) });
/** The same with any colour in the place of the word. */
const withCurrent = (part: Part, current: Part): Part => (part.type === 'word' ? (part.text.toLowerCase() === 'currentcolor' ? current : part) : part.type === 'call' ? { ...part, args: part.args.map((one) => withCurrent(one, current)) } : part);

/** The two halves of `min(${width}px, 100%)`, where only one of them is known now: the share, and what limits it. */
function shareAndLimit(value: readonly Part[], name: 'min' | 'max'): { share: Part[]; limit: Part[] } | null {
  const [call] = value;
  if (value.length !== 1 || call?.type !== 'call' || call.name !== name || !hasCode(call.args)) return null;
  const halves = byComma(call.args);
  const isShare = ([part, ...more]: readonly Part[]): boolean => part?.type === 'number' && part.unit === '%' && !more.length;
  const share = halves.find(isShare);
  const limit = halves.find((half) => half.length === 1 && hasCode(half) && !half.some(usesShare));
  return halves.length === 2 && share && limit ? { share, limit } : null;
}

/** `light-dark()`, also where it stands inside another colour: `color-mix(in oklab, light-dark(…) 20%, …)`. */
export const asksForDark = (part: Part): boolean => part.type === 'call' && (part.name === 'light-dark' || part.args.some(asksForDark));

const asksForCurrent = (part: Part): boolean => (part.type === 'word' ? part.text.toLowerCase() === 'currentcolor' : part.type === 'call' && part.args.some(asksForCurrent));

const KEYWORD_SIZES: Readonly<Record<string, number>> = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 };

/** How large text is. An `em` in `q` stands for the size `code` says, which only the running app knows. */
interface TextSize {
  q: Quantity;
  code: t.Expression | null;
}
const PAGE_SIZE: TextSize = { q: sum('px', 16), code: null };

/** An expression with the size of the text in the place that was kept for it. */
const filled = (code: t.Expression, size: t.Expression | null): t.Expression => (size ? put(code, TEXT_SIZE, size) : code);

/** An expression with another in the place that was kept for it by a name. */
function put(code: t.Expression, name: string, by: t.Expression): t.Expression {
  if (t.isIdentifier(code, { name })) return t.cloneNode(by);
  const copy = t.cloneNode(code);
  t.traverseFast(copy, (node) => {
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      const settle = (one: unknown): unknown => (t.isIdentifier(one as t.Node, { name }) ? t.cloneNode(by) : one);
      Reflect.set(node, key, Array.isArray(child) ? child.map(settle) : settle(child));
    }
  });
  return copy;
}

/** How far apart the ends of a length may be for one of them to stand for all of it, in points. */
const CLOSE = 4;
/** The width of a usual phone, where what is around an element is not known. */
const WINDOW_WIDTH = 390;

/** A length in a box that is so wide; null when it hangs on more than that. */
function inPoints(q: Quantity, around: number): number | null {
  if (q.kind === 'sum') {
    const { px = 0, '%': share = 0, ...more } = q.of;
    return Object.values(more).some((value) => value !== 0) ? null : px + (share * around) / 100;
  }
  const of = q.of.map((one) => inPoints(one, around));
  return of.every((one) => one !== null) ? Math[q.kind](...of) : null;
}
