import { processColor } from 'react-native';
import { makeMutable, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { isColor, type MotionScalar } from './motion-mix';
import type { RunOptions } from './motion-run';
import { aroundOf, phoneTarget } from './motion-target';
import { inheriting, isTransform, wayTo } from './motion-transition';
import type { AnimationControls, MotionProps, Point, StaggerFunction, Target, TargetAndTransition, TargetResolver, Transition, VariantLabels } from './motion-types';
import { begin, isMotionValue, noteAnimation, type MotionValue } from './motion-value';

/** Why an element looks the way it does. When two say something of one value, the later in this list wins. */
export type Reason = 'animate' | 'whileInView' | 'whileFocus' | 'whileTap' | 'whileDrag' | 'exit';
const REASONS: readonly Reason[] = ['animate', 'whileInView', 'whileFocus', 'whileTap', 'whileDrag', 'exit'];

export type Definition = VariantLabels | TargetAndTransition | TargetResolver;
type Values = { [key: string]: unknown };
type Resolved = Values & { transition?: Transition; transitionEnd?: Target };

interface ReasonState {
  isOn: boolean;
  /** the prop when it was last looked at, and the values it stood for */
  before: unknown;
  values: Values;
  /** values a stronger reason holds */
  held: Values;
  /** values that have to move, although a stronger reason held them */
  due: Record<string, boolean>;
}

/** One touch, from the finger coming down to its leaving. It lives on the UI thread. */
export interface Session {
  /** where the finger has been: the first is where it came down */
  track: { x: number; y: number; at: number }[];
  /** where the element was when it began to move */
  origin: Point;
  hasBegun: boolean;
  /** the way a locked drag goes, once it is known */
  way: 'x' | 'y' | null;
}

/** One animated value of an element. */
interface Cell {
  shared: SharedValue<any>;
  /** the author's motion value, when `style` holds one */
  value: MotionValue | null;
  /** the value it is at, or on its way to; undefined while only the element's own style says it */
  goal: MotionScalar | undefined;
  /** the animation it is on: 0 when it is there, -1 when it was stopped on its way */
  trip: number;
  /** its style says what it is, and nothing else does */
  isPlain: boolean;
}

export interface NodeSettings {
  props: MotionProps;
  /** what the element's own style says: values, motion values and Motion's short names */
  style: Values;
  /** the transition of the MotionConfig around it */
  transition: Transition | undefined;
  /** people asked for less motion, and MotionConfig says to listen */
  still: boolean;
  presence: { initial: boolean; custom: unknown };
}

/** What an element tells about its own size: `then` is called once the size of its content is known, with null when it never is. */
export type NaturalSize = (key: 'width' | 'height', then: (size: number | null) => void) => void;

const isLabel = (value: unknown): value is VariantLabels => typeof value === 'string' || Array.isArray(value);
export const isControls = (value: unknown): value is AnimationControls & { subscribe: (node: MotionNode) => () => void } => typeof value === 'object' && value !== null && 'start' in value && typeof value.start === 'function';
const listOf = <T,>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);
const sameList = (a: unknown, b: unknown): boolean => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i]);
const last = (value: unknown): unknown => (Array.isArray(value) ? value[value.length - 1] : value);

const AT_HOME = { layoutX: 0, layoutY: 0, layoutScaleX: 1, layoutScaleY: 1, layoutOpacity: 1 };

/** What a value is when no style says it. */
function resting(key: string): MotionScalar {
  if (/^(?:opacity|fillOpacity|strokeOpacity|pathLength|pathSpacing)$/.test(key) || key.startsWith('scale')) return 1;
  if (/^origin[XY]$/.test(key)) return 0.5;
  if (key === 'width' || key === 'height') return 'auto';
  if (/^(?:boxShadow|filter)$/.test(key)) return 'none';
  if (key === 'color' || key === 'fill') return 'rgba(0, 0, 0, 1)';
  if (key === 'fontSize') return 14;
  return /color$|^stroke$/i.test(key) ? 'rgba(0, 0, 0, 0)' : 0;
}

