import { cloneElement, useCallback, useLayoutEffect, useReducer, useRef, useState, type ComponentType, type ReactElement, type ReactNode, type Ref } from 'react';
import { StyleSheet, View, type HostInstance } from 'react-native';
import Animated, { createAnimatedComponent, Easing as Curve, useAnimatedReaction, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { isSoft, tellFilter } from './element-soft';
import type { ElementAnimation } from './element-animation';
import { lookOf } from './element-kept';
import { attach } from './element-ref';
import { transformSteps } from './element-style';
import { easingOf, type Easing } from './motion-ease';
import { emptyLike, interpolate, type MotionScalar } from './motion-mix';
import { nativeStyle, type Step } from './motion-style';

/**
 * `element.animate(keyframes, options)`. The element stands in a Playing, which plays what it is told over the element's
 * own style on the UI thread, and is not drawn again for it. Without a `fill` the element is at its own style before and
 * after.
 */

type Entry = string | number | null | undefined;
export type Keyframes = readonly { readonly [property: string]: Entry }[] | { readonly [property: string]: Entry | readonly Entry[] } | null;
export interface PlayOptions {
  duration?: number | string;
  delay?: number;
  endDelay?: number;
  iterations?: number;
  iterationStart?: number;
  direction?: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse' | (string & {});
  easing?: string;
  fill?: 'none' | 'forwards' | 'backwards' | 'both' | 'auto' | (string & {});
  composite?: 'replace' | 'add' | 'accumulate' | (string & {});
  id?: string;
}

/** A curve that can be handed to the UI thread. */
type Ease = { curve: Exclude<Easing, (p: number) => number> } | { steps: number; jump: 'start' | 'end' | 'none' | 'both' } | { points: { at: number; value: number }[] };

/** One value on its way: a property, or one step of a transform. */
interface Track {
  /** `transform` with the place of the step in it, or null for a property of its own */
  step: { of: 'transform' | 'translate' | 'rotate' | 'scale'; at: number } | null;
  name: string;
  at: number[];
  values: MotionScalar[];
  eases: Ease[];
  /** the keyframes leave this end to what is below: the element's own style, or an animation that began before */
  isOpen: { before: boolean; after: boolean };
}

interface Timing {
  duration: number;
  delay: number;
  endDelay: number;
  iterations: number;
  iterationStart: number;
  direction: string;
  fill: string;
  ease: Ease;
  isAdded: boolean;
}

/** An animation as the UI thread sees it: where it was when the clock was at 0, and how fast it goes. */
interface Play extends Timing {
  tracks: Track[];
  from: number;
  rate: number;
}

const NAMED: { readonly [name: string]: Exclude<Easing, (p: number) => number> } = { linear: 'linear', ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };

function easeOf(text: string | undefined): Ease {
  const name = (text ?? 'linear').trim().toLowerCase().replace(/^cubicbezier/, 'cubic-bezier');
  const numbers = (/\(([^)]*)\)/.exec(name)?.[1] ?? '').split(',').map((one) => one.trim());
  if (name.startsWith('cubic-bezier')) {
    const [a = 0, b = 0, c = 1, d = 1] = numbers.map(Number);
    return { curve: [a, b, c, d] };
  }
  if (name === 'step-start' || name === 'step-end') return { steps: 1, jump: name === 'step-start' ? 'start' : 'end' };
  if (name.startsWith('steps(')) return { steps: Number(numbers[0]) || 1, jump: (/start|none|both/.exec(numbers[1] ?? '')?.[0] ?? 'end') as 'start' | 'end' | 'none' | 'both' };
  if (name.startsWith('linear(')) return { points: pointsOf(numbers) };
  const curve = NAMED[name];
  // as a browser does
  if (!curve) throw new TypeError(`'${name}' is not a valid value for easing.`);
  return { curve };
}

