import type { ReactNode, Ref, RefObject } from 'react';
import type { HostInstance, StyleProp, TextStyle, ViewStyle } from 'react-native';
import type { CSSCallbackProps, CSSStyle } from 'react-native-reanimated';
import type { Easing } from './motion-ease';
import type { InertiaOptions } from './motion-inertia';
import type { MotionScalar } from './motion-mix';
import type { MotionValue } from './motion-value';

/** How one value moves. Times are in seconds, as in Motion. */
export interface ValueTransition {
  type?: 'spring' | 'tween' | 'keyframes' | 'inertia' | 'decay' | false;
  duration?: number;
  delay?: number;
  ease?: Easing | readonly Easing[];
  times?: readonly number[];
  repeat?: number;
  repeatType?: 'loop' | 'reverse' | 'mirror';
  repeatDelay?: number;
  from?: MotionScalar;
  velocity?: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
  bounce?: number;
  visualDuration?: number;
  restSpeed?: number;
  restDelta?: number;
  power?: number;
  timeConstant?: number;
  modifyTarget?: (target: number) => number;
  min?: number;
  max?: number;
  bounceStiffness?: number;
  bounceDamping?: number;
  /** takes what it does not say itself from the transition around it */
  inherit?: boolean;
}

export type StaggerFunction = (index: number, total: number) => number;

export interface Orchestration {
  when?: false | 'beforeChildren' | 'afterChildren';
  delayChildren?: number | StaggerFunction;
  staggerChildren?: number;
  staggerDirection?: 1 | -1;
}

/** One transition for all values, or one for each by name, with `default` for the rest. */
export type Transition = ValueTransition & Orchestration & { default?: ValueTransition; layout?: ValueTransition } & { [Key in AnimatedKey]?: ValueTransition };

/** The short names Motion has for what CSS writes as a transform, and for the parts of an SVG's line. */
export interface Shorthands {
  x?: MotionScalar;
  y?: MotionScalar;
  z?: MotionScalar;
  translateX?: MotionScalar;
  translateY?: MotionScalar;
  scale?: MotionScalar;
  scaleX?: MotionScalar;
  scaleY?: MotionScalar;
  rotate?: MotionScalar;
  rotateX?: MotionScalar;
  rotateY?: MotionScalar;
  rotateZ?: MotionScalar;
  skew?: MotionScalar;
  skewX?: MotionScalar;
  skewY?: MotionScalar;
  transformPerspective?: MotionScalar;
  perspective?: MotionScalar;
  originX?: MotionScalar;
  originY?: MotionScalar;
  pathLength?: MotionScalar;
  pathOffset?: MotionScalar;
  pathSpacing?: MotionScalar;
}

type Styles = Omit<ViewStyle & TextStyle, keyof Shorthands | 'transform' | 'transformOrigin'>;
/** Names of the web in a target that a phone has something of its own for. */
type WebName = 'background' | 'visibility' | 'border';
type AnimatedKey = keyof Styles | keyof Shorthands | WebName;

/** A value to go to, or several to go through; a null stands for the value it has. */
type Animated<T> = { [K in keyof T]?: T[K] | MotionScalar | null | readonly (T[K] | MotionScalar | null)[] };

export type Target = Animated<Styles> & Animated<Shorthands> & { [key: string]: unknown };
export type TargetAndTransition = Target & { transition?: Transition; transitionEnd?: Target };
export type TargetResolver = (custom: any, current: Record<string, MotionScalar>, velocity: Record<string, number>) => TargetAndTransition | string;
export type Variant = TargetAndTransition | TargetResolver;
export type Variants = { [label: string]: Variant };
export type VariantLabels = string | string[];

/** What `useAnimationControls` gives to one or more elements. */
export interface AnimationControls {
  start: (definition: VariantLabels | TargetAndTransition | TargetResolver, transition?: Transition) => Promise<unknown>;
  set: (definition: VariantLabels | TargetAndTransition | TargetResolver) => void;
  stop: () => void;
}
export type LegacyAnimationControls = AnimationControls;

export interface ViewportOptions {
  root?: RefObject<HostInstance | null>;
  once?: boolean;
  margin?: string;
  amount?: 'some' | 'all' | number;
}

/** What draws a shape of an SVG, which stands in a style on the web. */
type Paint = 'fill' | 'fillOpacity' | 'stroke' | 'strokeWidth' | 'strokeOpacity' | 'strokeDasharray' | 'strokeDashoffset';
/** A style that can hold motion values, and Motion's short names for transforms. */
export type MotionStyle = { [K in keyof Styles]?: Styles[K] | MotionValue } & { [K in keyof Shorthands]?: Shorthands[K] | MotionValue } & { [K in Paint]?: MotionScalar | MotionValue } & { background?: MotionValue } & Pick<ViewStyle, 'transform' | 'transformOrigin'>;
export type MotionStyleProp = StyleProp<(ViewStyle & TextStyle) | CSSStyle<ViewStyle & TextStyle>> | MotionStyle | readonly MotionStyleProp[];

