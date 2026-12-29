import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createAnimatedComponent, useAnimatedProps, useFrameCallback, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { curveOf, shareAt, type RunTimes } from './look-times';
import type { EasingFunction } from './motion-ease';
import { shapeFacts } from './motion-path';
import { followsRef } from './motion-ref';

/** Steps of a transform as React Native writes them: `[{ rotate: '90deg' }]`. */
type Steps = readonly object[];

/** One of the points of `@keyframes`: how far it is, the attributes there, and the curve from there on. */
export type ShapeStep = { at: number; ease?: string; transform?: Steps } & { [attribute: string]: number | string | Steps | undefined };

/** An animation of CSS on a shape. */
export interface ShapeRun extends RunTimes {
  name: string;
  steps: readonly ShapeStep[];
  /** its steps say `transform` itself, which takes the place of the attribute of the shape; `translate` and its like add to it */
  replaces?: boolean;
}

interface Placing {
  /** steps of CSS, or the attribute of the shape as it is written: `scale(1.35) translate(-12 -17)` */
  transform?: Steps | string;
  /** `transform-origin`: `50% 50%` */
  origin?: string;
  /** the box the origin and shares are of: the size of the drawing's viewBox; when it is not given, what the shape fills itself */
  box?: readonly [width: number, height: number];
  /** what stands in a group, each with the attributes that say where it is: a `<G>` fills what they fill together */
  parts?: readonly { [name: string]: unknown }[];
}

type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

/** One function of a transform with its number: points, degrees or a factor. */
interface Turn {
  name: string;
  value: number;
}

interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

const shareOf = (text: string | number, whole: number): number => (typeof text === 'string' && text.endsWith('%') ? (parseFloat(text) / 100) * whole : parseFloat(String(text)) || 0);

/** Steps as numbers alone: `scale` as both of its axes, shares worked out, angles in degrees. */
function turnsOf(steps: Steps, box: Frame): Turn[] {
  return steps.flatMap((step) =>
    Object.entries(step).flatMap(([name, value]: [string, unknown]): Turn[] => {
      const given = typeof value === 'number' || typeof value === 'string' ? value : 0;
      if (name === 'scale') return [{ name: 'scaleX', value: Number(given) }, { name: 'scaleY', value: Number(given) }];
      if (name === 'translateX') return [{ name, value: shareOf(given, box.width) }];
      if (name === 'translateY') return [{ name, value: shareOf(given, box.height) }];
      if (name === 'rotateZ') return [{ name: 'rotate', value: parseFloat(String(given)) }];
      return [{ name, value: String(given).endsWith('rad') ? (parseFloat(String(given)) * 180) / Math.PI : parseFloat(String(given)) || 0 }];
    }),
  );
}

