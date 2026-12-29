import { easingOf, type Easing } from './motion-ease';
import { inertia, type InertiaOptions } from './motion-inertia';
import { emptyLike, interpolate, isAnimatable, mix, type MotionScalar } from './motion-mix';
import { spring, type Movement, type SpringOptions } from './motion-spring';

/** One animation of one value, with every time in milliseconds. */
export interface RunOptions extends SpringOptions, InertiaOptions {
  type?: 'spring' | 'inertia' | 'keyframes';
  ease?: Easing | readonly Easing[];
  times?: readonly number[];
  delay?: number;
  repeat?: number;
  repeatType?: 'loop' | 'reverse' | 'mirror';
  repeatDelay?: number;
  /** units per second; the speed the value has already when it is left out */
  velocity?: number;
  /** there at once, after its delay */
  instant?: boolean;
  /** it moves the element, by points or by a share of its size: the two can be mixed */
  isPlace?: boolean;
}

/** An animation that has begun: its value at any moment. */
export interface Run {
  valueAt: (t: number) => MotionScalar;
  speedAt: (t: number) => number;
  isDoneAt: (t: number) => boolean;
}

/** One pass from the first keyframe to the last. */
interface Pass {
  /** when it is over */
  ends: number;
  /** where it comes to rest */
  to: MotionScalar;
  valueAt: (t: number) => MotionScalar;
  speedAt: (t: number) => number;
}

function isNothing(value: MotionScalar): boolean {
  'worklet';
  return value === 0 || value === 'none' || (typeof value === 'string' && /^0(?:px|%|deg|rem|em|vh|vw)?$/.test(value));
}

/** A place as `calc(50% + 10px)`, whatever unit it is written in; null for one that cannot be read. */
function summed(value: MotionScalar): string | null {
  'worklet';
  if (typeof value === 'number') return `calc(0% + ${value}px)`;
  const [, digits, unit] = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|%|rem|em)?$/.exec(value) ?? [];
  if (digits === undefined) return value.startsWith('calc(') ? value : null;
  const number = parseFloat(digits);
  return unit === '%' ? `calc(${number}% + 0px)` : `calc(0% + ${number * (unit === 'rem' || unit === 'em' ? 16 : 1)}px)`;
}

/** Puts the value it starts from where a keyframe is null, and gives `0` and `none` the shape of the others. */
function settled(keyframes: readonly (MotionScalar | null)[], now: MotionScalar, isPlace: boolean): MotionScalar[] {
  'worklet';
  let last = keyframes[0] ?? now;
  const filled = keyframes.map((keyframe) => (last = keyframe ?? last));
  if (filled.every((value) => typeof value === 'number')) return filled;
  if (isPlace) {
    // Motion measures the element to go from a share of its size to points: a sum of the two goes the same way
    const units = new Set(filled.filter((value) => !isNothing(value)).map((value) => (typeof value === 'number' ? 'px' : value.startsWith('calc(') ? 'calc' : value.replace(/^[-\d.]+/, ''))));
    const sums = filled.map(summed);
    if (units.size > 1 || units.has('calc')) return sums.every((sum) => sum !== null) ? sums : filled;
  }
  const shape = filled.find((value) => typeof value === 'string' && !isNothing(value) && isAnimatable(value));
  return shape === undefined ? filled : filled.map((value) => (isNothing(value) ? emptyLike(shape) : value));
}

/** When a movement is over, found in steps of 50 ms as Motion does. */
function endOf(movement: Movement): number {
  'worklet';
  if (movement.ends !== null) return movement.ends;
  let t = 0;
  while (!movement.isDoneAt(t) && t < 20000) t += 50;
  return t >= 20000 ? Infinity : t;
}

