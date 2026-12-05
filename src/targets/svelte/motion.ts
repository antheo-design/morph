import * as t from '@babel/types';
import type { EmittedFile } from '../../types.js';
import { SVG_TAGS } from '../shared/markup.js';

/** Framer element props the Svelte action handles. */
export const ACTION_PROPS = new Set(['initial', 'animate', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'viewport', 'onAnimationComplete', 'onHoverStart', 'onHoverEnd', 'onTap', 'onTapStart', 'onTapCancel']);

/** Props with no Svelte counterpart: reported, not converted. */
export const UNCONVERTED = new Map([
  ['layout', 'layout animations'],
  ['layoutId', 'shared layout animations (layoutId)'],
  ['drag', 'drag gestures'],
  ['dragConstraints', 'drag gestures'],
  ['dragElastic', 'drag gestures'],
  ['dragMomentum', 'drag gestures'],
  ['dragSnapToOrigin', 'drag gestures'],
  ['whileDrag', 'drag gestures'],
  ['onDragStart', 'drag gestures'],
  ['onDragEnd', 'drag gestures'],
  ['onDrag', 'drag gestures'],
  ['onUpdate', 'onUpdate'],
  ['onAnimationStart', 'onAnimationStart'],
  ['transformTemplate', 'transformTemplate'],
  ['custom', 'dynamic variants (custom)'],
  ['inherit', 'variant inheritance'],
  ['onViewportEnter', 'viewport callbacks'],
  ['onViewportLeave', 'viewport callbacks'],
]);

/**
 * The params object a motion element passes to the action: its Framer props, as written (`exit` only when it plays), and
 * `skipInitial` when AnimatePresence `initial={false}` holds its initial animation back, `waitForExit` when its
 * `mode="wait"` holds the element back until the leaving ones have gone.
 */
export function actionParams(motion: Record<string, t.Expression>, styleValues: t.ObjectProperty[], exit: boolean, presence: { skipInitial?: boolean; waitForExit?: boolean } = {}): t.ObjectExpression {
  const props: t.ObjectProperty[] = [];
  for (const [name, value] of Object.entries(motion)) {
    if (ACTION_PROPS.has(name) || (exit && name === 'exit')) props.push(t.objectProperty(t.identifier(name), value));
  }
  if (styleValues.length) props.push(t.objectProperty(t.identifier('values'), t.objectExpression(styleValues)));
  if (presence.skipInitial) props.push(t.objectProperty(t.identifier(SKIP_INITIAL), t.booleanLiteral(true)));
  if (presence.waitForExit) props.push(t.objectProperty(t.identifier(WAIT_FOR_EXIT), t.booleanLiteral(true)));
  return t.objectExpression(props);
}

/** The file the motion action is written to, at the root of the output, once per conversion. */
export const MOTION_HELPER_FILE = 'motion-action.ts';

/** The names a component imports from the helper file. */
export const MOTION_ACTION = 'motionAction';
export const MOTION_EXIT = 'motionExit';
export const MOTION_ENTER = 'motionEnter';

/**
 * The parts of the action a motion element needs, beyond animating from `initial` to `animate`. `skipInitial`: an
 * element AnimatePresence `initial={false}` holds back starts at `animate`; `enter`: `motionEnter` plays its initial
 * animation when it is added later; `wait`: AnimatePresence `mode="wait"` holds it back until the leaving ones go;
 * `svg`: the element is a shape inside an `<svg>`, which Framer transforms about its own centre.
 */
export type MotionFeature = 'hover' | 'tap' | 'focus' | 'inView' | 'values' | 'exit' | 'skipInitial' | 'enter' | 'wait' | 'svg';

/** The action param that marks an element AnimatePresence `initial={false}` holds back. */
export const SKIP_INITIAL = 'skipInitial';
/** The action param that marks an element AnimatePresence `mode="wait"` holds back. */
export const WAIT_FOR_EXIT = 'waitForExit';

/**
 * The features a motion element's props (and the motion values its style binds) ask of the action; `tag`: the element's
 * tag (`circle` for `<motion.circle>`), an SVG one other than the root `<svg>` asks for `svg`.
 */