/** A colour of a style as Motion can mix it: `white` as numbers. */
function readable(value: unknown): MotionScalar | undefined {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return undefined;
  if (isColor(value) || !/^[a-z]+$/i.test(value)) return value;
  const colour = processColor(value);
  if (typeof colour !== 'number') return value;
  const whole = colour >>> 0;
  return `rgba(${(whole >> 16) & 255}, ${(whole >> 8) & 255}, ${whole & 255}, ${(whole >>> 24) / 255})`;
}

interface Trip {
  id: number;
  shared: SharedValue<any>;
  keyframes: (MotionScalar | null)[];
  options: RunOptions;
  /** the size of the content in points, for a side that is `auto` on the way */
  natural: number | null;
  endsAuto: boolean;
}

let trips = 0;
/** The number of the last animation that was sent off: those that follow have higher ones. */
export const lastTrip = (): number => trips;
const arrivals = new Map<number, () => void>();

function arrived(id: number, finished: boolean): void {
  const arrival = arrivals.get(id);
  arrivals.delete(id);
  // one that another took over never arrives, as in Motion
  if (finished) arrival?.();
}

/** Begins animations together, in one frame. */
function depart(list: readonly Trip[], arrive: (id: number, finished: boolean) => void): void {
  'worklet';
  for (const { id, shared, keyframes, options, natural, endsAuto } of list) {
    const now = shared.value;
    const isAuto = keyframes[0] === null && natural !== null && (now === 'auto' || now === undefined);
    begin(shared, isAuto ? [natural, ...keyframes.slice(1)] : keyframes, options, (finished) => {
      'worklet';
      if (finished && endsAuto) shared.value = 'auto';
      scheduleOnRN(arrive, id, finished);
    });
  }
}

function put(shared: SharedValue<any>, value: MotionScalar): void {
  'worklet';
  shared.value = value;
}

function halt(list: readonly SharedValue<any>[]): void {
  'worklet';
  // a shared value that is set, also to what it is, ends the animation on it
  // eslint-disable-next-line no-self-assign
  for (const shared of list) shared.value = shared.value;
}

/**
 * Sends animations of motion values off; `then` is called when all have arrived. `halt` ends them where they are, and
 * `forget` leaves the values to what moves them now.
 */
export function send(list: readonly { shared: SharedValue<any>; keyframes: (MotionScalar | null)[]; options: RunOptions }[], then: () => void): { halt: () => void; forget: () => void } {
  let left = list.length;
  const made = list.map((one): Trip => ({ ...one, id: ++trips, natural: null, endsAuto: false }));
  if (!left) then();
  for (const { id } of made) arrivals.set(id, () => void (--left || then()));
  scheduleOnUI(depart, made, arrived);
  const forget = (): void => {
    for (const { id } of made) arrivals.delete(id);
  };
  return {
    forget,
    halt: () => {
      forget();
      scheduleOnUI(halt, made.map(({ shared }) => shared));
    },
  };
}

/**
 * One element of Motion: its values, what they are to be and why, and the elements whose variants it leads. The rules for
 * what moves when are Motion's; the movement itself runs on the UI thread.
 */
export class MotionNode {
  readonly cells = new Map<string, Cell>();
  /** elements inside it that take its variants over */
  readonly followers = new Set<MotionNode>();
  /** followers that came after it, until they have moved in */
  private readonly entering = new Set<MotionNode>();
  private states = freshStates();
  /** names such as `padding` whose sides are values of their own here */
  private readonly split = new Set<string>();
  private isFirst = true;
  private isMounted = false;
  /** it came into an element that was there already, so nobody else moves it in */
  private entersAlone = false;
  /** the element to look at, for the order of followers on the screen */
  view: { compareDocumentPosition?: (other: unknown) => number } | null = null;
  natural: NaturalSize = (_, then) => then(null);
  /** told when it has a value it did not have before, so that the element shows it */
  onNewValue: () => void = () => {};

