import * as t from '@babel/types';
import { isLogical } from '../css/shorthand.js';
import { only } from '../css/quantity.js';
import { byComma, onlyWord, printValue, round, word, type Part } from '../css/value.js';
import { columnOfRow, isRowOfColumns } from './grid.js';
import { backgroundColour, backgroundImage, boxShadow, filter, transform, transformOrigin } from './paint.js';
import { minus, plus, pointsOf, shareOf, split, type Split, type Term } from './linear.js';
import { usesShare, type ParentLayout, type Reading } from './reading.js';
import { lessThanAll, roomAround, sharedOut } from './room.js';
import { asText, running } from './running.js';
import { pageTag } from '../read/tree.js';
import { codeValue, hasCode, isCode, sizeOf, type NativeValue, type Size } from './values.js';

/**
 * The style properties of a box, each worked out from the computed CSS. A function gives the value React Native needs,
 * also where that is what React Native does anyway: whoever writes the style leaves those out (`DEFAULTS`).
 */
export type NativeProperty = (r: Reading) => NativeValue | undefined;

export const isOut = (r: Reading): boolean => /^(?:absolute|fixed)$/.test(r.word('position'));
const isPlaced = (r: Reading): boolean => !/^(?:static|sticky|)$/.test(r.word('position'));
export const isFlex = (r: Reading): boolean => /flex$/.test(r.word('display'));
export const isGrid = (r: Reading): boolean => /grid$/.test(r.word('display'));
export const layoutAround = (r: Reading): ParentLayout => r.at.parent(r.world);
/** Whether flex items of what is around stand side by side. */
const inItems = (layout: ParentLayout): boolean => layout === 'row' || layout === 'column' || layout === 'unknown';

type Side = 'top' | 'right' | 'bottom' | 'left';
const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
const Upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const EDGE: Readonly<Record<string, string>> = { left: 'Start', right: 'End' };

/** `marginLeft`, or `marginStart` when the style names the side by where a line starts. */
function edge(name: string, property: (side: Side) => string, read: (r: Reading, css: string) => NativeValue | undefined): [string, NativeProperty][] {
  return SIDES.flatMap((side): [string, NativeProperty][] => {
    const css = property(side);
    const own = name.replace('#', Upper(side));
    const plain: [string, NativeProperty] = [own.charAt(0).toLowerCase() + own.slice(1), (r) => (EDGE[side] && isLogical(r.winner(css)?.applied.name ?? '') ? undefined : read(r, css))];
    const end = EDGE[side];
    if (!end) return [plain];
    const logical = name.replace('#', end);
    return [plain, [logical.charAt(0).toLowerCase() + logical.slice(1), (r) => (isLogical(r.winner(css)?.applied.name ?? '') ? read(r, css) : undefined)]];
  });
}

const isAuto = (r: Reading, property: string): boolean => r.word(property) === 'auto' && r.winner(property) !== null;

/** `inset-0 m-auto` with a size of its own stands in the middle: margins a phone does not work out for a box out of the flow. */
function centred(r: Reading, axis: 'x' | 'y'): number | null {
  const [from, to, size] = axis === 'x' ? ['left', 'right', 'width'] : ['top', 'bottom', 'height'];
  if (!isOut(r) || !isAuto(r, `margin-${from}`) || !isAuto(r, `margin-${to}`)) return null;
  if (r.points(from ?? '') !== 0 || r.points(to ?? '') !== 0) return null;
  return r.points(size ?? '');
}

const value = (made: string | number | t.Expression): NativeValue => (typeof made === 'object' ? codeValue(made) : made);

/** A share and points of any length, also where it is only one of the two; null for a word and for what cannot be told apart. */
function partsOf(r: Reading, css: string): Split | null {
  const size = r.size(css);
  if (!size) return null;
  if ('points' in size) return { share: 0, points: size.points };
  if ('share' in size) return { share: size.share, points: 0 };
  if (!('code' in size)) return r.split(css);
  // a number that is only known when it runs is so many points; a text may be anything
  const [part] = r.value(css);
  if (part?.type !== 'code') return split(part, r.measures());
  return part.text || part.around ? null : part.unit ? split(part, r.measures()) : { share: 0, points: part.code };
}

/**
 * `left: a; width: calc(50% - 8px)` out of the flow: what is left over on the other side says the same, as a share for its
 * place and points for its margin. Null where the width is one a phone takes, or both sides or neither are said.
 */
function farSide(r: Reading, axis: 'x' | 'y'): { side: Side; split: Split } | null {
  const [from, to, size] = axis === 'x' ? (['left', 'right', 'width'] as const) : (['top', 'bottom', 'height'] as const);
  if (!isOut(r) || loose(r) || !r.split(size) || !isWhole(r, axis)) return null;
  // with both said the web goes by the near one
  const near = r.word(from) !== 'auto' ? from : r.word(to) !== 'auto' ? to : null;
  if (!near || [from, to].some((side) => isAuto(r, `margin-${side}`)) || ['min', 'max'].some((limit) => r.size(`${limit}-${size}`) && r.points(`${limit}-${size}`) !== 0)) return null;
  const [place, extent] = [partsOf(r, near), r.split(size)];
  const own = r.winner(`margin-${near}`) ? r.points(`margin-${near}`) : 0;
  if (!place || !extent || own === null) return null;
  const rest = (a: Term, b: Term, all: number): Term => minus(all, plus(a, b));
  return { side: near === from ? to : from, split: { share: rest(place.share, extent.share, 100), points: rest(plus(place.points, own), extent.points, 0) } };
}

