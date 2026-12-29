import type { ComponentProps, ComponentRef, ComponentType, ReactNode, Ref } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { createAnimatedComponent, type AnimatedProps, type CSSCallbackProps } from 'react-native-reanimated';
import { Svg } from 'react-native-svg';
import { Drawing as Drawn, drawnSize } from './element-drawing';
import type { MovingStyle } from './motion-press';
import { followsRef } from './motion-ref';

type Size = number | string;

interface Sized {
  style?: MovingStyle;
  width?: unknown;
  height?: unknown;
  size?: unknown;
}

type Moved = { style?: MovingStyle; ref?: Ref<any> } & CSSCallbackProps;

type AnyShape = ComponentType<any>;
type MovingShape<Shape extends AnyShape> = (props: Omit<AnimatedProps<ComponentProps<Shape>>, 'ref'> & CSSCallbackProps & { ref?: Ref<ComponentRef<Shape>> }) => ReactNode;

/** A shape that Reanimated moves, whose ref gives what the ref of the shape gives. */
export const movingShape = <Shape extends AnyShape>(shape: Shape): MovingShape<Shape> => followsRef(createAnimatedComponent(shape as AnyShape), `Moving(${(shape as AnyShape).displayName ?? 'Shape'})`) as unknown as MovingShape<Shape>;

/** What Reanimated tells of the CSS it plays, on the view that moves. */
const TOLD = /^onCSS(?:Transition|Animation)/;
/** What a style says of the drawing itself, and not of the box it stands in. */
const PAINT = /^(?:color|fill\w*|stroke\w*)$/;
const SIZES = /^(?:width|height|all)$/;
/** An icon of a library has this size when it is given none; an SVG fills what is around it. */
const ICON_SIZE = 24;

/** A size as `<Svg>` reads it: a share stays one, everything else is points. */
function sizeOf(value: unknown): Size | undefined {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return undefined;
  const points = parseInt(value, 10);
  return Number.isNaN(points) || value.endsWith('%') ? (value as Size) : points;
}

/**
 * An SVG, or an icon, whose box moves by a CSS transition or by `@keyframes`: `<MovingSvg as={ChevronDown} … />`.
 * Of an SVG view Reanimated's CSS engine moves the paint alone, and a `transform` on one is an error in native code. So a
 * view stands where the drawing stood, with its place, its size and all that moves, and the drawing fills it. When the
 * drawing is itself told what to draw, as a ScopedIcon is, that comes in `icon`.
 */
export function MovingSvg<I extends object>(props: Moved & { as: ComponentType<any>; icon: ComponentType<I> } & Omit<I, 'style' | 'as'>): ReactNode;
export function MovingSvg<P extends object>(props: Moved & { as: ComponentType<P>; icon?: undefined } & Omit<P, 'style' | 'as'>): ReactNode;
export function MovingSvg({ as, icon, ...props }: Moved & { as: ComponentType<any>; icon?: ComponentType<any> }): ReactNode {
  const Drawing = as as ComponentType<Record<string, unknown>>;
  const { style, width, height, size, ...others } = props as Sized & Record<string, unknown>;
  const told = Object.fromEntries(Object.entries(others).filter(([name]) => TOLD.test(name))) as CSSCallbackProps;
  const rest = Object.fromEntries(Object.entries(others).filter(([name]) => !TOLD.test(name)));
  const box: Record<string, unknown> = {};
  const paint: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(StyleSheet.flatten(style as StyleProp<ViewStyle>) ?? {})) (PAINT.test(name) ? paint : box)[name] = value;

  const isIcon = as !== (Svg as unknown) && as !== (Drawn as unknown);
  // the size of an SVG is worked out as CSS does it
  const own = isIcon ? null : drawnSize(box as ViewStyle, { ...rest, width, height });
  if (own) box['aspectRatio'] = own.aspectRatio;
  let across = sizeOf(own ? own.width : (width ?? size ?? ICON_SIZE));
  let down = sizeOf(own ? own.height : (height ?? size ?? ICON_SIZE));
  if (across === undefined && down === undefined && box['position'] !== 'absolute') across = down = '100%';
  const moving = box['transitionProperty'] ?? [];
  const grows = (Array.isArray(moving) ? moving : [moving]).some((name) => SIZES.test(String(name)));
  const inside = (length: Size | undefined): Size => (typeof length === 'number' && !grows ? length : '100%');

  return (
    <Animated.View
      {...told}
      style={[
        box as ViewStyle,
        across !== undefined && { width: across as ViewStyle['width'] },
        down !== undefined && { height: down as ViewStyle['height'] },
        // with both sides given, `<Svg>` neither grows nor shrinks
        across !== undefined && down !== undefined && { flex: 0 },
      ]}
    >
      <Drawing {...rest} {...(icon && { as: icon })} {...(size !== undefined && { size })} width={inside(across)} height={inside(down)} {...(Object.keys(paint).length > 0 && { style: paint })} />
    </Animated.View>
  );
}
