import { createContext, use, useLayoutEffect, useMemo, useRef, type ComponentType, type ReactNode, type Ref } from 'react';
import { I18nManager, StyleSheet, type HostInstance } from 'react-native';
import { attach } from './element-ref';
import { DragSurface } from './motion-drag';
import { createMotion } from './motion-element';
import { useMotionValue, useTransform } from './motion-hooks';
import { useLayoutMoves } from './motion-layout';
import type { MotionStyle, PanInfo, Point, WithMotion } from './motion-types';
import { isMotionValue, type MotionValue } from './motion-value';

type Axis = 'x' | 'y' | 'xy';
interface Side {
  min: number;
  max: number;
}
export interface Place {
  x: Side;
  y: Side;
}

const middle = ({ min, max }: Side): number => (min + max) / 2;

/** The list with one of it at another place. */
export function movedTo<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Rows of a grid from the places of its items: one that overlaps the last row stands in it. */
function rowsOf(places: readonly Place[]): { items: number[]; min: number; max: number }[] {
  const rows: { items: number[]; min: number; max: number }[] = [];
  places.forEach(({ y: { min, max } }, index) => {
    const row = rows[rows.length - 1];
    if (!row || min >= row.max || max <= row.min) rows.push({ items: [index], min, max });
    else {
      row.items.push(index);
      row.min = Math.min(row.min, min);
      row.max = Math.max(row.max, max);
    }
  });
  return rows;
}

/**
 * The order while one of them is dragged, by the rule of Motion: along a line an item changes places once its edge has
 * passed the middle of the next one; in a grid it goes to the row under it, and there toward the item nearest to it.
 */
export function reordered<T>(order: readonly T[], index: number, placeOf: (index: number) => Place, offset: Point, velocity: Point, axis: Axis, isRtl = false): readonly T[] {
  if (axis === 'xy') {
    const places = order.map((_, i) => placeOf(i));
    const own = places[index];
    if (!own) return order;
    const point = { x: middle(own.x) + offset.x, y: middle(own.y) + offset.y };
    const rows = rowsOf(places);
    const away = ({ min, max }: Side, at: number): number => Math.max(min - at, 0, at - max);
    const nearest = rows.reduce((best, row) => (away(row, point.y) < away(best, point.y) ? row : best));
    if (!nearest.items.includes(index)) {
      const others = order.map((_, i) => i).filter((i) => i !== index);
      const before = nearest.items.find((i) => (isRtl ? point.x > middle((places[i] ?? own).x) : point.x < middle((places[i] ?? own).x)));
      others.splice(before === undefined ? others.indexOf(nearest.items[nearest.items.length - 1] ?? 0) + 1 : others.indexOf(before), 0, index);
      return others.every((i, at) => i === at) ? order : others.map((i) => order[i] as T);
    }
    const distance = (place: Place): number => away(place.x, point.x) ** 2 + away(place.y, point.y) ** 2;
    let [target, least] = [-1, distance(own)];
    places.forEach((place, i) => {
      if (i !== index && distance(place) < least) [target, least] = [i, distance(place)];
    });
    return target < 0 ? order : movedTo(order, index, index + Math.sign(target - index));
  }
  if (!velocity[axis]) return order;
  const step = velocity[axis] > 0 ? 1 : -1;
  if (index + step < 0 || index + step >= order.length) return order;
  const [own, next] = [placeOf(index)[axis], middle(placeOf(index + step)[axis])];
  return (step === 1 ? own.max + offset[axis] > next : own.min + offset[axis] < next) ? movedTo(order, index, index + step) : order;
}

/** Whether items stand beside each other, below each other, or both. */
export function axisOf(places: readonly Place[]): Axis {
  const apart = (a: Side, b: Side): boolean => a.max <= b.min || b.max <= a.min;
  const some = (side: 'x' | 'y'): boolean => places.some((a, i) => places.slice(i + 1).some((b) => apart(a[side], b[side])));
  const [x, y] = [some('x'), some('y')];
  return x && y ? 'xy' : x ? 'x' : 'y';
}

interface Board {
  axis: Axis | undefined;
  /** the views of the items, by their value */
  items: Map<unknown, HostInstance>;
  grab: (value: unknown) => void;
  move: (value: unknown, info: PanInfo) => void;
}
const ReorderContext = createContext<Board | null>(null);

type GroupProps<P, V> = Omit<WithMotion<P>, 'values' | 'onReorder' | 'axis'> & { axis?: Axis; values: V[]; onReorder: (order: V[]) => void };
type ItemProps<P, V> = Omit<WithMotion<P>, 'value' | 'drag'> & { value: V; drag?: boolean | 'x' | 'y' };