const axisOf = (side: string): 'x' | 'y' => (side === 'left' || side === 'right' ? 'x' : 'y');

/** The share and points of one side of a box that is out of the flow, where they are not one length a phone takes. */
function apart(r: Reading, side: string): Split | null {
  if (!isOut(r) && !(loose(r) && !r.winner('position'))) return null;
  const far = farSide(r, axisOf(side));
  return far?.side === side ? far.split : r.split(side);
}

/** Whether a place or a margin of React Native (`right`, `marginLeft`) is worked out from a place that is a share and points. */
export function isApart(r: Reading, property: string): boolean {
  const name = property.replace(/^margin/, '').toLowerCase();
  return apart(r, name === 'start' ? 'left' : name === 'end' ? 'right' : name) !== null;
}

function inset(r: Reading, css: string): NativeValue | undefined {
  // classes that are handed to a box say where it goes, and the box itself that it is out of the flow
  const parts = apart(r, css);
  if (parts && centred(r, axisOf(css)) === null) return value(shareOf(parts.share));
  if (!isPlaced(r)) return undefined;
  const axis = css === 'left' || css === 'right' ? 'x' : 'y';
  if (centred(r, axis) !== null) return css === 'left' || css === 'top' ? '50%' : undefined;
  if (r.word(css) === 'auto') return 'auto';
  return r.length(css);
}

function margin(r: Reading, css: string): NativeValue | undefined {
  const side = css.replace('margin-', '');
  const half = centred(r, side === 'left' || side === 'right' ? 'x' : 'y');
  if (half !== null) return side === 'left' || side === 'top' ? round(-half / 2) : undefined;
  const rule = r.winner(css)?.applied.rule;
  const given = rule && r.at.given()?.rules;
  // nothing is left of it, and that is said the way it is said of the first child, which the rule leaves out
  if (given && given.has(rule)) return r.isSetWithout(css, given) ? 0 : undefined;
  if (side === 'left' || side === 'right') {
    const beside = marginsFor(r);
    if (beside) return round(beside[side]);
  }
  // `left: calc(50% - 10px)`: the share is the place, the points move it from there
  const more = apart(r, side)?.points ?? 0;
  if (isAuto(r, css)) return more ? value(pointsOf(more)) : isOut(r) ? undefined : 'auto';
  if ((side === 'top' || side === 'bottom') && !more && !r.points(css) && isPushed(r, side)) return 'auto';
  // no margin of its own, also where no reset says that there is none
  if (more && !r.winner(css)) return value(pointsOf(more));
  const own = r.length(css);
  if (typeof more !== 'number') return typeof own === 'number' ? value(pointsOf(plus(more, own))) : own;
  if (typeof own !== 'number') return own;
  return round(own + more - (side === 'top' ? shared(r, own) : side === 'bottom' ? inGap(r, own) : 0));
}

/** `self-end` in a grid: the cell is as high as its row, and the room over what stands in it pushes it down. */
function isPushed(r: Reading, side: 'top' | 'bottom'): boolean {
  if (isOut(r) || layoutAround(r) !== 'grid') return false;
  const own = CROSS[alignment(r, 'align-self')];
  const around = r.around();
  if (!own || !around || own === (CROSS[alignment(around, 'align-items')] ?? 'stretch')) return false;
  if (own === 'center') return !r.points('margin-top') && !r.points('margin-bottom');
  return own === (side === 'top' ? 'flex-end' : 'flex-start');
}

/** Margins that meet in a block are one: the smaller of the two is not there on the web, and a phone would add both. */
function shared(r: Reading, own: number): number {
  if (isOut(r) || layoutAround(r) !== 'block' || r.at.ends().first) return 0;
  const before = r.at.before();
  const above = before ? r.with(before) : null;
  if (above && isOut(above)) return 0;
  const gap = r.at.given()?.points ?? 0;
  const below = above ? (above.points('margin-bottom') ?? 0) : gap;
  // the distance all children have is there already, and of the margin above it only what is more than that
  if (above && gap && below >= 0) return own - (Math.max(own, below, 0) + Math.min(own, 0) - Math.max(gap, below));
  return own <= 0 ? 0 : Math.max(0, Math.min(own, below));
}

/** What of a margin at the end of an element is in the distance its parent puts between all its children. */
function inGap(r: Reading, own: number): number {
  if (own <= 0 || isOut(r) || layoutAround(r) !== 'block' || r.at.ends().last) return 0;
  return Math.min(own, r.at.given()?.points ?? 0);
}

type Extent = `${'' | 'min-' | 'max-'}${'width' | 'height'}`;

/** A size, where a share with points added is a length because the room for it is known. */
function settled(r: Reading, property: Extent): Size | null {
  const size = r.size(property);
  if (!size || !('mixed' in size)) return size;
  const room = roomAround(r, property.endsWith('width') ? 'width' : 'height');
  return room ? sizeOf(sharedOut(size.mixed, room)) : size;
}

