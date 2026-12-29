import { Fragment, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { StyleSheet, useWindowDimensions, View, type HostInstance, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewProps, type ViewStyle } from 'react-native';
import { cell as ofGrid } from './look-cell';
import { listed } from './look-items';
import { AskAgain } from './look-place';
import { TextScope } from './text-scope';

/** The size of a column or a row: points, a share of the room that is left, or what its content needs. */
export type Track = number | `${number}fr` | 'auto';

export interface GridProps extends ViewProps {
  ref?: Ref<HostInstance>;
  children?: ReactNode;
  /** a number is that many columns of the same width; one when nothing is said */
  columns?: number | readonly Track[];
  /** as many columns as fit, none narrower than this */
  least?: number;
  /** with `least`: columns nothing stands in give their room to the others */
  fit?: boolean;
  /** the heights of the rows; those that are not given are as high as what is in them */
  rows?: readonly Track[];
  /** the height of every row that is not given */
  autoRows?: number;
  /** where things stand across their cell (`justify-items`) */
  justify?: ViewStyle['alignItems'];
  style?: StyleProp<ViewStyle>;
  /** what it says about the text inside */
  textStyle?: StyleProp<TextStyle>;
}

export interface CellProps {
  children?: ReactNode;
  /** how many columns and rows it covers; `full` for all columns */
  span?: number | 'full';
  rows?: number;
  /** the column and the row it starts in, counted from 1 */
  column?: number;
  row?: number;
  /** its place among the others, where that is not the one it is written in (`order`) */
  order?: number;
  /** it takes no cell: it is hidden, or lies over the grid where its own style puts it */
  out?: boolean;
}

/** A child of a Grid that covers more than one cell, or stands in a certain one; or of a box that is told the order of its children. */
export function Cell({ children }: CellProps): ReactNode {
  return children;
}

/**
 * `display: grid`, which this version of React Native does not lay out. The columns are shares of the width, so nothing
 * is measured, except to know how many columns fit and how wide a column of its content's width is.
 */
export function Grid({ children, columns, least, fit = false, rows = [], autoRows, justify = 'stretch', style, textStyle, onLayout, ...props }: GridProps): ReactNode {
  const box = StyleSheet.flatten(style) ?? {};
  // the gaps and what stands where in a cell are said below; the rest of the style is about the box itself
  const { gap, rowGap, columnGap, alignItems = 'stretch', justifyContent, ...own } = box;
  const across = points(columnGap ?? gap);
  const down = points(rowGap ?? gap);
  const screen = useWindowDimensions();
  const [width, setWidth] = useState<number | null>(null);
  const isCounted = columns === undefined && least !== undefined;
  const all = flat(children);
  const items = all.filter((item) => !item.cell.out);
  const inside = (width ?? screen.width) - aside(box, 'Left') - aside(box, 'Right');
  const fits = isCounted ? Math.max(1, Math.floor((inside + across) / (least + across))) : 1;
  const count = columns ?? (fit ? Math.max(1, Math.min(fits, items.length)) : fits);
  const tracks: readonly Track[] = typeof count === 'number' ? Array.from({ length: count }, () => '1fr' as const) : count;
  const cells = place(items, tracks.length);
  const isEven = tracks.every((track) => track === '1fr') && !rows.length && cells.every((cell) => cell.rows === 1) && !isPiled(cells);
  const layout = (event: LayoutChangeEvent): void => {
    onLayout?.(event);
    if (isCounted) setWidth(event.nativeEvent.layout.width);
  };
  const cell: ViewStyle = { alignItems: justify, justifyContent: DOWN[alignItems] };
  const content = isEven ? (
    <Even cells={cells} columns={tracks.length} across={across} height={autoRows} cell={cell} style={{ rowGap: down, alignContent: justifyContent ?? 'stretch' }} />
  ) : (
    <Block area={{ from: 0, to: tracks.length, top: 0, bottom: Math.max(rows.length, ...cells.map((c) => c.row + c.rows)) }} cells={cells} sizes={{ tracks, rows, autoRows, across, down, cell, grows: justifyContent === undefined, isHigh: hasHeight(box) }} />
  );
  return (
    <View {...props} onLayout={isCounted ? layout : onLayout} style={[own, styles.box, { justifyContent }]}>
      <TextScope style={textStyle}>
        <AskAgain>
          {content}
          {all.map(({ key, node, cell: { out } }) => out && <Fragment key={key}>{node}</Fragment>)}
        </AskAgain>
      </TextScope>
    </View>
  );
}

/** Whether some cells were put in the same place. */
const isPiled = (cells: readonly Placed[]): boolean => new Set(cells.map((c) => `${c.row} ${c.column}`)).size < cells.length;

interface Placed {
  key: string;
  node: ReactElement;
  column: number;
  row: number;
  span: number;
  rows: number;
}

/** Where content stands down a cell that is higher than it is. */
const DOWN = { stretch: 'flex-start', baseline: 'flex-start', 'flex-start': 'flex-start', center: 'center', 'flex-end': 'flex-end' } as const;

/**
 * Columns of one width: cells that wrap, so each keeps its place among its siblings, and with it its state, when the
 * number of columns changes. Half of the gap is around every cell and the row is wider by it on both sides.
 */
function Even({ cells, columns, across, height, cell, style }: { cells: readonly Placed[]; columns: number; across: number; height: number | undefined; cell: ViewStyle; style: ViewStyle }): ReactNode {
  // rounded down: three thirds that are a hair too wide would not stand in one row
  const width = (span: number): ViewStyle => ({ position: 'static', width: `${Math.floor((span / columns) * 1e6) / 1e4}%`, paddingHorizontal: across / 2 });
  const out: ReactElement[] = [];
  let next = 0;
  for (const { key, node, row, column, span } of cells) {
    const at = row * columns + column;
    // rows end where they are full, so what is empty is skipped row by row
    for (let empty = next; empty < at; ) {
      const size = Math.min(at - empty, columns - (empty % columns));
      out.push(<View key={`empty ${empty}`} ref={ofGrid} style={width(size)} />);
      empty += size;
    }
    out.push(
      <View key={key} ref={ofGrid} style={[width(span), cell, height !== undefined && { height }]}>
        {node}
      </View>,
    );
    next = at + span;
  }
  return <View ref={ofGrid} style={[styles.even, { marginHorizontal: -across / 2 }, style]}>{out}</View>;
}

interface Area {
  from: number;
  to: number;
  top: number;
  bottom: number;
}

interface Sizes {
  tracks: readonly Track[];
  rows: readonly Track[];
  autoRows: number | undefined;
  across: number;
  down: number;
  cell: ViewStyle;
  /** rows share the height that is left */
  grows: boolean;
  /** the grid has a height of its own, and not that of what is in it */
  isHigh: boolean;
}

interface BlockProps {
  area: Area;
  cells: readonly Placed[];
  sizes: Sizes;
  /** the least width of each column that is as wide as its content, and what tells how wide that is */
  known?: Natural;
}

interface Natural {
  widths: readonly number[];
  tell: (column: number, width: number) => void;
}

/**
 * Part of a grid as boxes in boxes. It is cut where no cell stands across the cut, first between rows, then between
 * columns, until each part is one cell. A cell of two rows beside two cells of one is a row of two parts.
 */
function Block({ area, cells, sizes, known }: BlockProps): ReactNode {
  const [widths, setWidths] = useState<readonly number[]>([]);
  // the widths belong to the whole grid, so the outermost block keeps them
  const natural: Natural = known ?? { widths, tell: (column, width) => setWidths((list) => ((list[column] ?? 0) >= width ? list : Object.assign([...list], { [column]: width }))) };
  const { tracks, across, down } = sizes;
  const part = (one: Area, inner: readonly Placed[]): ReactElement => <Block key={`${one.top} ${one.from}`} area={one} cells={inner} sizes={sizes} known={natural} />;
  const [only] = cells;
  if (only && cells.length === 1 && only.column === area.from && only.column + only.span === area.to && only.row === area.top && only.row + only.rows === area.bottom) {
    const isAlone = tracks[area.from] === 'auto' && area.to - area.from === 1;
    return (
      <View ref={ofGrid} style={[styles.cell, sizes.cell]} onLayout={isAlone ? ({ nativeEvent }) => natural.tell(area.from, nativeEvent.layout.width) : undefined}>
        {only.node}
      </View>
    );
  }
  if (!cells.length) return null;
  const lines = cuts(area.top, area.bottom, (at) => cells.every((c) => at <= c.row || at >= c.row + c.rows));
  if (lines.length > 1) {
    return (
      <View ref={ofGrid} style={[styles.cell, { rowGap: down }]}>
        {lines.map(([top, bottom]) => (
          <View key={top} ref={ofGrid} style={[styles.part, heightOf(top, bottom, sizes)]}>
            {part({ ...area, top, bottom }, cells.filter((c) => c.row >= top && c.row < bottom))}
          </View>
        ))}
      </View>
    );
  }
  const sides = cuts(area.from, area.to, (at) => cells.every((c) => at <= c.column || at >= c.column + c.span));
  if (sides.length > 1) {
    return (
      <View ref={ofGrid} style={[styles.cell, styles.row, { columnGap: across }]}>
        {sides.map(([from, to]) => (
          <View key={from} ref={ofGrid} style={[styles.part, widthOf(from, to, sizes, natural.widths)]}>
            {part({ ...area, from, to }, cells.filter((c) => c.column >= from && c.column < to))}
          </View>
        ))}
      </View>
    );
  }
  const isPile = cells.every((c) => c.rows === 1 || (c.row === only?.row && c.column === only.column && c.rows === only.rows && c.span === only.span));
  if (isPile) {
    // put in the same place on purpose: the first gives the size, the others lie over it
    return (
      <View ref={ofGrid} style={[styles.cell, styles.pile, sizes.cell]}>
        {cells.map(({ key, node }, at) => (at === 0 ? <Fragment key={key}>{node}</Fragment> : <View key={key} ref={ofGrid} pointerEvents="box-none" style={[StyleSheet.absoluteFill, sizes.cell]}>{node}</View>))}
      </View>
    );
  }
  if (__DEV__) console.warn('The cells of this grid stand across each other in a way that boxes in boxes cannot follow, so each stands in one row here.');
  return <Block area={{ ...area, bottom: Math.max(...cells.map((c) => c.row)) + 1 }} cells={cells.map((c) => ({ ...c, rows: 1 }))} sizes={sizes} known={natural} />;
}

/** The parts of a range between the places it can be cut at. */
function cuts(from: number, to: number, isFree: (at: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = from;
  for (let at = from + 1; at <= to; at++) {
    if (at < to && !isFree(at)) continue;
    out.push([start, at]);
    start = at;
  }
  return out;
}

/** The width of some columns side by side, with the gaps between them. */
function widthOf(from: number, to: number, { tracks, across }: Sizes, natural: readonly number[]): ViewStyle {
  const own = tracks.slice(from, to);
  const gaps = (own.length - 1) * across;
  const share = own.reduce<number>((sum, track) => sum + shareOf(track), 0);
  const fixed = own.reduce<number>((sum, track) => sum + (typeof track === 'number' ? track : 0), gaps);
  if (share) return { flexGrow: share, flexShrink: 1, flexBasis: fixed };
  if (!own.includes('auto')) return { width: fixed, flexShrink: 0 };
  // columns of their content's width share what is left when no column asks for it
  const isLast = !tracks.some(shareOf);
  return { flexGrow: isLast ? own.length : 0, flexShrink: 1, minWidth: isLast ? undefined : fixed + own.reduce<number>((sum, _, at) => sum + (natural[from + at] ?? 0), 0) };
}

/** The height of some rows one under the other, with the gaps between them. */
function heightOf(top: number, bottom: number, { rows, autoRows, down, grows, isHigh }: Sizes): ViewStyle {
  let share = 0;
  let height = (bottom - top - 1) * down;
  let isOpen = false;
  for (let at = top; at < bottom; at++) {
    const track = rows[at] ?? autoRows ?? 'auto';
    if (track === 'auto') isOpen = true;
    else if (typeof track === 'number') height += track;
    else share += shareOf(track);
  }
  // `grid-rows-[0fr]` closes a row, whatever is in it
  if (!share && !isOpen && height === 0) return { height, overflow: 'hidden' };
  // shares of a height nobody gave are at least as high as what is in them
  if (share) return { flexGrow: share, flexShrink: 1, flexBasis: isHigh ? height : 'auto' };
  return isOpen ? { flexGrow: grows ? bottom - top : 0 } : { height };
}

interface Item extends Pick<Placed, 'key' | 'node'> {
  cell: CellProps;
}

/** The children as React counts them, those of fragments among them, each with what its Cell says. Words are an item too. */
function flat(children: ReactNode): Item[] {
  const items = listed(children).map(({ key, node, own }): Item => ({ key, node, cell: own.type === Cell ? own.props : {} }));
  // sorting keeps those of the same order as they are written
  return items.some(({ cell }) => cell.order) ? items.sort((a, b) => (a.cell.order ?? 0) - (b.cell.order ?? 0)) : items;
}

/** The children of a box in the order they say (`order`). Each keeps its key, and with it its state, when that changes. */
export function Ordered({ children }: { children?: ReactNode }): ReactNode {
  return flat(children).map(({ key, node }) => <Fragment key={key}>{node}</Fragment>);
}

/** Puts every child in the first free place, row by row, as the web does. */
function place(items: readonly Item[], columns: number): Placed[] {
  const taken = new Set<string>();
  const isFree = (row: number, column: number, span: number, rows: number): boolean => {
    for (let r = 0; r < rows; r++) for (let c = 0; c < span; c++) if (taken.has(`${row + r} ${column + c}`)) return false;
    return true;
  };
  let [row, column] = [0, 0];
  const placed = items.map(({ key, node, cell }): Placed => {
    const span = cell.span === 'full' ? columns : Math.min(cell.span ?? 1, columns);
    const rows = cell.rows ?? 1;
    const wanted = cell.column === undefined ? null : Math.min(cell.column - 1, columns - span);
    if (cell.row !== undefined) [row, column] = [cell.row - 1, wanted ?? 0];
    else if (wanted !== null) [row, column] = [wanted < column ? row + 1 : row, wanted];
    // with both given it stands there, also over another
    const isPinned = cell.row !== undefined && wanted !== null;
    while (!isPinned && (column + span > columns || !isFree(row, column, span, rows))) {
      if (wanted === null && column + span < columns) column++;
      else [row, column] = [row + 1, wanted ?? 0];
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < span; c++) taken.add(`${row + r} ${column + c}`);
    const at = { row, column };
    column += span;
    return { key, node, ...at, span, rows };
  });
  return placed.sort((a, b) => a.row - b.row || a.column - b.column);
}

/** The share of a column or row, 0 for one that has a size. */
const shareOf = (track: Track): number => (typeof track === 'string' && track !== 'auto' ? Number.parseFloat(track) : 0);

/** Whether the height of a box is known before what is in it is: a share of it may be nothing. */
const hasHeight = ({ height, top, bottom, position }: ViewStyle): boolean => typeof height === 'number' || (position === 'absolute' && top !== undefined && bottom !== undefined);

const points = (value: ViewStyle['gap']): number => (typeof value === 'number' ? value : 0);

/** What a box keeps free on one side: padding and border. */
function aside(style: ViewStyle, side: 'Left' | 'Right'): number {
  const first = (...values: unknown[]): number => values.find((v): v is number => typeof v === 'number') ?? 0;
  return first(style[`padding${side}`], style.paddingHorizontal, style.padding) + first(style[`border${side}Width`], style.borderWidth);
}

const styles = StyleSheet.create({
  box: { flexDirection: 'column', alignItems: 'stretch' },
  even: { position: 'static', flexDirection: 'row', flexWrap: 'wrap', flexGrow: 1 },
  row: { flexDirection: 'row' },
  // what is out of the flow in a cell is placed in a box of the author's, as on the web, where there are no cells
  cell: { position: 'static', flexGrow: 1, flexShrink: 1 },
  part: { position: 'static' },
  pile: { position: 'relative' },
});
