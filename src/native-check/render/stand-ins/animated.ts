import type { Phone } from '../phone.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { styleParts } from '../styles.js';

/** Style properties the native driver can move (React Native's NativeAnimatedAllowlist). Any other throws there. */
const NATIVE = /^(?:opacity|transform|elevation|zIndex|filter|shadowOpacity|shadowRadius|(?:backgroundC|tintC|c)olor|border(?:\w*Radius|\w*Color))$/;

type Ended = (result: { finished: boolean }) => void;
interface Animation {
  start(ended?: Ended): void;
  stop(): void;
  reset(): void;
}
type Easing = (t: number) => number;
interface Range {
  inputRange: readonly number[];
  outputRange: readonly (number | string)[];
  easing?: Easing;
  extrapolate?: string;
  extrapolateLeft?: string;
  extrapolateRight?: string;
}

/** Something whose value moves: components read it, and hear when it changes. */
abstract class Moving {
  readonly heard = new Set<() => void>();
  /** whether the native driver moves it */
  native = false;
  abstract now(): number | string;
  changed(): void {
    for (const hear of [...this.heard]) hear();
  }
  __getValue(): number | string { return this.now(); }
  toJSON(): number | string { return this.now(); }
}

/** One value worked out of others. */
class Derived extends Moving {
  constructor(private readonly from: readonly Moving[], private readonly make: () => number | string) {
    super();
    for (const source of from) source.heard.add(() => {
      this.native ||= source.native;
      this.changed();
    });
  }
  now(): number | string {
    this.native ||= this.from.some((f) => f.native);
    return this.make();
  }
  interpolate = (range: Range): Moving => new Derived([this], () => along(Number(this.now()), range));
}

let normal: ((colour: string) => number | null) | null = null;
const NUMBERS = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g;
/** A colour by any of its names as `rgba(r, g, b, a)`, so that its numbers can be mixed; other text as it is. */
function numeric(text: string): string {
  const colour = /^[-+.\d]/.test(text) ? null : (normal?.(text) ?? null);
  return colour === null ? text : `rgba(${colour >>> 24}, ${(colour >>> 16) & 255}, ${(colour >>> 8) & 255}, ${(colour & 255) / 255})`;
}

/** Where a value stands in an output range, as React Native's interpolate works it out. */
function along(value: number, { inputRange, outputRange, easing = (t) => t, extrapolate = 'extend', extrapolateLeft = extrapolate, extrapolateRight = extrapolate }: Range): number | string {
  if (inputRange.length < 2 || inputRange.length !== outputRange.length) throw new RenderError('prop', `interpolate is given ${inputRange.length} input and ${outputRange.length} output values: it takes the same number of each, two at least.`);
  let i = inputRange.findIndex((edge, n) => n > 0 && value < edge);
  if (i < 0) i = inputRange.length - 1;
  const [low, high] = [inputRange[i - 1] as number, inputRange[i] as number];
  const mix = (from: number, to: number): number => {
    let at = value;
    const way = value < (inputRange[0] as number) ? extrapolateLeft : value > (inputRange.at(-1) as number) ? extrapolateRight : 'extend';
    if (way === 'identity') return value;
    if (way === 'clamp') at = Math.min(Math.max(at, low), high);
    return high === low ? (value <= low ? from : to) : from + (to - from) * easing((at - low) / (high - low));
  };
  const [a, b] = [outputRange[i - 1], outputRange[i]];
  if (typeof a === 'number' && typeof b === 'number') return mix(a, b);
  const from = numeric(String(a)).match(NUMBERS)?.map(Number) ?? [];
  const text = numeric(String(b));
  const to = text.match(NUMBERS)?.map(Number) ?? [];
  if (from.length !== to.length) throw new RenderError('prop', `interpolate cannot go from '${a}' to '${b}': the two do not have the same shape.`);
  let n = -1;
  // the three parts of a colour are whole numbers
  return text.replace(NUMBERS, () => String(((v) => (text.startsWith('rgba') && n < 3 ? Math.round(v) : v))(mix(from[++n] ?? 0, to[n] ?? 0))));
}

/**
 * `Animated` of React Native itself, small: values, timing, spring, decay and the ways to put them together, on the
 * phone's clock. A component moved by them is drawn again at every step. What the native driver refuses is refused.
 */
