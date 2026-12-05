import * as t from '@babel/types';
import type { AttrNode, ElementNode, ScriptItem } from '../../ir/model.js';

/**
 * Framer Motion's `layout`, `layoutId` and `drag` props on Svelte and Angular (Vue's motion-v has its own). Both targets
 * play them with the framework-free `motion` package's own engines, the ones React's motion components use:
 * `animateLayout` (motion-dom's projection: measure before the update, invert, animate to the new box, with the
 * scale correction of corners and children) and `drag` (motion-dom's VisualElementDragControls). This file reads an
 * element's props into the params its target's helper takes, and says what is not played.
 */

/** The layout props the helper plays. */
export const LAYOUT_PROPS: ReadonlySet<string> = new Set(['layout', 'layoutId']);

/** The drag props the helper plays, by their React name, with the `drag()` option each becomes. */
export const DRAG_PROPS: ReadonlyMap<string, string> = new Map([
  ['drag', 'axis'],
  ['dragConstraints', 'constraints'],
  ['dragElastic', 'elastic'],
  ['dragMomentum', 'momentum'],
  ['dragTransition', 'transition'],
  ['dragSnapToOrigin', 'snapToOrigin'],
  ['dragDirectionLock', 'directionLock'],
  ['dragPropagation', 'propagation'],
  ['whileDrag', 'whileDrag'],
  ['onDragStart', 'onStart'],
  ['onDrag', 'onMove'],
  ['onDragEnd', 'onEnd'],
  ['onDirectionLock', 'onDirectionLock'],
  ['onDragTransitionEnd', 'onTransitionEnd'],
]);