/** The points of `linear(0, 0.9 10%, 1)`: those without a place stand evenly between those with one, and none goes back. */
function pointsOf(entries: readonly string[]): { at: number; value: number }[] {
  const points = entries.flatMap((entry): { at: number | null; value: number }[] => {
    const words = entry.split(/\s+/);
    const value = Number(words.find((word) => !word.endsWith('%')));
    const places = words.filter((word) => word.endsWith('%')).map((word) => parseFloat(word) / 100);
    return places.length ? places.map((at) => ({ at, value })) : [{ at: null, value }];
  });
  const [first, last] = [points[0], points[points.length - 1]];
  if (first) first.at ??= 0;
  if (last) last.at ??= 1;
  let reached = 0;
  for (const point of points) if (point.at !== null) reached = point.at = Math.max(reached, point.at);
  return points.map(({ at, value }, i) => {
    if (at !== null) return { at, value };
    const from = points.findLastIndex((one, j) => j < i && one.at !== null);
    const to = points.findIndex((one, j) => j > i && one.at !== null);
    const [start, end] = [points[from]?.at ?? 0, points[to]?.at ?? 1];
    return { at: start + ((end - start) * (i - from)) / (to - from), value };
  });
}

function eased(ease: Ease, p: number): number {
  'worklet';
  if ('curve' in ease) return easingOf(ease.curve)(p);
  if ('points' in ease) {
    const { points } = ease;
    let i = 0;
    while (i < points.length - 2 && p >= (points[i + 1]?.at ?? 1)) i++;
    const [from, to] = [points[i], points[i + 1]];
    if (!from || !to) return from?.value ?? p;
    return to.at === from.at ? to.value : from.value + ((to.value - from.value) * (p - from.at)) / (to.at - from.at);
  }
  const { steps, jump } = ease;
  const all = jump === 'none' ? steps - 1 : jump === 'both' ? steps + 1 : steps;
  return Math.min(1, (Math.floor(p * steps) + (jump === 'start' || jump === 'both' ? 1 : 0)) / Math.max(1, all));
}

const GROUPS = ['translate', 'rotate', 'scale', 'transform'] as const;
type Group = (typeof GROUPS)[number];
const isGroup = (name: string): name is Group => (GROUPS as readonly string[]).includes(name);

/** `translate: 4px 2px` and `rotate: 4deg` as the transform they are. */
function stepsIn(name: Group, value: Entry | readonly Step[]): Step[] {
  if (Array.isArray(value)) return [...(value as readonly Step[])];
  const text = value === null || value === undefined || value === 'none' ? '' : String(value);
  if (name === 'transform' || !text) return transformSteps(text) as Step[];
  return transformSteps(`${name}(${text.trim().split(/\s+/).join(', ')})`) as Step[];
}

const still = (name: string, like: MotionScalar): MotionScalar => (name.startsWith('scale') ? 1 : typeof like === 'string' ? like.replace(/-?[\d.]+/g, '0') : 0);

interface Frame {
  at: number;
  ease: Ease;
  values: { [name: string]: Entry };
}

/** The sizes that CSS names by the direction of the text. */
const LOGICAL: Readonly<Record<string, string>> = { inlineSize: 'width', blockSize: 'height', minInlineSize: 'minWidth', maxInlineSize: 'maxWidth', minBlockSize: 'minHeight', maxBlockSize: 'maxHeight' };

/** The two ways to write keyframes as one, each with its place from 0 to 1. */
function framesOf(keyframes: Keyframes): Frame[] {
  let list: { readonly [name: string]: Entry }[] = [];
  if (Array.isArray(keyframes)) list = [...(keyframes as readonly { readonly [name: string]: Entry }[])];
  else if (keyframes) {
    for (const [name, given] of Object.entries(keyframes)) {
      const values = Array.isArray(given) ? (given as readonly Entry[]) : [given as Entry];
      if (/^(?:offset|easing|composite)$/.test(name)) continue;
      values.forEach((value, i) => list.push({ [name]: value, offset: values.length > 1 ? i / (values.length - 1) : 1, easing: (keyframes as { easing?: string }).easing ?? 'linear' }));
    }
    list.sort((a, b) => Number(a['offset']) - Number(b['offset']));
  }
  const at = list.map((frame) => (typeof frame['offset'] === 'number' ? frame['offset'] : null));
  if (list.length === 1) at[0] ??= 1;
  if (at.length) at[0] ??= 0;
  if (at.length) at[at.length - 1] ??= 1;
  // those without a place stand evenly between those with one
  for (let i = 1; i < at.length; i++) {
    if (at[i] !== null) continue;
    let next = i;
    while (at[next] === null) next++;
    const before = at[i - 1] ?? 0;
    at[i] = before + ((at[next] ?? 1) - before) / (next - i + 1);
  }
  return list.map(({ offset: _, easing, composite: __, ...values }, i) => ({ at: at[i] ?? 0, ease: easeOf(typeof easing === 'string' ? easing : undefined), values: Object.fromEntries(Object.entries(values).map(([name, value]) => [LOGICAL[name] ?? name, value])) }));
}

