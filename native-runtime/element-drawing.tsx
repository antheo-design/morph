import type { ReactNode, Ref } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';
import { Svg, type SvgProps } from 'react-native-svg';
import { drawn, inPoints } from './element-svg';

export type Side = ViewStyle['width'];

interface Given {
  width?: unknown;
  height?: unknown;
  viewBox?: string;
  preserveAspectRatio?: string;
}

const isShare = (value: unknown): boolean => typeof value === 'string' && value.endsWith('%');

/** A side of an attribute: points, a share of what is around it, or nothing for what is neither. */
function sideOf(value: unknown): Side {
  const side = inPoints(value as number | string | undefined);
  if (typeof side === 'number' || isShare(side)) return side as Side;
  const points = Number.parseFloat(String(side));
  return Number.isNaN(points) ? undefined : points;
}

/** The shape a drawing has by itself: that of its own size, else that of its `viewBox`. */
function shapeOf(width: Side, height: Side, { viewBox, preserveAspectRatio }: Given): number | undefined {
  if (typeof width === 'number' && typeof height === 'number') return height ? width / height : undefined;
  if (/^\s*none/.test(preserveAspectRatio ?? '')) return undefined;
  const [, , across = 0, down = 0] = (viewBox ?? '').trim().split(/[\s,]+/).map(Number);
  return across > 0 && down > 0 ? across / down : undefined;
}

/**
 * The size of an `<svg>`, as CSS has it: a style wins over an attribute, and a side that nothing says follows from the
 * other one in the shape of the drawing. One without any size is as wide as what is around it.
 */
export function drawnSize(style: ViewStyle, given: Given): Pick<ViewStyle, 'width' | 'height' | 'aspectRatio'> {
  const own = { width: sideOf(given.width), height: sideOf(given.height) };
  const said = (side: 'width' | 'height'): Side => (style[side] === 'auto' ? undefined : (style[side] ?? own[side]));
  const width = said('width');
  const height = said('height');
  if (width !== undefined && height !== undefined) return { width, height };
  const aspectRatio = style.aspectRatio ?? shapeOf(own.width, own.height, given);
  if (width !== undefined || height !== undefined) return aspectRatio === undefined ? { width: width ?? own.width, height: height ?? own.height } : { width, height, aspectRatio };
  if (own.width !== undefined && own.height !== undefined) return own;
  const isPlaced = style.position === 'absolute' || style.flex !== undefined || style.flexGrow !== undefined;
  return isPlaced || aspectRatio === undefined ? {} : { width: '100%', aspectRatio };
}

/** An `<svg>` whose size its style and its attributes say together. The one of react-native-svg goes by the attributes first, and knows no shape. */
export function Drawing({ width, height, style, children, ...props }: SvgProps & { ref?: Ref<Svg> }): ReactNode {
  const own = StyleSheet.flatten(style) ?? {};
  return (
    <Svg {...props} style={{ ...own, aspectRatio: undefined, ...drawnSize(own, { ...props, width, height } as Given) }}>
      {drawn(children)}
    </Svg>
  );
}
