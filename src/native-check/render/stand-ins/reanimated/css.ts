import type { Phone } from '../../phone.js';
import type { Exports } from '../../react.js';
import { STYLE_RULES } from '../../../style-table.js';
import { RenderError } from '../../errors.js';
import { mixed, type MixColours } from './mix.js';

type Values = Record<string, unknown>;
type Fn = (...args: unknown[]) => unknown;

/** An easing as Reanimated normalises it: a CSS word, a curve, or straight lines between points. */
type Timing = string | { name: 'cubicBezier'; x1: number; y1: number; x2: number; y2: number } | { name: 'linear' | 'steps'; points: { x: number; y: number }[] };
type Curve = (at: number) => number;

interface TransitionConfig {
  specificProperties?: ReadonlySet<string>;
  settings: Record<string, { duration: number; delay: number; timingFunction: Timing; allowDiscrete: boolean }>;
}
/** One property on its way from one value to another. */
interface Move {
  from: unknown;
  to: unknown;
  start: number;
  end: number;
  curve: Curve;
  timers: number[];
}

interface Settings {
  duration: number;
  delay: number;
  timingFunction: Timing;
  /** -1 for `infinite` */
  iterationCount: number;
  direction: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  fillMode: 'none' | 'forwards' | 'backwards' | 'both';
  playState: 'running' | 'paused';
}
interface Keyframe {
  offset: number;
  props: Values;
  timingFunction?: unknown;
}
interface Running {
  id: string;
  name: string;
  keyframes: Keyframe[];
  settings: Settings;
  start: number;
  /** when it was paused; null while it runs */
  pausedAt: number | null;
  ended: boolean;
  timers: number[];
}

/** What Reanimated moves a property from, or to, where the style does not say it (its InterpolatorRegistry). */
function unsaid(property: string): unknown {
  if (/^(?:opacity|shadowOpacity|fillOpacity|strokeOpacity)$/.test(property)) return 1;
  if (property === 'transform') return [];
  if (property === 'backgroundColor') return 'rgba(0, 0, 0, 0)';
  if (/(?:^color|Color)$/.test(property)) return 'rgba(0, 0, 0, 1)';
  return /^(?:margin|padding|border\w*(?:Radius|Width)$|(?:row|column)Gap$|letterSpacing$|strokeDashoffset$)/.test(property) ? 0 : undefined;
}

/** What the CSS engine moves of a view of react-native-svg (its InterpolatorRegistry). Of anything else native code has nothing, and throws. */
const DRAWN = /^(?:color|fill(?:Opacity|Rule)?|stroke(?:Width|Opacity|Dasharray|Dashoffset|Linecap|Linejoin|Miterlimit)?|vectorEffect|clip(?:Rule|Path)|translate[XY]|origin[XY]|scale[XY]|skew[XY]|rotation|opacity|c[xy]|r[xy]?|x[12]?|y[12]?|width|height|f[xy]|d[xy]?|rotate|gradient(?:Units)?|pattern(?:Content)?Units)$/;

const WORDS: Readonly<Record<string, readonly [number, number, number, number]>> = { ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };

type Callbacks = Record<string, unknown>;

/**
 * CSS transitions and animations of one animated component, which Reanimated 4 plays in native code. The library's own
 * checks read the style, so what they refuse throws here too. The values in between are worked out from the clock when
 * the tree is read: numbers, lengths, angles, colours and transforms move, anything else jumps, as in CSS.
 *
 * A press style (`':active'`) is not eased into: the tree shows its end value while the finger is down.
 */
export class CssMotion {
  private style: Values | null = null;
  private readonly moves = new Map<string, Move>();
  private running: Running[] = [];
  private callbacks: Callbacks = {};
  private readonly mix: MixColours;
  private view = '';