function times(m: Matrix, n: Matrix): Matrix {
  'worklet';
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

function matrixOfTurn({ name, value }: Turn): Matrix {
  'worklet';
  const angle = (value * Math.PI) / 180;
  if (name === 'translateX') return [1, 0, 0, 1, value, 0];
  if (name === 'translateY') return [1, 0, 0, 1, 0, value];
  if (name === 'scaleX') return [value, 0, 0, 1, 0, 0];
  if (name === 'scaleY') return [1, 0, 0, value, 0, 0];
  if (name === 'skewX') return [1, 0, Math.tan(angle), 1, 0, 0];
  if (name === 'skewY') return [1, Math.tan(angle), 0, 1, 0, 0];
  // seen from the front, a shape that turns out of the picture gets narrow
  if (name === 'rotateX') return [1, 0, 0, Math.cos(angle), 0, 0];
  if (name === 'rotateY') return [Math.cos(angle), 0, 0, 1, 0, 0];
  if (name === 'rotate') return [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
  return [1, 0, 0, 1, 0, 0];
}

const PLAIN_MATRIX: Matrix = [1, 0, 0, 1, 0, 0];

/** The `transform` attribute of a shape as a matrix: its numbers have no units, and `rotate` may name the point it turns around. */
function matrixOfAttribute(text: string): Matrix {
  let all = PLAIN_MATRIX;
  for (const [, name = '', inside = ''] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const [a = 0, b, c, d = 0, e = 0, f = 0] = inside.split(/[\s,]+/).filter(Boolean).map(Number);
    if (name === 'matrix') all = times(all, [a, b ?? 0, c ?? 0, d, e, f]);
    else if (name === 'translate') all = times(all, [1, 0, 0, 1, a, b ?? 0]);
    else if (name === 'scale') all = times(all, [a, 0, 0, b ?? a, 0, 0]);
    else if (name === 'rotate') all = times(all, matrixOf([{ name: 'rotate', value: a }], b ?? 0, c ?? 0));
    else if (name === 'skewX' || name === 'skewY') all = times(all, matrixOfTurn({ name, value: a }));
  }
  return all;
}

/** The steps one after the other, around a place of the drawing, and what the shape has of its own inside them. */
function matrixOf(turns: readonly Turn[], x: number, y: number, own: Matrix = [1, 0, 0, 1, 0, 0]): Matrix {
  'worklet';
  let all: Matrix = [1, 0, 0, 1, x, y];
  for (const turn of turns) all = times(all, matrixOfTurn(turn));
  all = times(all, own);
  return times(all, [1, 0, 0, 1, -x, -y]);
}

/** The steps CSS says and the matrix of the attribute, of which a shape has one or the other. */
const apart = (transform: Steps | string): [Steps, Matrix] => (typeof transform === 'string' ? [[], matrixOfAttribute(transform)] : [transform, PLAIN_MATRIX]);

/** The box around several shapes. */
function aroundAll(parts: NonNullable<Placing['parts']>): Frame {
  const frames = parts.map((part) => shapeFacts(part).box);
  const [x, y] = [Math.min(...frames.map((one) => one.x)), Math.min(...frames.map((one) => one.y))];
  return { x, y, width: Math.max(...frames.map((one) => one.x + one.width)) - x, height: Math.max(...frames.map((one) => one.y + one.height)) - y };
}

/** Where the origin is in the drawing, and the box shares are of. */
function placeOf(props: object, { origin = '0 0', box, parts }: Placing): { x: number; y: number; frame: Frame } {
  const frame = box ? { x: 0, y: 0, width: box[0], height: box[1] } : parts ? aroundAll(parts) : shapeFacts(props as { [name: string]: unknown }).box;
  const [across = '0', down = '50%'] = origin.split(' ');
  return { x: frame.x + shareOf(across, frame.width), y: frame.y + shareOf(down, frame.height), frame };
}

/** A shape that CSS turns, moves or makes larger: `<PlacedShape as={Circle} transform={[{ rotate: '-90deg' }]} origin="50% 50%" … />`. */
export function PlacedShape<P extends object>({ as, transform = [], origin, box, parts, ...props }: { as: ComponentType<P> } & Placing & Omit<P, 'as' | keyof Placing>): ReactNode {
  const Shape = as as ComponentType<Record<string, unknown>>;
  const { x, y, frame } = placeOf(props, { origin, box, parts });
  const [steps, own] = apart(transform);
  return <Shape {...props} transform={matrixOf(turnsOf(steps, frame), x, y, own)} />;
}

/** What one attribute, or the transform, does between two points of an animation. */
interface Way {
  name: string;
  start: number;
  end: number;
  ease: EasingFunction;
  /** the functions of a transform, or one entry for an attribute, each with its number at both ends */
  parts: readonly { name: string; from: number; to: number }[];
}

/** What a function of a transform, or an attribute, is when nothing is said. */
const PLAIN: { [name: string]: number } = { scaleX: 1, scaleY: 1, opacity: 1, fillOpacity: 1, strokeOpacity: 1, strokeWidth: 1 };

/** Two transforms function by function. One that only one of them has moves from, or to, doing nothing. */
function together(a: readonly Turn[], b: readonly Turn[]): Way['parts'] {
  const parts: { name: string; from: number; to: number }[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [one, other] = [a[i], b[j]];
    if (one && other && one.name === other.name) {
      parts.push({ name: one.name, from: one.value, to: other.value });
      [i, j] = [i + 1, j + 1];
    } else if (one && !(other && a.slice(i).some((later) => later.name === other.name))) {
      parts.push({ name: one.name, from: one.value, to: PLAIN[one.name] ?? 0 });
      i += 1;
    } else if (other && !(one && b.slice(j).some((later) => later.name === one.name))) {
      parts.push({ name: other.name, from: PLAIN[other.name] ?? 0, to: other.value });
      j += 1;
    } else if (one) {
      parts.push({ name: one.name, from: one.value, to: PLAIN[one.name] ?? 0 });
      i += 1;
    }
  }
  return parts;
}

interface Played extends Required<Omit<ShapeRun, 'steps' | 'ease'>> {
  ways: readonly Way[];
}

/** An animation with everything worked out that stays the same while it runs. */
function playedOf({ steps, ease = 'ease', delay = 0, times: count = 1, direction = 'normal', fill = 'none', paused = false, replaces = false, name, duration }: ShapeRun, box: Frame): Played {
  const names = [...new Set(steps.flatMap((step) => Object.keys(step)))].filter((one) => one !== 'at' && one !== 'ease');
  const ways = names.flatMap((one): Way[] => {
    // the curve of a point leads to the next point that says the same attribute
    const points = steps.filter((step) => step[one] !== undefined);
    return points.slice(1).flatMap((to, i): Way[] => {
      const from = points[i];
      if (!from) return [];
      const parts = one === 'transform' ? together(turnsOf(from.transform ?? [], box), turnsOf(to.transform ?? [], box)) : [{ name: one, from: Number(from[one]), to: Number(to[one]) }];
      return [{ name: one, start: from.at, end: to.at, ease: curveOf(from.ease ?? ease), parts }];
    });
  });
  return { name, ways, duration, delay, times: count, direction, fill, paused, replaces };
}

/** Where a number is that is on its way to another. */
function restAt(way: { from: number; to: number; past: number } | undefined, change: ShapeChange | null | undefined, ease: EasingFunction | undefined, value: number): number {
  'worklet';
  if (!way || !change || !ease) return value;
  const share = change.duration > 0 ? Math.min(1, Math.max(0, way.past - (change.delay ?? 0)) / change.duration) : 1;
  return way.from + (way.to - way.from) * ease(share);
}

interface Moving<P> {
  as: ComponentType<P>;
  /** null for one that is not there now */
  runs: readonly (ShapeRun | null)[];
  /** how a number of the shape itself, such as its opacity, gets to its next one; null for at once */
  changes?: { readonly [name: string]: ShapeChange | null };
}

const made = new Map<ComponentType<any>, ComponentType<any>>();

function animatedOf(as: ComponentType<any>): ComponentType<any> {
  const known = made.get(as);
  if (known) return known;
  const Animated = followsRef(createAnimatedComponent(as), 'MovingShape') as ComponentType<any>;
  made.set(as, Animated);
  return Animated;
}

/**
 * A shape whose `@keyframes` turn it, move it or make it larger. Reanimated plays CSS on the paint of a shape, and has no
 * transform for one, so here the matrix of the shape is worked out for each picture, on the UI thread. A new time
 * (`duration` that comes from a variable) counts from the time that is past, as it does in a browser.
 */
export function MovingShape<P extends object>({ as, runs: given, changes = {}, transform = [], origin, box, parts, ...props }: Moving<P> & Placing & Omit<P, keyof Moving<P> | keyof Placing>): ReactNode {
  const runs = given.filter((run) => run !== null);
  const Shape = animatedOf(as);
  const { x, y, frame } = placeOf(props, { origin, box, parts });
  const own: { [name: string]: unknown } = props;
  // what an animation stands on while it does nothing: the shape as it is by itself
  const names = [...new Set([...runs.flatMap((run) => run.steps.flatMap((step) => Object.keys(step))), ...Object.keys(changes)])].filter((name) => name !== 'at' && name !== 'ease');
  const rest = names.filter((name) => name !== 'transform').map((name): [string, number] => [name, Number(own[name] ?? PLAIN[name] ?? 0)]);
  const text = JSON.stringify({ runs, changes, transform, x, y, frame, rest });
  const plan = useMemo(() => {
    const said = JSON.parse(text) as { runs: ShapeRun[]; changes: NonNullable<Moving<P>['changes']>; transform: Steps | string; x: number; y: number; frame: Frame; rest: [string, number][] };
    const [steps, matrix] = apart(said.transform);
    const eases: { [name: string]: EasingFunction } = {};
    for (const [name, change] of Object.entries(said.changes)) if (change) eases[name] = curveOf(change.ease);
    return { ...said, eases, own: matrix, turns: turnsOf(steps, said.frame), runs: said.runs.map((run) => playedOf(run, said.frame)) };
  }, [text]);
  const clocks = useSharedValue<{ [name: string]: number }>({});
  // the numbers of the shape that are on their way to another, and for how long they have been
  const ways = useSharedValue<{ [name: string]: { from: number; to: number; past: number } }>({});
  const tick = useCallback(
    ({ timeSincePreviousFrame }: { timeSincePreviousFrame: number | null }) => {
      'worklet';
      const next: { [name: string]: number } = {};
      let isNew = false;
      for (const run of plan.runs) {
        const clock = clocks.value[run.name];
        const isDone = clock !== undefined && run.times !== 'infinite' && clock > run.delay + run.duration * run.times;
        next[run.name] = clock === undefined ? 0 : clock + (run.paused || isDone ? 0 : (timeSincePreviousFrame ?? 0));
        isNew ||= next[run.name] !== clock;
      }
      if (isNew) clocks.value = next;
      const under = Object.entries(ways.value);
      if (!under.length) return;
      const left: { [name: string]: { from: number; to: number; past: number } } = {};
      for (const [name, way] of under) {
        const past = way.past + (timeSincePreviousFrame ?? 0);
        const change = plan.changes[name];
        if (change && past < (change.delay ?? 0) + change.duration) left[name] = { from: way.from, to: way.to, past };
      }
      ways.value = left;
    },
    [plan, clocks, ways],
  );
  const frames = useFrameCallback(tick, false);
  const isPlayed = plan.runs.some((run) => !run.paused);
  const [isUnderWay, setUnderWay] = useState(false);
  useEffect(() => frames.setActive(isPlayed || isUnderWay), [frames, isPlayed, isUnderWay]);

  const last = useRef(new Map(rest));
  useEffect(() => {
    const before = last.current;
    last.current = new Map(plan.rest);
    let longest = 0;
    const next = { ...ways.value };
    for (const [name, to] of plan.rest) {
      const [was, change] = [before.get(name), plan.changes[name]];
      if (was === undefined || was === to || !change) continue;
      next[name] = { from: restAt(ways.value[name], change, plan.eases[name], was), to, past: 0 };
      longest = Math.max(longest, (change.delay ?? 0) + change.duration);
    }
    if (!longest) return;
    ways.value = next;
    setUnderWay(true);
    const end = setTimeout(() => setUnderWay(false), longest + 100);
    return () => clearTimeout(end);
  }, [plan, ways]);

  const animatedProps = useAnimatedProps(() => {
    const now: { [name: string]: unknown } = {};
    for (const [name, value] of plan.rest) now[name] = restAt(ways.value[name], plan.changes[name], plan.eases[name], value);
    let turns: readonly Turn[] = plan.turns;
    let inner = plan.own;
    for (const run of plan.runs) {
      const share = shareAt(run, clocks.value[run.name] ?? 0);
      if (share === null) continue;
      if (run.replaces) inner = [1, 0, 0, 1, 0, 0];
      for (const { name, start, end, ease, parts } of run.ways) {
        if (share < start || (share >= end && end < 1)) continue;
        const along = end > start ? ease((share - start) / (end - start)) : 1;
        const values = parts.map((part) => ({ name: part.name, value: part.from + (part.to - part.from) * along }));
        if (name === 'transform') turns = values;
        else now[name] = values[0]?.value;
      }
    }
    now['matrix'] = matrixOf(turns, plan.x, plan.y, inner);
    return now;
  }, [plan]);

  return <Shape {...props} transform={matrixOf(plan.turns, x, y, plan.own)} animatedProps={animatedProps} />;
}

/** A `transition` of CSS, in milliseconds. */
export interface ShapeChange {
  duration: number;
  delay?: number;
  ease: string;
}

const partsAt = (parts: Way['parts'], along: number): Turn[] => parts.map(({ name, from, to }) => ({ name, value: from + (to - from) * along }));

/**
 * A shape whose transform moves to its next one (`transition: transform 300ms`), from where it is when the next one comes.
 * `change` is null while the next one is there at once.
 */
export function TurningShape<P extends object>({ as, transform = [], origin, box, parts, change, ...props }: { as: ComponentType<P>; change: ShapeChange | null; transform?: Steps } & Omit<Placing, 'transform'> & Omit<P, 'as' | 'change' | keyof Placing>): ReactNode {
  const Shape = animatedOf(as);
  const { x, y, frame } = placeOf(props, { origin, box, parts });
  const text = JSON.stringify(turnsOf(transform, frame));
  const turns = useMemo(() => JSON.parse(text) as Turn[], [text]);
  const [first] = useState(turns);
  const way = useSharedValue<Way['parts']>(together(first, first));
  const along = useSharedValue(1);
  // where it came from, and how much of the time that way takes: one that turns back early takes no longer than it was under way
  const last = useRef({ from: text, to: text, share: 1 });
  const timing = useRef(change);
  useEffect(() => {
    timing.current = change;
  });
  useEffect(() => {
    const { from, to, share } = last.current;
    if (to === text) return;
    const now = along.value;
    const isBack = now < 1 && from === text;
    const left = isBack ? Math.min(1, Math.abs(now * share + 1 - share)) : 1;
    last.current = { from: to, to: text, share: left };
    way.value = together(partsAt(way.value, now), turns);
    const { duration, delay = 0, ease } = timing.current ?? { duration: 0, ease: 'linear' };
    along.value = 0;
    along.value = duration > 0 || delay > 0 ? withDelay(delay, withTiming(1, { duration: duration * left, easing: curveOf(ease) })) : 1;
  }, [text, turns, along, way]);
  const animatedProps = useAnimatedProps(() => ({ matrix: matrixOf(way.value.map((part) => ({ name: part.name, value: part.from + (part.to - part.from) * along.value })), x, y) }), [x, y]);
  return <Shape {...props} transform={matrixOf(first, x, y)} animatedProps={animatedProps} />;
}
