import * as t from '@babel/types';
import { attributeOf, valueOfAttribute } from '../../elements/file.js';
import { only, quantity } from '../css/quantity.js';
import { byComma, onlyWord, printValue, round, type Part } from '../css/value.js';
import { BOX, DEFAULTS, isFlex, isGrid, isOut, layoutAround, type NativeProperty } from '../native/box.js';
import { autoRows, cellOf, columns, fit, isRowOfColumns, least, rows } from '../native/grid.js';
import type { Reading } from '../native/reading.js';
import { asText } from '../native/running.js';
import { TEXT } from '../native/text.js';
import { codeValue, hasCode, type NativeValue, type Size } from '../native/values.js';
import type { LookElement } from '../read/tree.js';

/** Which properties each kind of component of React Native takes, and in which of its props. */

export type Properties = ReadonlyMap<string, NativeProperty>;

const part = (from: Properties, holds: (name: string) => boolean): Properties => new Map([...from].filter(([name]) => holds(name)));

/** How a box lays out what is in it. */
const INSIDE = new Set(['flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'alignContent', 'rowGap', 'columnGap']);
const isPadding = (name: string): boolean => name.startsWith('padding');

/** Text stands in its box as the web's does, but lays nothing out. A line's own box is only worth saying when it is drawn. */
export const TEXT_BOX: Properties = new Map<string, NativeProperty>([
  ...part(BOX, (name) => !INSIDE.has(name)),
  ['alignSelf', (r) => (isLoneLine(r) ? undefined : BOX.get('alignSelf')?.(r))],
]);

function isLoneLine(r: Reading): boolean {
  if (!/^inline/.test(r.word('display')) || r.at.parent(r.world) !== 'block') return false;
  return r.colour('background-color') === 'transparent' && r.word('border-top-style') === 'none' && r.word('border-bottom-style') === 'none' && r.word('box-shadow') === 'none';
}

/** What a Text inside another Text can have: a sentence has no boxes in it. */
export const INLINE: Properties = part(BOX, (name) => name === 'backgroundColor');

/** The frame of a ScrollView and what scrolls in it. */
export const SCROLL: Properties = new Map<string, NativeProperty>([
  ...part(BOX, (name) => !INSIDE.has(name) && !isPadding(name) && name !== 'overflow'),
  // a ScrollView takes all the room there is, a scrolling box only what it needs
  ['flexGrow', (r) => BOX.get('flexGrow')?.(r) ?? 0],
]);
/** What a box keeps for itself when a ScrollView stands in it: what is around its padding. */
export const SCROLL_FRAME: Properties = part(BOX, (name) => !INSIDE.has(name) && !isPadding(name));
export const SCROLLED: Properties = part(BOX, (name) => INSIDE.has(name) || isPadding(name));
export const SCROLL_DEFAULTS: Readonly<Record<string, string>> = { flexGrow: '1' };

/** Whether what is in a box stands under each other, where a ScrollView that goes across would put it in a row. */
function isStacked(r: Reading): boolean {
  if (isFlex(r)) return r.word('flex-direction').startsWith('column');
  if (isGrid(r)) return !isRowOfColumns(r);
  const { element } = r.at;
  const inside = element.file?.childrenOf(element) ?? [];
  // a single thing keeps the width it has: that is what is scrolled over
  return r.word('display') !== 'table-row' && (inside.length > 1 || inside.some((slot) => slot.loop));
}

/** What scrolls in a ScrollView that goes across, whose content is a row unless it says something else. */
export const SCROLLED_ACROSS: Properties = new Map<string, NativeProperty>([
  ...SCROLLED,
  ['flexDirection', (r) => (isStacked(r) ? (isFlex(r) ? r.word('flex-direction') : 'column') : undefined)],
  // a block is as wide as the box around it, also where nothing in it is
  ['minWidth', (r) => (isStacked(r) ? '100%' : undefined)],
]);

const objectFit: NativeProperty = (r) => {
  const own = r.word('object-fit');
  if (own) return own;
  // a picture that is given both sizes fills them; React Native would cut it to them
  return r.size('width') && r.size('height') ? 'fill' : undefined;
};

/** `object-position`, as text, where a picture may be cut or be smaller than its box, and does not stand in the middle of it. */
export const pictureAt: NativeProperty = (r) => {
  const at = r.value('object-position');
  // the picture of React Native is moved in a box, which has to have a size; that of Next does it by itself
  const isBoxed = r.at.element.tag !== 'img' || isOut(r) || (r.size('width') && r.size('height'));
  if (!at.length || !/^(?:cover|contain|none|scale-down)$/.test(r.word('object-fit')) || !isBoxed) return undefined;
  if (hasCode(at)) return asText(r, at) ?? r.lose('object-position', 'it is put together when it runs, from parts that cannot be read');
  const lengths = at.map((part) => (part.type === 'word' ? part.text : lengthText(r.sizeOf(part, 'object-position'))));
  if (lengths.some((one) => one === null)) return r.lose('object-position', 'a phone takes points or shares of the box here');
  const text = lengths.join(' ');
  return /^(?:50% 50%|50%|center|center center|50% center|center 50%)$/.test(text) ? undefined : text;
};
const lengthText = (size: Size | null): string | null => (size && 'points' in size ? `${round(size.points)}px` : size && 'share' in size ? `${round(size.share)}%` : null);

/** The `width` or `height` a picture has as an attribute, where that is a number for certain. */
function attributeSize({ source, file }: LookElement, name: 'width' | 'height'): number | t.Expression | null {
  const given = source && attributeOf(source.node, name);
  if (!given || !source || !file) return null;
  const value = valueOfAttribute(given);
  const known = t.isNumericLiteral(value) ? value.value : t.isStringLiteral(value) && /^\d+(?:\.\d+)?$/.test(value.value) ? Number(value.value) : null;
  if (known !== null) return known || null;
  return t.isIdentifier(value) && t.isTSNumberKeyword(file.ctx.oracle.typeOfExpression(file.ctx.file, value.loc)) ? value : null;
}

/** Whether a style takes a size back that a picture has as an attribute: `h-auto`, or the `height: auto` of Tailwind's base for all pictures. */
const isFree = (r: Reading, side: 'width' | 'height'): boolean => r.at.element.tag === 'img' && r.word(side) === 'auto' && r.winner(side) !== null && attributeSize(r.at.element, side) !== null;

/** The side that then follows from the other one. */
function freeSide(r: Reading): 'width' | 'height' | null {
  if (!isFree(r, 'height')) return isFree(r, 'width') ? 'width' : null;
  // an icon with both sizes and no style for them is as large as they say
  const width = attributeSize(r.at.element, 'width');
  return !r.size('width') && r.word('width') === 'auto' && typeof width === 'number' && width <= ICON_SIZE ? null : 'height';
}
/** what no box is narrower than, so that `max-width: 100%` leaves it as it is */
const ICON_SIZE = 96;

const pictureSide = (side: 'width' | 'height'): NativeProperty => (r) => {
  const own = BOX.get(side)?.(r);
  // the helper for a picture of Next takes `auto` as it is said
  return own !== 'auto' && own !== undefined || r.at.element.tag !== 'img' ? own : freeSide(r) === side ? 'auto' : undefined;
};

/** What a picture with a size as an attribute does by itself: `auto` takes that size back, so it has to be said. */
export const SIZED: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(DEFAULTS).filter(([name]) => name !== 'width' && name !== 'height'));

const pictureShape: NativeProperty = (r) => {
  const own = BOX.get('aspectRatio')?.(r);
  if (own !== undefined || !freeSide(r)) return own;
  const [width, height] = (['width', 'height'] as const).map((side) => attributeSize(r.at.element, side));
  if (!width || !height) return undefined;
  if (typeof width === 'number' && typeof height === 'number') return round(width / height);
  const [over, under] = [width, height].map((one) => (typeof one === 'number' ? t.numericLiteral(one) : t.cloneNode(one)));
  return over && under ? codeValue(t.binaryExpression('/', over, under)) : undefined;
};

export const IMAGE: Properties = new Map<string, NativeProperty>([...part(BOX, (name) => !INSIDE.has(name)), ['objectFit', objectFit], ['width', pictureSide('width')], ['height', pictureSide('height')], ['aspectRatio', pictureShape]]);

/** Where a control stands and how large it is. The browser draws the rest of it. */
export const PLACE: Properties = part(BOX, (name) => !INSIDE.has(name) && !isPadding(name) && !/^(?:border|background|outline|boxShadow|overflow|boxSizing)/.test(name));

/** The height of a field of one line: that of its line and its padding, which a phone would take from the font alone. */
const fieldHeight: NativeProperty = (r) => {
  const own = BOX.get('height')?.(r);
  if (own !== undefined && own !== 'auto') return own;
  if (r.at.element.tag !== 'input') return own;
  const line = TEXT.get('lineHeight')?.(r);
  const sides = ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width'].map((css) => (css.startsWith('border') && r.word(css.replace('width', 'style')) === 'none' ? 0 : r.points(css)));
  if (typeof line !== 'number' || sides.some((s) => s === null)) return own;
  return round(sides.reduce<number>((sum, s) => sum + (s ?? 0), line));
};

/** The letters a field shows when nobody says how wide it is, and how wide one is in the size of its text: about what browsers take. */
const LETTERS = 20;
const LETTER = 0.55;

/**
 * The width of a field that is as wide as it likes. A browser makes it `size` letters wide; a phone would make it as wide
 * as what is typed in it, so an empty one could hardly be touched.
 */
const fieldWidth: NativeProperty = (r) => {
  const own = BOX.get('width')?.(r);
  const { element } = r.at;
  if ((own !== undefined && own !== 'auto') || !element.source || !/^(?:input|textarea)$/.test(element.tag ?? '')) return own;
  const side = BOX.get('alignSelf')?.(r);
  const layout = layoutAround(r);
  const isFree = isOut(r) ? r.word('left') === 'auto' || r.word('right') === 'auto' : layout === 'row' ? !BOX.get('flexGrow')?.(r) : side !== undefined && side !== 'stretch';
  if (!isFree) return own;
  const given = attributeOf(element.source.node, element.tag === 'input' ? 'size' : 'cols');
  const size = given && valueOfAttribute(given);
  const letters = Number((t.isStringLiteral(size) || t.isNumericLiteral(size)) && size.value) || LETTERS;
  const text = r.ofText(letters * LETTER, 'width');
  const sides = ['padding-left', 'padding-right', 'border-left-width', 'border-right-width'].map((css) => (css.startsWith('border') && r.word(css.replace('width', 'style')) === 'none' ? 0 : (r.points(css) ?? 0)));
  return typeof text === 'number' ? round(r.word('box-sizing') === 'content-box' ? text : sides.reduce((sum, s) => sum + s, text)) : text;
};

export const FIELD: Properties = new Map<string, NativeProperty>([...part(BOX, (name) => !INSIDE.has(name)), ['width', fieldWidth], ['height', fieldHeight]]);
/** Android gives a field padding of its own, so none has to be said. */
export const FIELD_KEEPS: ReadonlySet<string> = new Set(['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']);

/** An icon of a library is drawn at its size, in its colour. */
export const ICON: Properties = part(BOX, (name) => PLACE.has(name) && name !== 'width' && name !== 'height' && name !== 'aspectRatio');
export const SVG: Properties = part(BOX, (name) => !INSIDE.has(name));

const paint = (css: string): NativeProperty => (r) => {
  const won = r.winner(css);
  if (!won) return undefined;
  const key = onlyWord(won.value);
  if (key === 'none') return 'none';
  if (key === 'currentcolor') return 'currentColor';
  return r.colour(css) ?? undefined;
};
/** A width of a line, or a share of 1: a number without a unit is in points here. */
const amount = (css: string): NativeProperty => (r) => {
  if (!r.winner(css)) return undefined;
  const plain = only(r.quantity(css), '');
  return plain === null ? (r.length(css) ?? r.number(css)) : round(plain);
};
/** `4 2`, `4px, 2px`: dashes and the gaps between them. */
const dashes: NativeProperty = (r) => {
  if (!r.winner('stroke-dasharray')) return undefined;
  const value = r.value('stroke-dasharray').filter((part) => part.type !== 'comma');
  if (value.length === 1) return onlyWord(value) ?? amount('stroke-dasharray')(r);
  const sizes = value.map((part) => only(quantity(part, r.measures()), '') ?? only(quantity(part, r.measures()), 'px'));
  if (sizes.every((size) => size !== null)) return sizes.map((size) => round(size)).join(' ');
  return hasCode(value) ? asText(r, value.map((part): Part => ((part.type === 'code' || part.type === 'number') && part.unit === 'px' ? { ...part, unit: '' } : part))) : printValue(value);
};
const keyword = (css: string): NativeProperty => (r) => (r.winner(css) ? (r.word(css) || undefined) : undefined);

/** Whether a name, `shapeStrokeLinecaps`, is one for values of an attribute that takes certain words and no other text. */
export const isKeyword = (name: string): boolean => /(?:StrokeLinecap|StrokeLinejoin|FillRule|VectorEffect)s?\d*$/.test(name);

/** `d: path("M0 0h4")`: the line of a path as a style, which goes over the one in its attribute. */
const outline: NativeProperty = (r) => {
  const [first] = r.value('d');
  if (!first || onlyWord(r.value('d')) === 'none') return undefined;
  const text = first.type === 'call' && first.name === 'path' ? byComma(first.args).at(-1)?.[0] : null;
  if (text?.type === 'string') return text.text;
  return text?.type === 'code' ? codeValue(text.code) : r.lose('d', 'only path() says a line here');
};

/** The presentation attributes of a shape: styles on the web, props in react-native-svg. */
export const SHAPE: Properties = new Map<string, NativeProperty>([
  ['fill', paint('fill')],
  ['stroke', paint('stroke')],
  ['strokeWidth', amount('stroke-width')],
  ['strokeLinecap', keyword('stroke-linecap')],
  ['strokeLinejoin', keyword('stroke-linejoin')],
  ['strokeDasharray', dashes],
  ['strokeDashoffset', amount('stroke-dashoffset')],
  ['fillOpacity', amount('fill-opacity')],
  ['strokeOpacity', amount('stroke-opacity')],
  ['d', outline],
  ['fillRule', keyword('fill-rule')],
  ['vectorEffect', keyword('vector-effect')],
  ['opacity', (r) => (r.winner('opacity') ? r.number('opacity') : undefined)],
]);

/** The words of a drawing: all but the place they start at is what text has anywhere. */
export const DRAWN_WORDS: Properties = new Map<string, NativeProperty>([
  ...part(TEXT, (name) => /^(?:font(?:Family|Size|Weight|Style)|letterSpacing)$/.test(name)),
  ['textAnchor', (r) => r.word('text-anchor') || undefined],
]);
export const DRAWN_WORDS_DEFAULTS: Readonly<Record<string, NativeValue>> = { fontWeight: '400', fontStyle: 'normal', letterSpacing: 0, textAnchor: 'start' };

/** One colour of a gradient. */
export const STOP: Properties = new Map<string, NativeProperty>([
  ['stopColor', (r) => (onlyWord(r.value('stop-color')) === 'currentcolor' ? r.colour('color') : paint('stop-color')(r))],
  ['stopOpacity', amount('stop-opacity')],
]);

/** A row of inline boxes: `<button/> <button/>` in a block. They stand on one line, wrap, and follow the alignment of its text. */
export function lineOf(spaced: boolean): Properties {
  return new Map<string, NativeProperty>([
    ['flexDirection', () => 'row'],
    ['flexWrap', (r) => (r.word('white-space') === 'nowrap' ? 'nowrap' : 'wrap')],
    ['alignItems', () => 'center'],
    ['justifyContent', (r) => ({ center: 'center', right: 'flex-end', end: 'flex-end' })[r.word('text-align')]],
    ['columnGap', (r) => (spaced ? r.ofText(0.25, 'column-gap') : undefined)],
  ]);
}

/** How many lines a text may take, when its styles say so. `clip` for one that is cut without the dots. */
export function linesOf(r: Reading): { lines: NativeValue; clip: boolean } | null {
  const [clamp] = r.value('line-clamp');
  // `none` is a word; a number may only be known when it runs (`WebkitLineClamp: lines`)
  const lines = clamp && clamp.type !== 'word' ? r.number('line-clamp') : undefined;
  if (lines !== undefined) return { lines, clip: false };
  if (r.word('white-space') !== 'nowrap' && r.word('text-wrap') !== 'nowrap') return null;
  return { lines: 1, clip: r.word('text-overflow') !== 'ellipsis' };
}

const ACROSS: Readonly<Record<string, string>> = { start: 'flex-start', left: 'flex-start', center: 'center', end: 'flex-end', right: 'flex-end', baseline: 'flex-start' };
const DOWN: Readonly<Record<string, string>> = { ...ACROSS, 'flex-start': 'flex-start', 'flex-end': 'flex-end', 'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-evenly' };

/** What a Grid is told besides its style. */
export const GRID: Properties = new Map<string, NativeProperty>([
  ['columns', columns],
  ['least', least],
  ['fit', fit],
  ['rows', rows],
  ['autoRows', autoRows],
  ['justify', (r) => ACROSS[r.word('justify-items')]],
]);

/** The style of a Grid: `alignItems` is where things stand down their row, as on the web. */
export const GRID_INSIDE: Properties = new Map<string, NativeProperty>([
  ['alignItems', (r) => DOWN[r.word('align-items')]],
  ['justifyContent', (r) => DOWN[r.word('align-content')]],
  ...part(BOX, (name) => name === 'rowGap' || name === 'columnGap'),
]);
export const GRID_BOX: Properties = new Map([...part(BOX, (name) => !INSIDE.has(name)), ...GRID_INSIDE]);
/** How what is in a box stands: all that a View inside it takes over when some of it stands apart. */
export const LAID_OUT: Properties = part(BOX, (name) => INSIDE.has(name));
/** What is left for the box when the Grid is inside it. */
export const isAroundGrid = (name: string): boolean => !INSIDE.has(name);

/** What a Cell says of an element in a grid. */
export const CELL: Properties = new Map<string, NativeProperty>([...(['out', 'span', 'rows', 'column', 'row'] as const).map((name): [string, NativeProperty] => [name, (r) => cellOf(r, r.around())[name]]), ['order', (r) => r.number('order') || undefined]]);

export const isBareControl = (r: Reading): boolean => r.word('appearance') === 'none' || (isOut(r) && r.points('width') === 1 && r.points('height') === 1);

export const accent: NativeProperty = (r): NativeValue | undefined => (r.winner('accent-color') && r.word('accent-color') !== 'auto' ? r.colour('accent-color') : undefined);

export { isFlex, isGrid };
