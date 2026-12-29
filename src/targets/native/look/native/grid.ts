import { only, quantity, type Quantity } from '../css/quantity.js';
import { byComma, onlyWord, round, word, type Part } from '../css/value.js';
import type { Reading } from './reading.js';
import { running } from './running.js';
import { codeValue, hasCode, numberOf, type NativeValue } from './values.js';

/**
 * `display: grid` in the terms of the output's Grid and Cell (native-runtime/look-grid). A grid of one column is not one
 * of them: things under each other with a gap are what a View does.
 */
type Track = number | string;
const AUTO = 'auto';
const share = (fr: number): Track => `${round(fr)}fr`;
const isShare = (track: Track): boolean => typeof track === 'string' && track !== AUTO;

const isGrid = (r: Reading): boolean => /grid$/.test(r.word('display'));
const isNone = (value: readonly Part[]): boolean => !value.length || /^(?:none|auto|initial|unset|revert|revert-layer)$/.test(onlyWord(value) ?? '');
const flowsAcross = (r: Reading): boolean => r.value('grid-auto-flow').some((p) => word(p) === 'column');

/** `grid-flow-col` without columns of its own puts everything into one row. */
export const isRowOfColumns = (r: Reading): boolean => isGrid(r) && flowsAcross(r) && isNone(r.value('grid-template-columns')) && isNone(r.value('grid-template-rows'));

/** Whether the columns of such a row are all as wide as each other (`auto-cols-fr`), or share what their content leaves. */
export function columnOfRow(r: Reading): 'even' | 'shared' | 'own' {
  const size = r.value('grid-auto-columns');
  if (size.some((p) => unitOf(p) === 'fr' || (p.type === 'call' && p.args.some((a) => unitOf(a) === 'fr')))) return 'even';
  const across = onlyWord(r.value('justify-content')) ?? 'normal';
  return isNone(size) && /^(?:normal|stretch|)$/.test(across) && r.word('display') === 'grid' ? 'shared' : 'own';
}

const unitOf = (p: Part): string | null => (p.type === 'number' ? p.unit : null);

/** The names of lines, which only say where things go. */
function withoutNames(parts: readonly Part[]): Part[] {
  let depth = 0;
  return parts.filter((p) => {
    const mark = word(p);
    if (mark === '[') depth++;
    if (mark === ']') depth--;
    return !depth && mark !== ']';
  });
}

type Sized = Track | { lost: string };
const lost = (why: string): Sized => ({ lost: why });

function track(r: Reading, part: Part, css: string): Sized {
  if (part.type === 'word') {
    if (/^(?:auto|min-content|max-content)$/.test(part.text)) return AUTO;
    return lost(part.text === 'subgrid' ? 'a grid inside a grid does not follow its columns on a phone' : `"${part.text}" is no size of a column a phone can lay out`);
  }
  if (part.type === 'code') return lost('the sizes of its columns are put together when it runs');
  if (part.type === 'number' && part.unit === 'fr') return share(part.value);
  if (part.type === 'number' && part.unit === '%') return share(part.value / 100);
  if (part.type === 'call' && part.name === 'fit-content') return AUTO;
  if (part.type === 'call' && part.name === 'minmax') {
    const [least = [], most = []] = byComma(part.args);
    const [from, to] = [least[0], most[0]];
    // the most a column may be is what it is while there is room; the least only counts when there is none
    const made = to ? track(r, to, css) : lost('it has no size');
    if (made === AUTO && from && typeof track(r, from, css) === 'number') return track(r, from, css);
    return made;
  }
  const size = r.sizeOf(part, css);
  return size && 'points' in size ? round(size.points) : lost('one of its columns is a share of the window or of what is around it with points added');
}

/** Whole numbers a `repeat()` is given, and expressions of the source that are one. */
interface Repeat {
  count: number | 'fit' | 'fill' | Extract<Part, { type: 'code' }>;
  parts: readonly Part[];
}

function repeat(part: Part): Repeat | null {
  if (part.type !== 'call' || part.name !== 'repeat') return null;
  const [first = [], ...rest] = byComma(part.args);
  const [count] = first;
  const parts = withoutNames(rest.flatMap((r, i) => (i ? [{ type: 'comma' } as const, ...r] : [...r])));
  if (count?.type === 'number') return { count: count.value, parts };
  if (count?.type === 'code') return { count, parts };
  const key = count ? word(count) : null;
  return key === 'auto-fit' || key === 'auto-fill' ? { count: key === 'auto-fit' ? 'fit' : 'fill', parts } : null;
}

/** The narrowest a column of `repeat(auto-fit, minmax(240px, 1fr))` gets; `min(240px, 100%)` is the same on a phone. */
function narrowest(r: Reading, parts: readonly Part[]): number | null {
  const [size] = parts;
  const from = size?.type === 'call' && size.name === 'minmax' ? byComma(size.args)[0]?.[0] : size;
  if (!from || parts.length !== 1) return null;
  const points = (q: Quantity | null): number | null => (!q ? null : q.kind === 'min' ? (q.of.map(points).find((p) => p !== null) ?? null) : only(q, 'px'));
  return points(quantity(from, r.measures()));
}