type Style = { readonly [name: string]: unknown };

/** What a property is when no style says it. */
const resting = (name: string): MotionScalar => (name === 'opacity' ? 1 : /color$/i.test(name) ? 'rgba(0, 0, 0, 0)' : name === 'filter' || name === 'boxShadow' ? 'none' : 0);

/** The values on their way, by property; `own` stands where the keyframes leave the beginning or the end open. */
function tracksOf(keyframes: Keyframes, own: Style, isAdded: boolean): Track[] {
  const frames = framesOf(keyframes);
  const names = [...new Set(frames.flatMap(({ values }) => Object.keys(values)))];
  return names.flatMap((name): Track[] => {
    const said = frames.filter(({ values }) => values[name] !== undefined && values[name] !== null);
    if (!said.length) return [];
    const places = said.map(({ at }) => at);
    const valuesSaid = said.map(({ values }) => values[name]);
    const eases = said.map(({ ease }) => ease);
    const [first = 0, last = 0] = [places[0], places[places.length - 1]];
    const isOpenBefore = first > 0;
    const isOpenAfter = last < 1;
    const at = [...(isOpenBefore ? [0] : []), ...places, ...(isOpenAfter ? [1] : [])];
    const isOpen = { before: isOpenBefore && !isAdded, after: isOpenAfter && !isAdded };
    const allEases = [...(isOpenBefore ? [easeOf('linear')] : []), ...eases, ...(isOpenAfter ? [easeOf('linear')] : [])];
    if (!isGroup(name)) {
      const said = (own[name] as MotionScalar | undefined) ?? resting(name);
      // what is added to what is below is nothing where the keyframes say nothing
      const rest = isAdded && typeof said === 'number' ? 0 : said;
      const values = places.map((_, i) => valuesSaid[i] as MotionScalar).map((v) => (typeof rest === 'number' && typeof v === 'string' && /^-?[\d.]+(?:px)?$/.test(v) ? parseFloat(v) : v));
      return [{ step: null, name, at, values: shaped([...(isOpenBefore ? [rest] : []), ...values, ...(isOpenAfter ? [rest] : [])]), eases: allEases, isOpen }];
    }
    const base = name === 'transform' && !isAdded && Array.isArray(own['transform']) ? (own['transform'] as Step[]) : [];
    const lists = [...(isOpenBefore ? [base] : []), ...said.map(({ values: v }) => stepsIn(name, v[name])), ...(isOpenAfter ? [base] : [])];
    // `none` is the same steps with nothing in them
    const longest = lists.reduce((a, b) => (b.length > a.length ? b : a), []);
    return longest.map((step, i): Track => {
      const [key = '', like = 0] = Object.entries(step)[0] ?? [];
      return { step: { of: name, at: i }, name: key, at, values: lists.map((list) => unitOf(list[i]?.[key] ?? still(key, like), like)), eases: allEases, isOpen };
    });
  });
}

