import { Children, createContext, Fragment, isValidElement, useContext, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactElement, type ReactNode, type Ref } from 'react';
import { I18nManager, Text, useWindowDimensions, View, type HostInstance, type LayoutChangeEvent, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { attach } from './element-ref';
import { columnWidths, fixedWidths, type Column, type Wide } from './look-table-columns';
import { flatOf } from './skin-box';
import { ScopedText } from './text-scope';

interface ViewPart extends Omit<ViewProps, 'children'> {
  measured?: undefined;
  ref?: Ref<HostInstance>;
  /** words among them are in a Text already: what wrote the table saw to that */
  children?: any;
}

/** A part that is something else than a View: one that is pressed, or moves. */
interface OtherPart {
  measured: ComponentType<any>;
  onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

type Part = ViewPart | OtherPart;

/** `fixed`: `table-layout: fixed`, where the first row and the `<col>`s say how wide the columns are, whatever is in the others. */
export type TableProps = Part & { fixed?: boolean };

/** `isCell`: false while it is a box like any other (`block md:table-cell`). */
export type CellProps = Part & { colSpan?: number | string; isCell?: boolean };

export interface ColProps {
  style?: StyleProp<ViewStyle>;
  width?: number | string;
  /** how many columns it is about */
  span?: number | string;
}

const hostOf = (measured: ComponentType<any> | undefined): ComponentType<any> => measured ?? View;

/** A cell that shows, as its table needs to know it. */
interface Cell {
  host: HostInstance;
  /** the row it is in */
  row: object;
  span: number;
  style: ViewStyle;
  children: ReactNode;
}

/** What the table found out. Without widths nothing could be measured yet, and the columns are as wide as each other. */
interface Plan {
  widths: ReadonlyMap<object, number> | null;
  /** all columns together */
  width: number;
}

interface TableScope {
  /** null while the cells are as wide as what is in them, which is what is measured */
  plan: Plan | null;
  cells: Map<object, Cell>;
  columns: { current: readonly ViewStyle[] };
  again: () => void;
}

const InTable = createContext<TableScope | null>(null);
const InRow = createContext<object | null>(null);

/**
 * A `<table>`: the cells of a column are as wide as each other, by what is in them, which React Native does not lay out.
 * Its cells are drawn once as wide as their content, measured, and drawn again with the widths a browser would give them,
 * all before anything shows. What a cell says about its own width counts for its column.
 */
export function MeasuredTable({ measured, fixed = false, style, ref, onLayout, children, ...props }: TableProps): ReactNode {
  const Host = hostOf(measured);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [cells] = useState(() => new Map<object, Cell>());
  const columns = useRef<readonly ViewStyle[]>([]);
  const view = useRef<HostInstance | null>(null);
  // the room the plan was made for
  const room = useRef(0);
  const [again] = useState(() => () => setPlan(null));
  const own = flatOf(style) as ViewStyle;
  // a table without a width is as wide as what is in it
  const hugs = own.width === undefined && !own.flexGrow && !own.flex;
  const screen = useWindowDimensions().width;
  const known = useRef(screen);
  useLayoutEffect(() => {
    // a table that hugs its content, or scrolls, cannot tell by itself that there is more room now or less
    if (known.current !== screen) {
      known.current = screen;
      if (plan) return again();
    }
    if (plan || !view.current) return;
    const found = measure(view.current, [...cells], columns.current, fixed && !hugs, hugs, own);
    room.current = found.room;
    setPlan(found);
  });
  const given = useRef(ref);
  given.current = ref;
  const [take] = useState(() => (host: HostInstance | null) => {
    if (!host) return undefined;
    view.current = host;
    const detach = attach(given.current, host);
    return () => {
      view.current = null;
      detach();
    };
  });
  const scope = useMemo(() => ({ plan, cells, columns, again }), [plan, cells, again]);
  return (
    <InTable value={scope}>
      <Host
        {...props}
        ref={take}
        onLayout={(event: LayoutChangeEvent) => {
          onLayout?.(event);
          const { width } = event.nativeEvent.layout;
          const isNew = plan?.widths ? !hugs && Math.abs(width - Math.max(room.current, plan.width)) > 1 : width > 0;
          if (plan && isNew) again();
        }}
        style={plan?.widths ? [style, hugs ? { width: plan.width } : { minWidth: Math.max(plan.width, typeof own.minWidth === 'number' ? own.minWidth : 0) }] : style}
      >
        {children}
      </Host>
    </InTable>
  );
}

/** A row of a MeasuredTable: it tells its cells that they stand in one. */
export function MeasuredRow({ measured, ...props }: Part): ReactNode {
  const Host = hostOf(measured);
  const [row] = useState(() => ({}));
  return (
    <InRow value={row}>
      <Host {...props} />
    </InRow>
  );
}

/** A cell of a MeasuredTable, as wide as its column. Outside of one it shares its row with the others. */
export function MeasuredCell({ measured, colSpan, isCell = true, style, ref, ...props }: CellProps): ReactNode {
  const Host = hostOf(measured);
  const around = useContext(InTable);
  const table = isCell ? around : null;
  const row = useContext(InRow);
  const [id] = useState(() => ({}));
  const host = useRef<HostInstance | null>(null);
  const own = flatOf(style) as ViewStyle;
  const span = Math.max(1, Math.floor(Number(colSpan) || 1));
  const isShown = own.display !== 'none';
  // a change of what is in it can change the width of its column
  const says = table ? JSON.stringify([isShown, span, own.width, own.minWidth, own.maxWidth, said(props.children)]) : '';
  useLayoutEffect(() => {
    if (!table || !host.current || !isShown) return undefined;
    table.cells.set(id, { host: host.current, row: row ?? rowOf(host.current), span, style: own, children: props.children });
    if (table.plan) table.again();
    return () => void table.cells.delete(id);
    // the table asks when it has to know
  }, [table?.cells, says, row]);
  useLayoutEffect(
    () => () => {
      if (isShown) table?.again();
    },
    [table?.cells, isShown],
  );
  const given = useRef(ref);
  given.current = ref;
  const [take] = useState(() => (view: HostInstance | null) => {
    if (!view) return undefined;
    host.current = view;
    const detach = attach(given.current, view);
    return () => {
      host.current = null;
      detach();
    };
  });
  const width = table?.plan?.widths?.get(id);
  const isMeasured = table !== null && !table.plan;
  const sized: ViewStyle =
    width !== undefined
      ? { width, minWidth: width, maxWidth: width, flexGrow: 0, flexShrink: 0, flexBasis: 'auto' }
      : isMeasured
        ? { ...(typeof own.width === 'string' && { width: 'auto' }), flexGrow: 0, flexShrink: 0, flexBasis: 'auto' }
        : own.width === undefined
          ? { flexGrow: span, flexShrink: 1, flexBasis: 0 }
          : { flexShrink: 0 };
  return <Host {...props} ref={take} style={!isCell ? style : typeof style === 'function' ? (state: unknown) => [(style as (state: unknown) => unknown)(state), sized] : [style, sized]} />;
}

/** `<colgroup>`: what its `<col>`s say about the columns of the table. It draws nothing. */
export function Cols({ children }: { children?: ReactNode; style?: StyleProp<ViewStyle> }): ReactNode {
  const table = useContext(InTable);
  const list = colsIn(children);
  const says = JSON.stringify(list);
  useLayoutEffect(() => {
    if (!table) return undefined;
    table.columns.current = list;
    if (table.plan) table.again();
    return () => void (table.columns.current = []);
  }, [table?.columns, says]);
  return null;
}

/** `<col>`, read by the Cols it is in. */
export function Col(_: ColProps): ReactNode {
  return null;
}

const colsIn = (children: ReactNode): ViewStyle[] =>
  Children.toArray(children).flatMap((child) => {
    if (!isValidElement<ColProps & { children?: ReactNode }>(child)) return [];
    if (child.type === Fragment) return colsIn(child.props.children);
    return child.type === Col ? Array.from({ length: Math.max(1, Number(child.props.span) || 1) }, () => widthsOf(child.props)) : [];
  });

const widthsOf = ({ style, width }: ColProps): ViewStyle => {
  const own = flatOf(style) as ViewStyle;
  const asked = typeof width === 'string' && !width.endsWith('%') ? Number.parseFloat(width) || undefined : (width as ViewStyle['width']);
  return { width: own.width ?? asked, minWidth: own.minWidth };
};

/** A row that is no MeasuredRow: the box the cell is in. */
const rowOf = (host: HostInstance): object => ((host as unknown as { parentNode?: object | null }).parentNode ?? host) as object;

const pointsOf = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);
const shareIn = (value: unknown): number | undefined => (typeof value === 'string' && value.endsWith('%') ? Number.parseFloat(value) / 100 : undefined);

/** Reads how wide everything is while each cell is as wide as what is in it, and shares out the room. */
function measure(table: HostInstance, cells: readonly (readonly [object, Cell])[], cols: readonly ViewStyle[], isFixed: boolean, hugs: boolean, own: ViewStyle): Plan & { room: number } {
  const rows = new Map<object, { id: object; cell: Cell; at: number; top: number; width: number }[]>();
  let isSeen = false;
  for (const [id, cell] of cells) {
    const found = { id, cell, ...frameIn(cell.host, table) };
    isSeen ||= found.width > 0;
    const row = rows.get(cell.row);
    if (row) row.push(found);
    else rows.set(cell.row, [found]);
  }
  const outside = roomOf(table);
  if (!isSeen || !outside) return { widths: null, width: 0, room: 0 };
  // what stands around the rows is not shared out
  const edge = aside(own, 'Left') + aside(own, 'Right');
  const room = outside - edge;
  const columns: Column[] = [];
  const wide: Wide[] = [];
  const starts = new Map<object, { from: number; span: number }>();
  const column = (at: number): Column => (columns[at] ??= { min: 0, max: 0 });
  cols.forEach((style, at) => {
    const [fixed, share] = [pointsOf(style.width), shareIn(style.width)];
    Object.assign(column(at), fixed !== undefined && { fixed }, share !== undefined && { share }, { min: pointsOf(style.minWidth) ?? 0 });
  });
  const isBack = I18nManager.isRTL;
  let isFirst = true;
  for (const row of [...rows.values()].sort((a, b) => (a[0]?.top ?? 0) - (b[0]?.top ?? 0))) {
    row.sort((a, b) => (isBack ? b.at - a.at : a.at - b.at));
    let from = 0;
    for (const { id, cell, width } of row) {
      const { span, style } = cell;
      starts.set(id, { from, span });
      const least = leastOf(cell, width);
      const [fixed, share] = [pointsOf(style.width), shareIn(style.width)];
      if (span > 1) {
        for (let at = from; at < from + span; at++) column(at);
        wide.push({ from, span, min: least, max: width });
      } else {
        const one = column(from);
        one.min = Math.max(one.min, least);
        one.max = Math.max(one.max, width);
        if (!isFixed || isFirst) {
          if (fixed !== undefined) one.fixed = Math.max(one.fixed ?? 0, fixed);
          if (share !== undefined) one.share = Math.max(one.share ?? 0, share);
        }
      }
      from += span;
    }
    isFirst = false;
  }
  const sizes = isFixed ? fixedWidths(columns, room) : columnWidths(columns, wide, room, hugs);
  // a hair less than there is: three thirds that are rounded up would not fit
  const edges = sizes.reduce<number[]>((list, size) => [...list, (list.at(-1) ?? 0) + size], [0]);
  const widths = new Map([...starts].map(([id, { from, span }]) => [id, Math.floor(((edges[from + span] ?? 0) - (edges[from] ?? 0)) * 100) / 100]));
  return { widths, width: (edges.at(-1) ?? 0) + edge, room: outside };
}

type Node = Omit<HostInstance, 'parentNode'> & { parentNode?: Node | null; tagName?: string };

function frameIn(view: HostInstance, around: HostInstance): { at: number; top: number; width: number } {
  let found = { at: 0, top: 0, width: 0 };
  view.measureLayout(around, (at, top, width) => (found = { at, top, width }));
  return found;
}

/** Without what turns or scales it, which `getBoundingClientRect` counts. */
const widthOf = (view: Node): number => (view.parentNode ? frameIn(view as unknown as HostInstance, view.parentNode as unknown as HostInstance).width : view.offsetWidth);

/** The room a table has: its own width, or what is seen of the box that scrolls it sideways, whose content is as wide as it likes. */
function roomOf(table: HostInstance): number {
  const self = table as unknown as Node;
  const width = widthOf(self);
  let inner = self;
  for (let around = self.parentNode; around; [inner, around] = [around, around.parentNode]) {
    if (!/Scroll/.test(around.tagName ?? '') || /Content/.test(around.tagName ?? '')) continue;
    const seen = widthOf(around);
    // as much is kept free on the other side
    return seen ? Math.min(width, seen - 2 * Math.max(0, frameIn(table, inner as unknown as HostInstance).at)) : width;
  }
  return width;
}

/** Padding and border on one side. */
function aside(style: ViewStyle, side: 'Left' | 'Right'): number {
  const logical = side === 'Left' ? 'Start' : 'End';
  const first = (...values: unknown[]): number => values.find((v): v is number => typeof v === 'number') ?? 0;
  return first(style[`padding${side}`], style[`padding${logical}`], style.paddingHorizontal, style.padding) + first(style[`border${side}Width`], style[`border${logical}Width`], style.borderWidth);
}

/**
 * The least width of a cell: that of its longest word. A phone does not measure it, so it is worked out from how much of
 * the longest line that word is. What a component draws by itself does not wrap here.
 */
function leastOf({ style, children }: Cell, width: number): number {
  if (typeof style.maxWidth === 'number' && style.maxWidth < width) return style.maxWidth;
  const around = aside(style, 'Left') + aside(style, 'Right');
  const { word, line, isMixed } = linesOf(children);
  if (!line || word >= line) return width;
  const inside = Math.max(0, width - around);
  // beside something else the words are not all of the width: a letter is about 7 points
  const least = isMixed ? inside - Math.min(inside, (line - word) * 7) : (inside * word) / line;
  return Math.max(pointsOf(style.minWidth) ?? 0, around + least);
}

interface Lines {
  /** the letters of the longest word, and of the longest line */
  word: number;
  line: number;
  /** something that is no text is there too */
  isMixed: boolean;
}

function linesOf(node: ReactNode, isSentence = false): Lines {
  let [word, line, words] = [0, 0, ''];
  let isMixed = false;
  const end = (): void => {
    line = Math.max(line, words.trim().length);
    for (const one of words.split(/\s+|(?<=\w-)(?=\w)/)) word = Math.max(word, one.length);
    words = '';
  };
  const read = (one: ReactNode, isText: boolean): void => {
    for (const child of Children.toArray(one)) {
      if (typeof child === 'string' || typeof child === 'number') words += child;
      else if (isValidElement(child)) {
        const { children, numberOfLines, style } = (child as ReactElement<any>).props;
        if (child.type === Fragment) {
          read(children, isText);
          continue;
        }
        if (children === undefined || typeof children === 'function') {
          isMixed = true;
          continue;
        }
        const holdsWords = child.type === Text || child.type === ScopedText;
        if (isText && holdsWords) {
          read(children, true);
          continue;
        }
        const inside = linesOf(children, holdsWords);
        isMixed ||= inside.isMixed || (flatOf(style) as ViewStyle).flexDirection === 'row';
        if (numberOfLines === 1) inside.word = inside.line;
        end();
        word = Math.max(word, inside.word);
        line = Math.max(line, inside.line);
      }
    }
  };
  read(node, isSentence);
  end();
  return { word, line, isMixed };
}

/** What is in a cell, as far as it can be told without drawing it: the words, and what components are given. */
function said(node: ReactNode): unknown {
  return Children.toArray(node).map((child) => {
    if (!isValidElement(child)) return child;
    const { children, ...props } = (child as ReactElement<Record<string, unknown>>).props as Record<string, unknown> & { children?: ReactNode };
    const plain = Object.values(props).filter((value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean');
    return [plain, typeof children === 'function' ? null : said(children)];
  });
}
