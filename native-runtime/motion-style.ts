import { nearness, seenIn, towards, type Chain, type DeepStep, type Place, type Turning } from './look-depth';
import type { MotionScalar } from './motion-mix';

export type MotionValues = { [key: string]: MotionScalar | undefined };

/** The size of the window, for `vw` and `vh`. */
export interface Window {
  width: number;
  height: number;
}

/** A length as React Native takes it: `12px` is 12, `1.5rem` is 24, `100vw` as many points as the window is wide. A percentage and anything else stay as they are. */
export function length(value: MotionScalar, window: Window | null = null): MotionScalar {
  'worklet';
  if (typeof value === 'number') return value;
  const found = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|rem|em|[sld]?v[wh])?$/.exec(value);
  if (!found) return value;
  const [, digits = '0', unit = 'px'] = found;
  const number = parseFloat(digits);
  if (unit.endsWith('vw') || unit.endsWith('vh')) return window ? (number * (unit.endsWith('w') ? window.width : window.height)) / 100 : value;
  return number * (unit === 'px' ? 1 : 16);
}

/** An angle in degrees, whatever unit it is written in. */
export function degrees(value: MotionScalar): number {
  'worklet';
  if (typeof value === 'number') return value;
  const number = parseFloat(value) || 0;
  if (value.endsWith('turn')) return number * 360;
  return value.endsWith('grad') ? number * 0.9 : value.endsWith('rad') ? (number * 180) / Math.PI : number;
}

const number = (value: MotionScalar): number => {
  'worklet';
  if (typeof value === 'number') return value;
  return value.endsWith('%') ? parseFloat(value) / 100 : parseFloat(value) || 0;
};

export type Step = { [name: string]: MotionScalar };

/** Motion's transforms as a list for React Native. The order is Motion's: first the place, then the size, then the turn. */
function transformOf(values: MotionValues, window: Window | null): Step[] {
  'worklet';
  const steps: Step[] = [];
  const add = (key: string, name: string, read: (value: MotionScalar) => MotionScalar): void => {
    const value = values[key];
    if (value === undefined) return;
    // `calc(-50% + 10px)`: a step by a share of the element, then one by points
    const sum = typeof value === 'string' ? /^calc\(\s*([-\d.e]+)%\s+([-+])\s+([-\d.e]+)px\s*\)$/.exec(value) : null;
    if (sum) steps.push({ [name]: `${parseFloat(sum[1] ?? '0')}%` }, { [name]: parseFloat(sum[3] ?? '0') * (sum[2] === '-' ? -1 : 1) });
    else steps.push({ [name]: read(value) });
  };
  const place = (value: MotionScalar): MotionScalar => length(value, window);
  const angle = (value: MotionScalar): string => `${degrees(value)}deg`;
  const deep = (key: string): void => void (values[key] !== undefined && steps.push(...(towards(number(length(values[key], window))) as Step[])));
  add('transformPerspective', 'perspective', length);
  add('perspective', 'perspective', length);
  add('x', 'translateX', place);
  add('y', 'translateY', place);
  deep('z');
  add('translateX', 'translateX', place);
  add('translateY', 'translateY', place);
  deep('translateZ');
  add('scale', 'scale', number);
  add('scaleX', 'scaleX', number);
  add('scaleY', 'scaleY', number);
  add('rotate', 'rotate', angle);
  add('rotateX', 'rotateX', angle);
  add('rotateY', 'rotateY', angle);
  add('rotateZ', 'rotateZ', angle);
  add('skew', 'skewX', angle);
  add('skewX', 'skewX', angle);
  add('skewY', 'skewY', angle);
  return steps;
}

/** Where an element is shown that takes the place of another with its `layoutId`, or gives it back. */
function flightOf(values: MotionValues): Step[] {
  'worklet';
  const { layoutX, layoutY, layoutScaleX, layoutScaleY } = values;
  if (layoutX === undefined) return [];
  return [{ translateX: layoutX }, { translateY: layoutY ?? 0 }, { scaleX: layoutScaleX ?? 1 }, { scaleY: layoutScaleY ?? 1 }];
}