/** `none` beside a filter or a shadow is one that does nothing, so that the way from one to the other can be drawn. */
function shaped(values: MotionScalar[]): MotionScalar[] {
  const like = (at: number): MotionScalar | undefined => [values[at + 1], values[at - 1], ...values].find((one) => typeof one === 'string' && /[(\s]/.test(one));
  return values.map((value, at) => (value === 'none' ? emptyLike(like(at) ?? value) : value));
}

/** `0` beside `50%` is `0%`. */
const unitOf = (value: MotionScalar, like: MotionScalar): MotionScalar => (value === 0 && typeof like === 'string' && like.endsWith('%') ? '0%' : value);

/** How far an animation is from its first keyframe to its last, or null when it shows nothing. */
function progressOf(play: Play, clock: number): number | null {
  'worklet';
  const { duration, delay, iterations, iterationStart, direction, fill, ease } = play;
  const t = play.from + clock * play.rate;
  const active = duration * iterations;
  if (t < delay && fill !== 'backwards' && fill !== 'both') return null;
  if (t >= delay + active && fill !== 'forwards' && fill !== 'both') return null;
  const at = Math.min(Math.max(t - delay, 0), active);
  const all = iterationStart + (duration ? at / duration : t < delay ? 0 : iterations);
  let round = Math.floor(all);
  let p = all - round;
  // the end of the last round is its end, not the beginning of another
  if (p === 0 && at >= active && all > 0) {
    round -= 1;
    p = 1;
  }
  const isBack = direction === 'reverse' || (direction === 'alternate' && round % 2 === 1) || (direction === 'alternate-reverse' && round % 2 === 0);
  return eased(ease, isBack ? 1 - p : p);
}

/** The values of a track with what is below at the ends that are left open. */
function valuesOver(track: Track, below: unknown): MotionScalar[] {
  'worklet';
  const { values, isOpen } = track;
  if (typeof below !== 'number' && typeof below !== 'string') return values;
  return values.map((value, i) => ((i === 0 && isOpen.before) || (i === values.length - 1 && isOpen.after) ? below : value));
}

/** The style that plays show over the element's own at a moment. */
function styleAt(plays: readonly Play[], clock: number, own: Style, touched: readonly string[]): { [name: string]: unknown } {
  'worklet';
  const style: { [name: string]: unknown } = {};
  // what was moved before is what the component says it is
  for (const name of touched) style[name] = own[name] ?? (name === 'opacity' ? 1 : name === 'transform' ? [] : name === 'filter' ? [] : null);
  // the last animation of `translate` counts, as of any property
  const moved: { [group: string]: Step[] } = { translate: [], rotate: [], scale: [], transform: (own['transform'] as Step[] | undefined) ?? [] };
  let isMoved = false;
  for (const play of plays) {
    const p = progressOf(play, clock);
    if (p === null) continue;
    const steps: { [group: string]: Step[] } = {};
    for (const track of play.tracks) {
      const { step, name } = track;
      const below = step ? moved[step.of]?.[step.at]?.[name] : style[name];
      const value = interpolate(track.at, valuesOver(track, below), { clamp: false, ease: track.eases.map((ease) => (x: number) => eased(ease, x)) })(p);
      if (step) (steps[step.of] ??= [])[step.at] = { [name]: value };
      else if (play.isAdded && typeof value === 'number' && typeof below === 'number') style[name] = value + below;
      else Object.assign(style, nativeStyle({ [name]: value }, null));
    }
    for (const [group, own] of Object.entries(steps)) moved[group] = play.isAdded ? [...(moved[group] ?? []), ...own] : own;
    isMoved = isMoved || Object.keys(steps).length > 0;
  }
  if (isMoved) style['transform'] = ['translate', 'rotate', 'scale', 'transform'].flatMap((group) => moved[group] ?? []);
  return style;
}

/** `element.animate()` gives one of these. */
class PlayedAnimation implements ElementAnimation {
  readonly id: string;
  readonly ready: Promise<ElementAnimation>;
  oncancel: (() => unknown) | null = null;
  onfinish: (() => unknown) | null = null;
  private promise!: { done: Promise<ElementAnimation>; settle: () => void; fail: (why: Error) => void; isOver: boolean };
  private readonly heard = new Map<string, Set<() => unknown>>();
  /** where it is while it does not run */
  private held: number | null = null;
  private from = 0;
  private since = 0;
  private rate = 1;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly stage: Stage,
    private readonly timing: Timing,
    private tracks: Track[],
    id = '',
  ) {
    this.id = id;
    this.renew();
    this.ready = Promise.resolve(this);
    this.run(0);
  }

  get finished(): Promise<ElementAnimation> {
    return this.promise.done;
  }

  get playState(): ElementAnimation['playState'] {
    const now = this.currentTime;
    if (now === null) return 'idle';
    if (this.held !== null && !this.promise.isOver) return 'paused';
    return (this.rate >= 0 && now >= this.ends) || (this.rate < 0 && now <= 0) ? 'finished' : 'running';
  }

  get playbackRate(): number {
    return this.rate;
  }

  set playbackRate(rate: number) {
    this.updatePlaybackRate(rate);
  }

  private isIdle = false;
  private isKept = false;

  get currentTime(): number | null {
    if (this.isIdle) return null;
    if (this.held !== null) return this.held;
    const now = this.from + (Date.now() - this.since) * this.rate;
    return this.rate >= 0 ? Math.min(now, this.ends) : Math.max(now, 0);
  }

  set currentTime(to: number | null) {
    if (to === null) return;
    if (this.held !== null && !this.promise.isOver) {
      this.held = to;
      this.stage.show();
    } else this.run(to);
  }

  private get ends(): number {
    return Math.max(0, this.timing.delay + this.timing.duration * this.timing.iterations + this.timing.endDelay);
  }

  /** The animation from where it is now, for the UI thread. */
  get shown(): Play {
    return { ...this.timing, tracks: this.tracks, from: this.currentTime ?? 0, rate: this.held === null ? this.rate : 0 };
  }

  /** Whether it still shows something, or will. */
  get isShown(): boolean {
    return !this.isIdle && (!this.promise.isOver || /^(?:forwards|both)$/.test(this.timing.fill));
  }

  /** Whether it is over and only holds the element where it ended, so that a later one can take its place. */
  get isHolding(): boolean {
    return this.isShown && this.promise.isOver && !this.isKept;
  }

  /** The properties it moves. */
  get moves(): string[] {
    return this.tracks.map(({ step, name }) => step?.of ?? name);
  }

  get left(): number {
    return this.held !== null || this.isIdle ? 0 : this.rate >= 0 ? this.ends - (this.currentTime ?? 0) : (this.currentTime ?? 0);
  }

  play(): void {
    const now = this.currentTime ?? 0;
    if (this.playState === 'running') return;
    this.run(this.rate >= 0 ? (now >= this.ends ? 0 : now) : now <= 0 ? this.ends : now);
  }

  pause(): void {
    if (this.playState === 'finished') return;
    this.held = this.currentTime ?? 0;
    this.isIdle = false;
    clearTimeout(this.timer);
    this.stage.show();
  }

  reverse(): void {
    const now = this.currentTime ?? 0;
    this.rate = -this.rate;
    this.run(this.rate < 0 && now <= 0 ? this.ends : this.rate > 0 && now >= this.ends ? 0 : now);
  }

  updatePlaybackRate(rate: number): void {
    const now = this.currentTime ?? 0;
    this.rate = rate;
    if (this.playState === 'running') this.run(now);
  }

  finish(): void {
    this.over(this.rate >= 0 ? this.ends : 0);
  }

  cancel(): void {
    if (this.isIdle) return;
    clearTimeout(this.timer);
    const wasOver = this.promise.isOver;
    this.isIdle = true;
    this.stage.drop(this);
    if (wasOver) return;
    const why = new Error('The animation was cancelled.');
    why.name = 'AbortError';
    this.promise.fail(why);
    this.renew();
    this.tell('cancel', this.oncancel);
  }

  /** Other steps for the same time. */
  retrack(tracks: Track[]): void {
    this.tracks = tracks;
  }

  /** It is kept, also when a later one covers it. */
  persist(): void {
    this.isKept = true;
  }

  commitStyles(): void {}

  addEventListener(type: string, handler: () => unknown): void {
    this.heard.set(type, (this.heard.get(type) ?? new Set<() => unknown>()).add(handler));
  }

  removeEventListener(type: string, handler: () => unknown): void {
    this.heard.get(type)?.delete(handler);
  }

  private run(from: number): void {
    if (this.promise.isOver) this.renew();
    this.isIdle = false;
    this.held = null;
    this.from = from;
    this.since = Date.now();
    clearTimeout(this.timer);
    this.stage.add(this);
    const { left } = this;
    if (Number.isFinite(left)) this.timer = setTimeout(() => this.over(this.rate >= 0 ? this.ends : 0), Math.max(0, left / Math.abs(this.rate || 1)));
  }

  private over(at: number): void {
    clearTimeout(this.timer);
    this.held = at;
    this.promise.isOver = true;
    if (this.isShown) this.stage.settle();
    else this.stage.drop(this);
    this.promise.settle();
    void Promise.resolve().then(() => this.tell('finish', this.onfinish));
  }

  private tell(type: string, own: (() => unknown) | null): void {
    own?.();
    for (const handler of this.heard.get(type) ?? []) handler();
  }

  private renew(): void {
    let settle = (): void => {};
    let fail = (_why: Error): void => {};
    const done = new Promise<ElementAnimation>((resolve, reject) => {
      settle = () => resolve(this);
      fail = reject;
    });
    // code that never waited for the end is not told that it did not come
    done.catch(() => {});
    this.promise = { done, settle, fail, isOver: false };
  }
}

