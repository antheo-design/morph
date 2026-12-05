/**
 * Framer Motion on Angular: the `[motion]` directive the output brings along (see helpers.ts), a port of the Svelte
 * target's motion action to a signal-input directive over the framework-free `motion` package. Exit animations use
 * Angular's own `animate.leave`, which keeps a leaving element in the DOM until the callback says the animation ended.
 * Generated from a checked source; edit both together.
 */

/** The directive's class name, as a component's `imports` list it. */
export const MOTION = 'Motion';

/** The AnimatePresence directive's class name (in the same file). */
export const MOTION_PRESENCE = 'MotionPresence';

/** The directive's file. */
export const MOTION_FILE = `import { afterNextRender, DestroyRef, Directive, effect, ElementRef, inject, input, untracked, type AnimationCallbackEvent } from '@angular/core';
import { animate, hover, inView, press, styleEffect, type AnimationPlaybackControls, type MotionValue, type TargetAndTransition, type Transition, type Variants } from 'motion';

/** A Framer Motion target: values to animate to, with their own transition, or the label of a variant. */
export type MotionTarget = TargetAndTransition | string;

/** The Framer Motion props of one element, as the \`[motion]\` directive takes them. */
export interface MotionProps {
  initial?: MotionTarget | boolean;
  animate?: MotionTarget;
  exit?: MotionTarget;
  transition?: Transition;
  variants?: Variants;
  whileHover?: MotionTarget;
  whileTap?: MotionTarget;
  whileFocus?: MotionTarget;
  whileInView?: MotionTarget;
  viewport?: { once?: boolean; amount?: number | 'some' | 'all' };
  /** motion values bound to styles (\`style={{ x }}\` with \`x = useMotionValue(0)\`) */
  values?: Record<string, MotionValue<number> | MotionValue<string>>;
  onAnimationComplete?: () => void;
  onHoverStart?: () => void;
  onHoverEnd?: () => void;
  onTap?: () => void;
  onTapStart?: () => void;
  onTapCancel?: () => void;
}

type Values = Record<string, unknown>;

/** What AnimatePresence changes about its children's enter: Framer's \`initial\` and \`mode\` props. */
export interface PresenceProps {
  initial?: boolean;
  mode?: 'sync' | 'wait' | 'popLayout';
}

/**
 * Framer's AnimatePresence, on the \`<ng-container>\` around its children: what their motion elements read as they enter.
 * With \`initial: false\` the elements present at its first render start at \`animate\`; with \`mode: 'wait'\` an element
 * added later enters once the exits playing in it have ended (React adds it only then).
 */
@Directive({ selector: '[motionPresence]' })
export class MotionPresence {
  readonly motionPresence = input<PresenceProps | ''>('');
  /** true until its first render has ended: the motion elements created until then are present at the first render */
  first = true;
  /** the exits playing in it now */
  readonly exits = new Set<Promise<void>>();

  constructor() {
    afterNextRender(() => (this.first = false));
  }

  props(): PresenceProps {
    const props = this.motionPresence();
    return typeof props === 'object' ? props : {};
  }
}

/** Framer's resting values for the transforms and opacity, used when a gesture ends and \`animate\` does not set them. */
const RESTING: Values = { opacity: 1, scale: 1, scaleX: 1, scaleY: 1, x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, rotateZ: 0, skewX: 0, skewY: 0 };

/**
 * Framer Motion's element behaviour, driven by the framework-free \`motion\` package: the initial values, an animation to
 * \`animate\` (again whenever it changes), the gesture states (\`whileHover\`, \`whileTap\`, \`whileFocus\`, \`whileInView\`)
 * returning to the resting values, variants by label (a child without its own labels follows its motion parent's, with
 * the parent's \`staggerChildren\` and \`delayChildren\`), motion values bound to styles, and \`exit\`: Angular keeps the
 * element (\`animate.leave\`) until its exit animation has run.
 */
@Directive({ selector: '[motion]', host: { '(animate.leave)': 'leave($event)' } })
export class Motion {
  readonly motion = input.required<MotionProps>();
  private readonly element = inject<ElementRef<HTMLElement | SVGElement>>(ElementRef).nativeElement;
  private readonly parent = inject(Motion, { optional: true, skipSelf: true });
  /** the nearest AnimatePresence around it */
  private readonly presence = inject(MotionPresence, { optional: true });
  private readonly children: Motion[] = [];
  private readonly running = new Set<AnimationPlaybackControls>();

  constructor() {
    this.parent?.children.push(this);
    // created during the first render of its AnimatePresence: present at it
    const presentAtFirst = this.presence?.first ?? false;
    let destroyed = false;
    const stops: (() => void)[] = [];
    // what \`animate\` was last animated to, once the element is in the page
    let shown: string | null = null;
    const animateTo = (props: MotionProps): void => {
      const target = this.resolve(this.label('animate'));
      const key = JSON.stringify(target?.values ?? null);
      if (key === shown) return;
      shown = key;
      if (target) void this.run(target.values, { ...target.transition, delay: this.delay(target.transition) }).then(() => props.onAnimationComplete?.());
    };
    // again whenever \`animate\` changes
    effect(() => {
      const props = this.motion();
      if (shown !== null) untracked(() => animateTo(props));
    });
    afterNextRender(() => {
      const props = this.motion();
      const element = this.element;
      const presence = this.presence;
      // a shape inside an <svg>: Framer scales and rotates it about its own centre (transform-box: fill-box, origin
      // 50% 50%) unless it sets its own origin; the motion package keeps SVG's default, the top left corner of its box
      if (element instanceof SVGElement && !(element instanceof SVGSVGElement)) {
        element.style.transformBox ||= 'fill-box';
        element.style.transformOrigin ||= '50% 50%';
      }
      // the first values before the first paint, then the animation to \`animate\` (none with \`initial: false\`, or when
      // AnimatePresence \`initial: false\` holds back an element present at its first render)
      const held = props.initial === false || (presentAtFirst && presence?.props().initial === false);
      const start = this.resolve(this.label(held ? 'animate' : 'initial'));
      if (start) void this.run(start.values, { duration: 0 });
      if (held) shown = JSON.stringify(this.resolve(this.label('animate'))?.values ?? null);
      else if (presence && !presentAtFirst && presence.props().mode === 'wait') {
        // mode: 'wait': added while others leave, it takes no room until their exits have ended, then enters. Those exits
        // start in this same render (Angular runs leave animations after it), so they are read a microtask later
        const display = element.style.display;
        element.style.display = 'none';
        queueMicrotask(() => {
          void Promise.all(presence.exits).then(() => {
            if (destroyed) return;
            element.style.display = display;
            animateTo(this.motion());
          });
        });
      } else animateTo(props);
      if (props.values) stops.push(styleEffect(element, props.values));
      if (props.whileHover || props.onHoverStart || props.onHoverEnd) {
        stops.push(
          hover(element, () => {
            this.motion().onHoverStart?.();
            const end = this.gesture('whileHover');
            return () => {
              this.motion().onHoverEnd?.();
              end?.();
            };
          }),
        );
      }
      if (props.whileTap || props.onTap || props.onTapStart) {
        stops.push(
          press(element, () => {
            this.motion().onTapStart?.();
            const end = this.gesture('whileTap');
            return (_event, info) => {
              if (info.success) this.motion().onTap?.();
              else this.motion().onTapCancel?.();
              end?.();
            };
          }),
        );
      }
      if (props.whileFocus) {
        let end: (() => void) | undefined;
        const onFocus = () => (end = this.gesture('whileFocus'));
        const onBlur = () => end?.();
        element.addEventListener('focus', onFocus);
        element.addEventListener('blur', onBlur);
        stops.push(() => {
          element.removeEventListener('focus', onFocus);
          element.removeEventListener('blur', onBlur);
        });
      }
      if (props.whileInView) {
        stops.push(
          inView(element, () => {
            const end = this.gesture('whileInView');
            return this.motion().viewport?.once ? undefined : end;
          }, { amount: props.viewport?.amount ?? 'some' }),
        );
      }
    });
    inject(DestroyRef).onDestroy(() => {
      destroyed = true;
      for (const stop of stops) stop();
      for (const controls of this.running) controls.stop();
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    });
  }

  /** \`animate.leave\`: the exit animation, after which Angular removes the element. */
  protected leave(event: AnimationCallbackEvent): void {
    const exit = this.resolve(this.label('exit'));
    if (!exit) return event.animationComplete();
    const done = this.run(exit.values, exit.transition);
    // an element entering with AnimatePresence mode: 'wait' waits for it
    const exits = this.presence?.exits;
    exits?.add(done);
    void done.then(() => {
      exits?.delete(done);
      event.animationComplete();
    });
  }

  /** A target's label (\`initial\`, \`animate\`, \`exit\`): this element's own, or its motion parent's when it only has variants. */
  private label(which: 'initial' | 'animate' | 'exit'): MotionTarget | boolean | undefined {
    const own = this.motion()[which];
    if (own !== undefined) return own;
    const inherited = this.motion().variants ? this.parent?.label(which) : undefined;
    return typeof inherited === 'string' ? inherited : undefined;
  }

  private resolve(target: MotionTarget | boolean | undefined): { values: Values; transition: Transition | undefined } | null {
    const props = this.motion();
    const variant = typeof target === 'string' ? props.variants?.[target] : typeof target === 'object' ? target : undefined;
    // a variant computed from \`custom\` (a function) is not played: the emitter reports \`custom\`
    const found = typeof variant === 'object' ? variant : undefined;
    if (!found) return null;
    const { transition, ...values } = found;
    return { values, transition: transition ?? props.transition };
  }

  /** The delay an animation to a variant waits: its own, plus the parent's \`delayChildren\` and \`staggerChildren\` by position. */
  private delay(transition: Transition | undefined): number | undefined {
    const own = typeof transition?.delay === 'number' ? transition.delay : 0;
    const parent = this.parent?.resolve(this.parent.label('animate'))?.transition;
    if (!this.parent || !parent || this.motion().animate !== undefined) return own || undefined;
    const stagger = typeof parent.staggerChildren === 'number' ? parent.staggerChildren : 0;
    const delayChildren = typeof parent.delayChildren === 'number' ? parent.delayChildren : 0;
    return own + delayChildren + stagger * Math.max(0, this.parent.children.indexOf(this)) || undefined;
  }

  private run(values: Values, transition: Transition | undefined): Promise<void> {
    const controls = animate(this.element, values, transition);
    this.running.add(controls);
    return controls.then(() => void this.running.delete(controls));
  }

  /** A gesture state: animated to, and back to the resting values when it ends. */
  private gesture(which: 'whileHover' | 'whileTap' | 'whileFocus' | 'whileInView'): (() => void) | undefined {
    const state = this.resolve(this.motion()[which]);
    if (!state) return undefined;
    void this.run(state.values, state.transition);
    return () => {
      const back = this.resolve(this.label('animate'))?.values ?? {};
      const initial = this.resolve(this.label('initial'))?.values ?? {};
      const computed = getComputedStyle(this.element);
      const resting: Values = {};
      for (const key of Object.keys(state.values)) resting[key] = back[key] ?? RESTING[key] ?? initial[key] ?? computed.getPropertyValue(key);
      void this.run(resting, state.transition ?? this.motion().transition);
    };
  }
}
`;
