/** The easings of Motion (motion.dev), written so that they also run on the UI thread. */

export type EasingFunction = (progress: number) => number;
export type EasingName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'circIn' | 'circOut' | 'circInOut' | 'backIn' | 'backOut' | 'backInOut' | 'anticipate';
export type BezierDefinition = readonly [number, number, number, number];
export type Easing = EasingName | BezierDefinition | EasingFunction;

/** One coordinate of a cubic curve from 0 to 1 with the control points `a` and `b`, at `t`. */
function along(t: number, a: number, b: number): number {
  'worklet';
  return t * (3 * (1 - t) * ((1 - t) * a + t * b) + t * t);
}

function onBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  'worklet';
  if (x1 === y1 && x2 === y2) return x;
  // Newton's method, kept between two bounds: the t where the curve is at x
  let low = 0;
  let high = 1;
  let t = x;
  for (let i = 0; ; i++) {
    if (!(t >= low && t <= high)) t = (low + high) / 2;
    const off = along(t, x1, x2) - x;
    if (off * off < 1e-28 || i === 40) break;
    if (off > 0) high = t;
    else low = t;
    t -= (off * 1e-7) / (along(t + 1e-7, x1, x2) - x - off);
  }
  return along(t, y1, y2);
}

export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFunction {
  'worklet';
  return (p) => {
    'worklet';
    return onBezier(x1, y1, x2, y2, p);
  };
}

export function linear(p: number): number {
  'worklet';
  return p;
}
export function easeIn(p: number): number {
  'worklet';
  return onBezier(0.42, 0, 1, 1, p);
}
export function easeOut(p: number): number {
  'worklet';
  return onBezier(0, 0, 0.58, 1, p);
}
export function easeInOut(p: number): number {
  'worklet';
  return onBezier(0.42, 0, 0.58, 1, p);
}
export function backOut(p: number): number {
  'worklet';
  return onBezier(0.33, 1.53, 0.69, 0.99, p);
}
export function backIn(p: number): number {
  'worklet';
  return 1 - backOut(1 - p);
}
export function backInOut(p: number): number {
  'worklet';
  return p <= 0.5 ? backIn(2 * p) / 2 : (2 - backIn(2 * (1 - p))) / 2;
}
export function circIn(p: number): number {
  'worklet';
  return 1 - Math.sin(Math.acos(p));
}
export function circOut(p: number): number {
  'worklet';
  return 1 - circIn(1 - p);
}
export function circInOut(p: number): number {
  'worklet';
  return p <= 0.5 ? circIn(2 * p) / 2 : (2 - circIn(2 * (1 - p))) / 2;
}
export function anticipate(p: number): number {
  'worklet';
  if (p >= 1) return 1;
  return p * 2 < 1 ? 0.5 * backIn(p * 2) : 0.5 * (2 - Math.pow(2, -10 * (p * 2 - 1)));
}

export function steps(count: number, direction: 'start' | 'end' = 'end'): EasingFunction {
  'worklet';
  return (p) => {
    'worklet';
    const at = (direction === 'end' ? Math.min(p, 0.999) : Math.max(p, 0.001)) * count;
    return Math.min(1, Math.max(0, (direction === 'end' ? Math.floor(at) : Math.ceil(at)) / count));
  };
}

/** The easing plays forwards, then backwards. */
export function mirrorEasing(easing: EasingFunction): EasingFunction {
  'worklet';
  return (p) => {
    'worklet';
    return p <= 0.5 ? easing(2 * p) / 2 : (2 - easing(2 * (1 - p))) / 2;
  };
}

export function reverseEasing(easing: EasingFunction): EasingFunction {
  'worklet';
  return (p) => {
    'worklet';
    return 1 - easing(1 - p);
  };
}

/** An easing as points close to each other, for one that only the JavaScript thread can run. */
export function sampled(easing: EasingFunction): EasingFunction {
  const count = 120;
  const points = Array.from({ length: count + 1 }, (_, i) => easing(i / count));
  return (p) => {
    'worklet';
    const at = Math.min(1, Math.max(0, p)) * count;
    const i = Math.min(count - 1, Math.floor(at));
    const [before = 0, after = 0] = [points[i], points[i + 1]];
    return before + (after - before) * (at - i);
  };
}

/** The function an easing of a transition stands for: a name, four numbers of a curve, or a function already. */
export function easingOf(easing: Easing): EasingFunction {
  'worklet';
  if (typeof easing === 'function') return easing;
  if (typeof easing !== 'string') return cubicBezier(easing[0], easing[1], easing[2], easing[3]);
  switch (easing) {
    case 'linear':
      return linear;
    case 'easeIn':
      return easeIn;
    case 'easeOut':
      return easeOut;
    case 'circIn':
      return circIn;
    case 'circOut':
      return circOut;
    case 'circInOut':
      return circInOut;
    case 'backIn':
      return backIn;
    case 'backOut':
      return backOut;
    case 'backInOut':
      return backInOut;
    case 'anticipate':
      return anticipate;
    default:
      return easeInOut;
  }
}