/** What plays on one element. */
class Stage {
  readonly plays: PlayedAnimation[] = [];
  readonly touched = new Set<string>();
  own: Style = {};
  /** asks the element what its own style is, where no component around it says so */
  renew: (() => void) | null = null;

  constructor(private readonly draw: (plays: Play[], touched: string[], left: number) => void) {}

  /** the animations of its style, which lie under those that code begins */
  private styled: { key: string; frames: object; isPaused: boolean; play: PlayedAnimation }[] = [];

  /** Plays what the style says. One that says the same as before goes on, also when its steps are others now, as those of a box in perspective are once it has a size. */
  style(runs: readonly Styled[]): void {
    const before = this.styled;
    if (!before.length && !runs.length) return;
    this.styled = runs.map(({ frames, timing, isPaused }, i) => {
      const key = JSON.stringify(timing);
      const known = before[i]?.key === key ? before[i] : undefined;
      const tracks = known?.frames === frames ? null : tracksOf(listed(frames), this.own, false);
      const play = known?.play ?? new PlayedAnimation(this, timing, tracks ?? []);
      if (known && tracks) play.retrack(tracks);
      if (isPaused !== (known?.isPaused ?? false)) {
        if (isPaused) play.pause();
        else play.play();
      }
      return { key, frames, isPaused, play };
    });
    for (const { play } of before) if (!this.styled.some((one) => one.play === play)) play.cancel();
    const own = this.styled.map(({ play }) => play).filter((play) => this.plays.includes(play));
    this.plays.splice(0, this.plays.length, ...own, ...this.plays.filter((play) => !own.includes(play)));
    this.show();
  }

