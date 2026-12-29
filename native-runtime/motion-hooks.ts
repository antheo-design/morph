import { useCallback, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { makeMutable, useAnimatedReaction, useDerivedValue, useFrameCallback, type SharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnUI } from 'react-native-worklets';
import { easingOf, sampled, type Easing } from './motion-ease';
import { interpolate, type MotionScalar } from './motion-mix';
import type { RunOptions } from './motion-run';
import type { ValueTransition } from './motion-types';
import { begin, isMotionValue, motionValue, motionValueOn, readsOf, valueFromHere, type MotionValue, type MotionValueEvent } from './motion-value';

/** A motion value that lasts as long as the component. Setting it draws nothing again: what shows it moves by itself. */
export function useMotionValue<T>(initial: T): MotionValue<T> {
  const [value] = useState(() => motionValue(initial));
  useEffect(() => () => value.stop(), [value]);
  return value;
}

/** On the UI thread: whenever a value it reads changes, it is worked out again there. */
function useOnUI<T>(compute: () => T): MotionValue<T> {
  const derived = useDerivedValue(compute);
  const [value] = useState(() => motionValueOn(derived as SharedValue<T>, valueFromHere(derived as SharedValue<T>)));
  return value;
}

/** For what only JavaScript can work out, such as `toLocaleString`: it listens to the values it reads. */
function useOnJS<T>(compute: () => T): MotionValue<T> {
  const { result, reads } = readsOf(compute);
  const value = useMotionValue(result);
  const latest = useRef(compute);
  useLayoutEffect(() => {
    latest.current = compute;
    const update = (): void => {
      const next = latest.current();
      if (next !== value.get()) value.set(next);
    };
    const leave = reads.map((read) => read.on('change', update));
    update();
    return () => leave.forEach((stop) => stop());
  });
  return value;
}

function useComputed<T>(compute: () => T): MotionValue<T> {
  // a function is a worklet or it is not, for good: this is the same hook in every render
  const useThread = isWorkletFunction(compute) ? useOnUI<T> : useOnJS<T>;
  return useThread(compute);
}

export interface TransformOptions {
  /** false: goes on outside the range */
  clamp?: boolean;
  ease?: Easing | readonly Easing[];
}

const easings = (ease: TransformOptions['ease']): ReturnType<typeof easingOf> | ReturnType<typeof easingOf>[] | undefined => {
  const one = (each: Easing): ReturnType<typeof easingOf> => (typeof each === 'function' && !isWorkletFunction(each) ? sampled(each) : easingOf(each));
  if (ease === undefined) return undefined;
  return Array.isArray(ease) && typeof ease[0] !== 'number' ? (ease as readonly Easing[]).map(one) : one(ease as Easing);
};

/** The value of `output` at the place `input` has for a number: `transform([0, 100], [0, 1])(50)` is 0.5. */
export function transform<T extends MotionScalar>(input: readonly number[], output: readonly T[], options?: TransformOptions): (value: number) => T;
export function transform<T extends MotionScalar>(value: number, input: readonly number[], output: readonly T[], options?: TransformOptions): T;
export function transform(...all: unknown[]): unknown {
  const isNow = !Array.isArray(all[0]);
  const [input, output, { clamp, ease } = {}] = (isNow ? all.slice(1) : all) as [readonly number[], readonly MotionScalar[], TransformOptions?];
  const eased = easings(ease);
  const how = { ...(clamp === undefined ? {} : { clamp }), ...(eased === undefined ? {} : { ease: eased }) };
  const map = (value: number): MotionScalar => {
    'worklet';
    return interpolate(input, output, how)(value);
  };
  return isNow ? map(all[0] as number) : map;
}

/**
 * A motion value made of others: by a function that reads them (`useTransform(() => x.get() * 2)`), by a function of
 * their values (`useTransform(x, (latest) => latest * 2)`), or by ranges (`useTransform(x, [0, 100], [1, 0])`). A function
 * marked `'worklet'` runs on the UI thread, every other one in JavaScript.
 */
export function useTransform<T>(compute: () => T): MotionValue<T>;
export function useTransform<I, O>(input: MotionValue<I>, compute: (latest: I) => O): MotionValue<O>;
export function useTransform<I extends readonly unknown[], O>(input: { readonly [K in keyof I]: MotionValue<I[K]> }, compute: (latest: I) => O): MotionValue<O>;
export function useTransform<O extends MotionScalar>(input: MotionValue<number>, from: readonly number[], to: readonly O[], options?: TransformOptions): MotionValue<O>;
export function useTransform<K extends string>(input: MotionValue<number>, from: readonly number[], to: { readonly [Key in K]: readonly MotionScalar[] }, options?: TransformOptions): { [Key in K]: MotionValue<any> };
export function useTransform(input: unknown, how?: unknown, to?: unknown, options?: TransformOptions): unknown {
  // which form it is stands in the component's code: this is the same hook in every render
  const useForm = Array.isArray(how) && to && !Array.isArray(to) ? useOutputs : useOutput;
  return useForm(input, how, to, options);
}

function useOutput(input: unknown, how: unknown, to: unknown, options: TransformOptions | undefined): MotionValue<unknown> {
  return useComputed(useCompute(input, how, to, options));
}

/** Several outputs of one input, by name: `useTransform(x, [0, 1], { opacity: [0, 1], scale: [0.8, 1] })`. */
function useOutputs(input: unknown, from: unknown, to: unknown, options: TransformOptions | undefined): { [name: string]: MotionValue<any> } {
  const { shared, get } = input as MotionValue<number>;
  const said = JSON.stringify([from, to, options]);
  const maps = useMemo(
    () => Object.entries(to as Record<string, readonly MotionScalar[]>).map(([name, output]) => ({ name, map: transform(from as number[], output, options) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [said],
  );
  const [values] = useState(() => Object.fromEntries(maps.map(({ name, map }) => [name, motionValue<any>(map(get()))])));
  const cells = useMemo(() => maps.map(({ name, map }) => ({ map, cell: values[name]?.shared })), [maps, values]);
  useAnimatedReaction(
    () => shared.value,
    (latest) => {
      for (const { map, cell } of cells) if (cell) cell.value = map(latest);
    },
    [shared, cells],
  );
  return values;
}

function useCompute(input: unknown, how: unknown, to: unknown, options: TransformOptions | undefined): () => unknown {
  const ranges = JSON.stringify([how, to, options]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const map = useMemo(() => (Array.isArray(how) ? transform(how as number[], to as MotionScalar[], options) : null), [ranges]);
  if (typeof input === 'function') return input as () => unknown;
  const isList = Array.isArray(input);
  const values = (isList ? input : [input]) as MotionValue[];
  const compute = (map ?? how) as (latest: any) => unknown;
  if (!isWorkletFunction(compute)) return () => compute(isList ? values.map((value) => value.get()) : values[0]?.get());
  return () => {
    'worklet';
    return compute(isList ? values.map((value) => value.get()) : values[0]?.get());
  };
}

/** A text made of motion values: useMotionTemplate`blur(${blur}px)`. */
export function useMotionTemplate(fragments: TemplateStringsArray, ...values: (MotionValue | number | string)[]): MotionValue<string> {
  const parts = [...fragments];
  return useOnUI(() => {
    'worklet';
    let text = '';
    for (let i = 0; i < parts.length; i++) {
      const value = values[i];
      text += parts[i] ?? '';
      if (value) text += String(typeof value === 'object' ? value.get() : value);
    }
    return text;
  });
}

/** What moves a value that follows another: Motion's animation options, with the times as the UI thread takes them. */
function followOptions({ type = 'spring', duration, delay, repeatDelay, ease, ...rest }: ValueTransition): RunOptions {
  const eased = easings(ease);
  return {
    // it goes on until it is as good as there, for nobody waits for it
    restDelta: 0.001,
    restSpeed: 0.01,
    ...rest,
    type: type === 'spring' ? 'spring' : type === 'inertia' || type === 'decay' ? 'inertia' : 'keyframes',
    ...(duration === undefined ? {} : { duration: duration * 1000 }),
    ...(delay === undefined ? {} : { delay: delay * 1000 }),
    ...(repeatDelay === undefined ? {} : { repeatDelay: repeatDelay * 1000 }),
    ...(eased === undefined ? {} : { ease: eased }),
  };
}

/** The unit of a value, for a number that follows it to have the same: `px` of `12px`. */
const unitOf = (value: unknown): string => (typeof value === 'string' ? (/^-?[\d.]+(.*)$/.exec(value)?.[1] ?? '') : '');

/** A motion value that follows another one, or what it is set to, instead of being there at once. */
export function useFollowValue(source: number | MotionValue<number>, options?: ValueTransition): MotionValue<number>;
export function useFollowValue(source: string | MotionValue<string>, options?: ValueTransition): MotionValue<string>;
export function useFollowValue<T extends MotionScalar>(source: MotionValue<T>, options?: ValueTransition): MotionValue<T>;
export function useFollowValue<T extends MotionScalar>(source: MotionValue<T> | T, options: ValueTransition = {}): MotionValue<T> {
  const leader = isMotionValue(source) ? (source as MotionValue<T>) : null;
  const own = useMotionValue(leader ? leader.get() : (source as T));
  const said = JSON.stringify(options);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const how = useMemo(() => followOptions(options), [said]);
  const { shared } = own;
  const target = leader?.shared ?? null;
  useAnimatedReaction(
    () => target?.value,
    (next, before) => {
      if (next !== undefined && before !== null && next !== before) begin(shared, [null, next], how);
    },
    [target, shared, how],
  );
  // set, it goes there in its own way; only jump is there at once
  return useMemo((): MotionValue<T> => {
    const unit = unitOf(own.get());
    const send = (next: T): void => {
      'worklet';
      begin(shared, [null, unit && typeof next === 'number' ? `${next}${unit}` : next], how);
    };
    return { ...own, set: (next) => scheduleOnUI(send, next) };
  }, [own, shared, how]);
}

/** A motion value on a spring: it follows another one, or springs to what it is set to. */
export function useSpring(source: number | MotionValue<number>, options?: ValueTransition): MotionValue<number>;
export function useSpring(source: string | MotionValue<string>, options?: ValueTransition): MotionValue<string>;
export function useSpring<T extends MotionScalar>(source: MotionValue<T>, options?: ValueTransition): MotionValue<T>;
export function useSpring<T extends MotionScalar>(source: MotionValue<T> | T, options: ValueTransition = {}): MotionValue<T> {
  return useFollowValue(source as MotionValue<T>, { ...options, type: 'spring' });
}

interface Watch {
  isOn: boolean;
  isOver: boolean;
}

/** Looks at the speed of a value every frame, until it stands still. */
function watchSpeed(value: MotionValue<any>, speed: SharedValue<number>, state: SharedValue<Watch>): void {
  'worklet';
  if (state.value.isOver) return;
  const latest = value.getVelocity();
  speed.value = latest;
  if (latest) requestAnimationFrame(() => watchSpeed(value, speed, state));
  else state.value = { isOn: false, isOver: false };
}

function beginWatch(value: MotionValue<any>, speed: SharedValue<number>, state: SharedValue<Watch>): void {
  'worklet';
  if (state.value.isOn || state.value.isOver) return;
  state.value = { isOn: true, isOver: false };
  watchSpeed(value, speed, state);
}

function endWatch(state: SharedValue<Watch>, isOver: boolean): void {
  'worklet';
  state.value = { isOn: false, isOver };
}

/** How fast a motion value moves, in units per second, as a motion value. */
export function useVelocity(value: MotionValue<any>): MotionValue<number> {
  const speed = useMotionValue(0);
  const [state] = useState(() => makeMutable<Watch>({ isOn: false, isOver: false }));
  const { shared } = speed;
  const source = value.shared;
  useAnimatedReaction(
    () => source.value as unknown,
    (next, before) => {
      if (before !== null && next !== before) beginWatch(value, shared, state);
    },
    [source, shared, state],
  );
  useEffect(() => {
    scheduleOnUI(endWatch, state, false);
    return () => scheduleOnUI(endWatch, state, true);
  }, [state]);
  return speed;
}

/** The time since the component came, in milliseconds, as a motion value that changes every frame. */
export function useTime(): MotionValue<number> {
  const time = useMotionValue(0);
  const { shared } = time;
  useFrameCallback(({ timeSinceFirstFrame }) => {
    shared.value = timeSinceFirstFrame;
  });
  return time;
}

/** Calls back every frame, on the JavaScript thread, with the time since the first and since the last. */
export function useAnimationFrame(callback: (time: number, delta: number) => void): void {
  const latest = useRef(callback);
  useInsertionEffect(() => {
    latest.current = callback;
  });
  useEffect(() => {
    let [first, last] = [0, 0];
    let next = requestAnimationFrame(function tick(now) {
      first ||= now;
      latest.current(now - first, last ? now - last : 0);
      last = now;
      next = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(next);
  }, []);
}

/** Calls back on the JavaScript thread when something happens to a motion value. */
export function useMotionValueEvent<T>(value: MotionValue<T>, event: MotionValueEvent, callback: (latest: T) => void): void {
  const latest = useRef(callback);
  useInsertionEffect(() => {
    latest.current = callback;
  });
  useInsertionEffect(() => value.on(event, (next) => latest.current(next)), [value, event]);
}

/** One of several values at a time: `cycle()` goes to the next, `cycle(2)` to the third. */
export function useCycle<T>(...items: T[]): [T, (next?: unknown) => void] {
  const [index, setIndex] = useState(0);
  const count = items.length;
  const cycle = useCallback((next?: unknown) => setIndex((now) => (typeof next === 'number' ? next : (now + 1) % count)), [count]);
  return [items[index] as T, cycle];
}