/**
 * `calc(100% - 2rem)` of a line that is not known: a box that is stretched over the line with 2rem of margins is as wide.
 * They are where the web leaves the space: on both sides of a box in the middle, or after one that stands at the start.
 * `calc(100% + 16px)` between margins of -8px reaches as far over both ends as those margins say, so they are enough.
 */
function marginsFor(r: Reading): { left: number; right: number } | null {
  const isWide = (property: Extent): number | null => {
    const size = r.size(property);
    return size && 'mixed' in size && !roomAround(r, 'width') ? lessThanAll(size.mixed) : null;
  };
  const all = r.size('width');
  // `w-full max-w-[calc(100%-2rem)]` is the smaller of the two
  const isFull = (all && 'share' in all && all.share === 100) || (!all && r.word('width') === 'auto' && layoutAround(r) === 'block' && !/^inline|^table/.test(r.word('display')));
  const less = isWide('width') ?? (isFull ? isWide('max-width') : null);
  if (less === null || isOut(r)) return null;
  const said = r.size('max-width');
  if (isWide('width') !== null && said && !('share' in said)) return null;
  const layout = layoutAround(r);
  const own = ['margin-left', 'margin-right'].map((css) => (r.winner(css) ? r.points(css) : 0));
  const isCentred = isAuto(r, 'margin-left') && isAuto(r, 'margin-right');
  const [left, right] = own;
  if (less < 0) return typeof left === 'number' && typeof right === 'number' && left + right === less && /^(?:block|column)$/.test(layout) && isWhole(r) ? { left, right } : null;
  if (!isCentred && own.some((margin) => margin !== 0)) return null;
  if (isCentred) return layout === 'block' || layout === 'column' ? { left: less / 2, right: less / 2 } : null;
  if (layout === 'block') return { left: 0, right: less };
  if (layout !== 'column') return null;
  const around = r.around();
  const place = alignment(r, 'align-self') !== 'auto' ? alignment(r, 'align-self') : around ? alignment(around, 'align-items') : '';
  const side = CROSS[place];
  if (side === 'center') return { left: less / 2, right: less / 2 };
  return side === 'stretch' || side === 'flex-start' ? { left: 0, right: less } : side === 'flex-end' ? { left: less, right: 0 } : null;
}

/** Whether the size of a box is that of all of it: with its padding and its edges in it, or without any. */
const isWhole = (r: Reading, axis: 'x' | 'y' = 'x'): boolean =>
  r.word('box-sizing') !== 'content-box' || (axis === 'x' ? ['left', 'right'] : ['top', 'bottom']).flatMap((side) => [`padding-${side}`, `border-${side}-width`]).every((css) => !r.winner(css) || r.points(css) === 0);

/** `calc(50% - 8px)`: a size that a phone has no value for. A box around the element can make up for it (see spare.ts). */
export class Mixed {
  constructor(readonly of: Split) {}
}
/** A size as React Native writes it, or what it is made of where it cannot. */
type Sized = (r: Reading) => NativeValue | Mixed | undefined;

/** The size of a box that has nothing around it to make up for what a phone cannot add. */
const alone = (property: string, sized: Sized): NativeProperty => (r) => {
  const made = sized(r);
  if (!(made instanceof Mixed)) return made;
  return r.at.spares() ? undefined : loseMixed(r, property);
};
export const loseMixed = (r: Reading, property: string): undefined => r.lose(property, 'it adds points to a share of what is around it, which a phone lays out only one at a time');

/** A width or a height. What fits its content has no word on a phone: it is what a box does that is not stretched. */
function extent(property: 'width' | 'height'): Sized {
  return (r) => {
    if (property === 'width' && marginsFor(r)) return undefined;
    if (farSide(r, property === 'width' ? 'x' : 'y')) return undefined;
    const size = settled(r, property);
    if (!size) return property === 'width' && fillsLine(r) ? '100%' : r.winner(property) && r.word(property) === 'auto' ? 'auto' : undefined;
    if ('mixed' in size) {
      const { mixed } = size;
      const [share, points] = bounds(mixed);
      // `min(100%, 400px)`: as wide as it can be up to there (see limit)
      if (share !== null && points !== null) return `${round(share)}%`;
      const less = lessThanAll(mixed);
      if (less !== null && Math.abs(less) <= 1) return nearly(r, property, less);
    }
    const parts = 'mixed' in size || 'split' in size ? r.apart(property) : null;
    return parts ? new Mixed(parts) : r.print(size, property);
  };
}

/** `h-[calc(100%-1px)]`: a point more or less than all of it. */
function nearly(r: Reading, property: Extent, less: number): NativeValue {
  r.lose(property, `it is ${round(Math.abs(less))} of a point ${less > 0 ? 'larger' : 'smaller'} here than on the web, because a phone cannot add points to a share`, 'info');
  return '100%';
}

function bounds(q: { kind: string; of: unknown }): [number | null, number | null] {
  if (q.kind === 'sum' || !Array.isArray(q.of) || q.of.length !== 2) return [null, null];
  const [a, b] = q.of as Parameters<typeof only>[0][];
  const share = only(a ?? null, '%') ?? only(b ?? null, '%');
  const points = only(a ?? null, 'px') ?? only(b ?? null, 'px');
  return [share, points];
}

