import { processColor, type HostInstance } from 'react-native';

/** A shape of react-native-svg, or the native view that draws one. */
type Shape = { setNativeProps(props: never): void; readonly root?: unknown };
type Attribute = string | number | boolean | null | undefined;

/** What react-native-svg hands from a group to its shapes. A shape lists which of them it says itself. */
const INHERITED = ['fill', 'fillOpacity', 'fillRule', 'stroke', 'strokeWidth', 'strokeOpacity', 'strokeDasharray', 'strokeDashoffset', 'strokeLinecap', 'strokeLinejoin', 'strokeMiterlimit'];
const PLACES = /^(?:x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|strokeWidth)$/;

/** `stroke-width` as `strokeWidth`. */
const nameOf = (attribute: string): string => attribute.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

const share = (value: string | number): number => {
  const part = typeof value === 'string' && value.trim().endsWith('%') ? parseFloat(value) / 100 : Number(value);
  return Number.isNaN(part) ? 1 : Math.min(1, Math.max(0, part));
};

/** A paint as react-native-svg gives it to its native views. */
function brush(value: string | number): object | null {
  const text = String(value).trim();
  if (text === 'none') return null;
  if (text === 'currentColor') return { type: 2 };
  const [, from] = /^url\(["']?#(.+?)["']?\)$/.exec(text) ?? [];
  return from ? { type: 1, brushRef: from } : { type: 0, payload: processColor(text) };
}

type Matrix = [number, number, number, number, number, number];
const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

function stepOf(name: string, given: readonly number[]): Matrix {
  const [a = 0, b, c] = given;
  const angle = (a * Math.PI) / 180;
  switch (name) {
    case 'translate':
      return [1, 0, 0, 1, a, b ?? 0];
    case 'scale':
      return [a, 0, 0, b ?? a, 0, 0];
    case 'rotate': {
      const turn: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
      return b === undefined ? turn : times(times([1, 0, 0, 1, b, c ?? 0], turn), [1, 0, 0, 1, -b, -(c ?? 0)]);
    }
    case 'skewX':
      return [1, 0, Math.tan(angle), 1, 0, 0];
    case 'skewY':
      return [1, Math.tan(angle), 0, 1, 0, 0];
    default:
      return [a, b ?? 0, c ?? 0, given[3] ?? 1, given[4] ?? 0, given[5] ?? 0];
  }
}

/** The `transform` of a shape, `translate(10 20) rotate(45 50 50)`, as the six numbers of its matrix. */
export function matrixOf(transform: string): Matrix {
  let all: Matrix = [1, 0, 0, 1, 0, 0];
  for (const [, name = '', given = ''] of transform.matchAll(/(translate|scale|rotate|skewX|skewY|matrix)\s*\(([^)]*)\)/g)) all = times(all, stepOf(name, given.split(/[\s,]+/).filter(Boolean).map(Number)));
  return all;
}

const numbers = (text: string | number): number[] => String(text).split(/[\s,]+/).filter(Boolean).map((one) => parseFloat(one)).filter((one) => !Number.isNaN(one));

/** One attribute as the native view of a shape takes it; null when it takes no such attribute. */
function nativeProp(name: string, value: string | number): Record<string, unknown> | null {
  if (name === 'd') return { d: String(value) };
  if (/^(?:opacity|fillOpacity|strokeOpacity)$/.test(name)) return { [name]: share(value) };
  if (name === 'fill' || name === 'stroke') return { [name]: brush(value) };
  if (name === 'strokeDashoffset') return { [name]: parseFloat(String(value)) || 0 };
  if (name === 'strokeDasharray') {
    const dashes = numbers(value);
    return { [name]: dashes.length % 2 ? [...dashes, ...dashes] : dashes.length ? dashes : null };
  }
  if (name === 'transform') return { matrix: matrixOf(String(value)) };
  return PLACES.test(name) ? { [name]: typeof value === 'number' ? value : value.trim().replace(/px$/, '') } : null;
}

/** The native view behind a shape: react-native-svg's components hold it as their root. */
export function drawnView(shape: Shape): Shape {
  let view = shape;
  while (view.root) view = view.root as Shape;
  return view;
}

const written = new WeakMap<object, Map<string, string>>();

/**
 * `shape.setAttribute('d', path)` and `shape.style.opacity = '0.5'` for a shape of an SVG, sixty times a second if need
 * be: its native view is told, nothing is drawn again. What is written stays until React gives the attribute another value.
 */
export function writeShape(shape: Shape | null | undefined, attributes: { readonly [attribute: string]: Attribute }): void {
  if (!shape) return;
  const view = drawnView(shape);
  const known = written.get(view) ?? new Map<string, string>();
  written.set(view, known);
  const props: Record<string, unknown> = {};
  for (const [attribute, value] of Object.entries(attributes)) {
    // an attribute is always text: `String(null)` paints nothing a browser could read either
    if (value === null || value === undefined || typeof value === 'boolean' || /NaN|Infinity/.test(String(value))) continue;
    const name = nameOf(attribute);
    known.set(name, String(value));
    if (name === 'points') shape.setNativeProps({ points: String(value) } as never);
    else Object.assign(props, nativeProp(name, value));
  }
  const paints = INHERITED.filter((name) => name in props);
  // what a shape says itself wins over the group around it, once it is on its list
  const own = (shape as { readonly props?: Record<string, unknown> }).props;
  if (paints.length && own) props['propList'] = INHERITED.filter((name) => known.has(name) || own[name] !== undefined || styled(own['style'], name));
  if (Object.keys(props).length) view.setNativeProps(props as never);
}

const styled = (style: unknown, name: string): boolean => (Array.isArray(style) ? style.some((one) => styled(one, name)) : typeof style === 'object' && style !== null && (style as Record<string, unknown>)[name] !== undefined);

/** What the native view of a shape draws: what its component gave it, and what code wrote to it since. */
export function drawnProps(view: object): { readonly [name: string]: unknown } {
  const { __internalInstanceHandle: handle } = view as { __internalInstanceHandle?: { stateNode?: { canonical?: { currentProps?: object } } } };
  const own = [...(written.get(view) ?? [])].map(([name, value]): [string, unknown] => (name === 'transform' ? ['matrix', matrixOf(value)] : [name, value]));
  return { ...handle?.stateNode?.canonical?.currentProps, ...Object.fromEntries(own) };
}

/** Whether an attribute was written with this value already: `shape.getAttribute(name) === value`, asked before writing it. */
export function hasWritten(shape: Shape | null | undefined, attribute: string, value: Attribute): boolean {
  return !!shape && written.get(drawnView(shape))?.get(nameOf(attribute)) === String(value);
}

/** `svg.children` and `group.children`: react-native-svg puts everything in an `<svg>` into one group of its own. */
export function shapesOf(element: Shape | HostInstance | null | undefined): HostInstance[] {
  const view = element ? (drawnView(element as Shape) as unknown as HostInstance) : null;
  const children = Array.from(view?.children ?? []) as unknown as HostInstance[];
  const [only] = children;
  return children.length === 1 && only?.tagName === 'RN:RNSVGGroup' && view?.tagName !== 'RN:RNSVGGroup' ? (Array.from(only.children) as unknown as HostInstance[]) : children;
}