export function motionFeatures(params: t.ObjectExpression, tag?: string): MotionFeature[] {
  const keys = new Set(params.properties.flatMap((p) => (t.isObjectProperty(p) && t.isIdentifier(p.key) ? [p.key.name] : [])));
  const out: MotionFeature[] = [];
  if (tag !== undefined && tag !== 'svg' && SVG_TAGS.has(tag)) out.push('svg');
  if (keys.has('whileHover') || keys.has('onHoverStart') || keys.has('onHoverEnd')) out.push('hover');
  if (keys.has('whileTap') || keys.has('onTap') || keys.has('onTapStart') || keys.has('onTapCancel')) out.push('tap');
  if (keys.has('whileFocus')) out.push('focus');
  if (keys.has('whileInView')) out.push('inView');
  if (keys.has('values')) out.push('values');
  if (keys.has('exit')) out.push('exit');
  if (keys.has(SKIP_INITIAL)) out.push('skipInitial');
  if (keys.has(WAIT_FOR_EXIT)) out.push('wait');
  return out;
}

const PROPS: Record<MotionFeature | 'core', string[]> = {
  core: ['initial?: MotionDefinition | string | false;', 'animate?: MotionDefinition | string;', 'transition?: Record<string, unknown>;', 'variants?: Variants;', 'onAnimationComplete?: () => void;'],
  exit: ['exit?: MotionDefinition | string;'],
  hover: ['whileHover?: MotionDefinition | string;', 'onHoverStart?: () => void;', 'onHoverEnd?: () => void;'],
  tap: ['whileTap?: MotionDefinition | string;', 'onTap?: () => void;', 'onTapStart?: () => void;', 'onTapCancel?: () => void;'],
  focus: ['whileFocus?: MotionDefinition | string;'],
  inView: ['whileInView?: MotionDefinition | string;', "viewport?: { once?: boolean; amount?: number | 'some' | 'all' };"],
  values: ['values?: Record<string, MotionValue>;'],
  skipInitial: ['/** AnimatePresence initial={false} holds the initial animation back: the element starts at `animate` */', `${SKIP_INITIAL}?: boolean;`],
  enter: [],
  svg: [],
  wait: ['/** AnimatePresence mode="wait": the element enters once the exits of the leaving elements beside it have ended */', `${WAIT_FOR_EXIT}?: boolean;`],
};

/** What an element's enter and exit need from its action while the element is in the page (see motionEnter, motionExit). */
function presenceSource(enter: boolean, exit: boolean, wait: boolean): string {
  const members = [
    enter && '  /** plays the enter AnimatePresence held back (the element was added after its first render) */\n  enter(): void;',
    exit && '  /** plays the exit; its length in seconds, delay included */\n  leave(): number;\n  /** the element stays after all (it came back before its exit ended) */\n  stay(): void;',
    wait && '  /** while the exit plays: when it ends */\n  exiting(): Promise<unknown> | undefined;',
  ].filter((x): x is string => !!x);
  return `
/** What an element's ${[enter && 'enter', exit && 'exit'].filter(Boolean).join(' and ')} need${enter && exit ? '' : 's'} from its action while the element is in the page. */
interface Presence {
${members.join('\n')}
}
const presences = new WeakMap<Element, Presence>();
`;
}

const RESOLVE = `  let props = initialProps;
  const resolve = (definition: MotionDefinition | string | false | undefined) => {
    const found = typeof definition === 'string' ? props.variants?.[definition] : definition || undefined;
    // a variant computed by a function (Framer's dynamic variants) is not played: the emitter reports it
    if (!found || typeof found === 'function') return null;
    const { transition, ...values } = found;
    return { values: values as MotionValues, transition: transition ?? props.transition };
  };
`;

const RESTING = `  const computed = getComputedStyle(node);
  const resting = (keys: string[]) => {
    const target = resolve(props.animate)?.values ?? {};
    const initial = resolve(props.initial)?.values ?? {};
    const out: MotionValues = {};
    for (const key of keys) out[key] = target[key] ?? (key in MOTION_DEFAULTS ? MOTION_DEFAULTS[key] : (initial[key] ?? computed.getPropertyValue(key)));
    return out;
  };
`;

/**
 * Values the action is about to animate, as written in the action: `centred(values)` when the conversion has an SVG
 * motion element (see CENTRED), the values alone otherwise.
 */
type Animated = (values: string) => string;

/**
 * Framer's origin for an SVG shape (buildSVGAttrs in motion-dom): once a transform is rendered on a shape inside an
 * `<svg>`, the shape gets `transform-origin: 50% 50%` and `transform-box: fill-box` unless it sets its own, so it turns
 * and scales about its own centre. motion's `animate()` keeps SVG's default, the top left corner of the `<svg>`.
 */
