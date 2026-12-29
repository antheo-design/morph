import { type ComponentType, type ReactNode } from 'react';
import { createMotion } from './motion-element';
import { shapeFacts, type ShapeFacts } from './motion-path';
import { degrees, length, type MotionValues } from './motion-style';
import type { WithMotion } from './motion-types';

/** Motion's names for attributes that share a name with a transform: `attrX` is the `x` of a <rect>. */
const RENAMED: { [key: string]: string } = { attrX: 'x', attrY: 'y' };
const TURNS = ['x', 'y', 'translateX', 'translateY', 'scale', 'scaleX', 'scaleY', 'rotate', 'rotateZ', 'skew', 'skewX', 'skewY'];
const LINE = ['pathLength', 'pathOffset', 'pathSpacing'];

const share = (value: unknown, otherwise: number): number => {
  'worklet';
  return value === undefined ? otherwise : typeof value === 'number' ? value : parseFloat(String(value)) / (String(value).endsWith('%') ? 100 : 1);
};

/** Multiplies two matrices of the kind an SVG has: [a, b, c, d, e, f]. */
function times(m: number[], n: number[]): number[] {
  'worklet';
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  const [g = 1, h = 0, i = 0, j = 1, k = 0, l = 0] = n;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

/** Motion's transforms on a shape as one matrix, around the middle of the shape unless an origin is said. */
export function matrixOf(values: MotionValues, { box }: ShapeFacts): number[] {
  'worklet';
  const number = (key: string, otherwise: number): number => (values[key] === undefined ? otherwise : parseFloat(String(length(values[key] ?? 0))) || 0);
  const angle = (key: string): number => (degrees(values[key] ?? 0) * Math.PI) / 180;
  const [x, y] = [box.x + box.width * share(values['originX'], 0.5), box.y + box.height * share(values['originY'], 0.5)];
  const turn = angle('rotate') + angle('rotateZ');
  const steps = [
    [1, 0, 0, 1, number('x', 0) + number('translateX', 0) + x, number('y', 0) + number('translateY', 0) + y],
    [number('scale', 1) * number('scaleX', 1), 0, 0, number('scale', 1) * number('scaleY', 1), 0, 0],
    [Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0],
    [1, Math.tan(angle('skewY')), Math.tan(angle('skew') + angle('skewX')), 1, 0, 0],
    [1, 0, 0, 1, -x, -y],
  ];
  return steps.reduce(times);
}

/**
 * Motion's values as attributes of react-native-svg. A drawn share of a line (`pathLength`) becomes dashes as long as the
 * line itself: a phone's SVG has no way to say how long a line counts.
 */
export function shapeProps(values: MotionValues, facts: ShapeFacts): { [name: string]: unknown } {
  'worklet';
  const props: { [name: string]: unknown } = {};
  let isTurned = false;
  for (const key of Object.keys(values)) {
    const value = values[key];
    if (value === undefined || LINE.includes(key) || key.startsWith('origin')) continue;
    if (TURNS.includes(key)) isTurned = true;
    else props[RENAMED[key] ?? key] = length(value);
  }
  if (isTurned) props['matrix'] = matrixOf(values, facts);
  const { pathLength, pathOffset, pathSpacing } = values;
  if (pathLength !== undefined || pathOffset !== undefined || pathSpacing !== undefined) {
    const drawn = share(pathLength, 1);
    props['strokeDasharray'] = [drawn * facts.length, share(pathSpacing, 1) * facts.length];
    props['strokeDashoffset'] = -share(pathOffset, 0) * facts.length;
  }
  return props;
}

/** A shape of react-native-svg with Motion's props: `const MotionPath = createMotionShape(Path)`. */
export function createMotionShape<P extends object>(Host: ComponentType<P>): (props: WithMotion<P>) => ReactNode {
  return createMotion(Host, { shape: { props: shapeProps, facts: shapeFacts, transform: matrixOf } });
}
