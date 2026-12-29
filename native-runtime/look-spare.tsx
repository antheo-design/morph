import type { ComponentType, ReactNode } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import { splitStyle, withStyle } from './skin-split';

/** What the box around an element keeps free on each axis, and its own sizes, which are shares of what is around it. */
export interface Spare {
  x?: number;
  y?: number;
  width?: string;
  minWidth?: string;
  maxWidth?: string;
  height?: string;
  minHeight?: string;
  maxHeight?: string;
  flexBasis?: string;
}

export interface SparedProps {
  /** what the element is: a View when nothing is said */
  spared?: ComponentType<any>;
  /** nothing where its sizes are ones a phone takes */
  spare?: Spare | null;
  style?: any;
  children?: any;
  ref?: any;
  [prop: string]: any;
}

const SIZE = { x: /^(?:min|max)?[wW]idth$/, y: /^(?:min|max)?[hH]eight$/ } as const;

type Side = 'Left' | 'Right' | 'Top' | 'Bottom';
const EDGE: Readonly<Record<Side, string>> = { Left: 'Start', Right: 'End', Top: 'Top', Bottom: 'Bottom' };

/** The margin on one side of a box, by the closest name that says it. */
const marginOf = (style: Record<string, any>, side: Side): number | string | undefined =>
  style[`margin${EDGE[side]}`] ?? style[`margin${side}`] ?? style[side === 'Left' || side === 'Right' ? 'marginHorizontal' : 'marginVertical'] ?? style['margin'];

/** What a box that is larger than the element by `free` keeps of itself, and gives back to what is beside it. */
function keep(place: Record<string, any>, free: number, [from, to]: readonly [Side, Side]): { box: ViewStyle; element: ViewStyle } {
  const [before, after] = [marginOf(place, from), marginOf(place, to)];
  // in the middle of what is around it stays there with as much free on both sides
  const parts: [Side, number, unknown][] = before === 'auto' && after === 'auto' ? [[from, free / 2, before], [to, free / 2, after]] : typeof after === 'string' ? [[from, free, before]] : [[to, free, after]];
  const box: Record<string, unknown> = {};
  const element: Record<string, unknown> = {};
  for (const [side, much, margin] of parts) {
    // less than nothing: the element reaches over the end of the box
    if (much > 0) box[`padding${side}`] = much;
    else element[`margin${side}`] = much;
    if (typeof margin !== 'string') box[`margin${place[`margin${EDGE[side]}`] === undefined ? side : EDGE[side]}`] = ((margin as number | undefined) ?? 0) - much;
  }
  return { box, element };
}

const NAMES = { x: ['Left', 'Right'], y: ['Top', 'Bottom'] } as const;

/**
 * `width: calc(50% - 8px)`, `height: calc(100% + 1rem)`: a phone has a share or points for a size and cannot add the
 * two. A box around the element is the share, and the element is in it with the points left free, or reaching over.
 */
export function Spared({ spared: Host = View, spare, style, children, ...props }: SparedProps): ReactNode {
  const { around, own } = splitStyle(style);
  const { transform, transformOrigin, aspectRatio, ...place } = around as Record<string, any>;
  const { x, y, ...shares } = spare ?? {};
  // a move and a turn are ones of the element: a share in them is one of its own size
  const fill: Record<string, any> = { alignSelf: 'stretch', flexGrow: 1, flexShrink: 1, ...(transform !== undefined && { transform }), ...(transformOrigin !== undefined && { transformOrigin }) };
  const box: Record<string, any> = { ...place };
  if (aspectRatio !== undefined) (x || y ? fill : box)['aspectRatio'] = aspectRatio;
  for (const [axis, free] of [['x', x], ['y', y]] as const) {
    if (!free) continue;
    // points that are said beside a share are ones of the element, and the box has what is free as well
    for (const name of Object.keys(place)) if (SIZE[axis].test(name) && typeof place[name] === 'number' && place[name]) box[name] = place[name] + free;
    const kept = keep(place, free, NAMES[axis]);
    Object.assign(box, kept.box);
    Object.assign(fill, kept.element);
  }
  Object.assign(box, shares);
  // a picture is as large as it is by itself where nothing says a size
  if (shares.width && x && x > 0) fill['width'] = '100%';
  if (shares.height && y && y > 0) fill['height'] = '100%';
  const look = StyleSheet.flatten(typeof own === 'function' ? own({ pressed: false }) : own) as ViewStyle | undefined;
  return (
    <View style={[box, look?.display === 'none' && { display: 'none' }]} pointerEvents="box-none">
      <Host {...props} style={withStyle(own, fill)}>
        {children}
      </Host>
    </View>
  );
}