const CENTRED = `  // a shape inside an <svg> (not the <svg> itself) is transformed about its own centre, as Framer transforms it
  const shape = node instanceof SVGElement && !(node instanceof SVGSVGElement);
  const centred = <T extends object>(values: T): T => {
    if (shape && Object.keys(values).some((key) => TRANSFORM_KEYS.has(key))) {
      node.style.transformBox ||= 'fill-box';
      node.style.transformOrigin ||= '50% 50%';
    }
    return values;
  };
`;

/** Framer's transform keys (motion-dom's transformPropOrder, and a `transform` written whole), for CENTRED. */
const TRANSFORM_KEYS_SOURCE = `
/** The values Framer renders as a transform; on an SVG shape it then moves the origin to the shape's centre. */
const TRANSFORM_KEYS = new Set(['transform', 'transformPerspective', 'x', 'y', 'z', 'translateX', 'translateY', 'translateZ', 'scale', 'scaleX', 'scaleY', 'scaleZ', 'rotate', 'rotateX', 'rotateY', 'rotateZ', 'skew', 'skewX', 'skewY']);
`;

const RUN = (animated: Animated): string => `  const run = (definition: MotionDefinition | string | undefined, done?: () => void) => {
    const next = resolve(definition);
    if (!next) return;
    const controls = animate(node, ${animated('next.values')}, next.transition);
    if (done) void controls.then(done);
  };
`;

const GESTURE = `  const gesture = (definition: MotionDefinition | string | undefined) => {
    const keys = Object.keys(resolve(definition)?.values ?? {});
    run(definition);
    return () => {
      const back = resolve(definition);
      animate(node, resting(keys), back?.transition ?? props.transition);
    };
  };
`;

const START = (animated: Animated): string => `  const start = props.initial === false ? resolve(props.animate) : resolve(props.initial);
  if (start) animate(node, ${animated('start.values')}, { duration: 0 });
  if (props.initial !== false) run(props.animate, props.onAnimationComplete);
`;

/** START for a conversion where AnimatePresence `initial={false}` holds some elements back. */
const START_SKIP = (animated: Animated): string => `  const held = props.initial === false || props.${SKIP_INITIAL};
  const start = held ? resolve(props.animate) : resolve(props.initial);
  if (start) animate(node, ${animated('start.values')}, { duration: 0 });
  if (!held) run(props.animate, props.onAnimationComplete);
`;

const VALUES = (animated: Animated): string => `  if (props.values) stops.push(styleEffect(node, ${animated('props.values')}));
`;

const FEATURE_CODE: Record<Exclude<MotionFeature, 'values' | 'exit' | 'skipInitial' | 'enter' | 'wait' | 'svg'>, string> = {
  hover: `  if (props.whileHover || props.onHoverStart || props.onHoverEnd) {
    stops.push(hover(node, () => {
      props.onHoverStart?.();
      const end = props.whileHover ? gesture(props.whileHover) : undefined;
      return () => {
        props.onHoverEnd?.();
        end?.();
      };
    }));
  }
`,
  tap: `  if (props.whileTap || props.onTap || props.onTapStart) {
    stops.push(press(node, () => {
      props.onTapStart?.();
      const end = props.whileTap ? gesture(props.whileTap) : undefined;
      return (_event, info) => {
        if (info.success) props.onTap?.();
        else props.onTapCancel?.();
        end?.();
      };
    }));
  }
`,
  focus: `  if (props.whileFocus) {
    let end: (() => void) | undefined;
    const onFocus = () => (end = gesture(props.whileFocus));
    const onBlur = () => end?.();
    node.addEventListener('focus', onFocus);
    node.addEventListener('blur', onBlur);
    stops.push(() => {
      node.removeEventListener('focus', onFocus);
      node.removeEventListener('blur', onBlur);
    });
  }
`,
  inView: `  if (props.whileInView) {
    stops.push(inView(node, () => {
      const end = gesture(props.whileInView);
      return props.viewport?.once ? undefined : end;
    }, { amount: props.viewport?.amount ?? 'some' }));
  }
`,
};