/**
 * `mx-auto` with a widest size: on the web the box fills the line up to that size and stands in its middle. On a phone
 * margins that take the space also stop the box from filling it.
 */
function fillsLine(r: Reading): boolean {
  const layout = layoutAround(r);
  if ((layout !== 'block' && layout !== 'unknown') || isOut(r)) return false;
  if (!isAuto(r, 'margin-left') && !isAuto(r, 'margin-right')) return false;
  return !/^inline|^table$|^none$/.test(r.word('display')) && r.word('width') === 'auto';
}

function limit(property: 'min-width' | 'max-width' | 'min-height' | 'max-height'): Sized {
  const isMax = property.startsWith('max');
  const axis = property.slice(4);
  return (r) => {
    if (property === 'max-width' && marginsFor(r)) return undefined;
    const own = settled(r, property);
    const size = r.size(axis);
    // the other half of a width such as `min(100%, 400px)`
    const inner = size && 'mixed' in size && size.mixed.kind === (isMax ? 'min' : 'max') ? size.mixed : null;
    const [share, points] = inner ? bounds(inner) : [null, null];
    if (share !== null && points !== null) return round(own && 'points' in own ? Math[isMax ? 'min' : 'max'](own.points, points) : points);
    if (!own || ('points' in own && !Number.isFinite(own.points))) return undefined;
    // `max-w-full` on something as wide as the box says nothing more
    if (isMax && size && 'share' in own && 'share' in size && size.share <= own.share) return undefined;
    const less = 'mixed' in own ? lessThanAll(own.mixed) : null;
    // `max-width: calc(100% + 10px); margin: -5px`: all there is between its margins, which a box is never wider than by itself
    const beside = axis === 'width' ? ['margin-left', 'margin-right'] : ['margin-top', 'margin-bottom'];
    if (isMax && less !== null && !r.size(axis) && Math.abs(beside.reduce((all, side) => all + (r.points(side) ?? 0), 0) - less) < 0.5) return undefined;
    if (less !== null && Math.abs(less) <= 1) return nearly(r, property, less);
    // a phone measures a box with its padding: without a size of its own nothing else tells it that this one is without
    if ('points' in own && !r.size('width') && !r.size('height') && !loose(r) && r.word('box-sizing') === 'content-box') return round(own.points + edges(r, axis === 'width' ? ['left', 'right'] : ['top', 'bottom']));
    const parts = 'mixed' in own || 'split' in own ? r.apart(property) : null;
    return parts ? new Mixed(parts) : r.print(own, property);
  };
}

/** The padding and the borders of a box on these sides, as far as they are points. */
const edges = (r: Reading, sides: readonly string[]): number =>
  sides.reduce((all, side) => all + (r.points(`padding-${side}`) ?? 0) + (/^(?:none|hidden)$/.test(r.word(`border-${side}-style`)) ? 0 : (r.points(`border-${side}-width`) ?? 0)), 0);

const MAIN: Readonly<Record<string, string>> = { normal: 'flex-start', start: 'flex-start', left: 'flex-start', 'flex-start': 'flex-start', end: 'flex-end', right: 'flex-end', 'flex-end': 'flex-end', center: 'center', 'space-between': 'space-between', 'space-around': 'space-around', 'space-evenly': 'space-evenly', stretch: 'flex-start' };
const CROSS: Readonly<Record<string, string>> = { normal: 'stretch', stretch: 'stretch', start: 'flex-start', 'self-start': 'flex-start', 'flex-start': 'flex-start', end: 'flex-end', 'self-end': 'flex-end', 'flex-end': 'flex-end', center: 'center', baseline: 'baseline' };

/** An alignment without `safe` and `first`, which only say what happens when there is no room. */
const alignment = (r: Reading, property: string): string => {
  const found = r.value(property).map(word).filter((w) => w !== null && w !== 'safe' && w !== 'unsafe' && w !== 'first' && w !== 'last');
  return found[0] ?? r.word(property);
};

/** The cells of a table stand side by side; how wide they are is what the table finds out (native-runtime/look-table.tsx). */
const isCell = (r: Reading): boolean => r.word('display') === 'table-cell';

/** Words that a class makes parts of a row stand in one line without it. */
const isLine = (r: Reading): boolean => /^(?:block|inline|inline-block|list-item)$/.test(r.word('display')) && r.at.isLine();

const flexDirection: NativeProperty = (r) => (r.word('display') === 'table-row' || isRowOfColumns(r) || isLine(r) ? 'row' : isFlex(r) ? r.word('flex-direction') || 'row' : r.at.element.source === null && r.winner('flex-direction') ? r.word('flex-direction') : undefined);

const alignItems: NativeProperty = (r) => {
  if (isGrid(r) && !isRowOfColumns(r)) return CROSS[alignment(r, 'justify-items')];
  if (isLine(r)) return 'baseline';
  return isFlex(r) || isGrid(r) || loose(r) ? CROSS[alignment(r, 'align-items')] : undefined;
};