  constructor(
    readonly parent: MotionNode | null,
    private settings: NodeSettings,
  ) {
    const { props, style } = settings;
    for (const [key, value] of Object.entries(style)) if (isMotionValue(value) || isShort(key)) this.styled(key, value);
    // every value it may move has its place from the start, so that moving one later changes no hook
    const known = [props.initial, props.animate, props.exit, props.whileTap, props.whileFocus, props.whileInView, props.whileDrag, ...Object.values(props.variants ?? {})];
    const targets = known.filter((definition) => typeof definition === 'object' && definition !== null && !Array.isArray(definition) && !isControls(definition)) as Values[];
    // one that sets sides apart does so for all of them
    for (const target of targets) phoneTarget(target, this.split);
    for (const [key, value] of Object.entries(this.first())) this.cell(key, value as MotionScalar);
    for (const target of targets) if (target !== props.initial) for (const key of valuesOf(phoneTarget(target, this.split))) this.cell(key);
    if (props.drag) this.axes();
    if (props.layoutId !== undefined) this.flight();
  }

  private get props(): MotionProps {
    return this.settings.props;
  }

  get isControlling(): boolean {
    const { initial, animate, exit, whileTap, whileFocus, whileInView, whileDrag } = this.props;
    return isControls(animate) || [initial, animate, exit, whileTap, whileFocus, whileInView, whileDrag].some(isLabel);
  }

  private get takesVariants(): boolean {
    return this.isControlling || !!this.props.variants;
  }

  /** The element whose labels it follows: the nearest one around it that sets some. */
  private get leader(): MotionNode | null {
    let node: MotionNode | null = this;
    do node = node.props.inherit === false ? null : node.parent;
    while (node && !node.isControlling);
    return node;
  }

  /** The label of a prop: its own, or the one of the element it follows. */
  private labelOf(name: Reason | 'initial'): unknown {
    const own = this.props[name as keyof MotionProps];
    if (own !== undefined) return own;
    const given = this.leader?.props[name as keyof MotionProps];
    return isLabel(given) || given === false ? given : undefined;
  }

  /** What it looks like before anything has moved. */
  private first(): Values {
    const { props, settings } = this;
    const follows = this.takesVariants && !this.isControlling && props.inherit !== false;
    const initial = follows ? this.labelOf('initial') : props.initial;
    const isStill = !settings.presence.initial || initial === false;
    const start = isStill ? (follows ? this.labelOf('animate') : props.animate) : initial;
    const values: Values = {};
    if (!start || typeof start === 'boolean' || isControls(start)) return values;
    for (const definition of listOf(start as Definition)) {
      const { transition: _, transitionEnd, ...target } = this.resolve(definition as Definition) ?? {};
      for (const [key, value] of Object.entries(target)) {
        const at = Array.isArray(value) ? value[isStill ? value.length - 1 : 0] : value;
        if (at !== null && at !== undefined) values[key] = at;
      }
      Object.assign(values, transitionEnd);
    }
    return values;
  }

  private resolve(definition: Definition | undefined, custom: unknown = this.props.custom): Resolved | undefined {
    let found: unknown = definition;
    const settle = (): void => {
      if (typeof found === 'function') found = (found as TargetResolver)(custom, ...this.now(found as TargetResolver));
    };
    settle();
    if (typeof found === 'string') found = this.props.variants?.[found];
    settle();
    return typeof found === 'object' && found !== null ? (phoneTarget(found as Values, this.split) as Resolved) : undefined;
  }

  /** The values and speeds a variant can ask for: read only when it does, for that waits for the UI thread. */
  private now(resolver: TargetResolver): [Record<string, MotionScalar>, Record<string, number>] {
    const values: Record<string, MotionScalar> = {};
    if (resolver.length > 1) for (const [key, cell] of this.cells) values[key] = cell.value ? (cell.value.get() as MotionScalar) : (cell.shared.value as MotionScalar);
    return [values, {}];
  }

  /** The style value the author gave, or what a phone shows without one. */
  private base(key: string): MotionScalar {
    const own = this.settings.style[key];
    if (isMotionValue(own)) return resting(key);
    // a side that nothing says by itself is what the whole says, or was moved to
    const whole = own === undefined ? aroundOf(key).map((name) => this.cells.get(name)?.goal ?? this.settings.style[name]).find((value) => value !== undefined) : own;
    return readable(whole) ?? resting(key);
  }

