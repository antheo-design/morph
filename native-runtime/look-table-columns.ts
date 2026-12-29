/** What the cells of a column, and its `<col>`, say about how wide it is. Sizes are in points, padding and borders included. */
export interface Column {
  /** as narrow as it can be: its longest word */
  min: number;
  /** as wide as what is in it when no line wraps */
  max: number;
  /** the width it was given */
  fixed?: number;
  /** its share of the table, 0 to 1 */
  share?: number;
}

/** A cell that covers more than one column. */
export interface Wide {
  from: number;
  span: number;
  min: number;
  max: number;
}

const sum = (list: readonly number[]): number => list.reduce((all, one) => all + one, 0);

/**
 * How wide each column of a table is, as browsers share out its width (CSS Tables 3, "distributing width to columns"):
 * every column has at least its longest word, then those with a share of the table get it, then those with a width, then
 * those that are as wide as what is in them, and what is left goes to these last by how wide they are.
 */
export function columnWidths(said: readonly Column[], wide: readonly Wide[], room: number, hugs: boolean): number[] {
  const columns = said.map((column) => ({ ...column, max: Math.max(column.min, column.fixed ?? column.max) }));
  for (const cell of [...wide].sort((a, b) => a.span - b.span)) stretch(columns, cell);
  const { shares, left } = sharesOf(columns);
  return shareOut(columns, Math.max(sum(columns.map((c) => c.min)), hugs ? Math.min(room, natural(columns, shares, left)) : room));
}

/** The shares of the columns, cut where the table is full, and what is left for the others. */
function sharesOf(columns: readonly Column[]): { shares: (number | undefined)[]; left: number } {
  let left = 1;
  const shares = columns.map(({ share }) => {
    if (share === undefined) return undefined;
    const own = Math.min(share, left);
    left -= own;
    return own;
  });
  return { shares, left };
}

function shareOut(columns: readonly Column[], width: number): number[] {
  const { shares } = sharesOf(columns);
  const shared = columns.map((c, at) => Math.max(c.min, (shares[at] ?? 0) * width));
  const given = columns.map((c, at) => (shares[at] === undefined && c.fixed !== undefined ? c.max : (shared[at] ?? 0)));
  const full = columns.map((c, at) => (shares[at] === undefined ? c.max : (shared[at] ?? 0)));
  const steps = [columns.map((c) => c.min), shared, given, full];
  for (let at = 1; at < steps.length; at++) {
    const [from = [], to = []] = [steps[at - 1], steps[at]];
    if (sum(to) < width) continue;
    const part = sum(to) > sum(from) ? (width - sum(from)) / (sum(to) - sum(from)) : 0;
    return from.map((one, i) => one + ((to[i] ?? one) - one) * part);
  }
  return grow(full, columns.map((c, at) => (shares[at] !== undefined ? 'share' : c.fixed !== undefined ? 'fixed' : 'own')), shares, width - sum(full));
}

/** `table-layout: fixed`: the columns are as wide as they say, whatever is in them, and the others share what is left. */
export function fixedWidths(said: readonly Pick<Column, 'fixed' | 'share'>[], room: number): number[] {
  const given = sum(said.map(({ fixed }) => fixed ?? 0));
  const shares = sum(said.map(({ fixed, share }) => (fixed === undefined ? (share ?? 0) : 0)));
  // shares give way to widths
  const part = Math.min(room, Math.max(0, room - given) / (shares || 1));
  const known = said.map(({ fixed, share }) => fixed ?? (share === undefined ? undefined : share * part));
  const used = sum(known.map((one) => one ?? 0));
  const open = known.filter((one) => one === undefined).length;
  if (open) return known.map((one) => one ?? Math.max(0, room - used) / open);
  return known.map((one = 0) => (used && used < room ? (one * room) / used : one));
}

/** The width of a table that is as wide as what is in it: wide enough for each share to be one. */
function natural(columns: readonly Column[], shares: readonly (number | undefined)[], left: number): number {
  const others = sum(columns.map((c, at) => (shares[at] === undefined ? c.max : 0)));
  const byShare = columns.map((c, at) => (shares[at] ? c.max / (shares[at] ?? 1) : 0));
  return Math.max(sum(columns.map((c) => c.max)), others && left > 0 && left < 1 ? others / left : others && left <= 0 ? Infinity : 0, ...byShare);
}

/** Room that no column asked for. */
function grow(widths: readonly number[], kinds: readonly ('own' | 'fixed' | 'share')[], shares: readonly (number | undefined)[], extra: number): number[] {
  const kind = (['own', 'fixed', 'share'] as const).find((one) => kinds.includes(one));
  const parts = widths.map((width, at) => (kinds[at] !== kind ? 0 : kind === 'share' ? (shares[at] ?? 0) : width));
  const all = sum(parts);
  const count = kinds.filter((one) => one === kind).length;
  return widths.map((width, at) => width + (all ? (extra * (parts[at] ?? 0)) / all : kinds[at] === kind ? extra / count : 0));
}

/** Makes the columns under a wide cell wide enough for it, by the same steps. */
function stretch(columns: Column[], { from, span, min, max }: Wide): void {
  const under = columns.slice(from, from + span);
  for (const [side, size] of [['min', min], ['max', max]] as const) {
    // columns that all have a width keep it, unless a word of the cell would not fit
    if (size <= sum(under.map((c) => c[side])) || (side === 'max' && under.every((c) => c.fixed !== undefined))) continue;
    const widths = shareOut(under, size);
    under.forEach((c, at) => (c[side] = Math.max(c[side], widths[at] ?? 0)));
    for (const c of under) c.max = Math.max(c.min, c.max);
  }
}