const justifyContent: NativeProperty = (r) => {
  // a grid of one column stacks its rows: what places them down the box is `align-content`
  if (isGrid(r) && !isRowOfColumns(r)) return MAIN[alignment(r, 'align-content')] === 'flex-start' && alignment(r, 'align-items') === 'center' ? 'center' : MAIN[alignment(r, 'align-content')];
  if (isFlex(r) || isGrid(r) || loose(r)) return MAIN[alignment(r, 'justify-content')];
  if (isCell(r)) return { middle: 'center', bottom: 'flex-end' }[r.word('vertical-align')];
  // what is in a button stands in its middle, whatever its height
  return pageTag(r.at.element) === 'button' && (r.size('height') ?? r.size('min-height') ?? (layoutAround(r) === 'row' || null)) ? 'center' : undefined;
};

const wraps = (r: Reading): boolean => isFlex(r) && r.word('flex-wrap') !== 'nowrap';

/** A class by itself, read without the element it will be on: what it says is taken as it stands. */
const loose = (r: Reading): boolean => r.at.element.source === null;

const flexGrow: NativeProperty = (r) => {
  if (isCell(r)) return undefined;
  const layout = layoutAround(r);
  if (isOut(r)) return undefined;
  // a grid stretches what is in it to the height of its row
  if (layout === 'grid' || layout === 'rows') return r.size('height') || !isStretched(r) ? undefined : 1;
  const column = columnAround(r);
  if (column) return column === 'own' ? 0 : 1;
  return inItems(layout) ? r.number('flex-grow') : undefined;
};

/** Whether an item is as high as its row in a grid. */
function isStretched(r: Reading): boolean {
  const own = alignment(r, 'align-self');
  const said = own && own !== 'auto' ? own : r.at.element.parent ? alignment(r.with(r.at.element.parent), 'align-items') : '';
  return (CROSS[said] ?? 'stretch') === 'stretch' && !isAuto(r, 'margin-top') && !isAuto(r, 'margin-bottom');
}

/** The column an item stands in, when what it is in is a grid of one row (`grid-flow-col`). */
function columnAround(r: Reading): ReturnType<typeof columnOfRow> | null {
  const around = r.around();
  return around && isRowOfColumns(around) ? columnOfRow(around) : null;
}

const flexBasis: Sized = (r) => {
  if (isCell(r)) return undefined;
  if (!inItems(layoutAround(r)) || isOut(r)) return undefined;
  if (columnAround(r) === 'even') return 0;
  if (r.word('flex-basis')) return 'auto';
  const size = r.size('flex-basis');
  // in a column that is as high as what is in it, a share of the height is none, and an item without any height shows nothing
  if (size && ('share' in size || ('points' in size && size.points === 0)) && layoutAround(r) === 'column' && !r.at.isHeld()) return 'auto';
  if (size && 'share' in size && size.share === 0) return 0;
  const parts = r.apart('flex-basis');
  return parts ? new Mixed(parts) : r.length('flex-basis');
};

/** The sizes of a box, each by its property in CSS. */
export const SIZES = {
  width: extent('width'), height: extent('height'), 'min-width': limit('min-width'), 'max-width': limit('max-width'), 'min-height': limit('min-height'), 'max-height': limit('max-height'), 'flex-basis': flexBasis,
} as const satisfies Readonly<Record<string, Sized>>;

/**
 * On the web every flex item gives way when there is too little room, down to the size of its longest word; on a phone
 * none does unless it says so, and one that does may lose everything. So it is said where the web shows it: beside
 * others in a row, and in a column only for a box that hides or scrolls what does not fit.
 */
const flexShrink: NativeProperty = (r) => {
  const layout = layoutAround(r);
  if (isOut(r)) return undefined;
  // a grid with a height does not grow with something that hides or scrolls what does not fit
  if (layout === 'grid') return r.word('overflow-y') !== 'visible' || r.points('min-height') === 0 ? 1 : undefined;
  if (!inItems(layout)) return undefined;
  if (isCell(r)) return r.size('width') ? 0 : 1;
  const value = r.number('flex-shrink');
  const own = r.winner('flex-shrink') !== null;
  if (value === 0 || typeof value !== 'number') return own ? value : 0;
  if (layout === 'row') return isRigid(r) ? 0 : value;
  const [basis] = r.value('flex-basis');
  if (own && !onlyWord(r.value('flex-basis')) && basis && (layout !== 'column' || r.at.isHeld())) return value;
  const giveWay = layout === 'column' ? r.word('overflow-y') !== 'visible' || r.points('min-height') === 0 : own;
  return giveWay ? value : 0;
};

