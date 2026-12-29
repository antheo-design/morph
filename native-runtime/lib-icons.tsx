import { Children, createElement, Fragment, isValidElement, type ComponentType, type ReactElement, type ReactNode, type Ref } from 'react';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';
import * as Shapes from 'react-native-svg';
import { shapeProps, svgProps, svgTextProps, type SvgAttributes } from './element-svg';
import { useTextStyle } from './text-scope';

/**
 * The icons of a package made for the web (Heroicons, React Icons, Remix, Tabler, …), drawn by react-native-svg. Such an
 * icon is a function that gives an `<svg>` and asks for nothing of a page, so it runs here as it is, and what it gives is
 * drawn with the shapes of a phone.
 */

export interface IconProps {
  size?: number | string;
  width?: number | string;
  height?: number | string;
  color?: ColorValue;
  fill?: ColorValue;
  stroke?: ColorValue | number;
  strokeWidth?: number | string;
  /** the size of the text around it, which an icon of `1em` takes */
  em?: number;
  title?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  ref?: Ref<any>;
  // each package has more of its own: `weight` of Phosphor, `absoluteStrokeWidth` of Lucide
  [prop: string]: any;
}

export type NativeIcon = ComponentType<IconProps>;

type Props = Record<string, unknown> & { children?: ReactNode };
type Drawing = (props: Props, ref: unknown) => ReactNode;

const FORWARD = Symbol.for('react.forward_ref');
const MEMO = Symbol.for('react.memo');
const CONTEXTS: ReadonlySet<unknown> = new Set([Symbol.for('react.context'), Symbol.for('react.consumer'), Symbol.for('react.provider')]);

/** What React calls to draw a component; null for one that is no plain function. */
function drawingOf(type: unknown): Drawing | null {
  if (typeof type === 'function') return (type.prototype as { isReactComponent?: unknown } | undefined)?.isReactComponent ? null : (type as Drawing);
  const { $$typeof: kind, render, type: inner } = (type ?? {}) as { $$typeof?: unknown; render?: Drawing; type?: unknown };
  return kind === FORWARD ? (render ?? null) : kind === MEMO ? drawingOf(inner) : null;
}

const PARTS: Readonly<Record<string, ComponentType<any>>> = {
  circle: Shapes.Circle, clipPath: Shapes.ClipPath, defs: Shapes.Defs, ellipse: Shapes.Ellipse, g: Shapes.G, line: Shapes.Line, linearGradient: Shapes.LinearGradient,
  mask: Shapes.Mask, path: Shapes.Path, pattern: Shapes.Pattern, polygon: Shapes.Polygon, polyline: Shapes.Polyline, radialGradient: Shapes.RadialGradient, rect: Shapes.Rect,
  stop: Shapes.Stop, symbol: Shapes.Symbol, use: Shapes.Use,
};

/** What was asked of the icon as a whole. A class or a style goes over what the package writes on its `<svg>`. */
type Asked = Pick<IconProps, 'size' | 'width' | 'height' | 'color' | 'fill' | 'stroke' | 'strokeWidth' | 'style'> & { em: number };

const isColour = (value: unknown): value is ColorValue => value !== undefined && value !== null && !(typeof value === 'number') && !(typeof value === 'string' && /^(?:currentcolor|inherit|[\d.]+)$/i.test(value));

/** The sizes of Font Awesome are classes of its own stylesheet. */
const SIZES: Readonly<Record<string, number>> = { '2xs': 0.625, xs: 0.75, sm: 0.875, lg: 1.25, xl: 1.5, '2xl': 2 };
const timesIn = (className: unknown): number => {
  const name = typeof className === 'string' ? /(?:^|\s)fa-(\d+x|2xs|xs|sm|lg|xl|2xl)(?=\s|$)/.exec(className)?.[1] : undefined;
  return name === undefined ? 1 : (SIZES[name] ?? Number.parseInt(name, 10));
};

/** `1.5em` in points. */
function points(value: unknown, em: number): number | string | undefined {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return undefined;
  const share = /^(\d*\.?\d+)(r?em)$/.exec(value.trim());
  return share ? Number(share[1]) * (share[2] === 'em' ? em : 16) : value;
}