  add(play: PlayedAnimation): void {
    if (!this.plays.includes(play)) this.plays.push(play);
    this.show();
  }

  drop(play: PlayedAnimation): void {
    const at = this.plays.indexOf(play);
    if (at >= 0) this.plays.splice(at, 1);
    this.show();
  }

  /** Lets go of those that are over once later ones that are over move all they moved, as a browser does. */
  settle(): void {
    const covered = new Set<string>();
    for (const play of [...this.plays].reverse()) {
      if (!play.isHolding) continue;
      if (play.moves.length && play.moves.every((name) => covered.has(name))) this.plays.splice(this.plays.indexOf(play), 1);
      for (const name of play.moves) covered.add(name);
    }
    this.show();
  }

  show(): void {
    const plays = this.plays.map((one) => one.shown);
    for (const { tracks } of plays) for (const { step, name } of tracks) this.touched.add(step ? 'transform' : name);
    this.draw(plays, [...this.touched], Math.max(0, ...this.plays.map((one) => one.left)));
  }
}

const stages = new WeakMap<object, Stage>();
const DAY = 86_400_000;

/** React Native's own components that Reanimated has made already, and those that are made here. */
const made = new Map<unknown, ComponentType<any>>();
const isMoving = (type: unknown): boolean => Object.values(Animated as unknown as object).includes(type) || [...made.values()].includes(type as ComponentType<any>);

function movingOf(type: unknown): ComponentType<any> {
  if (isMoving(type)) return type as ComponentType<any>;
  const known = made.get(type);
  if (known) return known;
  const host = createAnimatedComponent(type as ComponentType<any>) as ComponentType<any>;
  made.set(type, host);
  return host;
}

type State = { readonly pressed: boolean };
interface Given {
  ref?: Ref<object>;
  style?: unknown;
  onPressIn?: (event: unknown) => void;
  onPressOut?: (event: unknown) => void;
}

/** `@keyframes` in the style of an element, as Reanimated takes them or by a name (look-frames.ts). */
type Frames = { readonly [place: string]: { readonly [property: string]: unknown } };
type Asked = { cssRules?: Frames; calm?: 'paused' | 'none' | null; wait?: (tell: () => void) => (() => void) | undefined };
interface Styled {
  frames: Frames;
  timing: Timing;
  isPaused: boolean;
}

const placeOf = (place: string): number => (place === 'from' ? 0 : place === 'to' ? 1 : parseFloat(place) / 100);
const listed = (frames: Frames): Keyframes => Object.entries(frames).map(([place, { animationTimingFunction: ease, ...says }]) => ({ ...(says as { [name: string]: Entry }), offset: placeOf(place), easing: String(ease ?? 'linear') })).sort((a, b) => a.offset - b.offset);