/** What stands in an element when that is one word and nothing else: `<button>Go</button>`. */
function onlyWordIn({ children }: t.JSXElement): boolean {
  const parts = children.flatMap((c) => (c.type === 'JSXText' ? (c.value.trim() ? [/^\s*\n|\n\s*$/.test(c.value) ? c.value.trim() : c.value] : /\n/.test(c.value) || !c.value ? [] : [' ']) : c.type === 'JSXExpressionContainer' && c.expression.type === 'StringLiteral' ? [c.expression.value] : c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression' ? [] : [' ']));
  return parts.length > 0 && !/[\s-]/.test(parts.join(''));
}

/** Whether an item cannot get narrower in a browser: a picture with a size, a word, a line that does not wrap. */
function isRigid(r: Reading): boolean {
  if (r.word('overflow-x') !== 'visible' || r.points('min-width') === 0) return false;
  const { element } = r.at;
  if (/^(?:svg|img|video|canvas|input)$/.test(element.tag ?? '')) return r.points('width') !== null;
  if (!element.source || !element.file) return false;
  // `w-full` beside another gives way down to what is in it
  const wide = r.size('width') ?? r.size('flex-basis');
  if (wide && 'share' in wide && wide.share) return false;
  if (r.word('white-space') === 'nowrap' || (onlyWordIn(element.source.node) && !/^break-/.test(r.word('word-break')) && r.word('overflow-wrap') !== 'anywhere')) return true;
  // a box around things that cannot, and nothing else
  const slots = element.file.childrenOf(element);
  const words = element.source.node.children.some((c) => (c.type === 'JSXText' && c.value.trim()) || (c.type === 'JSXExpressionContainer' && c.expression.type === 'StringLiteral'));
  if (words || !slots.length) return false;
  return slots.every((s) => s.element && s.element.source && isRigid(r.with(s.element)));
}

const alignSelf: NativeProperty = (r) => {
  const layout = layoutAround(r);
  const { element } = r.at;
  if (isOut(r)) return undefined;
  if (marginsFor(r)) return 'stretch';
  const said = alignment(r, inItems(layout) ? 'align-self' : 'justify-self');
  if (layout !== 'block' && said && said !== 'auto') return CROSS[said];
  const across = layout === 'row' ? 'height' : 'width';
  const auto = across === 'width' ? isAuto(r, 'margin-left') || isAuto(r, 'margin-right') : isAuto(r, 'margin-top') || isAuto(r, 'margin-bottom');
  if (auto || !element.parent) return undefined;
  // `w-fit`: its own size, not that of what is around it
  const fits = /^(?:fit-content|max-content|min-content)$/.test(r.word(across));
  const around = r.with(element.parent);
  if (layout === 'block') {
    // a tag that is picked when it runs is a block, as those people pick from are: `as ?? 'h2'`
    const inline = (pageTag(element) !== null || r.winner('display') !== null) && /^inline/.test(r.word('display'));
    if (!inline && !fits) return undefined;
    // an inline box stands where the text of its line stands
    return inline ? (CROSS[textSide(around)] ?? 'flex-start') : 'flex-start';
  }
  if (fits && (layout === 'row' || layout === 'column') && CROSS[alignment(around, 'align-items')] === 'stretch') return 'flex-start';
  return undefined;
};

const textSide = (r: Reading): string => ({ center: 'center', right: 'end', end: 'end' })[r.word('text-align')] ?? 'start';

function gap(property: 'row-gap' | 'column-gap'): NativeProperty {
  return (r) => {
    const spacing = r.at.gives();
    const more = spacing?.gap === property ? spacing.points : 0;
    const own = (isFlex(r) || isGrid(r) || loose(r)) && r.winner(property) ? (r.word(property) ? 0 : r.length(property)) : undefined;
    return more && (own === undefined || typeof own === 'number') ? (own ?? 0) + more : own;
  };
}

const borderWidth = (r: Reading, css: string): NativeValue | undefined => {
  if (/^(?:none|hidden)$/.test(r.word(css.replace('width', 'style')))) return 0;
  const named = { thin: 1, medium: 3, thick: 5 }[r.word(css)];
  return named ?? r.length(css);
};

/** A colour of an edge that is not drawn says nothing. */
const borderColour = (r: Reading, css: string): NativeValue | undefined => {
  const width = borderWidth(r, css.replace('color', 'width'));
  if (loose(r)) return r.winner(css) ? r.colour(css) : undefined;
  return width === 0 || width === undefined ? undefined : r.colour(css);
};

const borderStyle: NativeProperty = (r) => {
  const styles = SIDES.filter((s) => loose(r) || borderWidth(r, `border-${s}-width`)).map((s) => r.word(`border-${s}-style`));
  const found = styles.find((s) => s === 'dashed' || s === 'dotted');
  return found ?? (styles.length ? 'solid' : undefined);
};

const overflow: NativeProperty = (r) => {
  const [x, y] = [r.word('overflow-x'), r.word('overflow-y')];
  if (x === 'visible' && y === 'visible') return 'visible';
  return 'hidden';
};

/** Said of the element itself: what a parent says of it a phone does to everything inside by itself. */
const isInvisible = (r: Reading): boolean => r.winner('visibility') !== null && /^(?:hidden|collapse)$/.test(r.word('visibility'));

const opacity: NativeProperty = (r) => (isInvisible(r) ? 0 : r.number('opacity'));

/**
 * On the web a box that takes no touches hands that on, and something inside can take them again. On a phone `none` holds
 * for everything inside, whatever that says: a box with such a thing in it is `box-none`, and the others in it say `none`.
 */
const pointerEvents: NativeProperty = (r) => {
  if (isInvisible(r)) return 'none';
  const isOwn = r.winner('pointer-events') !== null;
  if (r.word('pointer-events') !== 'none') return isOwn ? 'auto' : undefined;
  const { element, part } = r.at;
  if (isOwn || r.at.takesAgain(r.setBy('pointer-events').at.element)) return !part && r.at.takesAgain(element) ? 'box-none' : 'none';
  return undefined;
};

const aspectRatio: NativeProperty = (r) => {
  const value = r.value('aspect-ratio').filter((p) => word(p) !== 'auto');
  const [a, , b] = value;
  if (a?.type === 'code') return a.around ? r.number('aspect-ratio') : codeValue(a.code);
  if (a?.type !== 'number') return undefined;
  return b?.type === 'number' ? round(a.value / b.value) : a.value;
};

const radius = (r: Reading, css: string): NativeValue | undefined => {
  if (!r.value(css).length) return undefined;
  const [only] = r.value(css);
  // `min(var(--r), 50%)`: corners that meet are made smaller together anyway, on the web and on a phone
  if (only?.type === 'call' && only.name === 'min') {
    const left = byComma(only.args).filter(([one, more]) => more || !(one?.type === 'number' && one.unit === '%' && one.value >= 50));
    const [own] = left;
    if (left.length === 1 && own && byComma(only.args).length > 1) {
      const size = r.sizeOf(own.length === 1 ? own[0] : { type: 'call', name: 'calc', args: own }, css);
      if (size && 'points' in size) return round(size.points);
      if (size && 'code' in size) return codeValue(size.code);
    }
  }
  const size = r.size(css);
  // a corner as round as it can be: any radius that is larger than every box
  return size && 'points' in size && size.points > 9999 ? 9999 : r.length(css);
};

const CORNERS: readonly [string, string, string][] = [
  ['borderTopLeftRadius', 'borderTopStartRadius', 'border-top-left-radius'],
  ['borderTopRightRadius', 'borderTopEndRadius', 'border-top-right-radius'],
  ['borderBottomRightRadius', 'borderBottomEndRadius', 'border-bottom-right-radius'],
  ['borderBottomLeftRadius', 'borderBottomStartRadius', 'border-bottom-left-radius'],
];

const outline = (property: string): NativeProperty => (r) => {
  if (/^(?:none|hidden|)$/.test(r.word('outline-style')) || !r.winner('outline-width')) return undefined;
  if (property === 'outline-color') return r.colour(property);
  if (property === 'outline-style') return /^(?:dashed|dotted)$/.test(r.word(property)) ? r.word(property) : 'solid';
  return r.length(property);
};

const zIndex: NativeProperty = (r) => {
  if (r.word('z-index') === 'auto' && isPlaced(r) && r.at.isRaised()) return 1;
  if (r.word('z-index') === 'auto') return r.winner('z-index') ? 'auto' : undefined;
  return loose(r) || isPlaced(r) || inItems(layoutAround(r)) ? r.number('z-index') : undefined;
};

/** A sum that is worked out when the app runs, as a number with its unit: `${100 / n}%` is a share, any other number is points. */
function inUnit(code: t.Expression): Part | null {
  const [share] = t.isTemplateLiteral(code) && code.expressions.length === 1 && code.quasis.map((q) => q.value.raw).join('|') === '|%' ? code.expressions : [];
  if (t.isExpression(share)) return { type: 'code', code: share, unit: '%' };
  // what a helper reads may be a text with a unit already
  return t.isTemplateLiteral(code) || t.isCallExpression(code) ? null : { type: 'code', code, unit: 'px' };
}

/** A length that hangs on a text only the running app has, as its points; null for one that may be a share. */
function readPoints(r: Reading, css: string, part: Part): Part | null {
  const read = usesShare(part) ? null : running(r, css, [part], 'cssPoints');
  return isCode(read) && t.isCallExpression(read.code) ? { type: 'code', code: read.code, unit: 'px' } : null;
}

/** Where a gradient lies and how large it is, for one that is drawn. */
export function behind(r: Reading, css: 'background-size' | 'background-position' | 'background-repeat', drawn = backgroundImage(r)): NativeValue | undefined {
  if (drawn === undefined || drawn === 'none') return undefined;
  const parts = r.value(css);
  const settled = parts.map((part): Part | null => {
    // a gradient has no shape of its own, so that `cover` is all of the box, as `auto` is
    if (css === 'background-size' && part.type === 'word' && /^(?:cover|contain)$/i.test(part.text)) return { type: 'word', text: 'auto' };
    if (part.type !== 'number' && part.type !== 'call') return part;
    const size = r.sizeOf(part, css);
    if (size && 'points' in size) return { type: 'number', value: round(size.points), unit: 'px' };
    if (size && 'share' in size) return { type: 'number', value: round(size.share), unit: '%' };
    return size && 'code' in size ? (inUnit(size.code) ?? readPoints(r, css, part)) : null;
  });
  if (settled.some((part) => part === null)) return r.lose(css, 'a phone takes points or shares of the box here');
  // `${x}% 0`: a place that is only known when it runs stays in the text
  if (hasCode(settled as Part[])) return asText(r, settled as Part[]) ?? r.lose(css, 'it is put together when it runs, from parts that cannot be read');
  const value = printValue(settled as Part[]);
  return css === 'background-position' && /^(?:0% 0%|0% 0px|0px 0%|0px 0px|left top|top left|0%)$/.test(value) ? '0% 0%' : value || undefined;
}

export const BOX: ReadonlyMap<string, NativeProperty> = new Map<string, NativeProperty>([
  ['display', (r) => (/^(?:none|contents)$/.test(r.word('display')) ? r.word('display') : 'flex')],
  ['position', (r) => (isOut(r) ? 'absolute' : r.at.isBetween() ? 'static' : 'relative')],
  ...edge('#', (s) => s, inset),
  // said of a box, it holds for what is in it, its text too; the direction of the app holds where nobody says one
  ['direction', (r) => (r.winner('direction') && /^(?:ltr|rtl)$/.test(r.word('direction')) ? r.word('direction') : undefined)],
  ['zIndex', zIndex],
  ['flexDirection', flexDirection],
  ['flexWrap', (r) => (isLine(r) ? 'wrap' : isFlex(r) || loose(r) ? r.word('flex-wrap') || undefined : undefined)],
  ['justifyContent', justifyContent],
  ['alignItems', alignItems],
  ['alignContent', (r) => (wraps(r) && r.winner('align-content') ? (alignment(r, 'align-content') === 'stretch' ? 'stretch' : MAIN[alignment(r, 'align-content')]) : undefined)],
  ['rowGap', gap('row-gap')],
  ['columnGap', gap('column-gap')],
  ['flexGrow', flexGrow],
  ['flexShrink', flexShrink],
  ['flexBasis', alone('flex-basis', flexBasis)],
  ['alignSelf', alignSelf],
  ['aspectRatio', aspectRatio],
  ['width', alone('width', SIZES.width)],
  ['height', alone('height', SIZES.height)],
  ['minWidth', alone('min-width', SIZES['min-width'])],
  ['maxWidth', alone('max-width', SIZES['max-width'])],
  ['minHeight', alone('min-height', SIZES['min-height'])],
  ['maxHeight', alone('max-height', SIZES['max-height'])],
  ['boxSizing', (r) => (!loose(r) && r.word('box-sizing') === 'content-box' && (r.size('width') ?? r.size('height')) ? 'content-box' : undefined)],
  ...edge('margin#', (s) => `margin-${s}`, margin),
  ...edge('padding#', (s) => `padding-${s}`, (r, css) => r.length(css)),
  ...edge('border#Width', (s) => `border-${s}-width`, borderWidth),
  ['borderStyle', borderStyle],
  ...edge('border#Color', (s) => `border-${s}-color`, borderColour),
  ...CORNERS.flatMap(([plain, logical, css]): [string, NativeProperty][] => [
    [plain, (r) => (isLogical(r.winner(css)?.applied.name ?? '') ? undefined : radius(r, css))],
    [logical, (r) => (isLogical(r.winner(css)?.applied.name ?? '') ? radius(r, css) : undefined)],
  ]),
  ['outlineWidth', outline('outline-width')],
  ['outlineStyle', outline('outline-style')],
  ['outlineColor', outline('outline-color')],
  ['outlineOffset', outline('outline-offset')],
  ['backgroundColor', backgroundColour],
  ['backgroundImage', backgroundImage],
  ['backgroundSize', (r) => behind(r, 'background-size')],
  ['backgroundPosition', (r) => behind(r, 'background-position')],
  ['backgroundRepeat', (r) => behind(r, 'background-repeat')],
  ['opacity', opacity],
  ['overflow', overflow],
  ['boxShadow', (r) => boxShadow(r)],
  ['filter', filter],
  ['mixBlendMode', (r) => r.word('mix-blend-mode') || undefined],
  ['isolation', (r) => (r.word('isolation') === 'isolate' || r.at.isApart() ? 'isolate' : undefined)],
  ['transform', transform],
  ['transformOrigin', transformOrigin],
  ['backfaceVisibility', (r) => r.word('backface-visibility') || undefined],
  ['pointerEvents', pointerEvents],
]);

/** What React Native does by itself: a style that says so says nothing. */
export const DEFAULTS: Readonly<Record<string, string>> = {
  display: '"flex"', position: '"relative"', flexDirection: '"column"', flexWrap: '"nowrap"', justifyContent: '"flex-start"', alignItems: '"stretch"', alignContent: '"flex-start"', rowGap: '0', columnGap: '0',
  flexGrow: '0', flexShrink: '0', flexBasis: '"auto"', width: '"auto"', height: '"auto"', zIndex: '"auto"', top: '"auto"', right: '"auto"', bottom: '"auto"', left: '"auto"', start: '"auto"', end: '"auto"', minWidth: '0', minHeight: '0',
  borderStyle: '"solid"', backgroundColor: '"transparent"', backgroundImage: '"none"', backgroundSize: '"auto"', backgroundPosition: '"0% 0%"', backgroundRepeat: '"repeat"', opacity: '1', overflow: '"visible"', boxShadow: '"none"', filter: '"none"', mixBlendMode: '"normal"', transform: '[]', pointerEvents: '"auto"', backfaceVisibility: '"visible"',
  marginTop: '0', marginRight: '0', marginBottom: '0', marginLeft: '0', marginStart: '0', marginEnd: '0', paddingTop: '0', paddingRight: '0', paddingBottom: '0', paddingLeft: '0', paddingStart: '0', paddingEnd: '0',
  borderTopWidth: '0', borderRightWidth: '0', borderBottomWidth: '0', borderLeftWidth: '0', borderStartWidth: '0', borderEndWidth: '0',
  borderTopLeftRadius: '0', borderTopRightRadius: '0', borderBottomRightRadius: '0', borderBottomLeftRadius: '0', borderTopStartRadius: '0', borderTopEndRadius: '0', borderBottomEndRadius: '0', borderBottomStartRadius: '0',
};