/** The `<svg>` of the icon, with what was asked of the icon written over what the package says. */
function whole({ children, style, ...own }: Props, asked: Asked): ReactElement {
  const its = (style ?? {}) as { color?: ColorValue; width?: number; height?: number };
  const [, , wide = 1, high = 1] = typeof own.viewBox === 'string' ? own.viewBox.split(/[\s,]+/).map(Number) : [];
  const height = points(asked.height ?? asked.size ?? its.height ?? own.height, asked.em) ?? asked.em * timesIn(own.className);
  const width = points(asked.width ?? asked.size ?? its.width ?? own.width, asked.em) ?? (typeof height === 'number' ? (height * wide) / high : height);
  const color = [asked.color, its.color, own.color].find(isColour);
  const { color: _own, ...rest } = its;
  const title = Children.toArray(children).find((child): child is ReactElement<Props> => isValidElement(child) && child.type === 'title');
  const given = svgProps({
    ...(title ? { title: Children.toArray(title.props.children).join('') } : null),
    ...(own as SvgAttributes),
    width,
    height,
    ...(asked.fill === undefined ? null : { fill: asked.fill }),
    ...(isColour(asked.stroke) ? { stroke: asked.stroke } : null),
    ...(asked.strokeWidth === undefined ? null : { strokeWidth: asked.strokeWidth }),
  });
  return createElement(Shapes.Svg, { ...given, color, style: [rest as ViewStyle, asked.style] }, ...inside(children));
}

/** The shapes among some children. Words between them are not drawn, on the web either. */
const inside = (children: ReactNode, asked: Asked | null = null): ReactElement[] => Children.toArray(children).flatMap((child) => drawn(child, asked) ?? []);

/** What stands in a text of a drawing: its words, and parts of it. */
const words = (children: ReactNode): (string | number | ReactElement)[] => Children.toArray(children).flatMap((child) => (isValidElement(child) ? (drawn(child, null) ?? []) : typeof child === 'string' || typeof child === 'number' ? child : []));

/** What a component of the package gave, in the shapes of a phone. */
function drawn(node: ReactNode, asked: Asked | null): ReactElement | null {
  if (Array.isArray(node)) return createElement(Fragment, null, ...inside(node, asked));
  if (!isValidElement<Props>(node)) return null;
  const { type, props, key } = node;
  if (type === 'svg') return asked ? whole(props, asked) : createElement(Shapes.Svg, { ...svgProps(props as SvgAttributes), key }, ...inside(props.children));
  if (type === 'text') return <Shapes.Text key={key} {...svgTextProps(props as SvgAttributes)}>{words(props.children)}</Shapes.Text>;
  if (type === 'tspan') return <Shapes.TSpan key={key} {...svgTextProps(props as SvgAttributes)}>{words(props.children)}</Shapes.TSpan>;
  if (typeof type === 'string') return PARTS[type] ? createElement(PARTS[type], { ...shapeProps(props as SvgAttributes), key }, ...inside(props.children)) : null;
  if (type === (Fragment as unknown)) return createElement(Fragment, { key }, ...inside(props.children, asked));
  if (CONTEXTS.has((type as { $$typeof?: unknown } | null)?.$$typeof)) {
    const { children } = props as { children?: unknown };
    const given = typeof children === 'function' ? (value: unknown): ReactNode => drawn((children as (value: unknown) => ReactNode)(value), asked) : drawn(children as ReactNode, asked);
    return createElement(type as ComponentType<Props>, { ...props, key, children: given as ReactNode });
  }
  return drawingOf(type) ? <Drawn key={key} type={type} given={props} asked={asked} /> : node;
}

/** One component of the package. It is called here, so that its hooks are those of this component. */
function Drawn({ type, given: { ref, ...given }, asked }: { type: unknown; given: Props; asked: Asked | null }): ReactNode {
  return drawn(drawingOf(type)?.(given, ref ?? null), asked);
}

const made = new WeakMap<object, NativeIcon>();

/** The icon of a web package as one of a phone. The same icon always gives the same component. */
export function iconOf(icon: unknown): NativeIcon {
  if (!drawingOf(icon)) return icon as NativeIcon;
  let Icon = made.get(icon as object);
  if (!Icon) {
    const { displayName, name } = icon as { displayName?: string; name?: string };
    Icon = Object.assign(
      function Icon({ em, style, ...props }: IconProps): ReactNode {
        const { fontSize = 16 } = useTextStyle();
        const { size, width, height, color, fill, stroke, strokeWidth } = props;
        return <Drawn type={icon} given={props} asked={{ size, width, height, color, fill, stroke: isColour(stroke) ? stroke : undefined, strokeWidth, style, em: em ?? fontSize }} />;
      },
      { displayName: displayName ?? name ?? 'Icon' },
    );
    made.set(icon as object, Icon);
  }
  return Icon;
}

/** All of a package of icons (`import * as Icons`), each of them made when it is asked for. */
export function iconsOf<Icons extends object>(icons: Icons): { [name in keyof Icons]: NativeIcon } & Record<string, NativeIcon> {
  return new Proxy(icons, { get: (own, name) => (typeof name === 'string' && /^[A-Z]|^default$/.test(name) && !/(?:Context|Provider)$/.test(name) ? iconOf(Reflect.get(own, name)) : Reflect.get(own, name)) }) as { [name in keyof Icons]: NativeIcon } & Record<string, NativeIcon>;
}