const inList = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);
const inTime = (value: unknown): number => (typeof value === 'number' ? value : /[\d.]ms$/.test(String(value)) ? parseFloat(String(value)) : (parseFloat(String(value)) || 0) * 1000);

/** What a style says of its animations, and what says when they run. */
function animationsIn(flat: Style, isCalm: boolean): Styled[] {
  return inList(flat['animationName']).flatMap((name, i): Styled[] => {
    if (!name || typeof name !== 'object') return [];
    const asked = ((name as { of?: Asked }).of ?? name) as Asked;
    const frames = (name as Asked).cssRules ?? (name as Frames);
    const calm = isCalm ? asked.calm : null;
    if (calm === 'none' || !Object.keys(frames).length) return [];
    const said = (property: string): unknown => {
      const list = inList(flat[property]);
      return list.length ? list[i % list.length] : undefined;
    };
    const times = said('animationIterationCount');
    // each step has the curve of the animation unless it has one of its own
    const curve = String(said('animationTimingFunction') ?? 'ease');
    const own = Object.fromEntries(Object.entries(frames).map(([place, step]) => [place, { animationTimingFunction: curve, ...step }]));
    if (!withCurve.has(frames)) withCurve.set(frames, new Map());
    const known = withCurve.get(frames)?.get(curve) ?? own;
    withCurve.get(frames)?.set(curve, known);
    return [{
      frames: known,
      timing: { duration: inTime(said('animationDuration')), delay: inTime(said('animationDelay')), endDelay: 0, iterations: times === 'infinite' ? Infinity : Number(times ?? 1), iterationStart: 0, direction: String(said('animationDirection') ?? 'normal'), fill: String(said('animationFillMode') ?? 'none'), ease: { curve: 'linear' }, isAdded: false },
      isPaused: calm === 'paused' || said('animationPlayState') === 'paused',
    }];
  });
}

/** The same steps with the same curve are the same object, so that they are not worked out again at each drawing. */
const withCurve = new WeakMap<Frames, Map<string, Frames>>();

/** A host that plays by itself, for an element that is turned with others (look-deep.tsx): it plays what is seen of it there. */
const inScene = new Map<unknown, ComponentType<any>>();
function playedOf(is: ComponentType<any>): ComponentType<any> {
  const known = inScene.get(is);
  if (known) return known;
  const Host = is;
  const Played = (props: object): ReactNode => (
    <Playing runs>
      <Host {...props} />
    </Playing>
  );
  inScene.set(is, Played);
  return Played;
}

/** `runs`: it also plays what the style of the element animates, so that code finds it there (`getAnimations()`). */
export function Playing({ children: element, runs = false }: { children: ReactElement<Given>; runs?: boolean }): ReactNode {
  if (runs && (element.type as { isScene?: boolean }).isScene) return cloneElement(element as ReactElement<{ is?: unknown }>, { is: playedOf(((element.props as { is?: ComponentType<any> }).is ?? View) as ComponentType<any>) });
  return <Stand runs={runs}>{element}</Stand>;
}