  constructor(
    private readonly phone: Phone,
    private readonly load: (file: string) => Exports,
  ) {
    const interpolate = load('interpolateColor.js')['interpolateColor'] as Fn;
    // its CSS engine mixes the channels as they are and gives `transparent` the colour it meets (CSSColor.cpp); the function
    // for worklets corrects for gamma unless it is told not to
    const between = (at: number, from: string, to: string): string => (interpolate(at, [0, 1], [from, to], 'RGB', { gamma: 1 }) as string).replace(/\d+\.\d+(?=,)/g, (channel) => String(Math.round(Number(channel))));
    const clear = (colour: string, other: string): string => (colour === 'transparent' && other !== colour ? between(0, other, other).replace(/[^,]+\)$/, ' 0)') : colour);
    this.mix = (at, from, to) => between(at, clear(from, to), clear(to, from));
  }

  private curve(timing: Timing): Curve {
    if (timing === 'linear') return (at) => at;
    if (timing === 'step-start') return (at) => (at > 0 ? 1 : 0);
    if (timing === 'step-end') return (at) => (at >= 1 ? 1 : 0);
    const bezier = this.load('Bezier.js')['Bezier'] as (x1: number, y1: number, x2: number, y2: number) => Curve;
    if (typeof timing === 'string') return bezier(...(WORDS[timing] as [number, number, number, number]));
    if (timing.name === 'cubicBezier') return bezier(timing.x1, timing.y1, timing.x2, timing.y2);
    const { points } = timing;
    return (at) => {
      const next = points.findIndex((p) => p.x > at);
      const after = points[next];
      const before = points[next === -1 ? points.length - 1 : next - 1];
      if (!before) return 0;
      if (timing.name === 'steps' || !after || after.x === before.x) return before.y;
      return before.y + ((at - before.x) / (after.x - before.x)) * (after.y - before.y);
    };
  }

  /** The component has another style, or the same one again. */
  update(style: Values, callbacks: Callbacks, view: string): void {
    this.callbacks = callbacks;
    this.view = view;
    const filter = this.load('css/utils/index.js')['filterCSSAndStyleProperties'] as (style: Values) => [Values | null, Values | null, unknown, Values];
    const [animation, transition, , plain] = filter(style);
    this.transitions(transition, plain);
    // as the library does: a style that says nothing of moving is not kept, so that the next one has nothing to move from
    this.style = transition || animation || this.running.length ? plain : null;
    this.animations(animation);
  }

  /** A view of an SVG moves its paint and its own numbers: a `transform` or a colour behind it is an error on a phone. */
  private canMove(property: string): void {
    if (this.view.startsWith('RN:RNSVG') && !DRAWN.test(property)) throw new RenderError('prop', `Reanimated has no way to move ${property} of ${this.view.slice(3)}: its CSS engine throws "No interpolator factory found for property: ${property}".`);
  }

  private tell(callback: string, event: object): void {
    const handler = this.callbacks[callback];
    if (typeof handler === 'function') this.phone.handle(() => (handler as Fn)(event));
  }
  private later(ms: number, run: () => void): number {
    return this.phone.clock.after(ms, run);
  }

  private transitions(given: Values | null, next: Values): void {
    const before = this.style;
    const plain = before ? { ...Object.fromEntries(Object.keys(before).map((property) => [property, unsaid(property)])), ...next } : next;
    const config = given === null ? null : ((this.load('css/native/normalization/index.js')['normalizeCSSTransitionProperties'] as Fn)(given) as TransitionConfig | null);
    if (!before) return;
    for (const property of new Set([...Object.keys(before), ...Object.keys(plain)])) {
      const to = plain[property];
      const moving = this.moves.get(property);
      if (JSON.stringify(moving ? moving.to : before[property]) === JSON.stringify(to)) continue;
      const from = (moving ? this.at(property, moving) : before[property]) ?? unsaid(property);
      if (moving) this.interrupt(property, moving);
      const settings = config && (config.settings[property] ?? (config.specificProperties ? undefined : config.settings['all']));
      if (!settings || from === undefined || to === undefined || mixed(0.5, from, to, STYLE_RULES[property] === 'colour' ? this.mix : null) === null) continue;
      this.canMove(property);
      const { delay, duration } = settings;
      const start = this.phone.clock.elapsed + delay;
      const event = { propertyName: property, elapsedTime: duration / 1000 };
      this.tell('onCSSTransitionRun', { ...event, elapsedTime: 0 });
      const move: Move = { from, to, start, end: start + duration, curve: this.curve(settings.timingFunction), timers: [] };
      move.timers.push(
        this.later(delay, () => this.tell('onCSSTransitionStart', { ...event, elapsedTime: 0 })),
        this.later(delay + duration, () => {
          this.moves.delete(property);
          this.tell('onCSSTransitionEnd', event);
        }),
      );
      this.moves.set(property, move);
    }
  }

  private interrupt(property: string, move: Move): void {
    move.timers.forEach((t) => this.phone.clock.cancel(t));
    this.moves.delete(property);
    this.tell('onCSSTransitionCancel', { propertyName: property, elapsedTime: Math.max(0, this.phone.clock.elapsed - move.start) / 1000 });
  }

  private at(property: string, move: Move): unknown {
    const { elapsed } = this.phone.clock;
    if (elapsed >= move.end) return move.to;
    const done = Math.max(0, (elapsed - move.start) / (move.end - move.start));
    return mixed(move.curve(done), move.from, move.to, STYLE_RULES[property] === 'colour' ? this.mix : null) ?? move.to;
  }

  private animations(given: Values | null): void {
    const { elapsed } = this.phone.clock;
    const wanted: Running[] = [];
    if (given) {
      const css = this.load('css/native/normalization/index.js');
      const singles = (css['createSingleCSSAnimationProperties'] as Fn)(given) as Values[];
      for (const single of singles) {
        const rule = single['animationName'] as { cssRules?: Values; name?: string } | 'none';
        if (rule === 'none') continue;
        const rules = rule.cssRules ?? (rule as Values);
        const settings = (css['normalizeSingleCSSAnimationSettings'] as Fn)(single) as Settings;
        const id = JSON.stringify(rules);
        // the same keyframes go on where they are; other settings do not start them again
        const known = this.running.find((r) => r.id === id && !wanted.includes(r));
        if (known) {
          if (settings.playState === 'paused') known.pausedAt ??= elapsed;
          else if (known.pausedAt !== null) {
            known.start += elapsed - known.pausedAt;
            known.pausedAt = null;
          }
          known.settings = settings;
          wanted.push(known);
          continue;
        }
        const keyframes = (this.load('css/native/normalization/animation/keyframes.js')['processKeyframes'] as Fn)(rules, { build: (props: Values) => (Object.keys(props).length ? props : null) }) as Keyframe[];
        for (const property of new Set(keyframes.flatMap((k) => Object.keys(k.props)))) this.canMove(property);
        const run: Running = { id, name: rule.name ?? id, keyframes, settings, start: elapsed + settings.delay, pausedAt: settings.playState === 'paused' ? elapsed : null, ended: false, timers: [] };
        const event = { animationName: run.name, elapsedTime: 0 };
        run.timers.push(this.later(Math.max(0, settings.delay), () => this.tell('onCSSAnimationStart', event)));
        if (settings.iterationCount >= 0) {
          const length = settings.duration * settings.iterationCount;
          run.timers.push(
            this.later(Math.max(0, settings.delay + length), () => {
              run.ended = true;
              this.tell('onCSSAnimationEnd', { ...event, elapsedTime: length / 1000 });
            }),
          );
        }
        if (this.callbacks['onCSSAnimationIteration'] && settings.duration > 0) this.count(run, 1);
        wanted.push(run);
      }
    }
    for (const run of this.running) if (!wanted.includes(run)) this.end(run);
    this.running = wanted;
  }

  /** Tells of the end of a turn, and waits for the next one, until the last. */
  private count(run: Running, turn: number): void {
    const { iterationCount, duration } = run.settings;
    if (iterationCount >= 0 && turn >= iterationCount) return;
    run.timers.push(
      this.later(run.start + turn * duration - this.phone.clock.elapsed, () => {
        this.tell('onCSSAnimationIteration', { animationName: run.name, elapsedTime: (turn * duration) / 1000 });
        this.count(run, turn + 1);
      }),
    );
  }

  private end(run: Running): void {
    run.timers.forEach((t) => this.phone.clock.cancel(t));
    if (!run.ended) this.tell('onCSSAnimationCancel', { animationName: run.name, elapsedTime: Math.max(0, this.phone.clock.elapsed - run.start) / 1000 });
  }

  /** The values that differ from the written style at this moment. */
  now(): Values {
    const out: Values = {};
    for (const [property, move] of this.moves) out[property] = this.at(property, move);
    for (const run of this.running) Object.assign(out, this.played(run));
    return out;
  }

  private played({ keyframes, settings, start, pausedAt }: Running): Values {
    const { duration, iterationCount, direction, fillMode } = settings;
    const since = (pausedAt ?? this.phone.clock.elapsed) - start;
    const ended = iterationCount >= 0 && since >= duration * iterationCount;
    if (since < 0 && fillMode !== 'backwards' && fillMode !== 'both') return {};
    if (ended && fillMode !== 'forwards' && fillMode !== 'both') return {};
    const turns = since < 0 ? 0 : ended ? iterationCount : duration > 0 ? since / duration : 0;
    // at its very end an animation stands at the end of its last turn, not at the start of one more
    const turn = ended && turns > 0 ? Math.ceil(turns) - 1 : Math.floor(turns);
    const through = turns - turn;
    const backwards = direction === 'reverse' || (direction === 'alternate' && turn % 2 === 1) || (direction === 'alternate-reverse' && turn % 2 === 0);
    const at = backwards ? 1 - through : through;

    const normalize = this.load('css/native/normalization/index.js')['normalizeTimingFunction'] as Fn;
    const out: Values = {};
    for (const property of new Set(keyframes.flatMap((k) => Object.keys(k.props)))) {
      const own = this.style?.[property];
      const frames = keyframes.filter((k) => property in k.props).map((k) => ({ offset: k.offset, value: k.props[property], timing: k.timingFunction }));
      // a keyframe that is not written is the component's own style
      if (frames[0]?.offset !== 0) frames.unshift({ offset: 0, value: own, timing: undefined });
      if (frames.at(-1)?.offset !== 1) frames.push({ offset: 1, value: own, timing: undefined });
      const next = Math.max(1, frames.findIndex((f, i) => i > 0 && (f.offset > at || f.offset === 1)));
      const from = frames[next - 1];
      const to = frames[next];
      if (!from || !to) continue;
      const between = to.offset === from.offset ? 1 : (at - from.offset) / (to.offset - from.offset);
      const eased = this.curve((from.timing === undefined ? settings.timingFunction : normalize(from.timing)) as Timing)(between);
      out[property] = mixed(eased, from.value, to.value, STYLE_RULES[property] === 'colour' ? this.mix : null) ?? (eased < 0.5 ? from.value : to.value);
    }
    return out;
  }

  stop(): void {
    for (const [property, move] of this.moves) this.interrupt(property, move);
    this.running.forEach((run) => this.end(run));
    this.running = [];
  }
}