/** Motion's Reorder.Group on a list of the author's: `const ReorderList = createReorderGroup(View)`. */
export function createReorderGroup<P extends object>(Host: ComponentType<P>): <V>(props: GroupProps<P, V>) => ReactNode {
  const List = createMotion(Host) as ComponentType<any>;
  return function ReorderGroup<V>({ axis, values, onReorder, children, ref, ...props }: GroupProps<P, V>): ReactNode {
    const list = useRef<HostInstance | null>(null);
    const latest = useRef({ axis, values, onReorder });
    const start = useRef<Place | null>(null);
    /** the new order is asked for and not drawn yet */
    const isReordering = useRef(false);
    useLayoutEffect(() => {
      latest.current = { axis, values, onReorder };
    });
    useLayoutEffect(() => {
      isReordering.current = false;
    }, [values]);
    const board = useMemo((): Board => {
      const items = new Map<unknown, HostInstance>();
      /** where an item stands in the list, without what a finger or a glide adds */
      const placeOf = (value: unknown): Place => {
        let place: Place = { x: { min: 0, max: 0 }, y: { min: 0, max: 0 } };
        const view = items.get(value);
        if (view && list.current) view.measureLayout(list.current, (x, y, width, height) => (place = { x: { min: x, max: x + width }, y: { min: y, max: y + height } }));
        return place;
      };
      const shown = (): unknown[] => latest.current.values.filter((value) => items.has(value));
      return {
        axis,
        items,
        grab: (value) => (start.current = placeOf(value)),
        move: (value, { offset, velocity }) => {
          if (isReordering.current || !start.current) return;
          const order = shown();
          const index = order.indexOf(value);
          if (index < 0) return;
          const now = placeOf(value);
          // the finger tells where the item is: from where it was grabbed, however often it changed places since
          const from = { x: start.current.x.min - now.x.min + offset.x, y: start.current.y.min - now.y.min + offset.y };
          const along = latest.current.axis ?? axisOf(order.map(placeOf));
          const next = reordered(order, index, (i) => placeOf(order[i]), from, velocity, along, I18nManager.isRTL);
          if (next === order) return;
          isReordering.current = true;
          // items that are not drawn keep their places among the values
          let at = 0;
          latest.current.onReorder(latest.current.values.map((one) => (items.has(one) ? (next[at++] as V) : one)));
        },
      };
    }, [axis]);
    const take = useMemo(
      () => (view: HostInstance | null) => {
        list.current = view;
        return view ? attach(ref as Ref<HostInstance> | undefined, view) : undefined;
      },
      [ref],
    );
    return (
      <ReorderContext value={board}>
        <List {...props} ref={take}>
          {children}
        </List>
      </ReorderContext>
    );
  };
}

const zero = (value: unknown): value is MotionValue<number> => isMotionValue(value);

/** Motion's Reorder.Item on an item of the author's: `const ReorderRow = createReorderItem(View)`. */
export function createReorderItem<P extends object>(Host: ComponentType<P>): <V>(props: ItemProps<P, V>) => ReactNode {
  const Item = createMotion(Host, { drag: DragSurface, layout: useLayoutMoves }) as ComponentType<any>;
  return function ReorderItem<V>({ value, style, layout = true, onDragStart, onDrag, children, ref, ...props }: ItemProps<P, V>): ReactNode {
    const board = use(ReorderContext);
    if (!board) throw new Error('Reorder.Item must be a child of Reorder.Group');
    const { x: ownX, y: ownY, ...given } = (StyleSheet.flatten(style as object) ?? {}) as MotionStyle;
    const [atX, atY] = [useMotionValue(0), useMotionValue(0)];
    const x = zero(ownX) ? ownX : atX;
    const y = zero(ownY) ? ownY : atY;
    // the one that is moved stands above the others
    const zIndex = useTransform([x, y], ([nowX, nowY]: number[]) => {
      'worklet';
      return nowX || nowY ? 1 : 0;
    });
    const take = useMemo(
      () => (view: HostInstance | null) => {
        if (!view) return undefined;
        board.items.set(value, view);
        const detach = attach(ref as Ref<HostInstance> | undefined, view);
        return () => {
          detach();
          if (board.items.get(value) === view) board.items.delete(value);
        };
      },
      [board, ref, value],
    );
    return (
      <Item
        drag={board.axis === 'x' || board.axis === 'y' ? board.axis : true}
        {...props}
        dragSnapToOrigin
        layout={layout}
        style={{ ...given, x, y, zIndex }}
        ref={take}
        onDragStart={(event: unknown, info: PanInfo) => {
          board.grab(value);
          onDragStart?.(event, info);
        }}
        onDrag={(event: unknown, info: PanInfo) => {
          board.move(value, info);
          onDrag?.(event, info);
        }}
      >
        {children}
      </Item>
    );
  };
}