function Stand({ children: element, runs }: { children: ReactElement<Given>; runs: boolean }): ReactNode {
  const { ref, style, onPressIn, onPressOut } = element.props;
  const [isPressed, setPressed] = useState(false);
  const given = typeof style === 'function' ? (style as (state: State) => unknown)({ pressed: isPressed }) : style;
  const flat = (StyleSheet.flatten(given as object) ?? {}) as Style;
  const isCalm = useReducedMotion();
  const [, again] = useReducer((n: number) => n + 1, 0);
  const plays = useSharedValue<Play[]>([]);
  const touched = useSharedValue<string[]>([]);
  const clock = useSharedValue(0);
  const [stage] = useState(
    () =>
      new Stage((list, names, left) => {
        touched.value = names;
        plays.value = list;
        clock.value = 0;
        const time = Math.min(left, DAY);
        if (time > 0) clock.value = withTiming(time, { duration: time, easing: Curve.linear });
      }),
  );
  const own = useSame(Object.fromEntries(Object.entries(flat).filter(([, value]) => typeof value === 'number' || typeof value === 'string' || Array.isArray(value))));
  // what something around the element draws of it is told there, and no style has it
  const soft = useSharedValue(false);
  const view = useRef<object | null>(null);
  const tell = useCallback((filter: string | null) => void (view.current && tellFilter(view.current as HostInstance, filter)), []);
  const moving = useAnimatedStyle(() => {
    const style = styleAt(plays.value, clock.value, own, touched.value);
    if (soft.value) delete style['filter'];
    return style;
  }, [own]);
  useAnimatedReaction(
    () => (soft.value && touched.value.includes('filter') ? String(styleAt(plays.value, clock.value, own, touched.value)['filter'] ?? 'none') : null),
    (filter, before) => {
      if (filter !== before && (filter !== null || before !== null)) scheduleOnRN(tell, filter);
    },
    [own],
  );
  useLayoutEffect(() => {
    stage.own = own;
    if (!runs) return undefined;
    stage.style(animationsIn(flat, isCalm));
    const [late] = inList(flat['animationName']).flatMap((name) => ((name as { of?: Asked } | null)?.of ?? (name as Asked | null))?.wait?.(again) ?? []);
    return late;
  });
  const detach = useRef<(() => void) | null>(null);
  // an animated component of Reanimated says with null that the view is gone, and does not call what a ref returned
  const hold = useCallback(
    (node: object | null) => {
      detach.current?.();
      detach.current = null;
      view.current = node;
      soft.value = !!node && isSoft(node);
      if (!node) return;
      stages.set(node, stage);
      const undo = attach(ref, node);
      detach.current = () => {
        stages.delete(node);
        undo();
      };
    },
    [ref, stage, soft],
  );
  const Host = movingOf(element.type);
  const presses =
    typeof style === 'function'
      ? {
          onPressIn: (event: unknown) => (setPressed(true), onPressIn?.(event)),
          onPressOut: (event: unknown) => (setPressed(false), onPressOut?.(event)),
        }
      : {};
  return <Host {...element.props} {...presses} ref={hold} style={[given, runs && AT_REST, moving]} />;
}

/** What the style animates is played here, and not by Reanimated. */
const AT_REST = { animationName: 'none' } as const;

/** What a library's part gives the element inside it goes past this, to the element (lib-part.tsx). */
Playing.isAround = true;

function useSame<T>(value: T): T {
  const kept = useRef(value);
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value;
  return kept.current;
}

/** Draws what plays on an element frame by frame, by telling its view. It ends with the last animation, or when the view is gone. */
function byFrames(element: HostInstance, own: () => Style): ConstructorParameters<typeof Stage>[0] {
  let frame = 0;
  return (plays, touched, left) => {
    cancelAnimationFrame(frame);
    const since = Date.now();
    const draw = (): void => {
      const clock = Date.now() - since;
      const style = styleAt(plays, clock, own(), touched);
      if (typeof style['filter'] === 'string' && tellFilter(element, style['filter'])) delete style['filter'];
      element.setNativeProps({ style });
      if (clock < left && element.isConnected) frame = requestAnimationFrame(draw);
    };
    draw();
  };
}

/** An element that is only known when the app runs, such as a row found among others, stands in no Playing. */
function stageOf(element: object): Stage {
  const known = stages.get(element);
  if (known) return known;
  const { node } = element as { node?: object };
  // a part of UI SDK keeps the view inside it
  const host = ('setNativeProps' in element ? element : (node ?? element)) as HostInstance;
  const stage: Stage = new Stage(byFrames(host, () => stage.own));
  // a dialog has its view only while it is open
  stage.renew = () => void (stage.own = lookOf((element as { node?: HostInstance | null }).node ?? host));
  stages.set(element, stage);
  return stage;
}

/** `element.animate(keyframes, options)` */
export function animate(element: object, keyframes: Keyframes, options: number | PlayOptions = {}): ElementAnimation {
  const stage = stageOf(element);
  stage.renew?.();
  const { duration = 0, delay = 0, endDelay = 0, iterations = 1, iterationStart = 0, direction = 'normal', easing, fill = 'none', composite, id } = typeof options === 'number' ? { duration: options } : options;
  const isAdded = composite === 'add' || composite === 'accumulate';
  const timing: Timing = { duration: Number(duration) || 0, delay, endDelay, iterations, iterationStart, direction, fill, ease: easeOf(easing), isAdded };
  return new PlayedAnimation(stage, timing, tracksOf(keyframes, stage.own, isAdded), id);
}

/** `element.getAnimations()`: those that play, wait, or hold the element where they ended. */
export const animationsOf = (element: object | null | undefined): ElementAnimation[] => (element ? [...(stages.get(element)?.plays ?? [])] : []);
