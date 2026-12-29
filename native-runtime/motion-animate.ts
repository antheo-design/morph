import { useEffect, useMemo, useState } from 'react';
import type { HostInstance } from 'react-native';
import { useStill } from './motion-config';
import { nodeOf } from './motion-element';
import type { MotionScalar } from './motion-mix';
import { lastTrip, send, type Definition, type MotionNode } from './motion-node';
import { wayTo } from './motion-transition';
import type { AnimationControls, Orchestration, TargetAndTransition, Transition, ValueTransition } from './motion-types';
import { isMotionValue, motionValue, noteAnimation, playsOn, type MotionValue, type NotedAnimation } from './motion-value';

/** An animation that plays: it can be waited for and stopped. */
export interface Playback extends PromiseLike<void> {
  readonly finished: Promise<void>;
  /** ends where it is */
  stop: () => void;
  cancel: () => void;
}

export interface AnimateOptions extends Omit<ValueTransition, 'delay'>, Pick<Orchestration, 'when'> {
  delay?: number | ((index: number, total: number) => number);
  onUpdate?: (latest: any) => void;
  onPlay?: () => void;
  onComplete?: () => void;
  onStop?: () => void;
}

type Scalars = MotionScalar | null | readonly (MotionScalar | null)[];
type Subject = MotionValue<any> | number | string | HostInstance | null | undefined | readonly (HostInstance | null)[];

function playback(finished: Promise<unknown>, stop: () => void, onComplete: (() => void) | undefined): Playback {
  const done = finished.then(() => onComplete?.());
  return { finished: done, then: (then, failed) => done.then(then, failed), stop, cancel: stop };
}

function moveValue(value: MotionValue<any>, to: Scalars, { onUpdate, onPlay, onStop, onComplete, delay, ...options }: AnimateOptions, still: boolean): Playback {
  const { keyframes, options: run } = wayTo('', to, { ...options, ...(delay === undefined ? {} : { delay: typeof delay === 'function' ? delay(0, 1) : delay }) } as Transition, 0, still);
  let leave: (() => void) | null = null;
  let settle = (): void => {};
  const finished = new Promise<void>((done) => (settle = done));
  const { halt, forget } = send([{ shared: value.shared, keyframes, options: run }], () => {
    leave?.();
    if (playsOn(value, noted)) noteAnimation(value, null);
    settle();
  });
  const noted: NotedAnimation = {
    stop: () => {
      leave?.();
      halt();
      onStop?.();
    },
    // another one has the value now: it goes on from here, and this one says no more
    lose: () => {
      leave?.();
      forget();
      onStop?.();
    },
  };
  noteAnimation(value, noted);
  if (onUpdate) leave = value.on('change', onUpdate);
  onPlay?.();
  return playback(finished, () => playsOn(value, noted) && value.stop(), onComplete);
}

/**
 * Motion's `animate`: moves a motion value, a number (`animate(0, 100, { onUpdate })`) or an element with Motion's
 * props, which a ref holds.
 */
export function animate(subject: Subject, to: Scalars | TargetAndTransition, options?: AnimateOptions): Playback {
  return play(subject, to, options ?? {}, false);
}

function play(subject: Subject, to: Scalars | TargetAndTransition, options: AnimateOptions, still: boolean): Playback {
  if (isMotionValue(subject)) return moveValue(subject, to as Scalars, options, still);
  // a text with a target is a selector, which finds nothing on a phone
  const isSelector = typeof subject === 'string' && typeof to === 'object' && !Array.isArray(to);
  if (typeof subject === 'number' || (typeof subject === 'string' && !isSelector)) return moveValue(motionValue<MotionScalar>(subject), to as Scalars, options, still);
  const views = Array.isArray(subject) ? (subject as (HostInstance | null)[]) : isSelector ? [] : [subject as HostInstance | null | undefined];
  const nodes = views.map(nodeOf).filter((node) => node !== undefined);
  const { onUpdate: _, onPlay, onStop, onComplete, delay, ...transition } = options;
  onPlay?.();
  const before = lastTrip();
  const moves = nodes.map((node, i) => {
    const wait = typeof delay === 'function' ? delay(i, nodes.length) : delay;
    return node.animate(to as Definition, { transition: { ...transition, ...(wait === undefined ? {} : { delay: wait }) } as Transition });
  });
  const last = lastTrip();
  const stop = (): void => {
    // what another call has moved since is not this one's any more
    for (const node of nodes) node.stop((trip) => trip > before && trip <= last);
    onStop?.();
  };
  return playback(Promise.all(moves), stop, onComplete);
}

/** The ref of an element and an `animate` that ends what it began when the component goes. */
export function useAnimate<T extends HostInstance = any>(): [{ current: T }, typeof animate] {
  const still = useStill();
  const [scope] = useState(() => ({ current: null as unknown as T }));
  const [playing] = useState(() => new Set<Playback>());
  const scoped = useMemo(
    (): typeof animate => (subject, to, options) => {
      const one = play(subject, to, options ?? {}, still);
      playing.add(one);
      void one.finished.then(() => playing.delete(one));
      return one;
    },
    [playing, still],
  );
  useEffect(
    () => () => {
      for (const one of playing) one.stop();
      playing.clear();
    },
    [playing],
  );
  return [scope, scoped];
}

/** One hand on one or more elements: `<MotionView animate={controls}>` goes where `controls.start(…)` says. */
export function animationControls(): AnimationControls & { subscribe: (node: MotionNode) => () => void } {
  const nodes = new Set<MotionNode>();
  return {
    subscribe: (node) => {
      nodes.add(node);
      return () => void nodes.delete(node);
    },
    start: (definition, transition) => Promise.all([...nodes].map((node) => node.animate(definition, { transition }))),
    set: (definition) => nodes.forEach((node) => node.set(definition)),
    stop: () => nodes.forEach((node) => node.stop()),
  };
}

export function useAnimationControls(): AnimationControls {
  const [controls] = useState(animationControls);
  useEffect(() => () => controls.stop(), [controls]);
  return controls;
}

export type StaggerOrigin = 'first' | 'last' | 'center' | number;

/** A delay for each of several, one after the other: `delay: stagger(0.1)`. */
export function stagger(duration = 0.1, { startDelay = 0, from = 'first' }: { startDelay?: number; from?: StaggerOrigin } = {}): (index: number, total: number) => number {
  return (index, total) => {
    const origin = typeof from === 'number' ? from : from === 'first' ? 0 : from === 'last' ? total - 1 : (total - 1) / 2;
    return startDelay + duration * Math.abs(index - origin);
  };
}
