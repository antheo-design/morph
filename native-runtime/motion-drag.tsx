import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import type { HostInstance } from 'react-native';
import { GestureDetector, GestureStateManager, usePanGesture, type PanGestureActiveEvent, type PanGestureConfig, type PanGestureEvent } from 'react-native-gesture-handler';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import type { InertiaOptions } from './motion-inertia';
import type { MotionNode, Session } from './motion-node';
import type { DragBounds, DragProps, PanInfo, Point } from './motion-types';
import { begin, valueFromHere } from './motion-value';

type Axis = 'x' | 'y';
interface Range {
  min?: number | undefined;
  max?: number | undefined;
}
type Ranges = { x: Range; y: Range };

/** How far a finger goes before it drags, as in Motion, and before the way is locked, in points. */
const NEAR = 3;
const LOCK = 10;
/** How far it may stray the other way before a drag along one axis leaves it to the page, which then scrolls. */
const STRAY = 8;

/** What begins the gesture. Along one axis the page keeps the other, as `touch-action` says on the web. */
const STARTS: { [start: string]: PanGestureConfig } = {
  any: { minDistance: NEAR },
  x: { activeOffsetX: [-NEAR, NEAR], failOffsetY: [-STRAY, STRAY] },
  y: { activeOffsetY: [-NEAR, NEAR], failOffsetX: [-STRAY, STRAY] },
  controls: { manualActivation: true },
};

/** What a drag does, as the UI thread needs it. */
interface Rules {
  axis: Axis | 'both' | null;
  locks: boolean;
  bounds: Ranges | null;
  elastic: { x: { min: number; max: number }; y: { min: number; max: number } };
  momentum: boolean;
  snaps: Axis | 'both' | null;
  glide: InertiaOptions;
  /** where it comes to rest is asked on the JavaScript thread, for the author's function runs only there */
  asks: boolean;
  /** somebody wants to hear of each move */
  tells: boolean;
}

type Moment = 'down' | 'start' | 'lock' | 'move' | 'end' | 'up' | 'rest';

const isRef = (value: DragProps['dragConstraints']): value is RefObject<HostInstance | null> => typeof value === 'object' && value !== null && 'current' in value;

function rulesOf({ drag, dragDirectionLock, dragConstraints, dragElastic = 0.35, dragMomentum = true, dragSnapToOrigin, dragTransition, onDrag, onPan }: DragProps): Rules {
  const elastic = (side: keyof DragBounds): number => (typeof dragElastic === 'boolean' ? (dragElastic ? 0.35 : 0) : typeof dragElastic === 'number' ? dragElastic : (dragElastic[side] ?? 0));
  const { modifyTarget, ...glide } = dragTransition ?? {};
  const asks = !!modifyTarget && !isWorkletFunction(modifyTarget);
  const bounds = dragConstraints && !isRef(dragConstraints) ? { x: { min: dragConstraints.left, max: dragConstraints.right }, y: { min: dragConstraints.top, max: dragConstraints.bottom } } : null;
  return {
    axis: drag === true ? 'both' : drag || null,
    locks: !!dragDirectionLock,
    bounds,
    elastic: { x: { min: elastic('left'), max: elastic('right') }, y: { min: elastic('top'), max: elastic('bottom') } },
    momentum: dragMomentum,
    snaps: dragSnapToOrigin === true ? 'both' : dragSnapToOrigin || null,
    glide: {
      // with nothing to give, it stops at the limit at once
      bounceStiffness: dragElastic ? 200 : 1000000,
      bounceDamping: dragElastic ? 40 : 10000000,
      timeConstant: 750,
      restDelta: 1,
      restSpeed: 10,
      ...glide,
      ...(modifyTarget && !asks ? { modifyTarget } : {}),
    },
    asks,
    tells: !!(onDrag || onPan),
  };
}

function goes(axis: Axis, { axis: free }: Rules, way: Axis | null): boolean {
  'worklet';
  return (free === 'both' || free === axis) && (way === null || way === axis);
}

const clock = (): number => {
  'worklet';
  return (globalThis as unknown as { performance: { now: () => number } }).performance.now();
};

/** A value in points: a value in per cent, or one that nothing has set, begins at 0. */
function pointsOf(value: unknown): number {
  'worklet';
  return typeof value === 'number' ? value : typeof value === 'string' && !value.endsWith('%') ? parseFloat(value) || 0 : 0;
}

