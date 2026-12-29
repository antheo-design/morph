import { Children, Fragment, isValidElement, type AriaAttributes, type ReactElement, type ReactNode, type Ref, type RefCallback } from 'react';
import type { HostInstance } from 'react-native';
import type { CircleProps, EllipseProps, LineProps, PathProps, PolygonProps, RectProps, Svg, SvgProps } from 'react-native-svg';
import { press, type PressHandler } from './element-events';
import { given, isOn, roleOf } from './element-props';
import { attach } from './element-ref';
import type { WithRef } from './element-types';

/** `x` and `y` are one number each: of the ones a text takes for each letter no attribute that is handed on speaks. */
type Shapes = Pick<PathProps, 'd'> & Pick<RectProps, 'x' | 'y'> & Pick<CircleProps, 'cx' | 'cy' | 'r'> & Pick<EllipseProps, 'rx' | 'ry'> & Pick<LineProps, 'x1' | 'x2' | 'y1' | 'y2'> & Pick<PolygonProps, 'points'>;

/** The attributes of an `<svg>` and its shapes, for a component that hands them on: an icon that takes `{...props}`. */
export interface SvgAttributes extends Omit<SvgProps, keyof AriaAttributes | keyof Shapes | 'role' | 'width' | 'height' | 'onClick'>, Shapes, Pick<AriaAttributes, 'aria-label' | 'aria-hidden'> {
  className?: string;
  width?: number | string;
  height?: number | string;
  role?: string;
  onClick?: PressHandler;
  xlinkHref?: string;
  xmlns?: string;
}

const known = new WeakMap<object, RefCallback<Svg>>();

/**
 * A ref to an `<svg>` that gets the view it is drawn in, which can be measured as an element of a page can.
 * react-native-svg gives its own component in its place. The same ref gives the same function, so nothing is attached anew.
 */
export function svgView(ref: Ref<HostInstance> | undefined): RefCallback<Svg> | undefined {
  if (!ref) return undefined;
  let taken = known.get(ref);
  if (!taken) {
    taken = (svg) => (svg?.root ? attach(ref, svg.root as unknown as HostInstance) : undefined);
    known.set(ref, taken);
  }
  return taken;
}

/** `1em` is the size of the text around an icon: 16, as a browser starts with. */
export const inPoints = (value: number | string | undefined): number | string | undefined => {
  const em = typeof value === 'string' ? /^(\d*\.?\d+)r?em$/.exec(value) : null;
  return em ? Number(em[1]) * 16 : value;
};

/** What of some children an SVG draws. Words outside a `<text>` draw nothing, and React Native has no place for them. */
export function drawn(children: ReactNode): ReactElement[] {
  return Children.toArray(children).filter((child) => isValidElement(child));
}

/** The stops of a gradient as the list of elements react-native-svg reads: fragments opened, gaps left out. */
export function stops(children: ReactNode): ReactElement[] {
  return drawn(children).flatMap((child) => (child.type === Fragment ? stops((child.props as { children?: ReactNode }).children) : [child]));
}

type Handed = Omit<SvgProps, 'role' | 'title' | 'children' | keyof Shapes> & Shapes;
/** A shape reads its attributes out of a `style` too, though its types have none. */
type Part = Omit<Handed, 'style'>;

/** Attributes handed on to the text of an SVG. A screen reader goes to the whole SVG, not to its parts. */
export function svgTextProps({ className, xmlns, role, title, onClick, xlinkHref, 'aria-label': label, 'aria-hidden': isHidden, ...props }: SvgAttributes): Part & { children?: ReactNode } {
  return { ...props, ...given({ href: xlinkHref, onPress: onClick && press(onClick) }) };
}

/** Attributes handed on to a shape of an SVG or a group of them. */
export function shapeProps({ children, ...props }: SvgAttributes): Part & { children?: ReactElement[] } {
  return { ...svgTextProps(props), ...given({ children: children === undefined ? undefined : drawn(children) }) };
}

/** What a drawing of the project is given: also `size`, where it takes what the icons of Lucide take, whose press is one of React Native's. */
export type DrawingProps = WithRef<Omit<SvgAttributes, 'onClick' | 'x' | 'y'>> & { onClick?: (event: any) => unknown; /** a list is for the letters of a text, and says nothing here */ x?: SvgAttributes['x'] | readonly unknown[]; y?: SvgAttributes['y'] | readonly unknown[]; size?: number | string; absoluteStrokeWidth?: boolean };

/** Attributes handed on to an `<svg>`. One with a name is a picture for a screen reader; one without says nothing. */
export function svgProps({ ref, size: both, width = both, height = both, style, absoluteStrokeWidth: _absolute, x, y, ...props }: DrawingProps): Handed & Pick<SvgProps, 'role'> & { children?: ReactElement[]; ref?: RefCallback<Svg> } {
  const { role = 'img', title, 'aria-label': label = title } = props;
  const isRead = !!label && !isOn(props['aria-hidden']);
  return {
    ...shapeProps(props),
    ...given({ x: Array.isArray(x) ? undefined : (x as SvgAttributes['x']), y: Array.isArray(y) ? undefined : (y as SvgAttributes['y']), ref: svgView(ref), style, width: inPoints(width), height: inPoints(height) }),
    ...(isRead ? { accessible: true, role: roleOf(role), accessibilityLabel: label } : isOn(props['aria-hidden']) ? { accessible: false } : null),
  };
}
