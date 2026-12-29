import { useLayoutEffect, useRef, useState } from 'react';
import { processColor } from 'react-native';
import { curveOf, shareAt, type RunTimes } from './look-times';
import { isAnimated, listOf } from './skin-split';

/** One function of a `filter`. */
export interface Step {
  name: string;
  inside: string;
}

/** What SwiftUI draws; the others are left to the style, which draws those iOS has. */
const AROUND = /^(?:blur|grayscale|saturate|contrast|hue-rotate|drop-shadow|invert)$/;

/** What each function takes when it changes nothing. */
export const REST: Readonly<Record<string, string>> = { blur: '0', grayscale: '0', saturate: '1', contrast: '1', 'hue-rotate': '0', 'drop-shadow': '0px 0px 0px transparent', brightness: '1', opacity: '1', sepia: '0', invert: '0' };

/** `blur(4px) brightness(0.8)`: its functions, in order. A colour in one may have brackets of its own. */
export const stepsOf = (filter: unknown): Step[] => (typeof filter === 'string' ? [...filter.matchAll(/([\w-]+)\(((?:[^()]|\([^()]*\))*)\)/g)].map(([, name = '', inside = '']) => ({ name, inside: inside.trim() })) : []);

/** The functions SwiftUI draws around an element. */
export const aroundOf = (filter: unknown): Step[] => stepsOf(filter).filter(({ name }) => AROUND.test(name));
/** What is left of a filter for the style of the element: `none` for nothing. */
export const leftOf = (filter: unknown): string => textOf(stepsOf(filter).filter(({ name }) => !AROUND.test(name)));

const textOf = (steps: readonly Step[]): string => (steps.length ? steps.map(({ name, inside }) => `${name}(${inside})`).join(' ') : 'none');

/** `drop-shadow()`: its lengths, and its colour. */
export function shadowOf(inside: string): { lengths: number[]; colour: string } {
  const parts = inside.match(/[^\s(]+(?:\([^)]*\))?/g) ?? [];
  const isLength = (part: string): boolean => /^-?[\d.]+(?:px)?$/.test(part);
  return { lengths: parts.filter(isLength).map(parseFloat), colour: parts.find((part) => !isLength(part)) ?? 'black' };
}

/** A colour as its share of red, green, blue, and how much of it covers. */
function rgba(colour: string): number[] {
  const made = processColor(colour);
  const number = typeof made === 'number' ? made >>> 0 : 0;
  return [(number >>> 16) & 255, (number >>> 8) & 255, number & 255, ((number >>> 24) & 255) / 255];
}

const amountOf = (inside: string): number => (Number.parseFloat(inside) || 0) / (inside.endsWith('%') ? 100 : 1);
const mixed = (from: number, to: number, along: number): number => Math.round((from + (to - from) * along) * 1e4) / 1e4;

function stepBetween(from: Step, to: Step, along: number): Step {
  const { name } = to;
  if (name !== 'drop-shadow') return { name, inside: `${mixed(amountOf(from.inside), amountOf(to.inside), along)}${name === 'blur' ? 'px' : name === 'hue-rotate' ? 'deg' : ''}` };
  const [a, b] = [shadowOf(from.inside), shadowOf(to.inside)];
  const [one, other] = [rgba(a.colour), rgba(b.colour)];
  // what cannot be seen has no say in the tone
  const alpha = mixed(one[3] ?? 1, other[3] ?? 1, along);
  const tone = [0, 1, 2].map((i) => (alpha ? Math.round(mixed((one[i] ?? 0) * (one[3] ?? 1), (other[i] ?? 0) * (other[3] ?? 1), along) / alpha) : 0));
  return { name, inside: `${[0, 1, 2].map((i) => `${mixed(a.lengths[i] ?? 0, b.lengths[i] ?? 0, along)}px`).join(' ')} rgba(${tone.join(', ')}, ${alpha})` };
}

/** A filter on its way to another, as CSS mixes them: function by function, where one has all those the other begins with. */
export function filterBetween(from: string, to: string, along: number): string {
  const [a, b] = [stepsOf(from), stepsOf(to)];
  const filled = (short: Step[], long: Step[]): Step[] => long.map((step, i) => short[i] ?? { name: step.name, inside: REST[step.name] ?? '0' });
  const [x, y] = a.length < b.length ? [filled(a, b), b] : [a, filled(b, a)];
  if (x.some((step, i) => step.name !== y[i]?.name)) return along < 0.5 ? from : to;
  return textOf(x.map((step, i) => stepBetween(step, y[i] as Step, along)));
}