/** How fast the finger went over the last tenth of a second, in points a second. */
function velocityOf(track: Session['track']): Point {
  'worklet';
  const last = track[track.length - 1];
  if (!last || track.length < 2) return { x: 0, y: 0 };
  let i = track.length - 1;
  while (i > 0 && last.at - (track[i]?.at ?? 0) <= 100) i--;
  // a finger that rested before it moved: the rest does not count
  if (i === 0 && track.length > 2 && last.at - (track[0]?.at ?? 0) > 200) i = 1;
  const from = track[i] ?? last;
  const seconds = (last.at - from.at) / 1000;
  return seconds ? { x: (last.x - from.x) / seconds, y: (last.y - from.y) / seconds } : { x: 0, y: 0 };
}

function infoOf({ track }: Session, point: Point): PanInfo {
  'worklet';
  const first = track[0] ?? { ...point, at: 0 };
  const last = track[track.length - 1] ?? first;
  return { point, delta: { x: point.x - last.x, y: point.y - last.y }, offset: { x: point.x - first.x, y: point.y - first.y }, velocity: velocityOf(track) };
}

/** Where the element is for a finger: past a limit it follows only in part. */
function held(at: number, { min, max }: Range, elastic: { min: number; max: number }): number {
  'worklet';
  if (min !== undefined && at < min) return min + (at - min) * elastic.min;
  if (max !== undefined && at > max) return max + (at - max) * elastic.max;
  return at;
}

/** Sends the element on after the finger has gone: it glides on, back into its limits, or home. */
function release(x: SharedValue<any>, y: SharedValue<any>, rules: Rules, bounds: Ranges | null, way: Axis | null, velocity: Point, rests: Partial<Point> | null, rest: () => void): void {
  'worklet';
  const axes = (['x', 'y'] as const).filter((axis) => goes(axis, rules, way));
  // an object: a worklet in a worklet has its own copy of a number
  const left = { count: axes.length };
  for (const axis of axes) {
    const snaps = rules.snaps === 'both' || rules.snaps === axis;
    const target = rests?.[axis];
    const options = { type: 'inertia' as const, velocity: rules.momentum ? velocity[axis] : 0, ...rules.glide, ...(target === undefined ? {} : { modifyTarget: () => target }), ...(snaps ? { min: 0, max: 0 } : bounds?.[axis]) };
    begin(axis === 'x' ? x : y, [null, 0], options, (finished) => {
      'worklet';
      if (finished && !--left.count) rest();
    });
  }
}

/** The event a handler of Motion is given. On a phone it says where the finger is. */
const eventAt = ({ x, y }: Point): object => ({ pageX: x, pageY: y, clientX: x, clientY: y, preventDefault: () => {}, stopPropagation: () => {}, nativeEvent: { pageX: x, pageY: y } });

/** The limits a view around the element sets, in points of `x` and `y`. */
function measure(box: HostInstance, around: HostInstance, now: Point, then: (ranges: Ranges) => void): void {
  around.measure((_x, _y, width, height) => {
    const tell = (left: number, top: number, w: number, h: number): void => {
      const range = (at: number, size: number, room: number): Range => {
        const [min, max] = [-at, room - (at + size)];
        // something larger than what holds it moves so that it always fills it
        return room < size ? { min: max, max: min } : { min, max };
      };
      then({ x: range(left, w, width), y: range(top, h, height) });
    };
    box.measureLayout(around, tell, () => {
      // it is not inside: both are measured where they are on the screen, less the way it has been dragged
      const [from, to] = [around.getBoundingClientRect(), box.getBoundingClientRect()];
      tell(to.left - now.x - from.left, to.top - now.y - from.top, to.width, to.height);
    });
  });
}

/** What `useDragControls` gives: any view starts the drag of an element that has it as `dragControls`. */
export interface DragControls {
  /** Call it when a finger comes down: `onPointerDown={(event) => controls.start(event)}`. */
  start: (event: unknown, options?: { snapToCursor?: boolean; distanceThreshold?: number }) => void;
  subscribe: (start: DragControls['start']) => () => void;
}

export function useDragControls(): DragControls {
  const [controls] = useState((): DragControls => {
    const elements = new Set<DragControls['start']>();
    return {
      start: (event, options) => elements.forEach((start) => start(event, options)),
      subscribe: (start) => {
        elements.add(start);
        return () => void elements.delete(start);
      },
    };
  });
  return controls;
}

interface Surface {
  node: MotionNode;
  props: DragProps;
  view: RefObject<HostInstance | null>;
  isPresent: boolean;
  children: ReactElement;
}

/**
 * Follows a finger for a motion element: `drag` moves its `x` and `y`, `onPan` only hears of it. The numbers are those of
 * Motion: a drag begins after 3 points, gives way past its limits by `dragElastic`, and goes on by Motion's inertia. All
 * of it runs on the UI thread; the author's handlers are called on the JavaScript thread.
 */
