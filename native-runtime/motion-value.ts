import { makeMutable, type SharedValue } from 'react-native-reanimated';
import { isUIRuntime, runOnUISync, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { MotionScalar } from './motion-mix';
import { play, speedOn } from './motion-play';
import type { RunOptions } from './motion-run';

export type MotionValueEvent = 'change' | 'animationStart' | 'animationComplete' | 'animationCancel' | 'destroy';

/**
 * A value of Motion on Reanimated's shared value. `get` and `set` work on both threads, and after `set` the next `get`
 * gives the new value, as on the web. `shared` is the same value for what takes a shared value of Reanimated.
 */
export interface MotionValue<T = any> {
  readonly shared: SharedValue<T>;
  get: () => T;
  set: (next: T) => void;
  /** there at once: an animation stops, and its speed is gone */
  jump: (next: T) => void;
  /** units per second */
  getVelocity: () => number;
  isAnimating: () => boolean;
  stop: () => void;
  /** Calls back on the JavaScript thread; gives what stops it. */
  on: (event: MotionValueEvent, callback: (latest: T) => void) => () => void;
  /** @deprecated by Motion: `on('change', …)` */
  onChange: (callback: (latest: T) => void) => () => void;
  destroy: () => void;
}

/** Slots on a shared value that Reanimated leaves free: it counts its own listeners up from 9999. */
const ON_CHANGE = -1;
const ON_SPEED = -2;

/** How long after its last change a value still counts as moving, in milliseconds. */
const STILL = 30;

/** Milliseconds, on the clock of the UI thread. */
function clock(): number {
  'worklet';
  return (globalThis as unknown as { performance: { now: () => number } }).performance.now();
}

interface Track {
  value: number;
  at: number;
  before: number;
  beforeAt: number;
}

/** The last two places of each value that is set by hand, on the UI thread, where a finger moves it. */
function tracks(): WeakMap<object, Track> {
  'worklet';
  const scope = globalThis as { __motionTracks?: WeakMap<object, Track> };
  return (scope.__motionTracks ??= new WeakMap());
}

function follow(shared: SharedValue<any>): void {
  'worklet';
  const numeric = (value: unknown): number => parseFloat(String(value));
  const track: Track = { value: numeric(shared.value), at: 0, before: NaN, beforeAt: 0 };
  tracks().set(shared, track);
  shared.addListener(ON_SPEED, (value) => {
    const now = clock();
    // several changes in one frame are one
    if (now - track.at > 1) {
      track.before = track.at ? track.value : NaN;
      track.beforeAt = track.at;
    }
    track.value = numeric(value);
    track.at = now;
  });
}

/** How fast a value moves, in units per second: by its animation, or by what set it last. */
export function speedOf(shared: SharedValue<any>): number {
  'worklet';
  const animated = speedOn(shared);
  if (animated) return animated;
  const track = tracks().get(shared);
  if (!track || clock() - track.at > STILL) return 0;
  return ((track.value - track.before) / Math.min(track.at - track.beforeAt, STILL)) * 1000 || 0;
}

/** Begins an animation on a value from where it is, with the speed it has. */
export function begin(shared: SharedValue<any>, keyframes: readonly (MotionScalar | null)[], options: RunOptions, done?: (finished: boolean) => void): void {
  'worklet';
  const velocity = options.velocity ?? speedOf(shared);
  shared.value = play(keyframes, { ...options, velocity }, done);
}

function assign(shared: SharedValue<any>, next: unknown, stamp: number, settle: (stamp: number) => void): void {
  'worklet';
  shared.value = next;
  scheduleOnRN(settle, stamp);
}

function halt(shared: SharedValue<any>): void {
  'worklet';
  // Reanimated ends the animation of a value that is set, also when it is set to what it is
  // eslint-disable-next-line no-self-assign
  shared.value = shared.value;
}

const speedFromHere = (shared: SharedValue<any>): number => runOnUISync(speedOf, shared);

function valueOn<T>(shared: SharedValue<T>): T {
  'worklet';
  return shared.value;
}

/** Reads a value from JavaScript. Motion's can be read while drawing, of which Reanimated's own `.value` warns. */
export const valueFromHere = <T>(shared: SharedValue<T>): T => runOnUISync(valueOn, shared) as T;

/** What reads motion values on the JavaScript thread, to know which ones it depends on. */
let reader: Set<Source> | null = null;
type Source = Pick<MotionValue, 'on'>;

export function readsOf<T>(compute: () => T): { result: T; reads: Source[] } {
  const before = reader;
  const reads = (reader = new Set<Source>());
  try {
    return { result: compute(), reads: [...reads] };
  } finally {
    reader = before;
  }
}

export function isMotionValue(value: unknown): value is MotionValue {
  return typeof value === 'object' && value !== null && 'shared' in value && 'getVelocity' in value;
}

/** What plays on a value: `stop` ends it where it is, `lose` tells it that something else moves the value from now on. */
export interface NotedAnimation {
  stop: () => void;
  lose?: () => void;
}

const animations = new WeakMap<object, NotedAnimation>();

/**
 * Notes the animation that plays on a value, so that `stop` and `isAnimating` know of it. Null when it is over. One that
 * played until now is told that it lost the value.
 */
export function noteAnimation(value: MotionValue, animation: NotedAnimation | null): void {
  const before = animations.get(value.shared);
  if (animation) animations.set(value.shared, animation);
  else animations.delete(value.shared);
  if (animation && before) before.lose?.();
}

/** Whether an animation is the one that plays on a value. */
export const playsOn = (value: MotionValue, animation: NotedAnimation): boolean => animations.get(value.shared) === animation;

/** A motion value outside of a component. In one, `useMotionValue` makes it. */
export function motionValue<T>(initial: T): MotionValue<T> {
  return motionValueOn(makeMutable(initial), initial);
}

/** Motion's face on a shared value that is there already. */
export function motionValueOn<T>(shared: SharedValue<T>, initial: T): MotionValue<T> {
  const listeners = new Map<MotionValueEvent, Set<(latest: T) => void>>();
  // what was set here and has not reached the UI thread yet: reading gives it back until it has
  let sent = 0;
  let waiting: { stamp: number; value: T } | null = null;
  let known = initial;

  const settle = (stamp: number): void => {
    if (waiting?.stamp === stamp) waiting = null;
  };
  const tell = (event: MotionValueEvent, latest: T): void => listeners.get(event)?.forEach((callback) => callback(latest));
  const changed = (latest: T): void => {
    if (latest === known) return;
    known = latest;
    tell('change', latest);
  };
  const echo = (latest: T): void => {
    // a change from before the last one made here says nothing new
    if (!waiting) changed(latest);
  };
  const read = (): T => {
    reader?.add(source);
    return waiting ? waiting.value : valueFromHere(shared);
  };
  const write = (next: T): void => {
    waiting = { stamp: ++sent, value: next };
    scheduleOnUI(assign, shared, next, sent, settle);
    changed(next);
  };
  const listen = (): void => {
    'worklet';
    shared.addListener(ON_CHANGE, (latest) => scheduleOnRN(echo, latest));
  };
  const unlisten = (): void => {
    'worklet';
    shared.removeListener(ON_CHANGE);
  };
  const on = (event: MotionValueEvent, callback: (latest: T) => void): (() => void) => {
    const list = listeners.get(event) ?? new Set();
    listeners.set(event, list);
    if (event === 'change' && !list.size) {
      known = read();
      scheduleOnUI(listen);
    }
    list.add(callback);
    return () => {
      if (list.delete(callback) && event === 'change' && !list.size) scheduleOnUI(unlisten);
    };
  };
  const source = { on } as Source;
  const stop = (): void => {
    const animation = animations.get(shared);
    if (!animation) return;
    animations.delete(shared);
    animation.stop();
    scheduleOnUI(halt, shared);
    tell('animationCancel', read());
  };

  const value: MotionValue<T> = {
    shared,
    get: () => {
      'worklet';
      return isUIRuntime() ? shared.value : read();
    },
    set: (next) => {
      'worklet';
      if (isUIRuntime()) shared.value = next;
      else write(next);
    },
    jump: (next) => {
      'worklet';
      if (isUIRuntime()) shared.value = next;
      else {
        stop();
        write(next);
      }
    },
    getVelocity: () => {
      'worklet';
      return isUIRuntime() ? speedOf(shared) : speedFromHere(shared);
    },
    isAnimating: () => animations.has(shared),
    stop,
    on,
    onChange: (callback) => on('change', callback),
    destroy: () => {
      stop();
      tell('destroy', known);
      if (listeners.get('change')?.size) scheduleOnUI(unlisten);
      listeners.clear();
    },
  };
  scheduleOnUI(follow, shared);
  return value;
}