/** What a style says of its `filter`: what it is, how it gets to another, and the `@keyframes` that change it. */
interface Said {
  rest: string;
  turn: RunTimes | null;
  runs: (RunTimes & { steps: { at: number; filter: string | null; ease: string | null }[] })[];
}

const milliseconds = (time: unknown): number => (typeof time === 'number' ? time : /ms$/.test(String(time)) ? Number.parseFloat(String(time)) : (Number.parseFloat(String(time)) || 0) * 1000);

/** A curve of Reanimated, by its name or as an object, as CSS writes it. */
const easeOf = (ease: unknown): string =>
  String(ease ?? 'ease')
    .replace(/^cubicBezier/, 'cubic-bezier')
    .replace(/\[([^\]]*)\]/g, (_, point: string) => point.replace(/["']/g, '').replace(/,\s*/g, ' '));

const sharesOf = (name: string): number[] => name.split(',').map((one) => (one.trim() === 'from' ? 0 : one.trim() === 'to' ? 1 : Number.parseFloat(one) / 100));

/** One of what CSS lists for several animations or transitions, which begins again where the list is short. */
const oneOf = (list: unknown, at: number): any => (Array.isArray(list) ? list[at % (list.length || 1)] : list);

function sayingOf(style: any): Said {
  const all: Record<string, any> = Object.assign({}, ...listOf(style).filter((one) => !isAnimated(one)));
  const properties = [all.transitionProperty ?? []].flat() as string[];
  const at = Math.max(properties.lastIndexOf('filter'), properties.lastIndexOf('all'));
  const names = [all.animationName ?? []].flat() as any[];
  return {
    rest: textOf(stepsOf(all.filter)),
    turn: at < 0 ? null : { duration: milliseconds(oneOf(all.transitionDuration, at) ?? 0), delay: milliseconds(oneOf(all.transitionDelay, at) ?? 0), ease: easeOf(oneOf(all.transitionTimingFunction, at)) },
    runs: names.flatMap((animation, i) => {
      const steps = Object.entries((animation?.cssRules ?? animation ?? {}) as Record<string, any>)
        .flatMap(([name, frame]) => (typeof frame === 'object' && frame !== null && 'filter' in frame ? sharesOf(name).map((share) => ({ at: share, filter: textOf(stepsOf(frame.filter)) as string | null, ease: frame.animationTimingFunction === undefined ? null : easeOf(frame.animationTimingFunction) })) : []))
        .sort((a, b) => a.at - b.at);
      if (!steps.length) return [];
      if (steps[0]?.at !== 0) steps.unshift({ at: 0, filter: null, ease: null });
      if (steps[steps.length - 1]?.at !== 1) steps.push({ at: 1, filter: null, ease: null });
      const read = (name: string): any => oneOf(all[`animation${name}`], i);
      return [{ steps, duration: milliseconds(read('Duration') ?? 0), delay: milliseconds(read('Delay') ?? 0), ease: easeOf(read('TimingFunction')), times: read('IterationCount') ?? 1, direction: read('Direction') ?? 'normal', fill: read('FillMode') ?? 'none', paused: read('PlayState') === 'paused' }];
    }),
  };
}

/** The filter that an animation gives after some time; null while it does nothing. */
function ranTo(run: Said['runs'][number], rest: string, clock: number): string | null {
  const share = shareAt(run, clock);
  if (share === null) return null;
  const i = Math.max(0, Math.min(run.steps.length - 2, run.steps.filter(({ at }) => at <= share).length - 1));
  const [from, to] = [run.steps[i], run.steps[i + 1]];
  if (!from || !to) return null;
  const along = to.at > from.at ? (share - from.at) / (to.at - from.at) : 1;
  return filterBetween(from.filter ?? rest, to.filter ?? rest, curveOf(from.ease ?? run.ease ?? 'ease')(along));
}

const isDone = ({ duration, delay = 0, times = 1 }: RunTimes, clock: number): boolean => times !== 'infinite' && clock >= delay + duration * times;

/** Which animations there are, whatever their time says: one that is there again is another one. */
const keyOf = (run: Said['runs'][number]): string => JSON.stringify(run.steps);

interface Clocks {
  /** the filter the style said last, and what a transition had made of it */
  rest: string;
  now: string;
  turn: (RunTimes & { from: string; past: number }) | null;
  /** how long each animation has run */
  past: Record<string, number>;
}

/** The `filter` of a style at each moment, with the transition and the `@keyframes` it has: SwiftUI is told of it, which plays neither. */
export function useFilterNow(style: any): string {
  const said = sayingOf(style);
  const shownAt = ({ now, past }: Clocks): string => said.runs.reduce((filter, run) => ranTo(run, now, past[keyOf(run)] ?? 0) ?? filter, now);
  const [clocks] = useState<{ current: Clocks }>(() => ({ current: { rest: said.rest, now: said.rest, turn: null, past: {} } }));
  const [shown, show] = useState(() => shownAt(clocks.current));
  const latest = useRef({ said, shownAt });
  useLayoutEffect(() => {
    latest.current = { said, shownAt };
  });
  const key = JSON.stringify(said);
  useLayoutEffect(() => {
    const { current: all } = clocks;
    const { rest, turn, runs } = latest.current.said;
    if (rest !== all.rest) {
      all.turn = turn && turn.duration + (turn.delay ?? 0) > 0 ? { ...turn, from: all.now, past: 0 } : null;
      all.rest = rest;
    }
    all.past = Object.fromEntries(runs.map((run) => [keyOf(run), all.past[keyOf(run)] ?? 0]));
    const draw = (): void => {
      const way = all.turn;
      if (way && isDone(way, way.past)) all.turn = null;
      all.now = all.turn ? filterBetween(all.turn.from, rest, curveOf(all.turn.ease ?? 'ease')(shareAt({ ...all.turn, fill: 'backwards' }, all.turn.past) ?? 1)) : rest;
      show(latest.current.shownAt(all));
    };
    const isMoving = (): boolean => !!all.turn || runs.some((run) => !run.paused && !isDone(run, all.past[keyOf(run)] ?? 0));
    draw();
    if (!isMoving()) return;
    let before: number | null = null;
    let frame = requestAnimationFrame(function next(now) {
      const passed = before === null ? 0 : now - before;
      before = now;
      if (all.turn) all.turn.past += passed;
      for (const run of runs) if (!run.paused) all.past[keyOf(run)] = (all.past[keyOf(run)] ?? 0) + passed;
      const goesOn = isMoving();
      draw();
      if (goesOn) frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [key, clocks]);
  return shown;
}

/** What a style lists for each of several transitions or animations, without some of them. */
function without(style: Record<string, any>, kind: 'animation' | 'transition', stays: readonly number[], all: number): void {
  for (const [name, value] of Object.entries(style)) {
    if (!name.startsWith(kind)) continue;
    if (!stays.length) delete style[name];
    else if (Array.isArray(value) && stays.length < all) style[name] = stays.map((i) => oneOf(value, i));
  }
}

/**
 * An entry of a style without its filter, and without the steps and the transition that change it: SwiftUI is told of those.
 * `left` is what the style itself still draws.
 */
export function withoutFilter(one: any, left = 'none'): any {
  if (typeof one !== 'object' || one === null || isAnimated(one)) return one;
  const made: Record<string, any> = { ...one };
  if (one.filter !== undefined) made.filter = left;
  const turned = [one.transitionProperty ?? []].flat() as string[];
  if (turned.includes('filter')) without(made, 'transition', turned.flatMap((name, i) => (name === 'filter' ? [] : [i])), turned.length);
  if (one.animationName === undefined) return made;
  const names = [one.animationName].flat() as any[];
  const played = names.map((animation) => {
    const rules = animation?.cssRules ?? animation;
    if (typeof rules !== 'object' || rules === null || !Object.values(rules).some((frame) => typeof frame === 'object' && frame !== null && 'filter' in frame)) return animation;
    const frames = Object.entries(rules as Record<string, any>).map(([name, { filter: _, ...frame }]) => [name, frame] as const);
    // steps that change nothing else are none
    const more = frames.filter(([, frame]) => Object.keys(frame).some((name) => name !== 'animationTimingFunction'));
    return more.length ? Object.fromEntries(more) : null;
  });
  made.animationName = played;
  without(made, 'animation', played.flatMap((animation, i) => (animation === null ? [] : [i])), names.length);
  if (made.animationName && !Array.isArray(one.animationName)) made.animationName = made.animationName[0];
  return made;
}