/** The held-back enter, played by the action (see motionEnter); `wait`: mode="wait" (it needs exits to wait for). */
const ACTION_ENTER = (exit: boolean, wait: boolean, animated: Animated): string => {
  const play = `const from = resolve(props.initial);
      if (from) animate(node, ${animated('from.values')}, { duration: 0 });
      run(props.animate, props.onAnimationComplete);`;
  const back = exit ? `\n      // an element that comes back while its exit plays returns to \`animate\` through stay()\n      if (leaving) return;` : '';
  if (!wait) return `    enter() {${back}\n      ${play}\n    },\n`;
  return `    enter() {${back}
      const play = () => {
        ${play.replace(/\n {6}/g, '\n        ')}
      };
      // mode="wait": the exits of the elements leaving beside it (the AnimatePresence is all its parent holds)
      const exits = props.${WAIT_FOR_EXIT} ? Array.from(node.parentElement?.children ?? []).flatMap((el) => presences.get(el)?.exiting() ?? []) : [];
      if (!exits.length) {
        // nothing to wait for: the action already played the initial animation unless AnimatePresence held it back
        if (props.${SKIP_INITIAL}) play();
        return;
      }
      // React adds the element only once they have gone: until then it takes no room, then it enters
      const display = node.style.display;
      node.style.display = 'none';
      void Promise.all(exits).then(() => {
        if (!node.isConnected) return;
        node.style.display = display;
        play();
      });
    },
`;
};

/** The exit, played by the action so it shares the element's values (and their velocity) with every other animation. */
const ACTION_EXIT = (animated: Animated): string => `    leave() {
      const exit = resolve(props.exit);
      leaving = exit ? animate(node, ${animated('exit.values')}, exit.transition) : undefined;
      return leaving?.iterationDuration ?? 0;
    },
    stay() {
      // as Framer does when a leaving element comes back: the exit stops and the exit's values return to \`animate\`
      leaving?.stop();
      leaving = undefined;
      animate(node, resting(Object.keys(resolve(props.exit)?.values ?? {})), resolve(props.animate)?.transition ?? props.transition);
    },
`;

const ACTION_EXITING = `    exiting() {
      return leaving?.finished;
    },
`;

const ENTER = `
/**
 * The initial animation AnimatePresence \`initial={false}\` holds back, as a Svelte \`in:\` transition beside
 * \`use:motionAction\`. Svelte plays a local \`in:\` only when the element's own block (the AnimatePresence child) is
 * created after the block around it has rendered: a child added after AnimatePresence's first render, which is when React
 * plays it. motion plays the animation; the transition itself takes no time.
 */
export function motionEnter(node: HTMLElement | SVGElement) {
  // a function: Svelte calls it after the exits that started in the same update (motionExit) have begun
  return () => {
    presences.get(node)?.enter();
    return { duration: 0 };
  };
}
`;

const EXIT = `
/**
 * Framer's \`exit\` as a Svelte \`out:\` transition, beside \`use:motionAction\`: Svelte keeps the leaving element while
 * motion plays the exit as React plays it (the exit's transition, else the element's, else Framer's default for each
 * value: the same spring or tween, the same length), from wherever the element is.
 */
export function motionExit(node: HTMLElement | SVGElement) {
  // a function: Svelte calls it each time the element starts to leave, not once for the element's life
  return () => {
    const presence = presences.get(node);
    return {
      duration: (presence?.leave() ?? 0) * 1000,
      // Svelte makes a leaving element inert; when the element comes back first it restores that, then calls tick(1, 0)
      tick: (progress: number) => {
        if (progress === 1 && !('inert' in node && node.inert)) presence?.stay();
      },
    };
  };
}
`;

/**
 * The helper file's source, with only what the conversion's motion elements use: the action's gesture states, motion
 * values and exit (with the `out:` transition) each only when some element of the conversion has them.
 */
