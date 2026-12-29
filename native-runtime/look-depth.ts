import type { HostInstance } from 'react-native';

/** One step of a transform of React Native: `{ translateX: 4 }`. */
export type DeepStep = { [name: string]: string | number | number[] };

/**
 * The elements that stand in a perspective (look-deep.tsx), for what writes their transform while the app runs: each takes
 * what is written, null for nothing any more, and says what its view gets for it.
 */
export const poses = new WeakMap<HostInstance, (written: readonly DeepStep[] | null) => { [property: string]: unknown }>();

/** `translateZ(z)`: a phone has none, but the way along x of a box that is turned aside is the way towards the eye. */
export function towards(z: number): DeepStep[] {
  'worklet';
  return z ? [{ rotateY: '90deg' }, { translateX: -z }, { rotateY: '-90deg' }] : [];
}

export type Place = string | readonly (string | number)[] | undefined;
export type Way = readonly [number, number, number];

export interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What turns a box while the app runs: values on the UI thread, and what they come to. `turn` is a worklet. */
export interface Turning {
  values: { [name: string]: { value: any } };
  /** the transform and the origin of the style it has besides */
  own: readonly DeepStep[] | null;
  origin?: Place;
  window: { width: number; height: number };
  turn: (turning: Turning) => { steps: DeepStep[]; origin: Place };
}

/** A box around an element that turns by itself: how large it is, and where its middle is from that of the element. */
interface Turned {
  turning: Turning;
  box: Frame;
  from: Way;
}

/** All that is between the eye and an element, from the outside in, and the element's own place. */
export interface Chain {
  pieces: readonly (readonly DeepStep[] | Turned)[];
  self: Frame;
}

/** `50% 100% -20px` from the middle of a box, in points. */
export function fromMiddle(place: Place, { width, height }: Frame): Way {
  'worklet';
  const [x = '50%', y = '50%', z = 0] = typeof place === 'string' ? (place === 'center' ? [] : place.split(/\s+/).filter(Boolean)) : (place ?? []);
  const along = (at: string | number, size: number): number => (String(at).endsWith('%') ? (Number.parseFloat(String(at)) / 100) * size : Number.parseFloat(String(at)) || 0) - size / 2;
  return [along(x, width), along(y, height), Number.parseFloat(String(z)) || 0];
}

/** Steps around another place than the middle, always the same ones, so that one list can turn into another. */
export function around([x, y, z]: Way, steps: readonly DeepStep[]): DeepStep[] {
  'worklet';
  if (!steps.length) return [];
  const go = (sign: 1 | -1): DeepStep[] => (x || y ? [{ translateX: x * sign }, { translateY: y * sign }] : []);
  return [...go(1), ...towards(z), ...steps, ...towards(-z), ...go(-1)];
}

/** Shares of its own size, for a box that is not the view that is moved by them. */
export function inPoints(steps: readonly DeepStep[], { width, height }: Frame): DeepStep[] {
  'worklet';
  return steps.map((step) => Object.fromEntries(Object.entries(step).map(([name, value]) => [name, /^translate[XY]$/.test(name) && String(value).endsWith('%') ? (Number.parseFloat(String(value)) / 100) * (name === 'translateX' ? width : height) : value])));
}

/** How an element is seen that is turned by these steps itself: all of it as one transform around its middle. */
export function seenIn({ pieces, self }: Chain, own: readonly DeepStep[], origin: Place): DeepStep[] {
  'worklet';
  const steps: DeepStep[] = [];
  for (const piece of pieces) {
    if ('turning' in piece) {
      const { turning, box, from } = piece;
      const now = turning.turn(turning);
      const [x, y, z] = fromMiddle(now.origin, box);
      steps.push(...around([x + from[0], y + from[1], z], inPoints(now.steps, box)));
    } else steps.push(...piece);
  }
  return [...steps, ...around(fromMiddle(origin, self), inPoints(own, self))];
}

/** What a view is told of a style that is written to its element: its transform as it is seen where it stands. */
export function asSeen(element: HostInstance, style: { [property: string]: unknown }): { [property: string]: unknown } {
  const pose = 'transform' in style ? poses.get(element) : undefined;
  return pose ? { ...style, ...pose(style['transform'] as readonly DeepStep[] | null) } : style;
}

/** How far a step takes a point: only what is needed to tell what stands nearer. */
type Point = readonly [number, number, number];

const degrees = (value: unknown): number => {
  'worklet';
  return (Number.parseFloat(String(value)) * (String(value).endsWith('rad') ? 180 / Math.PI : 1) * Math.PI) / 180;
};

function through([x, y, z]: Point, name: string, value: unknown): Point {
  'worklet';
  const by = Number(value) || 0;
  const [sin, cos] = /^rotate/.test(name) ? [Math.sin(degrees(value)), Math.cos(degrees(value))] : [0, 1];
  switch (name) {
    case 'translateX':
      return [x + by, y, z];
    case 'translateY':
      return [x, y + by, z];
    case 'scale':
      return [x * by, y * by, z];
    case 'scaleX':
      return [x * by, y, z];
    case 'scaleY':
      return [x, y * by, z];
    case 'rotateX':
      return [x, y * cos - z * sin, y * sin + z * cos];
    case 'rotateY':
      return [x * cos + z * sin, y, z * cos - x * sin];
    case 'rotate':
    case 'rotateZ':
      return [x * cos - y * sin, x * sin + y * cos, z];
    default:
      return [x, y, z];
  }
}

/** How near the middle of a box is to the eye once it is turned and moved; 0 where it lies flat. */
export function nearness(steps: readonly DeepStep[]): number {
  'worklet';
  const flat = steps.filter((step) => !('perspective' in step));
  return Math.round(flat.reduceRight<Point>((at, step) => Object.entries(step).reduce((from, [name, value]) => through(from, name, value), at), [0, 0, 0])[2]);
}
