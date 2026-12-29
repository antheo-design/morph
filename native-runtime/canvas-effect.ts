import { useEffect, useLayoutEffect, useState, type DependencyList, type EffectCallback, type Ref, type RefCallback } from 'react';
import { canvasState, type CanvasState, type Waited } from './canvas-element';
import { attach } from './element-ref';

/**
 * Effects that ask a canvas for its WebGL context, and those after them that use what they made. A browser has the
 * context at once; on a phone it comes from a view that has to be laid out first. So such an effect waits until its canvas
 * can answer, and is the same effect in every other way: those that wait run in the order React has them in, again when
 * their dependencies change, and the clean-up of one runs if it ran.
 */

/** A ref, what is in one, or a canvas itself. What is no canvas is not waited for. */
type Holder = unknown;

function statesIn(holder: Holder): CanvasState[] {
  if (typeof holder !== 'object' || holder === null) return [];
  const state = canvasState(holder);
  if (state) return [state];
  if (Array.isArray(holder) || holder instanceof Map || holder instanceof Set) return [...holder.values()].flatMap((one: unknown) => (typeof one === 'object' && one !== null ? (canvasState(one) ?? []) : []));
  return 'current' in holder ? statesIn(holder.current) : [];
}

/** What gives contexts without a canvas on the screen (canvas-offscreen-gl.ts). `false` when a prop leaves it out. */
const isWaited = (holder: Holder): holder is Waited => typeof holder === 'object' && holder !== null && 'whenRenewed' in holder;

/** Canvases that a function has not been given yet: what it stores for the effects is not there. */
const held = new Set<CanvasState>();

function whenReady(place: object, canvases: readonly Holder[], effect: EffectCallback): () => void {
  let states: Waited[] = [];
  let undo: ReturnType<EffectCallback>;
  let stop: (() => void)[] = [];
  const cleanUp = (): void => {
    undo?.();
    undo = undefined;
  };
  const end = (): void => {
    for (const one of stop) one();
    stop = [];
    cleanUp();
  };
  const run = (): void => {
    end();
    const others = canvases.filter(isWaited);
    const found = canvases.flatMap((one) => (isWaited(one) ? [] : statesIn(one)));
    if (found.length || held.size || others.length) states = [...(found.length ? found : held), ...others];
    // asked of every one, so that all of their views come at once
    const late = states.filter((state) => !state.isReady());
    if (late.length) return void (stop = late.map((state) => state.whenReady('effect', place, run)));
    undo = effect();
    stop = states.map((state) => state.whenRenewed('effect', place, cleanUp, run));
  };
  run();
  return end;
}

/** `useEffect` for an effect that draws on `canvases` with WebGL, or uses what such an effect made. */
export function useCanvasEffect(canvases: readonly Holder[], effect: EffectCallback, deps?: DependencyList): void {
  const [place] = useState(() => ({}));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the dependencies are those of the effect, as its author wrote them
  useEffect(() => whenReady(place, canvases, effect), deps);
}

/** The same for `useLayoutEffect`. */
export function useCanvasLayoutEffect(canvases: readonly Holder[], effect: EffectCallback, deps?: DependencyList): void {
  const [place] = useState(() => ({}));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the dependencies are those of the effect, as its author wrote them
  useLayoutEffect(() => whenReady(place, canvases, effect), deps);
}

const asking = new WeakMap<object, unknown>();

/**
 * A ref whose function asks the canvas it is given for its WebGL context there and then: it is given the canvas once that
 * can answer. The same function always gives the same ref, so React does not take it for a new one.
 */
export function askingRef<Given extends Ref<never> | undefined>(ref: Given): Given {
  if (typeof ref !== 'function') return ref;
  let made = asking.get(ref);
  if (!made) asking.set(ref, (made = whenAsked(ref as RefCallback<object>)));
  return made as Given;
}

function whenAsked(ref: RefCallback<object>): RefCallback<object> {
  let latest: (() => void) | null = null;
  return (node) => {
    // from a function that calls several refs and passes on the null of React
    if (!node) return latest?.();
    const state = canvasState(node);
    let undo: (() => void) | null = null;
    let stop: (() => void) | null = null;
    const cleanUp = (): void => {
      undo?.();
      undo = null;
    };
    const end = (): void => {
      if (state) held.delete(state);
      stop?.();
      stop = null;
      cleanUp();
    };
    const run = (): void => {
      end();
      if (state && !state.isReady()) {
        held.add(state);
        stop = state.whenReady('ref', end, run);
        return;
      }
      undo = attach(ref, node);
      stop = state?.whenRenewed('ref', end, cleanUp, run) ?? null;
    };
    run();
    latest = end;
    return end;
  };
}
