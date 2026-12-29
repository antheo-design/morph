import { useCallback, useState, type ReactElement, type ReactNode } from 'react';
import { Dimensions, StyleSheet, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { VarScope, type Vars } from './look-vars';

type Side = 'width' | 'height';

/** no name that a style sheet can give a container */
const ROOM = '--container:room';

const nameOf = (container: string, side: Side): `--${string}` => `--container-${container ? `${container}-` : ''}${side}`;

/**
 * An element whose size others ask for (`@container`). It tells what is in it how large it is, without its padding and
 * border, which are `inset`, or read from its `style` where they are not always the same; `both` where its height counts too; `room` where what stands right in it asks for its width. Its size reaches other components as variables of CSS do.
 */
export function ContainerScope({ names = [], inset: said = [0, 0], both = false, room, children }: { names?: readonly string[]; inset?: readonly [number, number] | 'style'; both?: boolean; room?: 'only' | 'also'; children: (onLayout: (event: LayoutChangeEvent) => void) => ReactElement }): ReactNode {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const onLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => setSize((was) => (was && was.width === layout.width && was.height === layout.height ? was : { width: layout.width, height: layout.height })), []);
  const drawn = children(onLayout);
  const inset = said === 'style' ? insetOf(drawn.props as Styled) : said;
  const set: Record<string, number> = {};
  if (size) {
    if (room) set[ROOM] = Math.max(0, size.width - inset[0]);
    for (const name of room === 'only' ? [] : ['', ...names]) {
      set[nameOf(name, 'width')] = Math.max(0, size.width - inset[0]);
      if (both) set[nameOf(name, 'height')] = Math.max(0, size.height - inset[1]);
    }
  }
  return <VarScope set={set}>{drawn}</VarScope>;
}

interface Styled {
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

/** What the padding and the border of an element take of its width and its height, in points. */
function insetOf({ style, contentContainerStyle }: Styled): readonly [number, number] {
  const inset: [number, number] = [0, 0];
  for (const one of [style, contentContainerStyle]) {
    const { padding, paddingHorizontal, paddingInline, paddingVertical, paddingBlock, borderWidth, ...own } = (StyleSheet.flatten(one) ?? {}) as ViewStyle;
    const points = (...said: unknown[]): number => said.find((value): value is number => typeof value === 'number') ?? 0;
    const [across, down] = [paddingInline ?? paddingHorizontal ?? padding, paddingBlock ?? paddingVertical ?? padding];
    inset[0] += points(own.paddingInlineStart, own.paddingStart, own.paddingLeft, across) + points(own.paddingInlineEnd, own.paddingEnd, own.paddingRight, across);
    inset[0] += points(own.borderStartWidth, own.borderLeftWidth, borderWidth) + points(own.borderEndWidth, own.borderRightWidth, borderWidth);
    inset[1] += points(own.paddingBlockStart, own.paddingTop, down) + points(own.paddingBlockEnd, own.paddingBottom, down);
    inset[1] += points(own.borderTopWidth, borderWidth) + points(own.borderBottomWidth, borderWidth);
  }
  return inset;
}

/** How wide the box is that an element stands right in. Until it is laid out, it is as wide as the window. */
export function roomIn(vars: Vars): number {
  const width = vars[ROOM];
  return width === undefined ? Dimensions.get('window').width : Number(width);
}

/** How large the nearest container around is that says it on that side: what `cqw` and `cqh` are shares of. Until it is laid out, and without one, it is the window. */
export function spanOf(vars: Vars, side: Side): number {
  const size = vars[nameOf('', side)];
  return size === undefined ? Dimensions.get('window')[side] : Number(size);
}

/** A variable that holds shares of a container, each taken of the one around where it is used: `5cqi` as `15px`. */
export function varOf(vars: Vars, name: `--${string}`): Vars[`--${string}`] {
  const value = vars[name];
  if (typeof value !== 'string') return value;
  return value.replace(/((?:\d+\.?\d*|\.\d+))cq(min|max|[wihb])\b/g, (_, share: string, side: string) => {
    const [width, height] = [spanOf(vars, 'width'), spanOf(vars, 'height')];
    const all = side === 'min' ? Math.min(width, height) : side === 'max' ? Math.max(width, height) : side === 'w' || side === 'i' ? width : height;
    return `${(all * Number(share)) / 100}px`;
  });
}

/** Whether the container around, or the one with that name, is at least so large. Until it is laid out, it is as large as the window. */
export function holds(vars: Vars, side: Side, points: number, container = ''): boolean {
  const size = vars[nameOf(container, side)];
  return (size === undefined ? Dimensions.get('window')[side] : Number(size)) >= points;
}