export function DragSurface({ node, props, view, isPresent, children }: Surface): ReactNode {
  const { drag, dragListener = true, dragControls, dragConstraints, onPan, onPanStart, onPanEnd, onPanSessionStart } = props;
  const pans = !!(onPan || onPanStart || onPanEnd || onPanSessionStart);
  const latest = useRef(props);
  const [{ x, y }, setAxes] = useState(() => node.axes());
  const [first] = useState(() => rulesOf(props));
  const rules = useSharedValue<Rules>(first);
  const measured = useSharedValue<Ranges | null>(null);
  const [session] = useState(() => node.touch());
  /** a control has let the drag begin: how far the finger goes first */
  const armed = useSharedValue<number | null>(null);

  const said = useRef('');
  useLayoutEffect(() => {
    latest.current = props;
    const next = rulesOf(props);
    const says = JSON.stringify(next);
    if (says !== said.current || next.glide.modifyTarget) rules.value = next;
    said.current = says;
    // a motion value that came into `style` since holds the place from now on
    const now = node.axes();
    if (now.x !== x || now.y !== y) setAxes(now);
  });

  const remeasure = useCallback(() => {
    const { dragConstraints: around, onMeasureDragConstraints } = latest.current;
    if (!isRef(around) || !around.current || !view.current) return void (measured.value = null);
    measure(view.current, around.current, { x: pointsOf(valueFromHere(x)), y: pointsOf(valueFromHere(y)) }, (ranges) => {
      const own = onMeasureDragConstraints?.({ left: ranges.x.min ?? 0, right: ranges.x.max ?? 0, top: ranges.y.min ?? 0, bottom: ranges.y.max ?? 0 });
      measured.value = own ? { x: { min: own.left, max: own.right }, y: { min: own.top, max: own.bottom } } : ranges;
    });
  }, [measured, view, x, y]);
  useEffect(remeasure, [remeasure, dragConstraints]);

  const tell = useCallback(
    (moment: Moment, info: PanInfo | null, way: Axis | null = null) => {
      const to = latest.current;
      const event = eventAt(info?.point ?? { x: 0, y: 0 });
      const drags = !!to.drag;
      if (moment === 'down') {
        node.hold(drags);
        remeasure();
        if (info) to.onPanSessionStart?.(event, info);
      } else if (moment === 'lock' && way) to.onDirectionLock?.(way);
      else if (moment === 'rest') to.onDragTransitionEnd?.();
      else if (moment === 'up') node.letGo();
      if (!info) return;
      if (moment === 'start') {
        to.onPanStart?.(event, info);
        if (drags) to.onDragStart?.(event, info);
        if (drags) void node.turn('whileDrag', true);
      } else if (moment === 'move') {
        to.onPan?.(event, info);
        if (drags && (!to.dragDirectionLock || way)) to.onDrag?.(event, info);
      } else if (moment === 'end') {
        void node.turn('whileDrag', false);
        to.onPanEnd?.(event, info);
        if (drags) to.onDragEnd?.(event, info);
      }
    },
    [node, remeasure],
  );

  /** For a `modifyTarget` that is JavaScript's: where the glide would rest is worked out and asked here. */
  const ask = useCallback(
    (from: Point, velocity: Point, way: Axis | null) => {
      const now = rulesOf(latest.current);
      const { modifyTarget } = latest.current.dragTransition ?? {};
      const { power = 0.8 } = now.glide;
      const rests: Partial<Point> = {};
      for (const axis of ['x', 'y'] as const) if (modifyTarget) rests[axis] = modifyTarget(from[axis] + power * (now.momentum ? velocity[axis] : 0));
      scheduleOnUI(release, x, y, now, now.bounds ?? valueFromHere(measured), way, velocity, rests, () => {
        'worklet';
        scheduleOnRN(tell, 'rest', null);
      });
    },
    [measured, tell, x, y],
  );

  const callbacks = useMemo(() => {
    const move = (event: Point): void => {
      'worklet';
      const now = session.value;
      if (!now) return;
      const { axis, locks, bounds, elastic, tells } = rules.value;
      const info = infoOf(now, event);
      const isFirst = !now.hasBegun;
      if (isFirst && Math.hypot(info.offset.x, info.offset.y) < (armed.value ?? NEAR)) return;
      now.track.push({ ...event, at: clock() });
      if (isFirst) {
        now.hasBegun = true;
        now.origin = { x: pointsOf(x.value), y: pointsOf(y.value) };
        scheduleOnRN(tell, 'start', info);
      }
      if (axis && locks && now.way === null) {
        now.way = Math.abs(info.offset.y) > LOCK ? 'y' : Math.abs(info.offset.x) > LOCK ? 'x' : null;
        if (now.way) scheduleOnRN(tell, 'lock', null, now.way);
      }
      if (axis && (!locks || now.way)) {
        const limits = bounds ?? measured.value;
        if (goes('x', rules.value, now.way)) x.value = held(now.origin.x + info.offset.x, limits?.x ?? {}, elastic.x);
        if (goes('y', rules.value, now.way)) y.value = held(now.origin.y + info.offset.y, limits?.y ?? {}, elastic.y);
      }
      if (tells) scheduleOnRN(tell, 'move', info, now.way);
    };
    const rest = (): void => {
      'worklet';
      scheduleOnRN(tell, 'rest', null);
    };
    return {
      onBegin: ({ absoluteX, absoluteY }: PanGestureEvent) => {
        'worklet';
        const point = { x: absoluteX, y: absoluteY };
        const now: Session = { track: [{ ...point, at: clock() }], origin: { x: 0, y: 0 }, hasBegun: false, way: null };
        session.value = now;
        if (rules.value.axis) {
          // what glided stops under the finger: Reanimated ends the animation of a value that is set
          x.value = x.value ?? 0;
          y.value = y.value ?? 0;
        }
        scheduleOnRN(tell, 'down', infoOf(now, point));
      },
      onActivate: ({ absoluteX, absoluteY }: PanGestureActiveEvent) => {
        'worklet';
        move({ x: absoluteX, y: absoluteY });
      },
      onUpdate: ({ absoluteX, absoluteY }: PanGestureActiveEvent) => {
        'worklet';
        move({ x: absoluteX, y: absoluteY });
      },
      onFinalize: ({ absoluteX, absoluteY }: PanGestureEvent) => {
        'worklet';
        const now = session.value;
        session.value = null;
        armed.value = null;
        if (!now) return;
        const { axis, bounds, snaps, asks } = rules.value;
        const limits = bounds ?? measured.value;
        const info = infoOf(now, { x: absoluteX, y: absoluteY });
        if (axis && now.hasBegun && asks) scheduleOnRN(ask, { x: pointsOf(x.value), y: pointsOf(y.value) }, info.velocity, now.way);
        else if (axis && now.hasBegun) release(x, y, rules.value, limits, now.way, info.velocity, null, rest);
        // a touch that did not drag stopped it on its way back: it goes on
        else if (axis && (snaps || limits)) release(x, y, rules.value, limits, null, { x: 0, y: 0 }, null, rest);
        if (now.hasBegun) scheduleOnRN(tell, 'end', info);
        scheduleOnRN(tell, 'up', null);
      },
    };
  }, [armed, ask, measured, rules, session, tell, x, y]);

  // the drag of an element whose controls start it waits for them, wherever the finger is
  const waits = !!drag && !dragListener && !pans;
  const onTouchesMove = useCallback(
    (event: { handlerTag: number; allTouches: { absoluteX: number; absoluteY: number }[] }) => {
      'worklet';
      const [touch] = event.allTouches;
      const from = session.value?.track[0];
      if (armed.value === null || !touch || !from || session.value?.hasBegun) return;
      if (Math.hypot(touch.absoluteX - from.x, touch.absoluteY - from.y) >= armed.value) GestureStateManager.activate(event.handlerTag);
    },
    [armed, session],
  );
  useEffect(
    () =>
      dragControls?.subscribe((_, { snapToCursor = false, distanceThreshold = NEAR } = {}) => {
        const box = snapToCursor ? view.current?.getBoundingClientRect() : null;
        const middle = box ? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } : null;
        scheduleOnUI(() => {
          'worklet';
          const from = session.value?.track[0];
          // a finger that has gone already starts nothing
          if (!from) return;
          armed.value = distanceThreshold;
          if (!middle) return;
          if (goes('x', rules.value, null)) x.value = pointsOf(x.value) + from.x - middle.x;
          if (goes('y', rules.value, null)) y.value = pointsOf(y.value) + from.y - middle.y;
        });
      }),
    [armed, dragControls, rules, session, view, x, y],
  );

  const isOn = isPresent && !!(drag || pans);
  const start = waits ? 'controls' : pans || !drag || drag === true ? 'any' : drag;
  const config = useMemo((): PanGestureConfig => ({ ...callbacks, enabled: isOn, maxPointers: 1, ...STARTS[start], ...(start === 'controls' ? { onTouchesMove } : {}) }), [callbacks, isOn, onTouchesMove, start]);
  const gesture = usePanGesture(config);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}