/** Columns of which the source does not say how many there are: a number it works out, or as many as fit. */
type Counted = { count: NativeValue } | { least: number; fit: boolean };
const isCounted = (made: readonly Track[] | Counted): made is Counted => !Array.isArray(made);

function tracks(r: Reading, css: 'grid-template-columns' | 'grid-template-rows'): readonly Track[] | Counted | undefined {
  const parts = withoutNames(r.value(css));
  const out: Track[] = [];
  const lose = (why: string): undefined => r.lose(css, why);
  for (const part of parts) {
    const repeated = repeat(part);
    if (repeated && typeof repeated.count !== 'number') {
      if (parts.length !== 1) return lose('columns that repeat as often as they fit cannot stand beside others on a phone');
      if (typeof repeated.count === 'object') return isEven(r, repeated.parts, css) ? { count: codeValue(repeated.count.around ? numberOf(repeated.count.code, 1) : repeated.count.code) } : lose('how often its columns repeat is only known when it runs, and they are not all the same');
      const points = narrowest(r, repeated.parts);
      if (points === null) return lose('a phone cannot tell how many of these columns fit');
      return { least: round(points), fit: repeated.count === 'fit' };
    }
    const own = repeated ? repeated.parts : [part];
    for (let i = 0; i < (repeated ? (repeated.count as number) : 1); i++) {
      for (const one of own) {
        const made = track(r, one, css);
        if (typeof made === 'object') return lose(made.lost);
        out.push(made);
      }
    }
  }
  return out;
}

/**
 * Whether the sizes of tracks are put together when the app runs (`minmax(0, 1fr) ${columns}`), where a helper reads all
 * of them. How often one kind of column repeats is a number, and as many as fit is measured: neither is one of these.
 */
function isRead(parts: readonly Part[]): boolean {
  const all = parts.map((part) => ({ part, repeated: repeat(part) }));
  if (all.some(({ repeated }) => typeof repeated?.count === 'string')) return false;
  return all.some(({ part, repeated }) => (repeated ? hasCode(repeated.parts) || (typeof repeated.count === 'object' && parts.length > 1) : hasCode([part])));
}

const isEven = (r: Reading, parts: readonly Part[], css: string): boolean => {
  const made = parts.map((p) => track(r, p, css));
  const [only] = made;
  return made.length === 1 && typeof only !== 'object' && only !== undefined && isShare(only);
};

/** How many columns there are when they are all the same, else what each is; undefined for as many as fit. 1 for anything that is no grid. */
export function columns(r: Reading): NativeValue | undefined {
  if (!isGrid(r)) {
    if (/flex$/.test(r.word('display')) && !r.word('flex-direction').startsWith('column')) r.lose('display', 'on some screens it is a row and on others a grid, and the row is laid out as a grid of one column: make both a grid');
    return 1;
  }
  if (isNone(r.value('grid-template-columns'))) {
    const [named] = areasOf(r);
    if (named && named.length > 1) return named.map(() => AUTO);
    if (flowsAcross(r) && !isNone(r.value('grid-template-rows'))) r.lose('grid-auto-flow', 'a grid is filled row by row on a phone: give it columns instead of rows');
    return 1;
  }
  const parts = withoutNames(r.value('grid-template-columns'));
  if (isRead(parts)) return running(r, 'grid-template-columns', parts, 'cssTracks') ?? 1;
  const made = tracks(r, 'grid-template-columns');
  if (!made) return 1;
  if (isCounted(made)) return 'count' in made ? made.count : undefined;
  const [first = AUTO] = made;
  return isShare(first) && made.every((t) => t === first) ? made.length : made;
}

/** The least width of columns of which there are as many as fit. */
function counted(r: Reading): Extract<Counted, { least: number }> | null {
  const made = isGrid(r) && !isNone(r.value('grid-template-columns')) && !isRead(withoutNames(r.value('grid-template-columns'))) ? tracks(r, 'grid-template-columns') : undefined;
  return made && isCounted(made) && 'least' in made ? made : null;
}
export const least = (r: Reading): NativeValue | undefined => counted(r)?.least;
export const fit = (r: Reading): NativeValue | undefined => counted(r)?.fit || undefined;

export function rows(r: Reading): NativeValue | undefined {
  if (!isGrid(r) || flowsAcross(r) || isNone(r.value('grid-template-rows'))) return undefined;
  const parts = withoutNames(r.value('grid-template-rows'));
  if (isRead(parts)) return running(r, 'grid-template-rows', parts, 'cssTracks');
  const made = tracks(r, 'grid-template-rows');
  // rows as high as what is in them are what a grid has by itself
  return made && !isCounted(made) && made.some((one) => one !== AUTO) ? made : undefined;
}