  private cell(key: string, value?: MotionScalar): Cell {
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { shared: makeMutable<MotionScalar | undefined>(value), value: null, goal: value, trip: 0, isPlain: value === undefined };
      this.cells.set(key, cell);
      // what is hidden is drawn without an opacity, so it needs one to come back to
      if (key === 'visibility' && !this.cells.has('opacity')) this.cell('opacity', this.base('opacity')).isPlain = true;
      if (this.isMounted) this.onNewValue();
    } else if (value !== undefined) {
      cell.isPlain = false;
      this.jump(cell, value);
    }
    return cell;
  }

  private styled(key: string, value: unknown): void {
    if (isMotionValue(value)) this.cells.set(key, { shared: value.shared, value, goal: undefined, trip: 0, isPlain: false });
    else this.cell(key, readable(value) ?? resting(key)).isPlain = true;
  }

  private jump(cell: Cell, value: MotionScalar): void {
    arrivals.delete(cell.trip);
    cell.trip = 0;
    cell.goal = value;
    if (cell.value) cell.value.jump(value);
    else if (this.isMounted) scheduleOnUI(put, cell.shared, value);
    else cell.shared.value = value;
  }

  /** The values it begins with, for what shows them before the UI thread does. */
  start(): Record<string, MotionScalar | undefined> {
    return Object.fromEntries([...this.cells].map(([key, { value, goal }]) => [key, value ? (value.get() as MotionScalar) : goal]));
  }

  isTurned(): boolean {
    return [...this.cells.keys()].some(isTransform);
  }

  /** The props and the style of a new render. */
  update(settings: NodeSettings): void {
    const { style: before } = this.settings;
    this.settings = settings;
    for (const [key, value] of Object.entries(settings.style)) {
      if (value === before[key]) continue;
      const cell = this.cells.get(key);
      if (isMotionValue(value)) {
        this.cells.set(key, { shared: value.shared, value, goal: undefined, trip: 0, isPlain: false });
        this.onNewValue();
      } else if (!cell && isShort(key)) this.styled(key, value);
      else if (cell?.value) {
        this.cells.delete(key);
        this.styled(key, value);
        this.onNewValue();
      } else if (cell?.isPlain && cell.goal !== undefined) this.jump(cell, this.base(key));
    }
    for (const key of Object.keys(before)) {
      const cell = key in settings.style ? undefined : this.cells.get(key);
      if (cell?.value) this.cells.set(key, { shared: makeMutable<MotionScalar | undefined>(resting(key)), value: null, goal: resting(key), trip: 0, isPlain: true });
      else if (cell?.isPlain && cell.goal !== undefined) this.jump(cell, resting(key));
      if (cell?.value) this.onNewValue();
    }
  }

  mount(): () => void {
    const { parent } = this;
    this.entersAlone = !!parent?.isMounted;
    this.isMounted = true;
    const leads = this.takesVariants && !this.isControlling && this.props.inherit !== false ? nearest(parent) : null;
    leads?.followers.add(this);
    if (this.entersAlone) leads?.entering.add(this);
    const { animate } = this.props;
    const leave = isControls(animate) ? animate.subscribe(this) : null;
    return () => {
      leave?.();
      leads?.followers.delete(this);
      leads?.entering.delete(this);
      this.isMounted = false;
      this.stop();
      // React runs effects twice in development: then it starts again from the beginning
      this.states = freshStates();
      this.isFirst = true;
    };
  }

  /** Ends its animations where they are: all of them, or those that are still on one of the trips given. */
  stop(isOne: (trip: number) => boolean = () => true): void {
    const own: SharedValue<any>[] = [];
    for (const cell of this.cells.values()) {
      if (cell.trip <= 0 || !isOne(cell.trip)) continue;
      arrivals.delete(cell.trip);
      cell.trip = -1;
      own.push(cell.shared);
      if (cell.value) noteAnimation(cell.value, null);
    }
    if (own.length) scheduleOnUI(halt, own);
  }

  private touched: SharedValue<Session | null> | null = null;
  /** The touch that drags it, null while none does. */
  touch(): SharedValue<Session | null> {
    return (this.touched ??= makeMutable<Session | null>(null));
  }

  /** The two values a finger moves it by. */
  axes(): { x: SharedValue<any>; y: SharedValue<any> } {
    return { x: this.cell('x').shared, y: this.cell('y').shared };
  }

  /** The values that show it at the place of another element with its `layoutId`. */
  flight(): { [name: string]: SharedValue<any> } {
    // it fades from what its own style says
    if (!this.cells.has('opacity')) this.cell('opacity', this.base('opacity')).isPlain = true;
    return Object.fromEntries(Object.entries(AT_HOME).map(([key, value]) => [key, (this.cells.get(key) ?? this.cell(key, value)).shared]));
  }

  /** a finger is on it that may drag it, and what waits for it to go */
  private isHeld = false;
  private waiting: (() => void) | null = null;

  /** A finger came down on it. One that can drag it stops `x` and `y`, which from now on are where it leaves them. */
  hold(drags: boolean): void {
    this.isHeld = true;
    if (!drags) return;
    for (const key of ['x', 'y']) {
      const cell = this.cell(key);
      arrivals.delete(cell.trip);
      cell.trip = -1;
      cell.goal ??= 0;
      cell.isPlain = false;
      if (cell.value) noteAnimation(cell.value, null);
    }
  }

  letGo(): void {
    this.isHeld = false;
    this.waiting?.();
    this.waiting = null;
  }

  /** Runs once no finger holds it: a drag takes the touch away from the view, while the finger is still there. */
  whenFree(run: () => void): void {
    if (this.isHeld) this.waiting = run;
    else run();
  }

  /** Puts it, and what follows it, where a definition says, with no animation: `controls.set(…)`. */
  set(definition: Definition): void {
    if (isLabel(definition)) {
      for (const label of [...listOf(definition)].reverse()) {
        if (this.props.variants?.[label]) this.place(this.resolve(label));
        for (const follower of this.followers) follower.set(label);
      }
    } else this.place(this.resolve(definition));
  }

  private place(target: Resolved | undefined): void {
    const { transition: _, transitionEnd, ...values } = target ?? {};
    for (const [key, value] of Object.entries({ ...values, ...transitionEnd })) this.cell(key, (last(value) as MotionScalar | undefined) ?? 0).isPlain = false;
  }

  isOn(reason: Reason): boolean {
    return this.states[reason].isOn;
  }

  /** Something began or ended: a finger is on it, it is in view, it leaves. */
  turn(reason: Reason, isOn: boolean): Promise<unknown> {
    if (this.states[reason].isOn === isOn) return Promise.resolve();
    for (const follower of this.followers) void follower.turn(reason, isOn);
    this.states[reason].isOn = isOn;
    const moved = this.react(reason);
    for (const state of Object.values(this.states)) state.held = {};
    return moved;
  }

  /**
   * Looks at what each reason says now and animates what changed. A value that nobody says anything of any more goes back
   * to where it began.
   */
  react(changed?: Reason): Promise<unknown> {
    const { props } = this;
    const { isFirst } = this;
    const steps: { definition: Definition; reason?: Reason; delay?: number }[] = [];
    const removed = new Set<string>();
    let held: Values = {};
    let gone = Infinity;
    [...REASONS].reverse().forEach((reason, i) => {
      const state = this.states[reason];
      const own = props[reason as keyof MotionProps] as unknown;
      const prop = own !== undefined ? own : this.labelOf(reason);
      const isLabelled = isLabel(prop);
      const turned = reason === changed ? state.isOn : null;
      const isTakenOver = isLabelled && own === undefined && !(isFirst && this.entersAlone);
      state.held = { ...held };
      if ((!state.isOn && turned === null) || (!prop && !state.before) || isControls(prop) || typeof prop === 'boolean') return;
      if (turned === false) gone = i;
      if (reason === 'exit' && state.isOn && turned !== true) {
        held = { ...held, ...state.values };
        return;
      }
      const isOther = typeof prop === 'string' ? prop !== state.before : Array.isArray(prop) && !sameList(prop, state.before);
      let moves = isOther || (isLabelled && ((turned && !isTakenOver) || i > gone));
      let hadGone = false;
      const list = listOf(prop as Definition) as Definition[];
      const values: Values = {};
      if (turned !== false) {
        for (const definition of list) {
          const { transition: _, transitionEnd, ...target } = this.resolve(definition, this.customOf(reason)) ?? {};
          Object.assign(values, target, transitionEnd);
        }
      }
      for (const key of new Set([...Object.keys(state.values), ...Object.keys(values)])) {
        if (key in held) continue;
        const [next, before] = [values[key], state.values[key]];
        const isNew = Array.isArray(next) && Array.isArray(before) ? !sameList(next, before) || isOther : next !== before;
        if (isNew && (next === undefined || next === null)) removed.add(key);
        else if (isNew || (next !== undefined && removed.has(key))) {
          moves = true;
          if (removed.delete(key)) hadGone = true;
          state.due[key] = true;
          const cell = this.cells.get(key);
          if (cell) cell.isPlain = false;
        } else state.held[key] = true;
      }
      state.before = prop;
      state.values = values;
      if (state.isOn) held = { ...held, ...values };
      if (!moves || (isTakenOver && isOther && !hadGone)) return;
      for (const definition of list) {
        const leader = this.parent ? nearest(this.parent) : null;
        const joins = typeof definition === 'string' && isFirst && this.entersAlone && leader?.entering.has(this) ? leader : null;
        const wait = joins?.resolve(definition)?.transition?.delayChildren;
        steps.push({ definition, reason, ...(joins ? { delay: turnOf(joins.entering, this, wait, undefined, undefined) } : {}) });
      }
    });

    if (removed.size) {
      const { initial } = props;
      const first = typeof initial === 'boolean' || initial === undefined ? undefined : this.resolve(listOf(initial as Definition)[0] as Definition);
      const back: Resolved = {};
      for (const key of removed) {
        const cell = this.cells.get(key);
        if (cell) cell.isPlain = true;
        const from = first && !Array.isArray(initial) ? first[key] : undefined;
        back[key] = from ?? this.base(key);
      }
      if (first?.transition) back.transition = first.transition;
      steps.push({ definition: back as TargetAndTransition });
    }
    const isBlocked = isFirst && (!this.settings.presence.initial || (!this.entersAlone && (props.initial === false || (props.initial !== undefined && props.initial === props.animate))));
    this.isFirst = false;
    if (this.entersAlone) void Promise.resolve().then(() => nearest(this.parent)?.entering.delete(this));
    if (isBlocked) return Promise.resolve();
    return Promise.all(steps.map(({ definition, ...how }) => this.animate(definition, how)));
  }

  private customOf(reason: Reason | undefined): unknown {
    return (reason === 'exit' ? this.settings.presence.custom : undefined) ?? this.props.custom;
  }

  /** Animates to a definition, and tells the element's callbacks. */
  animate(definition: Definition, how: { reason?: Reason; delay?: number; transition?: Transition | undefined } = {}): Promise<unknown> {
    this.props.onAnimationStart?.(definition);
    const moving = isLabel(definition) ? Promise.all(listOf(definition).map((label) => this.toLabel(label, how))) : this.toTarget(this.resolve(definition, this.customOf(how.reason)) ?? {}, how);
    return moving.then(() => {
      if (this.isMounted) this.props.onAnimationComplete?.(definition);
    });
  }

  private toLabel(label: string, how: { reason?: Reason; delay?: number; transition?: Transition | undefined }): Promise<unknown> {
    const target = this.resolve(label, this.customOf(how.reason));
    const transition = how.transition ?? target?.transition ?? this.transition ?? {};
    const own = (): Promise<unknown> => (target ? this.toTarget(target, how) : Promise.resolve());
    const others = (delay = 0): Promise<unknown> => {
      const { delayChildren, staggerChildren, staggerDirection } = transition;
      return Promise.all(
        [...this.followers].map((follower) => {
          follower.props.onAnimationStart?.(label);
          const wait = delay + (typeof delayChildren === 'function' ? 0 : (delayChildren ?? 0)) + turnOf(this.followers, follower, typeof delayChildren === 'function' ? delayChildren : undefined, staggerChildren, staggerDirection);
          return follower.toLabel(label, { ...how, delay: wait }).then(() => {
            if (follower.isMounted) follower.props.onAnimationComplete?.(label);
          });
        }),
      );
    };
    if (transition.when === 'beforeChildren') return own().then(() => others());
    if (transition.when === 'afterChildren') return others().then(own);
    return Promise.all([own(), others(how.delay)]);
  }

  private get transition(): Transition | undefined {
    return inheriting(this.props.transition, this.settings.transition) ?? this.settings.transition;
  }

  private toTarget(target: Resolved, { reason, delay = 0, transition: instead }: { reason?: Reason; delay?: number; transition?: Transition | undefined }): Promise<unknown> {
    const { transition: own, transitionEnd, ...values } = target;
    const transition = instead ?? (own ? inheriting(own, this.transition) : this.transition);
    const state = reason ? this.states[reason] : null;
    const list: Trip[] = [];
    const moving: Promise<void>[] = [];
    for (const [key, given] of Object.entries(values)) {
      if (given === undefined) continue;
      if (state) {
        const isHeld = key in state.held && !state.due[key];
        state.due[key] = false;
        if (isHeld) continue;
      }
      const cell = this.cell(key);
      const goal = last(given) as MotionScalar | null;
      const { keyframes, options } = wayTo(key, given as MotionScalar | (MotionScalar | null)[], transition, delay, this.settings.still);
      // a value the author holds can have been set since: only one of its own is known to be there
      if (!Array.isArray(given) && !cell.value && !cell.trip && cell.goal === goal && !options.velocity) continue;
      if (cell.goal === undefined && !cell.value && keyframes[0] === null) keyframes[0] = this.base(key);
      const isAuto = (key === 'width' || key === 'height') && (cell.goal === 'auto' || keyframes.includes('auto'));
      moving.push(
        new Promise((done) => {
          const id = ++trips;
          arrivals.delete(cell.trip);
          cell.trip = id;
          cell.goal = goal ?? cell.goal;
          if (cell.value) noteAnimation(cell.value, { stop: () => arrivals.delete(id) });
          arrivals.set(id, () => {
            if (cell.trip === id) cell.trip = 0;
            if (cell.value) noteAnimation(cell.value, null);
            done();
          });
          const trip: Trip = { id, shared: cell.shared, keyframes, options, natural: null, endsAuto: goal === 'auto' };
          if (!isAuto) return void list.push(trip);
          this.natural(key, (size) => {
            // it may have been sent somewhere else while its content was measured
            if (cell.trip !== id) return;
            // with nothing to go by it is there at once
            if (size === null) return scheduleOnUI(depart, [{ ...trip, options: { instant: true } }], arrived);
            scheduleOnUI(depart, [{ ...trip, natural: size, keyframes: keyframes.map((k) => (k === 'auto' ? size : k)) }], arrived);
          });
        }),
      );
    }
    if (list.length) scheduleOnUI(depart, list, arrived);
    const all = Promise.all(moving);
    return transitionEnd ? all.then(() => this.place(transitionEnd as Resolved)) : all;
  }
}