/** The style values motion's projection corrects while it scales an element (motion-dom's scaleCorrectors). */
const SCALE_CORRECTED: ReadonlySet<string> = new Set(['borderRadius', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius', 'boxShadow']);

/** Whether the helper plays this Framer prop (the emitters' "not converted" warnings skip it). */
export function playsLayoutOrDrag(name: string): boolean {
  return LAYOUT_PROPS.has(name) || DRAG_PROPS.has(name);
}

/** What a conversion's elements ask of the helper: layout animations, drag, the whileDrag state. */
export type LayoutFeature = 'layout' | 'drag' | 'whileDrag';

export interface LayoutDragParams {
  /** `{ layout, layoutId, transition }`, when the element has `layout` or `layoutId` */
  layout: t.ObjectExpression | null;
  /** `{ drag, dragConstraints, …, onDragEnd }` (React's names), when the element has `drag` */
  drag: t.ObjectExpression | null;
  features: LayoutFeature[];
  /** what is not played as React plays it, each with its source line */
  warnings: { message: string; line: number | undefined; of: 'layout' | 'drag' }[];
}

/** A value that cannot change after the element is created: a literal, or an object or array of literals. */
function constant(e: t.Expression): boolean {
  if (t.isStringLiteral(e) || t.isNumericLiteral(e) || t.isBooleanLiteral(e) || t.isNullLiteral(e)) return true;
  if (t.isUnaryExpression(e, { operator: '-' })) return t.isNumericLiteral(e.argument);
  if (t.isObjectExpression(e)) return e.properties.every((p) => t.isObjectProperty(p) && !p.computed && t.isExpression(p.value) && constant(p.value));
  if (t.isArrayExpression(e)) return e.elements.every((x) => !!x && t.isExpression(x) && constant(x));
  return false;
}

/**
 * A motion element's layout and drag props as the helper's params, with what is not played the same. `items`: the
 * script of the component that renders it (an update it makes outside an event is not animated).
 */
export function layoutDragParams(n: ElementNode, items: readonly ScriptItem[]): LayoutDragParams {
  const motion = n.motion ?? {};
  const tag = n.tag;
  const style = n.attrs.find((a): a is Extract<AttrNode, { kind: 'style' }> => a.kind === 'style')?.expr;
  const warnings: LayoutDragParams['warnings'] = [];
  const features: LayoutFeature[] = [];
  const prop = (name: string, value: t.Expression): t.ObjectProperty => t.objectProperty(t.identifier(name), value);
  const line = (e: t.Expression): number | undefined => e.loc?.start.line;
  let layout: t.ObjectExpression | null = null;
  const layoutProps = Object.entries(motion).filter(([name]) => LAYOUT_PROPS.has(name));
  if (layoutProps.length) {
    const props = layoutProps.map(([name, value]) => prop(name, value));
    if (motion.transition) props.push(prop('transition', motion.transition));
    // the values of its `style` React corrects while the element is scaled (its corners, its shadow)
    const corrected = t.isObjectExpression(style) ? style.properties.flatMap((p) => (t.isObjectProperty(p) && !p.computed && t.isExpression(p.value) && SCALE_CORRECTED.has(t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : '') ? [p] : [])) : [];
    if (corrected.length) props.push(prop('corrected', t.objectExpression(corrected)));
    else if (style && !t.isObjectExpression(style)) warnings.push({ message: `<motion.${tag}>: while its layout animation scales it, React corrects the corners and shadow its style sets; they are corrected here only when written in the element's style={{ … }}.`, line: line(style), of: 'layout' });
    layout = t.objectExpression(props);
    features.push('layout');
    const outside = layoutUpdatesOutsideEvents(items);
    if (outside) warnings.push({ message: `<motion.${tag}>: its component also updates from ${outside}; a layout change made there is not animated (the converted element animates the updates a click, key, pointer press, input or change makes; React animates every re-render).`, line: layoutProps[0]?.[1].loc?.start.line ?? elementLine(n), of: 'layout' });
  }
  let drag: t.ObjectExpression | null = null;
  // whileDrag as values only (a variant label is reported below and left out)
  const dragProps = Object.entries(motion).filter(([name, value]) => DRAG_PROPS.has(name) && (name !== 'whileDrag' || t.isObjectExpression(value)));
  if (motion.drag && !t.isBooleanLiteral(motion.drag, { value: false })) {
    drag = t.objectExpression(dragProps.map(([name, value]) => prop(name, value)));
    features.push('drag');
    if (motion.whileDrag && t.isObjectExpression(motion.whileDrag)) features.push('whileDrag');
    // drag() takes its options once: a value that can change after the element is created is read once
    for (const [name, value] of dragProps) {
      if (/^on[A-Z]/.test(name) || constant(value) || t.isIdentifier(value)) continue;
      warnings.push({ message: `<motion.${tag}>: ${name} is read when the element is created; React follows its later values, the converted element keeps the first.`, line: line(value), of: 'drag' });
    }
    if (motion.whileDrag && !t.isObjectExpression(motion.whileDrag)) warnings.push({ message: `<motion.${tag}>: whileDrag is played only when it is written as values (an object); a variant label is not played.`, line: line(motion.whileDrag), of: 'drag' });
  }
  // the drag props without `drag` (or with drag={false}): React does not drag the element either, nothing is emitted
  return { layout, drag, features, warnings };
}

/** What each conversion's elements use (keyed by the conversion's diagnostics list, one per target run). */
const used = new WeakMap<object, Set<LayoutFeature>>();

/** Records that a component of the conversion uses the helper, with these features. */
export function useLayoutHelper(conversion: object, features: Iterable<LayoutFeature>): void {
  const set = used.get(conversion) ?? new Set<LayoutFeature>();
  for (const f of features) set.add(f);
  used.set(conversion, set);
}

/** The features the conversion's elements use, or null when none uses the helper. */
export function layoutHelperFeatures(conversion: object): ReadonlySet<LayoutFeature> | null {
  return used.get(conversion) ?? null;
}

/** The helper's props types (React's names), with only the features used. */
export function layoutPropsTypes(features: ReadonlySet<LayoutFeature>): string {
  const parts: string[] = [];
  if (features.has('layout')) {
    parts.push(`/** An element's layout props, as React wrote them. */
export interface LayoutProps {
  layout?: boolean | 'position' | 'size' | 'preserve-aspect' | 'x' | 'y';
  layoutId?: string;
  transition?: Transition;
  /** the values of its style that motion corrects while it scales the element (corners, shadow), as React reads them */
  corrected?: Record<string, string | number>;
}
`);
  }
  if (features.has('drag')) {
    parts.push(`/** An element's drag props, as React wrote them. */
export interface DragProps {
  drag?: boolean | 'x' | 'y';
  dragConstraints?: DragOptions['constraints'] | { readonly current: Element | null | undefined } | null;
  dragElastic?: DragOptions['elastic'];
  dragMomentum?: boolean;
  dragTransition?: DragOptions['transition'];
  dragSnapToOrigin?: DragOptions['snapToOrigin'];
  dragDirectionLock?: boolean;
  dragPropagation?: boolean;
${features.has('whileDrag') ? '  whileDrag?: TargetAndTransition;\n' : ''}  onDragStart?: DragHandler;
  onDrag?: DragHandler;
  onDragEnd?: DragHandler;
  onDirectionLock?: (axis: 'x' | 'y') => void;
  onDragTransitionEnd?: () => void;
}
`);
  }
  return parts.join('\n');
}

/**
 * The framework-free part of the layout code: the registry of layout elements and the two window listeners that make
 * an update from an event a layout animation, as React makes one. `flush`: the statement that applies the updates the
 * event's handlers made (Svelte's flushSync, Angular's ApplicationRef.tick).
 */
export function layoutCoreSource(flush: string): string {
  return `
/** The elements in the page with layout props. */
const layoutElements = new Map<HTMLElement, LayoutProps>();
/** The events React re-renders after at once (discrete events): an update one of them makes is measured before it. */
const LAYOUT_EVENTS = ['pointerdown', 'pointerup', 'click', 'keydown', 'keyup', 'input', 'change'] as const;
/** The update of the event being handled, ended once the event's handlers have run (\`flush\`: its updates applied first). */
let pending: ((flush: boolean) => void) | undefined;
let fallback: ReturnType<typeof setTimeout> | undefined;
/** true while the updates of an event are applied: an element removed then is the layout animation's business */
let committing = false;

/**
 * Each layout element's transition on its measured node (a shared one by its layoutId, for the element that takes it
 * over), and the style values React keeps among its animated values (corrected while the element is scaled).
 */
function transitions(builder: LayoutAnimationBuilder): void {
  for (const [element, props] of layoutElements) {
    const visual = visualElementStore.get(element);
    if (visual && props.corrected) Object.assign(visual.latestValues, props.corrected);
    if (!props.transition) continue;
    if (props.layoutId !== undefined) builder.shared(props.layoutId, props.transition);
    visual?.projection?.setOptions({ transition: props.transition });
  }
}

/** Before an event's handlers run (window, capture): every layout element is measured, as React measures before it re-renders. */
function measureLayout(): void {
  if (pending) return;
  let done = (): void => undefined;
  const committed = new Promise<void>((resolve) => (done = resolve));
  // the whole document is its scope: an element may take over a layoutId from anywhere in the page. An element without
  // a transition of its own takes React's default layout transition (motion-dom's defaultLayoutTransition), where
  // animateLayout's own default is motion's default for a value
  const builder = animateLayout(() => committed, { duration: 0.45, ease: [0.4, 0, 0.1, 1] });
  flushLayoutSnapshots();
  transitions(builder);
  // whether the event changes the page: one that changes nothing is no update (React does not re-render for it), and an
  // update that is none would restart the layout animations playing now
  // (a framework that applies its updates in a microtask before the event ends has its records delivered there)
  let mutated = false;
  const changes = new MutationObserver(() => (mutated = true));
  changes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  pending = (flush) => {
    pending = undefined;
    clearTimeout(fallback);
    if (flush) {
      committing = true;
      try {
        ${flush}
      } finally {
        committing = false;
      }
    }
    const changed = !flush || mutated || changes.takeRecords().length > 0;
    changes.disconnect();
    // nothing changed: motion ends the measurement without an update (its projection root is told no update ran)
    if (!changed) for (const element of layoutElements.keys()) {
      const root = visualElementStore.get(element)?.projection?.root;
      if (root) root.isUpdating = false;
    }
    // the elements the update added take their transitions before motion animates them
    transitions(builder);
    done();
  };
  // a handler that stops the event before it reaches the window: its update ends with the next timer
  fallback = setTimeout(applyLayout);
}

/** After an event's handlers ran (window, bubble): their updates are applied, then motion animates what moved. */
function applyLayout(): void {
  pending?.(true);
}

/** A layout element enters the page. */
function addLayout(element: HTMLElement, props: LayoutProps): void {
  neverReduce();
  if (!layoutElements.size) {
    for (const type of LAYOUT_EVENTS) {
      window.addEventListener(type, measureLayout, true);
      window.addEventListener(type, applyLayout);
    }
  }
  markLayout(element, props);
}

/** Its layout props, where motion's animateLayout reads them (data-layout, data-layout-id), and in the registry. */
function markLayout(element: HTMLElement, props: LayoutProps): void {
  if (props.layoutId !== undefined) element.dataset.layoutId = props.layoutId;
  else delete element.dataset.layoutId;
  if (props.layout) element.dataset.layout = String(props.layout);
  else delete element.dataset.layout;
  layoutElements.set(element, props);
}

/** A layout element leaves the page. */
function removeLayout(element: HTMLElement): void {
  layoutElements.delete(element);
  // removed by something other than an event's update (its component went): its layout animation stops with it
  if (!committing) visualElementStore.get(element)?.projection?.currentAnimation?.stop();
  if (layoutElements.size) return;
  for (const type of LAYOUT_EVENTS) {
    window.removeEventListener(type, measureLayout, true);
    window.removeEventListener(type, applyLayout);
  }
  pending?.(false);
}
`;
}

/** The drag part, framework-free: motion's drag() with React's props, whileDrag played from its start and end. */
export function dragCoreSource(whileDrag: boolean): string {
  const gesture = whileDrag
    ? `
/** Framer's resting values for the transforms and opacity, used when whileDrag ends and \`animate\` does not set them. */
const DRAG_RESTING: Record<string, string | number> = { opacity: 1, scale: 1, scaleX: 1, scaleY: 1, x: 0, y: 0, z: 0, rotate: 0, rotateX: 0, rotateY: 0, rotateZ: 0, skewX: 0, skewY: 0 };
`
    : '';
  const start = whileDrag
    ? `
      if (props.whileDrag) {
        const { transition, ...values } = props.whileDrag;
        // x and y belong to the drag itself
        delete values.x;
        delete values.y;
        const keys = Object.keys(values);
        state?.stop();
        state = animate(element, values, transition);
        back = () => {
          const computed = getComputedStyle(element);
          const resting: Record<string, string | number> = {};
          for (const key of keys) resting[key] = key in DRAG_RESTING ? DRAG_RESTING[key] : computed.getPropertyValue(key);
          state?.stop();
          state = animate(element, resting, transition);
        };
      }`
    : '';
  const end = whileDrag ? `\n      back?.();\n      back = undefined;` : '';
  const vars = whileDrag ? `\n  let state: AnimationPlaybackControls | undefined;\n  let back: (() => void) | undefined;` : '';
  const stopState = whileDrag ? '\n    state?.stop();' : '';
  return `${gesture}
/** React's drag on an element: motion's drag() (React's drag controls), its options read once, its callbacks live. */
function startDrag(element: HTMLElement, current: () => DragProps): () => void {
  const props = current();
  if (!props.drag) return () => undefined;
  neverReduce();${vars}
  const options: DragOptions = {
    axis: props.drag === 'x' || props.drag === 'y' ? props.drag : undefined,
    elastic: props.dragElastic,
    momentum: props.dragMomentum,
    transition: props.dragTransition,
    snapToOrigin: props.dragSnapToOrigin,
    directionLock: props.dragDirectionLock,
    propagation: props.dragPropagation,
    onStart: (event, info) => {
      current().onDragStart?.(event, info);${start}
    },
    onMove: (event, info) => current().onDrag?.(event, info),
    onEnd: (event, info) => {
      current().onDragEnd?.(event, info);${end}
    },
    onDirectionLock: (axis) => current().onDirectionLock?.(axis),
    onTransitionEnd: () => current().onDragTransitionEnd?.(),
  };
  // an element, or a ref to one ({ current }): motion's drag controls read a ref when the drag starts, as React's do
  // (their options type names only the element)
  Object.assign(options, { constraints: props.dragConstraints ?? undefined });
  const stop = drag(element, options);
  return () => {
    stop();${stopState}
  };
}
`;
}

/**
 * React's motion components ignore the system's reduced-motion setting unless a MotionConfig asks for it (its
 * `reducedMotion` is "never" by default). The elements motion's layout and drag engines make for an element would read
 * it through a media-query listener that is never removed; marked as already listening, they play as React plays.
 */
export const NEVER_REDUCE_SOURCE = `
/** React's motion components play whatever the reduced-motion setting (MotionConfig reducedMotion "never" by default). */
function neverReduce(): void {
  hasReducedMotionListener.current = true;
}
`;

/** The names the helper imports from \`motion\` for these features. */
export function layoutMotionImports(features: ReadonlySet<LayoutFeature>): { values: string[]; types: string[] } {
  const values = ['hasReducedMotionListener', features.has('layout') && 'animateLayout', features.has('layout') && 'flushLayoutSnapshots', features.has('layout') && 'visualElementStore', features.has('drag') && 'drag', features.has('whileDrag') && 'animate'].filter((x): x is string => !!x);
  const types = [features.has('layout') && 'LayoutAnimationBuilder', features.has('layout') && 'Transition', features.has('drag') && 'DragHandler', features.has('drag') && 'DragOptions', features.has('whileDrag') && 'TargetAndTransition', features.has('whileDrag') && 'AnimationPlaybackControls'].filter((x): x is string => !!x);
  return { values, types };
}

/**
 * The first source line of an element that the IR keeps (its props and attributes written as expressions): where a
 * bare prop (`drag`, `layout`), which carries no location of its own, is reported.
 */
export function elementLine(n: ElementNode): number | undefined {
  const lines: number[] = [];
  const add = (e: t.Node | null | undefined): void => {
    if (e?.loc) lines.push(e.loc.start.line);
  };
  for (const value of Object.values(n.motion ?? {})) add(value);
  for (const a of n.attrs) {
    if (a.kind === 'expr' || a.kind === 'spread' || a.kind === 'ref' || a.kind === 'style' || a.kind === 'html') add(a.expr);
    else if (a.kind === 'event') add(a.handler);
  }
  return lines.length ? Math.min(...lines) : undefined;
}

/** The calls that run code later, outside the event that started them. */
const LATER = new Set(['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask', 'requestIdleCallback']);

/**
 * What in a component updates outside an event of the page (an effect, a timer, a promise): a layout change made there
 * is not animated by the helper, which measures before an event's handlers run. Null when there is none.
 */
export function layoutUpdatesOutsideEvents(items: readonly ScriptItem[]): string | null {
  if (items.some((i) => i.kind === 'effect')) return 'an effect';
  let found: string | null = null;
  const seen = new Set<object>();
  const walk = (value: unknown): void => {
    if (found || !value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) return value.forEach(walk);
    if (t.isNode(value)) {
      if (t.isAwaitExpression(value)) found = 'a promise (await)';
      else if (t.isCallExpression(value) && t.isIdentifier(value.callee) && LATER.has(value.callee.name)) found = `a timer (${value.callee.name})`;
      else if (t.isCallExpression(value) && t.isMemberExpression(value.callee) && t.isIdentifier(value.callee.property, { name: 'then' })) found = 'a promise (.then)';
      if (found) return;
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'loc' && key !== 'leadingComments' && key !== 'trailingComments') walk(child);
  };
  walk(items);
  return found;
}
