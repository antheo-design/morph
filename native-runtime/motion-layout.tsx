import { createContext, use, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { HostInstance } from 'react-native';
import { defineAnimation, type AnimationObject, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { MotionNode, Session } from './motion-node';
import { runAt, type RunOptions } from './motion-run';
import { wayTo } from './motion-transition';
import type { LayoutProps, Transition } from './motion-types';

/** Where something is on the screen, in points. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How Motion moves a layout when nothing is said. */
const LAYOUT_TRANSITION: Transition = { duration: 0.45, ease: [0.4, 0, 0.1, 1] };

/** What Reanimated tells a layout animation: where the view is, and where it will be, in the view around it. */
type Places = { [name: string]: number };
interface Moves {
  initialValues: { [name: string]: number };
  animations: { [name: string]: any };
  callback?: (finished: boolean) => void;
}

/** How much of a cross fade is done when the way is done by `p`: what comes shows in the first half, what goes leaves in the second. */
function faded(shape: 'even' | 'in' | 'out', p: number): number {
  'worklet';
  if (shape === 'even') return p;
  const part = Math.min(1, Math.max(0, shape === 'in' ? p / 0.5 : (p - 0.5) / 0.45));
  return shape === 'in' ? Math.sqrt(1 - (1 - part) ** 2) : part;
}

/**
 * One number of a layout animation. Motion runs a single progress from 0 to 1000 for a box and takes every side of it
 * from that, so they all arrive together, by whatever spring or curve.
 */
function between(from: number, to: number, options: RunOptions, shape: 'even' | 'in' | 'out' = 'even', tell?: ((now: number) => void) | null, done?: () => void): any {
  'worklet';
  return defineAnimation<AnimationObject<number>>(to as unknown as AnimationObject<number>, () => {
    'worklet';
    const run = runAt(0, 0, [0, 1000], { ...options, velocity: 0 });
    let startedAt = 0;
    const onStart = (animation: AnimationObject<number>, _: number, now: number): void => {
      startedAt = now;
      animation.current = from;
      tell?.(from);
    };
    const onFrame = (animation: AnimationObject<number>, now: number): boolean => {
      const t = Math.max(0, now - startedAt);
      const isDone = run.isDoneAt(t);
      animation.current = isDone ? to : from + (to - from) * faded(shape, Number(run.valueAt(t)) / 1000);
      tell?.(animation.current);
      return isDone;
    };
    return { isHigherOrder: true, onStart, onFrame, current: from, callback: done } as unknown as AnimationObject<number>;
  });
}

/** Which part of a box glides: `layout="position"` leaves its size out, `"size"` its place. */
function partsOf(layout: LayoutProps['layout'], from: Places, to: { width: number; height: number }): { place: boolean; size: boolean } {
  'worklet';
  if (layout === 'position') return { place: true, size: false };
  if (layout === 'size') return { place: false, size: true };
  if (layout !== 'preserve-aspect') return { place: true, size: true };
  const [before, after] = [(from['width'] ?? 0) / (from['height'] || 1), to.width / (to.height || 1)];
  return { place: true, size: Math.abs(before - after) < 0.01 };
}

/** What a finger holds, which stays under it when its place in the layout changes: `x` and `y` go back by as much. */
interface Held {
  touch: SharedValue<Session | null>;
  x: SharedValue<any>;
  y: SharedValue<any>;
}

/** What Reanimated runs when the view has another place or size after a render. */
export function glideOf(layout: LayoutProps['layout'], options: RunOptions, held: Held | null, onStart: (() => void) | null, onEnd: (() => void) | null): (values: Places) => Moves {
  return (values) => {
    'worklet';
    const { currentOriginX = 0, currentOriginY = 0, currentWidth = 0, currentHeight = 0, targetOriginX = 0, targetOriginY = 0, targetWidth = 0, targetHeight = 0 } = values;
    const session = held?.touch.value;
    if (held && session?.hasBegun) {
      const [dx, dy] = [currentOriginX - targetOriginX, currentOriginY - targetOriginY];
      session.origin = { x: session.origin.x + dx, y: session.origin.y + dy };
      held.x.value = Number(held.x.value) + dx;
      held.y.value = Number(held.y.value) + dy;
      const there = { originX: targetOriginX, originY: targetOriginY, width: targetWidth, height: targetHeight };
      const stay = (value: number): any => between(value, value, { instant: true });
      return { initialValues: there, animations: { originX: stay(targetOriginX), originY: stay(targetOriginY), width: stay(targetWidth), height: stay(targetHeight) } };
    }
    const { place, size } = partsOf(layout, { width: currentWidth, height: currentHeight }, { width: targetWidth, height: targetHeight });
    if (onStart) scheduleOnRN(onStart);
    // a side that is left out is where it will be from the start, and stays there: the phone keeps the old one otherwise
    const from = { originX: place ? currentOriginX : targetOriginX, originY: place ? currentOriginY : targetOriginY, width: size ? currentWidth : targetWidth, height: size ? currentHeight : targetHeight };
    return {
      initialValues: from,
      animations: { originX: between(from.originX, targetOriginX, options), originY: between(from.originY, targetOriginY, options), width: between(from.width, targetWidth, options), height: between(from.height, targetHeight, options) },
      callback: (finished) => {
        'worklet';
        if (finished && onEnd) scheduleOnRN(onEnd);
      },
    };
  };
}

// ---- layoutId: one element that is in two places

interface Plan {
  from: Box;
  to: Box;
  fades: boolean;
}

/** What the UI thread knows of shared elements: how each new one comes in, and where those on their way are now. */
function flights(): { plans: Map<string, Plan>; live: Map<string, Box> } {
  'worklet';
  const scope = globalThis as { __motionFlights?: { plans: Map<string, Plan>; live: Map<string, Box> } };
  return (scope.__motionFlights ??= { plans: new Map(), live: new Map() });
}

function plan(member: string, key: string, from: Box, to: Box, fades: boolean): void {
  'worklet';
  const { plans, live } = flights();
  // one that was still on its way goes on from where it is
  plans.set(member, { from: live.get(key) ?? from, to, fades });
}

/** Nothing of this id is on its way any more. */
function land(key: string): void {
  'worklet';
  flights().live.delete(key);
}

function forget(member: string): void {
  'worklet';
  flights().plans.delete(member);
}

/** What Reanimated runs when the view of a new shared element comes on the screen. The plan is there by then: it is made in the layout effect, and views are mounted after those. */
export function arrivalOf(member: string, key: string, options: RunOptions): (values: Places) => Moves {
  return ({ targetOriginX = 0, targetOriginY = 0, targetWidth = 0, targetHeight = 0 }) => {
    'worklet';
    const { plans, live } = flights();
    const way = plans.get(member);
    if (!way) return { initialValues: {}, animations: {} };
    const { from, to, fades } = way;
    const now: Box = { ...from };
    live.set(key, now);
    const x = targetOriginX + from.x - to.x;
    const y = targetOriginY + from.y - to.y;
    const follow = (side: keyof Box, start: number, at: number) => (value: number): void => {
      'worklet';
      now[side] = start + value - at;
    };
    return {
      initialValues: { originX: x, originY: y, width: from.width, height: from.height, ...(fades ? { opacity: 0 } : {}) },
      animations: {
        originX: between(x, targetOriginX, options, 'even', follow('x', to.x, targetOriginX)),
        originY: between(y, targetOriginY, options, 'even', follow('y', to.y, targetOriginY)),
        width: between(from.width, targetWidth, options, 'even', follow('width', 0, 0)),
        height: between(from.height, targetHeight, options, 'even', follow('height', 0, 0)),
        ...(fades ? { opacity: between(0, 1, options, 'in') } : {}),
      },
      callback: (finished) => {
        'worklet';
        if (!finished) return;
        plans.delete(member);
        if (live.get(key) === now) live.delete(key);
      },
    };
  };
}

/** The values by which an element that is there already is shown at the place of another one. */
type Flight = { [K in 'layoutX' | 'layoutY' | 'layoutScaleX' | 'layoutScaleY' | 'layoutOpacity']?: readonly [from: number | null, to: number, shape?: 'in' | 'out'] };

function fly(cells: { [name: string]: SharedValue<any> }, way: Flight, options: RunOptions, done: (() => void) | null): void {
  'worklet';
  const names = Object.keys(way) as (keyof Flight)[];
  // an object: a worklet in a worklet has its own copy of a number
  const left = { count: names.length };
  for (const name of names) {
    const cell = cells[name];
    const [from = null, to = 0, shape = 'even'] = way[name] ?? [];
    if (!cell) continue;
    const start = from ?? Number(cell.value);
    cell.value = start;
    cell.value = between(start, to, options, shape, null, () => {
      'worklet';
      if (!--left.count && done) done();
    });
  }
}

const HOME: Flight = { layoutX: [null, 0], layoutY: [null, 0], layoutScaleX: [null, 1], layoutScaleY: [null, 1], layoutOpacity: [null, 1, 'in'] };

/** One element with a `layoutId`, for the others that have the same. */
interface Member {
  box: () => Box | null;
  /** another took its place: it fades out under it */
  cover: () => void;
  /** the one that took its place has gone, or fades while it goes: it comes back from where that one was */
  comeBack: (from: Box, fades: boolean) => void;
}

/** Elements by layoutId, the one that shows last. */
const stacks = new Map<string, Member[]>();
/** Where those were that this very render took away. */
const gone = new Map<string, Box>();

const LayoutGroupContext = createContext<string | undefined>(undefined);

/** Elements in different groups do not meet, though their `layoutId` is the same. */
export function LayoutGroup({ children, id, inherit = true }: { children?: ReactNode; id?: string; inherit?: boolean | 'id' | 'group' }): ReactNode {
  const around = use(LayoutGroupContext);
  const prefix = inherit === true || inherit === 'id' ? around : undefined;
  return <LayoutGroupContext value={prefix && id ? `${prefix}-${id}` : (id ?? prefix)}>{children}</LayoutGroupContext>;
}

const boxOf = (view: HostInstance | null): Box | null => {
  const box = view?.getBoundingClientRect();
  return box && box.width + box.height > 0 ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
};
/** The moves that show something that is at `own` at `other`. Both are looked at from their middle, where a view is scaled from. */
const offset = (own: Box, other: Box): Required<Omit<{ [K in keyof Flight]: number }, 'layoutOpacity'>> => ({
  layoutX: other.x + other.width / 2 - own.x - own.width / 2,
  layoutY: other.y + other.height / 2 - own.y - own.height / 2,
  layoutScaleX: own.width ? other.width / own.width : 1,
  layoutScaleY: own.height ? other.height / own.height : 1,
});

export interface LayoutMoves {
  /** what the animated view is given */
  props: { layout?: unknown; entering?: unknown };
  /** It leaves: to where the element is whose place it had taken. Null when there is none. */
  leave: () => Promise<void> | null;
}

/**
 * `layout` and `layoutId`. Reanimated moves the frame of the view itself, where Motion on the web stretches a picture of
 * it: the way and the timing are Motion's, and what is inside is laid out for the new size at once, not stretched.
 */
export function useLayoutMoves(node: MotionNode, { layout, layoutId, layoutCrossfade = true, onLayoutAnimationStart, onLayoutAnimationComplete }: LayoutProps, view: RefObject<HostInstance | null>, transition: Transition = LAYOUT_TRANSITION, { still, isPresent, drags }: { still: boolean; isPresent: boolean; drags: boolean }): LayoutMoves {
  const group = use(LayoutGroupContext);
  const key = layoutId === undefined ? null : group ? `${group}-${layoutId}` : layoutId;
  const member = useId();
  const says = JSON.stringify(transition);
  // a transition written in the markup is a new object each time, and says the same
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { options } = useMemo(() => wayTo('layout', 1000, transition), [says]);
  const latest = useRef({ options, onLayoutAnimationStart, onLayoutAnimationComplete });
  useLayoutEffect(() => {
    latest.current = { options, onLayoutAnimationStart, onLayoutAnimationComplete };
  });

  const [starts, ends] = [!!onLayoutAnimationStart, !!onLayoutAnimationComplete];
  const isOn = !still && (!!layout || key !== null);
  const glide = useMemo(() => (isOn ? glideOf(layout, options, drags ? { touch: node.touch(), ...node.axes() } : null, starts ? () => latest.current.onLayoutAnimationStart?.() : null, ends ? () => latest.current.onLayoutAnimationComplete?.() : null) : undefined), [isOn, layout, options, drags, node, starts, ends]);
  // only one that takes the place of another comes in from somewhere
  const [arrival] = useState(() => (key !== null && !still && stacks.get(key)?.length ? arrivalOf(member, key, options) : undefined));

  const self = useMemo((): Member => {
    const go = (way: Flight, done: (() => void) | null = null): void => scheduleOnUI(fly, node.flight(), way, latest.current.options, done);
    return {
      box: () => boxOf(view.current),
      cover: () => go({ layoutOpacity: [null, 0, 'out'] }),
      comeBack: (from, fades) => {
        const own = boxOf(view.current);
        if (!own) return;
        const { layoutX, layoutY, layoutScaleX, layoutScaleY } = offset(own, from);
        go({ layoutX: [layoutX, 0], layoutY: [layoutY, 0], layoutScaleX: [layoutScaleX, 1], layoutScaleY: [layoutScaleY, 1], layoutOpacity: fades ? [null, 1, 'in'] : [1, 1] });
      },
    };
  }, [node, view]);

  useLayoutEffect(() => {
    if (key === null) return undefined;
    const stack = stacks.get(key) ?? [];
    stacks.set(key, stack);
    const lead = stack[stack.length - 1];
    const [from, to] = [lead?.box() ?? gone.get(key), self.box()];
    if (from && to && !still) scheduleOnUI(plan, member, key, from, to, !!lead && layoutCrossfade);
    else scheduleOnUI(land, key);
    lead?.cover();
    stack.push(self);
    return () => {
      const at = stack.indexOf(self);
      // one that left on its own way before is out already
      if (at < 0) return;
      const wasLead = at === stack.length - 1;
      stack.splice(at, 1);
      const box = self.box();
      if (!wasLead || !box) return;
      const before = stack[stack.length - 1];
      if (before) {
        scheduleOnUI(land, key);
        return before.comeBack(box, false);
      }
      // the one that takes its place comes with this same render, or not at all
      gone.set(key, box);
      void Promise.resolve().then(() => {
        if (gone.get(key) !== box) return;
        gone.delete(key);
        if (!stack.length) stacks.delete(key);
        scheduleOnUI(land, key);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, self, member]);
  useEffect(() => () => scheduleOnUI(forget, member), [member]);
  useLayoutEffect(() => {
    // called back while it was leaving: it takes its place again from where it had got to
    const stack = key === null || !isPresent ? undefined : stacks.get(key);
    if (!stack || stack.includes(self)) return;
    stack[stack.length - 1]?.cover();
    stack.push(self);
    scheduleOnUI(fly, node.flight(), HOME, latest.current.options, null);
  }, [isPresent, key, node, self]);

  const leave = (): Promise<void> | null => {
    const stack = key === null ? undefined : stacks.get(key);
    const at = stack?.indexOf(self) ?? -1;
    const before = stack?.[at - 1];
    const [own, there] = [self.box(), before?.box()];
    if (!stack || at < 1 || at !== stack.length - 1 || !before || !own || !there || still) return null;
    stack.splice(at, 1);
    before.comeBack(own, true);
    const { layoutX, layoutY, layoutScaleX, layoutScaleY } = offset(own, there);
    return new Promise((done) => {
      const finish = (): void => done();
      scheduleOnUI(fly, node.flight(), { layoutX: [0, layoutX], layoutY: [0, layoutY], layoutScaleX: [1, layoutScaleX], layoutScaleY: [1, layoutScaleY], layoutOpacity: [1, 0, 'out'] } as Flight, latest.current.options, () => {
        'worklet';
        scheduleOnRN(finish);
      });
    });
  };
  return { props: { ...(glide ? { layout: glide } : {}), ...(arrival ? { entering: arrival } : {}) }, leave };
}
