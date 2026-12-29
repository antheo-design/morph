import type { HostInstance } from 'react-native';
import { affineOf, DOMMatrix, multiply, type Affine } from './canvas-matrix';
import { drawnProps, drawnView, matrixOf } from './element-shape';
import { outlineOf } from './motion-path';

type Point = { x?: number; y?: number };
type Props = { readonly [name: string]: unknown };
type Drawn = Parameters<typeof drawnView>[0] | HostInstance;

/** The browser's DOMPoint, and the SVGPoint that `svg.createSVGPoint()` gives, on a flat drawing. */
export class DOMPoint {
  constructor(public x = 0, public y = 0, public z = 0, public w = 1) {}

  static fromPoint({ x, y, z, w }: Point & { z?: number; w?: number } = {}): DOMPoint {
    return new DOMPoint(x, y, z, w);
  }

  matrixTransform(matrix?: Parameters<typeof affineOf>[0]): DOMPoint {
    const [a, b, c, d, e, f] = affineOf(matrix);
    return new DOMPoint(a * this.x + c * this.y + e * this.w, b * this.x + d * this.y + f * this.w, this.z, this.w);
  }

  toJSON(): { x: number; y: number; z: number; w: number } {
    const { x, y, z, w } = this;
    return { x, y, z, w };
  }
}

const SHAPE = /RNSVG(?:Path|Rect|Circle|Ellipse|Line|Polygon|Polyline)$/;
const isSvg = (view: HostInstance): boolean => /RNSVGSvgView/.test(view.tagName);
const numberOf = (value: unknown, otherwise: number): number => (value === undefined || value === null || Number.isNaN(parseFloat(String(value))) ? otherwise : parseFloat(String(value)));

/** How a group or a shape is moved in what is around it. */
function ownMatrix(view: HostInstance): Affine {
  const { matrix, transform } = drawnProps(view);
  return Array.isArray(matrix) ? (matrix as unknown as Affine) : matrixOf(typeof transform === 'string' ? transform : '');
}

/** The matrix that puts a `viewBox` into the box of its `<svg>`, as `preserveAspectRatio` says. */
function fitted(view: HostInstance, width: number, height: number): Affine {
  const { minX, minY, vbWidth, vbHeight, align, meetOrSlice } = drawnProps(view);
  const [wide, high] = [numberOf(vbWidth, 0), numberOf(vbHeight, 0)];
  if (!wide || !high) return [1, 0, 0, 1, 0, 0];
  const [left, top] = [numberOf(minX, 0), numberOf(minY, 0)];
  let [x, y] = [width / wide, height / high];
  const [, across = 'Mid', down = 'Mid'] = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(String(align ?? '')) ?? [];
  const isStretched = align === 'none' || meetOrSlice === 2;
  if (!isStretched) x = y = meetOrSlice === 1 ? Math.max(x, y) : Math.min(x, y);
  const part = { Min: 0, Mid: 0.5, Max: 1 } as const;
  const rest = (free: number, side: string): number => (isStretched ? 0 : free * part[side as keyof typeof part]);
  return [x, 0, 0, y, rest(width - wide * x, across) - left * x, rest(height - high * y, down) - top * y];
}

function matrixTo(element: Drawn | null | undefined, onScreen: boolean): DOMMatrix | null {
  let view = element ? (drawnView(element as Parameters<typeof drawnView>[0]) as unknown as HostInstance | null) : null;
  let all: Affine = [1, 0, 0, 1, 0, 0];
  for (; view && !isSvg(view); view = view.parentElement as HostInstance | null) all = multiply(ownMatrix(view), all);
  if (!view) return null;
  const { x, y, width, height } = view.getBoundingClientRect();
  all = multiply(fitted(view, width, height), all);
  return new DOMMatrix(onScreen ? multiply([1, 0, 0, 1, x, y], all) : all);
}

/** `element.getScreenCTM()`: from the units of a drawing to the points of the screen. A group around it that is turned by a style is not counted. */
export const screenMatrix = (element: Drawn | null | undefined): DOMMatrix | null => matrixTo(element, true);
/** `element.getCTM()`: to the box of its `<svg>`. */
export const drawingMatrix = (element: Drawn | null | undefined): DOMMatrix | null => matrixTo(element, false);

/** `element instanceof SVGGeometryElement`: whether it is a line or a form, and not a group or a text. */
export const isShape = (element: unknown): element is HostInstance => typeof element === 'object' && element !== null && SHAPE.test((drawnView(element as Parameters<typeof drawnView>[0]) as unknown as HostInstance).tagName ?? '');

function linesOf(element: Drawn | null | undefined): { lines: [number, number][][]; props: Props; view: HostInstance } | null {
  const view = element ? (drawnView(element as Parameters<typeof drawnView>[0]) as unknown as HostInstance) : null;
  if (!view || !isShape(view)) return null;
  const props = drawnProps(view);
  return { lines: outlineOf(props), props, view };
}

/** `shape.isPointInFill(point)`, whatever the shape is filled with. */
export function isInFill(element: Drawn | null | undefined, { x = 0, y = 0 }: Point = {}): boolean {
  const { lines = [], props } = linesOf(element) ?? {};
  let winding = 0;
  let crossings = 0;
  for (const line of lines) {
    line.forEach(([x1, y1], i) => {
      // every line of a filled shape goes back to where it began
      const [x2, y2] = line[(i + 1) % line.length] ?? [x1, y1];
      if (y1 <= y === y2 <= y || x1 + ((y - y1) / (y2 - y1)) * (x2 - x1) <= x) return;
      winding += y1 <= y ? 1 : -1;
      crossings += 1;
    });
  }
  // the native view has a number for the rule: 0 is evenodd
  return props?.['fillRule'] === 'evenodd' || props?.['fillRule'] === 0 ? crossings % 2 === 1 : winding !== 0;
}

/** The width of a stroke, which a group can say for its shapes. */
function strokeOf(view: HostInstance): number {
  for (let at: HostInstance | null = view; at && !isSvg(at); at = at.parentElement as HostInstance | null) {
    const { strokeWidth, propList } = drawnProps(at);
    if (strokeWidth !== undefined && strokeWidth !== null && (!Array.isArray(propList) || propList.includes('strokeWidth'))) return numberOf(strokeWidth, 1);
  }
  return 1;
}

/** `shape.isPointInStroke(point)`, on a line drawn without gaps and with round corners and ends. */
export function isInStroke(element: Drawn | null | undefined, { x = 0, y = 0 }: Point = {}): boolean {
  const { lines = [], view } = linesOf(element) ?? {};
  const reach = view ? strokeOf(view) / 2 : 0;
  return lines.some((line) =>
    line.some(([x1, y1], i) => {
      const [x2, y2] = line[i + 1] ?? [x1, y1];
      const [wide, high] = [x2 - x1, y2 - y1];
      const at = Math.min(1, Math.max(0, ((x - x1) * wide + (y - y1) * high) / (wide * wide + high * high || 1)));
      return Math.hypot(x - x1 - at * wide, y - y1 - at * high) <= reach;
    }),
  );
}