export function animated(phone: Phone, components: Exports): Exports {
  const { React, clock } = phone;
  const h = React.createElement;
  normal = phone.realm.installed('@react-native/normalize-colors') as unknown as typeof normal;
  if (typeof normal !== 'function') normal = (normal as unknown as { default: typeof normal } | null)?.default ?? null;
  const Easings = phone.realm.installed('react-native/Libraries/Animated/Easing') as { default?: Record<string, unknown> };
  const Easing = (Easings.default ?? Easings) as { inOut: (e: Easing) => Easing; ease: Easing };

  class Value extends Moving {
    private offset = 0;
    private running: Animation | null = null;
    private readonly listeners = new Map<string, () => void>();
    constructor(private value: number, config?: { useNativeDriver?: boolean }) {
      super();
      if (typeof value !== 'number') throw new RenderError('prop', `new Animated.Value is given ${typeof value}, where it takes a number.`);
      this.native = config?.useNativeDriver === true;
    }
    now(): number { return this.value + this.offset; }
    /** the value alone, for an animation to go on from */
    bare(): number { return this.value; }
    move(value: number): void {
      this.value = value;
      this.changed();
    }
    setValue(value: number): void {
      this.running?.stop();
      this.move(value);
    }
    setOffset(offset: number): void { this.offset = offset; }
    flattenOffset(): void { [this.value, this.offset] = [this.value + this.offset, 0]; }
    extractOffset(): void { [this.value, this.offset] = [0, this.value + this.offset]; }
    addListener(tell: (at: { value: number }) => void): string {
      const id = String(this.listeners.size + 1);
      const hear = (): void => tell({ value: this.now() });
      this.listeners.set(id, hear);
      this.heard.add(hear);
      return id;
    }
    removeListener(id: string): void {
      const hear = this.listeners.get(id);
      if (hear) this.heard.delete(hear);
      this.listeners.delete(id);
    }
    removeAllListeners(): void { for (const id of [...this.listeners.keys()]) this.removeListener(id); }
    stopAnimation(tell?: (value: number) => void): void {
      this.running?.stop();
      tell?.(this.now());
    }
    resetAnimation(tell?: (value: number) => void): void { this.stopAnimation(tell); }
    animate(animation: Animation): void {
      this.running?.stop();
      this.running = animation;
    }
    interpolate(range: Range): Moving { return new Derived([this], () => along(this.now(), range)); }
  }

  class ValueXY {
    readonly x: Value;
    readonly y: Value;
    constructor({ x = 0, y = 0 }: { x?: number; y?: number } = {}) {
      [this.x, this.y] = [new Value(x), new Value(y)];
    }
    setValue({ x, y }: { x: number; y: number }): void { this.x.setValue(x), this.y.setValue(y); }
    setOffset({ x, y }: { x: number; y: number }): void { this.x.setOffset(x), this.y.setOffset(y); }
    flattenOffset(): void { this.x.flattenOffset(), this.y.flattenOffset(); }
    extractOffset(): void { this.x.extractOffset(), this.y.extractOffset(); }
    stopAnimation(): void { this.x.stopAnimation(), this.y.stopAnimation(); }
    getLayout(): object { return { left: this.x, top: this.y }; }
    getTranslateTransform(): object[] { return [{ translateX: this.x }, { translateY: this.y }]; }
  }

  /** An animation of one value: `step` gives where it is after a time, and whether it is there. */
  const moving = (value: Value, config: { useNativeDriver?: boolean; delay?: number; isInteraction?: boolean }, begin: () => (ms: number) => { at: number; done: boolean }): Animation => {
    if (typeof config.useNativeDriver !== 'boolean') phone.log.push({ level: 'warn', text: 'Animated: `useNativeDriver` was not specified. This is a required option and must be explicitly set to `true` or `false`' });
    let frame: unknown = null;
    let ended: Ended | undefined;
    const first = value.bare();
    const finish = (finished: boolean): void => {
      if (frame === null) return;
      clock.cancel(frame);
      frame = null;
      const tell = ended;
      ended = undefined;
      tell?.({ finished });
    };
    const animation: Animation = {
      start: (tell) => {
        value.animate(animation);
        value.native ||= config.useNativeDriver === true;
        ended = tell;
        const run = (): void => {
          const from = clock.elapsed;
          const step = begin();
          const next = (): void => {
            const { at, done } = step(clock.elapsed - from);
            value.move(at);
            if (done) finish(true);
            else frame = clock.frame(() => void phone.handle(next));
          };
          next();
        };
        frame = clock.after(0, () => phone.handle(run));
        if (config.delay) {
          clock.cancel(frame);
          frame = clock.after(config.delay, () => phone.handle(run));
        }
      },
      stop: () => finish(false),
      reset: () => {
        finish(false);
        value.move(first);
      },
    };
    return animation;
  };
  const target = (to: unknown): number => (to instanceof Moving ? Number(to.now()) : Number(to));

  type Config = { toValue: unknown; duration?: number; easing?: Easing; useNativeDriver?: boolean; delay?: number };
  const pair = (one: (value: Value, config: never) => Animation) => (value: Value | ValueXY, config: Config): Animation => {
    if (value instanceof Value) return one(value, config as never);
    const part = (axis: 'x' | 'y'): Animation => one(value[axis], { ...config, ...Object.fromEntries(['toValue', 'velocity'].filter((k) => k in config).map((k) => [k, ((v) => (typeof v === 'object' && v !== null && axis in v ? (v as { x: unknown; y: unknown })[axis] : v))((config as Record<string, unknown>)[k])])) } as never);
    return parallel([part('x'), part('y')]);
  };
  const timing = pair((value, { toValue, duration = 500, easing = Easing.inOut(Easing.ease), ...rest }: Config) =>
    moving(value, rest, () => {
      const from = value.bare();
      return (ms) => (ms >= duration ? { at: target(toValue), done: true } : { at: from + (target(toValue) - from) * easing(ms / duration), done: false });
    }));
  type Spring = Config & { stiffness?: number; damping?: number; mass?: number; tension?: number; friction?: number; velocity?: number; overshootClamping?: boolean; restSpeedThreshold?: number; restDisplacementThreshold?: number };
  const spring = pair((value, { toValue, mass = 1, velocity = 0, tension = 40, friction = 7, overshootClamping = false, restSpeedThreshold = 0.001, restDisplacementThreshold = 0.001, stiffness = (tension - 30) * 3.62 + 194, damping = (friction - 8) * 3 + 25, ...rest }: Spring) =>
    moving(value, rest, () => {
      const from = value.bare();
      const to = target(toValue);
      const w0 = Math.sqrt(stiffness / mass);
      const ratio = damping / (2 * Math.sqrt(stiffness * mass));
      const x0 = to - from;
      const place = (t: number): number => {
        const fade = Math.exp(-ratio * w0 * t);
        if (ratio >= 1) return to - Math.exp(-w0 * t) * (x0 + (w0 * x0 - velocity) * t);
        const w1 = w0 * Math.sqrt(1 - ratio * ratio);
        return to - fade * (((ratio * w0 * x0 - velocity) / w1) * Math.sin(w1 * t) + x0 * Math.cos(w1 * t));
      };
      return (ms) => {
        const at = place(ms / 1000);
        const speed = Math.abs(place(ms / 1000 + 0.001) - at) * 1000;
        const past = overshootClamping && (from < to ? at > to : at < to);
        return past || (ms > 0 && speed <= restSpeedThreshold && Math.abs(to - at) <= restDisplacementThreshold) ? { at: to, done: true } : { at, done: false };
      };
    }));
  const decay = pair((value, { velocity = 0, deceleration = 0.998, ...rest }: Config & { velocity?: number; deceleration?: number }) =>
    moving(value, rest, () => {
      const from = value.bare();
      let last = from;
      return (ms) => {
        const at = from + (velocity / (1 - deceleration)) * (1 - Math.exp(-(1 - deceleration) * ms));
        const done = ms > 0 && Math.abs(last - at) < 0.1;
        last = at;
        return { at, done };
      };
    }));

  const parallel = (all: readonly Animation[], { stopTogether = true } = {}): Animation => ({
    start: (tell) => {
      let left = all.length;
      let finished = true;
      if (!left) tell?.({ finished });
      for (const one of all) one.start((result) => {
        left--;
        finished &&= result.finished;
        if (!left) tell?.({ finished });
        else if (!result.finished && stopTogether) all.forEach((other) => other.stop());
      });
    },
    stop: () => all.forEach((one) => one.stop()),
    reset: () => all.forEach((one) => one.reset()),
  });
  const sequence = (all: readonly Animation[]): Animation => {
    let at = 0;
    return {
      start: (tell) => {
        const next = (result: { finished: boolean }): void => {
          const one = all[result.finished ? at : all.length];
          if (!one) return tell?.(result);
          one.start((done) => {
            if (done.finished) at++;
            next(done);
          });
        };
        next({ finished: true });
      },
      stop: () => all[at]?.stop(),
      reset: () => {
        all.forEach((one) => one.reset());
        at = 0;
      },
    };
  };
  const delay = (ms: number): Animation => timing(new Value(0), { toValue: 0, delay: ms, duration: 0, useNativeDriver: false });
  const loop = (one: Animation, { iterations = -1, resetBeforeIteration = true } = {}): Animation => {
    let stopped = false;
    let round = 0;
    return {
      start: (tell) => {
        const next = (result: { finished: boolean }): void => {
          if (stopped || round === iterations || !result.finished) return tell?.(result);
          round++;
          if (resetBeforeIteration) one.reset();
          one.start(next);
        };
        next({ finished: true });
      },
      stop: () => {
        stopped = true;
        one.stop();
      },
      reset: () => {
        [round, stopped] = [0, false];
        one.reset();
      },
    };
  };

  /** The values of a prop, wherever they stand in it, and the prop as it is now. */
  const found = (value: unknown, into: Set<Moving>): unknown => {
    if (value instanceof Moving) return into.add(value), value.now();
    if (Array.isArray(value)) return value.map((v) => found(v, into));
    if (typeof value === 'object' && value !== null && Object.getPrototypeOf(Object.getPrototypeOf(value) ?? {}) === null && !('$$typeof' in value) && !('current' in value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, found(v, into)]));
    return value;
  };
  const createAnimatedComponent = (component: unknown) => {
    const Animated = (props: Props): unknown => {
      const [, again] = React.useReducer((n: number, _: void) => n + 1, 0);
      const moves = new Set<Moving>();
      const { style, children, ref, ...rest } = props;
      const now: Props = { ...(found(rest, moves) as Props), children, ref };
      if (style !== undefined) {
        now['style'] = typeof style === 'function' ? style : styleParts(style).map((part) => {
          for (const [name, value] of Object.entries(part as object)) {
            const own = new Set<Moving>();
            found(value, own);
            if (!NATIVE.test(name) && [...own].some((m) => (m.now(), m.native))) throw new RenderError('prop', `Style property '${name}' is not supported by native animated module: animate it with useNativeDriver: false, or with Reanimated.`);
          }
          return found(part, moves);
        });
      }
      const all = [...moves];
      React.useEffect(() => {
        const hear = (): void => again();
        all.forEach((m) => m.heard.add(hear));
        return () => all.forEach((m) => m.heard.delete(hear));
      }, all);
      return h(component, now);
    };
    return Animated;
  };

  const joined = (make: (a: number, b: number) => number) => (a: unknown, b: unknown): Moving => new Derived([a, b].filter((v) => v instanceof Moving), () => make(target(a), target(b)));
  /** `Animated.event([{ nativeEvent: { contentOffset: { y } } }])`: puts what an event says into values. */
  const event = (shape: readonly unknown[], { listener }: { listener?: (e: unknown) => void } = {}) => (...given: unknown[]): void => {
    const put = (into: unknown, from: unknown): void => {
      if (into instanceof Value) into.setValue(Number(from));
      else if (typeof into === 'object' && into !== null) for (const [name, inner] of Object.entries(into)) put(inner, (from as Record<string, unknown> | null)?.[name]);
    };
    shape.forEach((s, i) => put(s, given[i]));
    listener?.(given[0]);
  };

  const made = {
    Value, ValueXY, Node: Moving, Interpolation: Derived, timing, spring, decay, parallel, sequence, delay, loop,
    stagger: (ms: number, all: readonly Animation[]) => parallel(all.map((one, i) => sequence([delay(ms * i), one]))),
    add: joined((a, b) => a + b), subtract: joined((a, b) => a - b), multiply: joined((a, b) => a * b), divide: joined((a, b) => a / b), modulo: (a: unknown, by: number) => joined((x, y) => ((x % y) + y) % y)(a, by),
    event, createAnimatedComponent,
    ...Object.fromEntries(['View', 'Text', 'Image', 'ScrollView', 'FlatList', 'SectionList'].map((name) => [name, createAnimatedComponent(components[name])])),
  };
  const kept = <T>(make: () => T): T => React.useMemo(make, []);
  return { Animated: made, Easing, useAnimatedValue: (first: number, config?: { useNativeDriver?: boolean }) => kept(() => new Value(first, config)), useAnimatedValueXY: (first: { x: number; y: number }) => kept(() => new ValueXY(first)) };
}
