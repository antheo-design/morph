import { spring, type Movement } from './motion-spring';

/** The inertia of Motion (motion.dev): something let go slows down, and springs back when it passes a limit. */
export interface InertiaOptions {
  power?: number;
  /** milliseconds; the larger, the longer it glides */
  timeConstant?: number;
  /** changes where it comes to rest, to snap to a grid */
  modifyTarget?: (target: number) => number;
  min?: number;
  max?: number;
  bounceStiffness?: number;
  bounceDamping?: number;
  restDelta?: number;
  restSpeed?: number;
}

export function inertia(from: number, speed: number, options: InertiaOptions): Movement {
  'worklet';
  const { power = 0.8, timeConstant = 325, modifyTarget, min, max, bounceStiffness = 500, bounceDamping = 10, restDelta = 0.5, restSpeed } = options;
  const free = from + power * speed;
  const to = modifyTarget ? modifyTarget(free) : free;
  const amplitude = to - from;
  const left = (t: number): number => -amplitude * Math.exp(-t / timeConstant);
  const isOut = (v: number): boolean => (min !== undefined && v < min) || (max !== undefined && v > max);
  const glide = (t: number): number => (t === 0 ? from : Math.abs(left(t)) <= restDelta ? to : to + left(t));

  // Motion looks where a glide passes its limit in steps of 50 ms, so it goes past it by up to that much and is pulled back
  let hit = 0;
  while (!isOut(glide(hit)) && hit < Infinity) hit = Math.abs(left(hit)) <= restDelta || hit >= 20000 ? Infinity : hit + 50;
  let bounce: Movement | null = null;
  if (hit < Infinity) {
    const at = glide(hit);
    const nearest = min === undefined ? (max as number) : max === undefined ? min : Math.abs(min - at) < Math.abs(max - at) ? min : max;
    bounce = spring(at, nearest, (-left(hit) / timeConstant) * 1000, { damping: bounceDamping, stiffness: bounceStiffness, restDelta, ...(restSpeed === undefined ? {} : { restSpeed }) });
  }
  return {
    ends: null,
    to: bounce ? bounce.to : to,
    valueAt: (t) => (bounce && t >= hit ? bounce.valueAt(t - hit) : glide(t)),
    speedAt: (t) => (bounce && t >= hit ? bounce.speedAt(t - hit) : (-left(t) / timeConstant) * 1000),
    isDoneAt: (t) => (bounce && t >= hit ? bounce.isDoneAt(t - hit) : !bounce && Math.abs(left(t)) <= restDelta),
  };
}