const SHORT = ['transformPerspective', 'perspective', 'x', 'y', 'z', 'translateX', 'translateY', 'translateZ', 'scale', 'scaleX', 'scaleY', 'scaleZ', 'rotate', 'rotateX', 'rotateY', 'rotateZ', 'skew', 'skewX', 'skewY', 'originX', 'originY', 'originZ'];
const ANYTHING = ['opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'aspectRatio'];

/** The names that are Motion's own and no style of React Native. */
export const isShorthand = (key: string): boolean => SHORT.includes(key);

/** Motion counts an origin from 0 to 1, React Native takes a percentage or points. */
function originOf({ originX, originY, originZ }: MotionValues): [MotionScalar, MotionScalar, number] {
  'worklet';
  const share = (value: MotionScalar | undefined): MotionScalar => (value === undefined ? '50%' : typeof value === 'number' ? `${value * 100}%` : length(value));
  return [share(originX), share(originY), originZ === undefined ? 0 : number(length(originZ))];
}

/**
 * Motion's values as one style of React Native. `around` is the transform the element's own style has: a class like
 * `-translate-x-1/2` moves the element first, and Motion moves it from there.
 */
export function nativeStyle(values: MotionValues, around: readonly Step[] | null, window: Window | null = null): { [name: string]: unknown } {
  'worklet';
  const style: { [name: string]: unknown } = {};
  let isMoved = false;
  for (const key of Object.keys(values)) {
    const value = values[key];
    if (value === undefined) continue;
    if (key.startsWith('layout')) isMoved = true;
    else if (SHORT.includes(key)) isMoved = isMoved || !key.startsWith('origin');
    else if (key === 'zIndex') style[key] = Math.round(number(value));
    // a spring that swings past its end would lead these below 0, which a phone does not read
    else if (key === 'filter' && typeof value === 'string') style[key] = value.replace(/\b(blur|brightness|contrast|grayscale|invert|opacity|saturate|sepia)\(\s*-[\d.]+(?:e[-+]?\d+)?/g, '$1(0');
    else if (key !== 'visibility') style[key] = ANYTHING.includes(key) ? number(value) : length(value, window);
  }
  if (isMoved) style['transform'] = [...flightOf(values), ...(around ?? []), ...transformOf(values, window)];
  if (values['layoutOpacity'] !== undefined) style['opacity'] = number(values['layoutOpacity']) * number(values['opacity'] ?? 1);
  const { visibility } = values;
  if (visibility !== undefined) {
    // what is hidden keeps its room, shows nothing and takes no touches
    const isHidden = visibility === 'hidden' || visibility === 'collapse';
    if (isHidden) style['opacity'] = 0;
    if (isHidden || style['pointerEvents'] === undefined) style['pointerEvents'] = isHidden ? 'none' : 'auto';
  }
  const { originX, originY } = values;
  if (originX !== undefined || originY !== undefined) style['transformOrigin'] = originOf(values);
  return style;
}

/** What Motion's values turn an element by, and around what, for one that stands in a scene of three dimensions. */
export function turnOf({ values, own, origin, window }: Turning): { steps: DeepStep[]; origin: Place } {
  'worklet';
  const now: MotionValues = {};
  for (const key of Object.keys(values)) now[key] = values[key]?.value;
  const hasOrigin = now['originX'] !== undefined || now['originY'] !== undefined || now['originZ'] !== undefined;
  return { steps: [...flightOf(now), ...(own ?? []), ...transformOf(now, window)], origin: hasOrigin ? originOf(now) : origin };
}

/** The style of an element of Motion in such a scene: turned as it is seen, or not at all when what stands in it is. */
export function deepStyle(style: { [name: string]: unknown }, turning: Turning, chain: Chain | null, turns: boolean, isSorted: boolean): { [name: string]: unknown } {
  'worklet';
  if (turns) return { ...style, transform: [] };
  if (!chain) return style;
  const { steps, origin } = turnOf(turning);
  const transform = seenIn(chain, steps, origin);
  return { ...style, transform, transformOrigin: 'center', ...(isSorted && style['zIndex'] === undefined ? { zIndex: nearness(transform) } : {}) };
}