const isShort = (key: string): boolean => isTransform(key) || key.startsWith('origin') || /^path(?:Length|Offset|Spacing)$/.test(key);
const valuesOf = (definition: object): string[] => [...Object.keys(definition), ...Object.keys((definition as Resolved).transitionEnd ?? {})].filter((key) => key !== 'transition' && key !== 'transitionEnd');

/** The nearest element that takes or gives variants, from this one outward. */
function nearest(node: MotionNode | null): MotionNode | null {
  let at = node;
  while (at && !at['takesVariants']) at = at.parent;
  return at;
}

function freshStates(): Record<Reason, ReasonState> {
  const states = {} as Record<Reason, ReasonState>;
  for (const reason of REASONS) states[reason] = { isOn: reason === 'animate', before: undefined, values: {}, held: {}, due: {} };
  return states;
}

/** How long one of several waits for its turn, by its place on the screen. */
function turnOf(all: ReadonlySet<MotionNode>, one: MotionNode, delay: number | StaggerFunction | undefined, stagger = 0, direction: 1 | -1 = 1): number {
  const FOLLOWING = 4;
  const order = [...all];
  if (order.every((node) => typeof node.view?.compareDocumentPosition === 'function')) order.sort((a, b) => (a === b ? 0 : (a.view?.compareDocumentPosition?.(b.view) ?? 0) & FOLLOWING ? -1 : 1));
  const index = order.indexOf(one);
  if (typeof delay === 'function') return delay(index, all.size);
  return direction === 1 ? index * stagger : (all.size - 1 - index) * stagger;
}