export function autoRows(r: Reading): NativeValue | undefined {
  const parts = r.value('grid-auto-rows');
  if (!isGrid(r) || isNone(parts)) return undefined;
  const [first] = parts;
  const made = first ? track(r, first, 'grid-auto-rows') : AUTO;
  if (typeof made === 'number') return made;
  return made === AUTO ? undefined : r.lose('grid-auto-rows', 'each row is as high as what is in it on a phone: give the rows a height in points');
}

/** Whether an element needs the Grid of the output by what it says itself; a View puts things under each other alone. */
export const hasCells = (r: Reading): boolean => isGrid(r) && !isRowOfColumns(r) && (columns(r) !== 1 || rows(r) !== undefined || autoRows(r) !== undefined);

/** Whether an element says which row it stands in: two may be put in the same place, over each other. */
export const isPinned = (r: Reading): boolean => nameOn(r, 'row') !== null || placeOn(r, 'row', null).start !== null;

/** `grid-template-areas`: the names of each row. */
function areasOf(r: Reading | null): string[][] {
  if (!r || !isGrid(r)) return [];
  return r.value('grid-template-areas').flatMap((p) => (p.type === 'string' ? [p.text.trim().split(/\s+/)] : []));
}

/** The lines a named part of a grid lies between: `grid-area: nav`. */
function areaOf(name: string, axis: 'column' | 'row', parent: Reading | null): Place | null {
  const cells = areasOf(parent).flatMap((row, y) => row.flatMap((one, x) => (one === name ? [axis === 'column' ? x : y] : [])));
  if (!cells.length) return null;
  const [from, to] = [Math.min(...cells), Math.max(...cells)];
  return { start: from + 1, span: to - from + 1 };
}

/** The name a child of a grid gives as its place. */
function nameOn(r: Reading, axis: 'column' | 'row'): string | null {
  const [first, ...more] = r.value(`grid-${axis}-start`);
  const name = first && !more.length ? word(first) : null;
  return name === null || /^(?:auto|span|initial|unset|inherit|revert|revert-layer)$/.test(name) ? null : name;
}

/** Where a child of a grid stands and how much of it it covers. */
interface Place {
  start: number | null;
  span: number | 'full';
}

function placeOn(r: Reading, axis: 'column' | 'row', lines: number | null): Place {
  const read = (side: 'start' | 'end'): { line: number | null; span: number | null } => {
    const parts = r.value(`grid-${axis}-${side}`);
    const number = parts.find((p) => p.type === 'number');
    const value = number?.type === 'number' ? number.value : null;
    return parts.some((p) => word(p) === 'span') ? { line: null, span: value ?? 1 } : { line: value, span: null };
  };
  const [from, to] = [read('start'), read('end')];
  // lines are counted from the end with a minus: `1 / -1` is all of it
  const at = (line: number | null): number | null => (line === null || line > 0 ? line : lines === null ? null : lines + 2 + line);
  const [start, end] = [at(from.line), at(to.line)];
  if (from.line === 1 && to.line === -1) return { start: null, span: 'full' };
  if (start !== null && end !== null) return { start: Math.min(start, end), span: Math.max(1, Math.abs(end - start)) };
  const span = from.span ?? to.span ?? 1;
  if (start !== null) return { start, span };
  if (end !== null) return { start: Math.max(1, end - span), span };
  return { start: null, span };
}

const linesOf = (value: NativeValue | undefined): number | null => (typeof value === 'number' ? value : Array.isArray(value) ? value.length : null);

/** What a Cell says of a child of a grid, in the world of its parent. */
export function cellOf(r: Reading, parent: Reading | null): Record<'span' | 'rows' | 'column' | 'row', NativeValue | undefined> & { out: true | undefined } {
  const none = { span: undefined, rows: undefined, column: undefined, row: undefined, out: undefined };
  // what is out of the flow, or not there, takes no place in the grid
  if (/^(?:absolute|fixed)$/.test(r.word('position')) || r.word('display') === 'none') return { ...none, out: true };
  const placed = (axis: 'column' | 'row', lines: number | null): Place => {
    const name = nameOn(r, axis);
    if (name === null) return placeOn(r, axis, lines);
    const area = areaOf(name, axis, parent);
    if (!area) r.lose(`grid-${axis}-start`, `the grid around it has no part with the name "${name}" that can be seen from here, so it stands where it is written: name it in grid-template-areas of the element right around it`);
    return area ?? { start: null, span: 1 };
  };
  const across = placed('column', parent && linesOf(columns(parent)));
  const down = placed('row', parent && linesOf(rows(parent)));
  return {
    out: undefined,
    span: across.span === 1 ? undefined : across.span,
    column: across.start ?? undefined,
    rows: down.span === 1 || down.span === 'full' ? undefined : down.span,
    row: down.start ?? undefined,
  };
}
