import type { Phone } from '../../phone.js';
import type { Exports } from '../../react.js';
import { RenderError } from '../../errors.js';

type Values = Record<string, unknown>;
type Fn = (...args: unknown[]) => unknown;
interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** What an entrance or exit is made of, once the library has built it. */
interface Plan {
  initialValues: Values;
  animations: Values;
  callback?: unknown;
}
interface Shared {
  value: unknown;
  _value: Values;
}

/**
 * `entering`, `exiting` and `layout` of one animated component. The library builds the animation and its own engine runs
 * it; the values it sends to native are kept here: `originX`, `originY`, `width` and `height` are where the view is drawn,
 * whatever its style says. An exit has no view to show: React has already taken it out of the tree, so only its time
 * passes, and its callback is told at the end.
 */
export class Entrances {
  private plan: Plan | null = null;
  private value: Shared | null = null;
  private isOver = false;
  /** where the view was drawn last */
  private frame: Frame | null = null;

  constructor(
    private readonly phone: Phone,
    private readonly load: (file: string) => Exports,
  ) {}

  private build(animation: unknown, values: Values): Plan {
    const made = typeof animation === 'object' || (typeof animation === 'function' && 'build' in animation) ? animation : null;
    if (made === null && typeof animation !== 'function') throw new RenderError('prop', `entering or exiting is ${typeof animation}, where it takes an animation such as FadeIn.`);
    const config = made && 'build' in made ? (made.build as Fn)() : this.phone.worklets.toUI(animation);
    return this.phone.worklet(() => (config as Fn)(values)) as Plan;
  }

  private values(frame: Frame | null, before = frame): Values {
    const { width, height } = this.phone.settings.window;
    const none = { x: 0, y: 0, width: 0, height: 0 };
    const of = (which: string, at: Frame): Values => ({ [`${which}OriginX`]: at.x, [`${which}OriginY`]: at.y, [`${which}Width`]: at.width, [`${which}Height`]: at.height, [`${which}GlobalOriginX`]: at.x, [`${which}GlobalOriginY`]: at.y, [`${which}BorderRadius`]: 0 });
    return { ...of('target', frame ?? none), ...of('current', before ?? none), windowWidth: width, windowHeight: height };
  }

  /** The first render: the view is drawn with the values it starts from. */
  prepare(animation: unknown): void {
    this.plan = this.build(animation, this.values(null));
  }

  private play(plan: Plan, done: () => void): Shared {
    const make = this.load('mutables.js')['makeMutable'] as (initial: Values) => Shared;
    const animate = this.load('animation/styleAnimation.js')['withStyleAnimation'] as Fn;
    const value = make({ ...plan.initialValues });
    const callback = typeof plan.callback === 'function' ? (this.phone.worklets.toUI(plan.callback) as Fn) : null;
    this.phone.worklet(() => {
      value.value = animate(plan.animations, (finished: boolean) => {
        if (finished) done();
        callback?.(finished);
      });
    });
    return value;
  }

  /** The view is mounted, which happens after every layout effect of the render: a function is asked now where it comes from. */
  enter(animation: unknown, frame: Frame | null): void {
    this.frame = frame;
    if (!this.plan) return;
    if (typeof animation === 'function' && !('build' in animation)) this.plan = this.build(animation, this.values(frame));
    this.start(this.plan);
  }

  private start(plan: Plan): void {
    this.plan = plan;
    this.isOver = false;
    this.value = this.play(plan, () => (this.isOver = this.plan === plan));
  }

  /** The view was drawn again: with `layout` it goes from where it is to its new place. */
  move(layout: unknown, frame: Frame | null): void {
    const before = this.frame;
    this.frame = frame;
    if (!before || !frame || !layout || (['x', 'y', 'width', 'height'] as const).every((side) => before[side] === frame[side])) return;
    const now = this.now() as { originX?: number; originY?: number; width?: number; height?: number };
    this.start(this.build(layout, this.values(frame, { x: now.originX ?? before.x, y: now.originY ?? before.y, width: now.width ?? before.width, height: now.height ?? before.height })));
  }

  leave(exiting: unknown, frame: Frame | null): void {
    if (exiting) this.play(this.build(exiting, this.values(frame)), () => {});
  }

  /** The values of the entrance or the glide now; none once it is over. */
  now(): Values {
    if (this.isOver || !this.plan) return {};
    return this.value ? this.value._value : this.plan.initialValues;
  }
}