/** A style that asks whether a finger is on the element. */
export type PressedStyle = (state: { pressed: boolean }) => MotionStyleProp;

/** Props of Motion that say nothing on a phone, or that do not move yet. A motion element takes them and leaves them out. */
export interface LeftOut {
  /** nothing rests on a phone's screen */
  whileHover?: unknown;
  onHoverStart?: unknown;
  onHoverEnd?: unknown;
  layoutDependency?: unknown;
  layoutScroll?: boolean;
  layoutRoot?: boolean;
}

/** Motion's props for an element whose place or size changes. */
export interface LayoutProps {
  /** glides to its new place and size; `position` and `size` leave the other out */
  layout?: boolean | 'position' | 'size' | 'preserve-aspect';
  /** two elements with the same one are one that is somewhere else */
  layoutId?: string;
  layoutCrossfade?: boolean;
  onLayoutAnimationStart?: () => void;
  onLayoutAnimationComplete?: () => void;
}

export interface Point {
  x: number;
  y: number;
}

/** Where a finger is, how far it came since the last move and since it came down, and how fast it goes in points a second. */
export interface PanInfo {
  point: Point;
  delta: Point;
  offset: Point;
  velocity: Point;
}
type PanHandler = (event: any, info: PanInfo) => void;

/** How far an element can be dragged each way from its place, in points. */
export interface DragBounds {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
}

/** Motion's props for a finger that moves. */
export interface DragProps {
  drag?: boolean | 'x' | 'y';
  /** numbers from the element's own place, or a view it stays inside of */
  dragConstraints?: false | DragBounds | RefObject<HostInstance | null>;
  /** how much of the way past a limit it follows: 0 none, 1 all. Motion's default is 0.35. */
  dragElastic?: boolean | number | DragBounds;
  dragMomentum?: boolean;
  dragTransition?: InertiaOptions;
  /** keeps to the way it sets out on */
  dragDirectionLock?: boolean;
  dragSnapToOrigin?: boolean | 'x' | 'y';
  /** false: only its `dragControls` start a drag */
  dragListener?: boolean;
  dragControls?: { subscribe: (start: (event: unknown, options?: { snapToCursor?: boolean; distanceThreshold?: number }) => void) => () => void };
  onDragStart?: PanHandler;
  onDrag?: PanHandler;
  onDragEnd?: PanHandler;
  onDirectionLock?: (axis: 'x' | 'y') => void;
  onDragTransitionEnd?: () => void;
  onMeasureDragConstraints?: (bounds: Required<DragBounds>) => DragBounds | void;
  onPanSessionStart?: PanHandler;
  onPanStart?: PanHandler;
  onPan?: PanHandler;
  onPanEnd?: PanHandler;
}

export interface MotionProps extends DragProps, LayoutProps {
  initial?: boolean | VariantLabels | TargetAndTransition | TargetResolver;
  animate?: boolean | VariantLabels | TargetAndTransition | TargetResolver | AnimationControls;
  exit?: VariantLabels | TargetAndTransition | TargetResolver;
  whileTap?: VariantLabels | TargetAndTransition;
  whileFocus?: VariantLabels | TargetAndTransition;
  whileInView?: VariantLabels | TargetAndTransition;
  whileDrag?: VariantLabels | TargetAndTransition;
  viewport?: ViewportOptions;
  variants?: Variants;
  transition?: Transition;
  /** handed to variants that are functions */
  custom?: unknown;
  /** false: the variants of the elements around it do not reach it */
  inherit?: boolean;
  onAnimationStart?: (definition: unknown) => void;
  onAnimationComplete?: (definition: unknown) => void;
  onTap?: (event: any, info: { point: { x: number; y: number } }) => void;
  onTapStart?: (event: any, info: { point: { x: number; y: number } }) => void;
  onTapCancel?: (event: any, info: { point: { x: number; y: number } }) => void;
  onViewportEnter?: () => void;
  onViewportLeave?: () => void;
}

/** The props of a component with Motion's added to them. */
export type WithMotion<P> = Omit<P, keyof MotionProps | keyof LeftOut | 'style' | 'ref' | 'children'> & MotionProps & LeftOut & CSSCallbackProps & { style?: MotionStyleProp; ref?: Ref<any>; children?: ReactNode };
/** The same for the element itself, which knows of its own press. A component hands on a style, and no question. */
export type OnMotion<P> = Omit<WithMotion<P>, 'style'> & { style?: MotionStyleProp | PressedStyle };