export function motionHelperSource(features: ReadonlySet<MotionFeature>): string {
  const has = (f: MotionFeature): boolean => features.has(f);
  const gestures = has('hover') || has('tap') || has('focus') || has('inView');
  const listens = gestures || has('values');
  // an element motionEnter plays is one AnimatePresence holds back (initial={false}, mode="wait"): its enter reads skipInitial
  const skip = has('skipInitial') || has('enter');
  // mode="wait" waits for exits: with none in the conversion there is nothing to wait for
  const wait = has('wait') && has('exit');
  const animated: Animated = has('svg') ? (values) => `centred(${values})` : (values) => values;
  const imports = ['animate', has('hover') && 'hover', has('inView') && 'inView', has('tap') && 'press', has('values') && 'styleEffect'].filter((x): x is string => !!x);
  const types = [has('exit') && 'AnimationPlaybackControls', has('values') && 'MotionValue', 'TargetAndTransition', 'Variants'].filter((x): x is string => !!x);
  const props = (['core', 'skipInitial', 'wait', 'exit', 'hover', 'tap', 'focus', 'inView', 'values'] as const).filter((k) => k === 'core' || (k === 'skipInitial' ? skip : has(k))).flatMap((k) => PROPS[k]);
  const described = [
    'initial values, animating to `animate` (again whenever it changes)',
    has('skipInitial') && 'the initial animation AnimatePresence `initial={false}` holds back',
    has('enter') && 'the enter `motionEnter` plays' + (wait ? ' (after the exits beside it with `mode="wait"`)' : ''),
    gestures && 'the gesture states it is given returning to the resting values',
    'variants by label',
    has('values') && 'motion values bound to styles',
    has('exit') && 'the exit `motionExit` plays',
    has('svg') && 'an SVG shape transformed about its own centre',
  ].filter((x): x is string => !!x);
  const parts: string[] = [
    `/**
 * Framer Motion's element props on Svelte, with the framework-free \`motion\` package: \`use:motionAction\` takes an
 * element's props as React wrote them. Written once for all the components of the conversion.
 */
import { ${imports.join(', ')} } from 'motion';
import type { ${types.join(', ')} } from 'motion';

type MotionValues = Record<string, string | number>;
type MotionDefinition = TargetAndTransition;
interface MotionProps {
${props.map((p) => `  ${p}`).join('\n')}
}
`,
  ];
  if (gestures || has('exit')) parts.push(`
/** Framer's resting values for the transforms and opacity, used when a gesture or an exit ends and \`animate\` does not set them. */
const MOTION_DEFAULTS: MotionValues = { opacity: 1, scale: 1, scaleX: 1, scaleY: 1, x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, rotateZ: 0, skewX: 0, skewY: 0 };
`);
  if (has('svg')) parts.push(TRANSFORM_KEYS_SOURCE);
  if (has('exit') || has('enter')) parts.push(presenceSource(has('enter'), has('exit'), wait));
  parts.push(`
/** Reproduces Framer Motion's element behaviour: ${described.join(', ')}. */
export function motionAction(node: HTMLElement | SVGElement, initialProps: MotionProps) {
`);
  parts.push(RESOLVE);
  if (has('svg')) parts.push(CENTRED);
  if (gestures || has('exit')) parts.push(RESTING);
  parts.push(RUN(animated));
  if (gestures) parts.push(GESTURE);
  parts.push(skip ? START_SKIP(animated) : START(animated));
  if (listens) parts.push('  const stops: (() => void)[] = [];\n');
  if (has('values')) parts.push(VALUES(animated));
  for (const f of ['hover', 'tap', 'focus', 'inView'] as const) if (has(f)) parts.push(FEATURE_CODE[f]);
  if (has('exit')) parts.push('  let leaving: AnimationPlaybackControls | undefined;\n');
  if (has('exit') || has('enter')) parts.push(`  presences.set(node, {\n${has('enter') ? ACTION_ENTER(has('exit'), wait, animated) : ''}${has('exit') ? ACTION_EXIT(animated) : ''}${wait ? ACTION_EXITING : ''}  });\n`);
  const teardown = [listens && '      for (const stop of stops) stop();', has('exit') && '      // removed while its exit plays (the component around it went): the exit stops with it\n      leaving?.stop();'].filter((x): x is string => !!x);
  parts.push(`  return {
    update(next: MotionProps) {
      const before = JSON.stringify(resolve(props.animate)?.values ?? null);
      props = next;
      if (JSON.stringify(resolve(props.animate)?.values ?? null) !== before) run(props.animate, props.onAnimationComplete);
    },${teardown.length ? `\n    destroy() {\n${teardown.join('\n')}\n    },` : ''}
  };
}
`);
  if (has('enter')) parts.push(ENTER);
  if (has('exit')) parts.push(EXIT);
  return parts.join('');
}

/** What each conversion's motion elements use (keyed by the conversion's diagnostics list, one per target run). */
const used = new WeakMap<object, Set<MotionFeature>>();

/** Records that a component of the conversion uses the action, with these features. */
export function useMotionHelper(conversion: object, features: Iterable<MotionFeature>): void {
  const set = used.get(conversion) ?? new Set<MotionFeature>();
  for (const f of features) set.add(f);
  used.set(conversion, set);
}

/** The helper file, when a component of the conversion animates; nothing otherwise. */
export function motionHelperFiles(conversion: object, path: string): EmittedFile[] {
  const features = used.get(conversion);
  return features ? [{ path, contents: motionHelperSource(features), kind: 'module' }] : [];
}