function tween(values: readonly MotionScalar[], options: RunOptions): Pass {
  'worklet';
  const { duration = 300, ease = 'easeInOut', times } = options;
  const count = values.length;
  const easing = Array.isArray(ease) && typeof ease[0] !== 'number' ? (ease as readonly Easing[]).map((one) => easingOf(one)) : easingOf(ease as Easing);
  const at = (times && times.length === count ? times : values.map((_, i) => i / (count - 1))).map((time) => time * duration);
  const to = values[count - 1] ?? 0;
  const move = interpolate(at, values, { ease: easing });
  const valueAt = (t: number): MotionScalar => (duration ? move(t) : to);
  return {
    ends: duration,
    to,
    valueAt,
    speedAt: (t) => {
      const before = Math.max(0, t - 5);
      const change = parseFloat(String(valueAt(t))) - parseFloat(String(valueAt(before)));
      return t > before ? (change / (t - before)) * 1000 || 0 : 0;
    },
  };
}

function pass(values: readonly MotionScalar[], speed: number, options: RunOptions): Pass {
  'worklet';
  if (options.type !== 'spring' && options.type !== 'inertia') return tween(values, options);
  const [from = 0, to = from] = [values[0], values[values.length - 1]];
  const isPlain = typeof from === 'number' && typeof to === 'number';
  // anything but numbers goes from 0 to 100 on the way from the one to the other
  const [start, end] = isPlain ? [from, to] : [0, 100];
  const movement = options.type === 'spring' ? spring(start, end, speed, options) : inertia(start, speed, options);
  const mixer = isPlain ? null : mix(from, to);
  return {
    ends: endOf(movement),
    to: mixer ? to : movement.to,
    valueAt: (t) => {
      const value = movement.isDoneAt(t) ? movement.to : movement.valueAt(t);
      return mixer ? mixer(value / 100) : value;
    },
    speedAt: movement.speedAt,
  };
}

/** Begins an animation on a value that is `now` and moves with `speed`. */
export function runAt(now: MotionScalar, speed: number, keyframes: readonly (MotionScalar | null)[], options: RunOptions): Run {
  'worklet';
  const { delay = 0, repeat = 0, repeatType = 'loop', repeatDelay = 0 } = options;
  const values = settled(keyframes, now, options.isPlace === true);
  const [first = now, last = now] = [values[0], values[values.length - 1]];
  const endsAtFirst = repeat > 0 && repeatType !== 'loop' && repeat % 2 === 1;
  // where it ends is the value as it was written, not one that was mixed
  const written = endsAtFirst ? first : (keyframes[keyframes.length - 1] ?? last);
  // something that hides shows until it is over, something that shows is there from the start: mix knows both
  const canMove = [first, last].includes('none') || [first, last].includes('hidden') || (isAnimatable(first) && isAnimatable(last));
  if (options.instant || !canMove) return { valueAt: (t) => (t < delay ? first : written), speedAt: () => 0, isDoneAt: (t) => t >= delay };

  const velocity = options.velocity ?? speed;
  const there = pass(values, velocity, options);
  const back = repeatType === 'mirror' && repeat ? pass([...values].reverse(), -velocity, options) : there;
  const round = there.ends + repeatDelay;
  const total = repeat ? round * (repeat + 1) - repeatDelay : there.ends;
  const end = options.type === 'inertia' ? there.to : written;

  /** The pass a moment is in, and how far into it. */
  const at = (t: number): { side: Pass; time: number; isBack: boolean } => {
    if (!repeat) return { side: there, time: t, isBack: false };
    let turn = Math.floor(t / round);
    let part = (t / round) % 1;
    if (!part && turn) {
      part = 1;
      turn--;
    }
    const isBack = turn % 2 === 1 && repeatType !== 'loop';
    if (isBack && repeatType === 'reverse') part = 1 - part - repeatDelay / round;
    return { side: isBack ? back : there, time: Math.min(1, Math.max(0, part)) * round, isBack };
  };
  return {
    valueAt: (t) => {
      if (t < delay) return first;
      if (t - delay >= total) return end;
      const { side, time } = at(t - delay);
      return side.valueAt(time);
    },
    speedAt: (t) => {
      if (t < delay || t - delay >= total) return 0;
      if (t === delay) return velocity;
      const { side, time, isBack } = at(t - delay);
      return isBack && repeatType === 'reverse' ? -side.speedAt(time) : side.speedAt(time);
    },
    isDoneAt: (t) => t - delay >= total,
  };
}
