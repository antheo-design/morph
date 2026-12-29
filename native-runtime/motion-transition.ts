import { isWorkletFunction } from 'react-native-worklets';
import { sampled, type Easing } from './motion-ease';
import type { MotionScalar } from './motion-mix';
import type { RunOptions } from './motion-run';
import { isPlace, writtenAs } from './motion-target';
import type { Transition, ValueTransition } from './motion-types';

/** Motion's transforms in the order it puts them, whatever order they are written in. */
export const TRANSFORMS = ['transformPerspective', 'x', 'y', 'z', 'translateX', 'translateY', 'translateZ', 'scale', 'scaleX', 'scaleY', 'scaleZ', 'rotate', 'rotateX', 'rotateY', 'rotateZ', 'skew', 'skewX', 'skewY'] as const;

const transforms: ReadonlySet<string> = new Set(TRANSFORMS);
export const isTransform = (key: string): boolean => transforms.has(key);

/** Where something is and how large: what does not move for people who asked for less motion. */
const positional: ReadonlySet<string> = new Set([...TRANSFORMS, 'width', 'height', 'top', 'left', 'right', 'bottom']);

/** What says when things move, not how: a transition of only these moves as if there were none. */
const ORDER_ONLY = new Set(['when', 'delay', 'delayChildren', 'staggerChildren', 'staggerDirection', 'repeat', 'repeatType', 'repeatDelay', 'from', 'out']);

/** How Motion moves a value when nothing is said: springs for transforms, a short ease for the rest. */
function defaultTransition(key: string, keyframes: readonly (MotionScalar | null)[]): ValueTransition {
  if (keyframes.length > 2) return { type: 'keyframes', duration: 0.8 };
  if (!isTransform(key)) return { type: 'keyframes', ease: [0.25, 0.1, 0.35, 1], duration: 0.3 };
  if (!key.startsWith('scale')) return { type: 'spring', stiffness: 500, damping: 25, restSpeed: 10 };
  return { type: 'spring', stiffness: 550, damping: keyframes[1] === 0 ? 2 * Math.sqrt(550) : 30, restSpeed: 10 };
}

/** A transition that says `inherit` takes the rest from the one around it. */
export function inheriting<T extends ValueTransition>(own: T | undefined, around: ValueTransition | undefined): T | undefined {
  if (!own?.inherit || !around) return own;
  const { inherit: _, ...rest } = own;
  return { ...around, ...rest } as T;
}

/** An easing written by the author and not made for the UI thread is asked beforehand, at points close to each other. */
const portable = (ease: Easing): Easing => (typeof ease !== 'function' || isWorkletFunction(ease) ? ease : sampled(ease));

/** One value on its way: the keyframes, of which a null is the value it has, and how it goes through them. */
export interface Way {
  keyframes: (MotionScalar | null)[];
  options: RunOptions;
}

/**
 * How one value goes to its target. `transition` is the one of the element or the target, `delay` in seconds is what the
 * elements around it add, and `still` is for people who asked for less motion.
 */
export function wayTo(key: string, target: MotionScalar | null | readonly (MotionScalar | null)[], transition: Transition = {}, delay = 0, still = false): Way {
  const keyframes = Array.isArray(target) ? [...(target as readonly (MotionScalar | null)[])] : [null, target as MotionScalar | null];
  if (still && positional.has(key)) return { keyframes, options: { instant: true } };
  const each = transition as Record<string, ValueTransition | undefined>;
  const named = each[key] ?? each[writtenAs(key) ?? key] ?? transition.default ?? transition;
  const own = named === transition ? named : (inheriting(named, transition) ?? {});
  const isSaid = Object.keys(own).some((name) => !ORDER_ONLY.has(name));
  const { type, ease, duration, delay: wait, repeatDelay, from, ...rest }: ValueTransition = { ease: 'easeOut', ...own, ...(isSaid ? {} : defaultTransition(key, keyframes)) };
  if (from !== undefined) keyframes[0] = from;
  const options: RunOptions = {
    ...rest,
    type: type === 'inertia' || type === 'decay' ? 'inertia' : type === 'spring' ? 'spring' : 'keyframes',
    // a delay of its own takes the place of the one from outside
    delay: (wait ?? delay) * 1000,
  };
  if (ease !== undefined) options.ease = Array.isArray(ease) && typeof ease[0] !== 'number' ? (ease as readonly Easing[]).map(portable) : portable(ease as Easing);
  if (isPlace(key)) options.isPlace = true;
  if (duration !== undefined) options.duration = duration * 1000;
  if (repeatDelay !== undefined) options.repeatDelay = repeatDelay * 1000;
  if (type === false || (duration === 0 && !repeatDelay)) options.instant = true;
  return { keyframes, options };
}
