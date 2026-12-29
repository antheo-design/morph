import { use, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Dimensions, StyleSheet, Text, View, type GestureResponderEvent, type HostInstance, type LayoutChangeEvent } from 'react-native';
import { createAnimatedComponent, useAnimatedProps, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import type { Depth } from './look-deep';
import type { Turning } from './look-depth';
import { MotionParent, MotionSettingsContext, PresenceContext, useStill } from './motion-config';
import { watchView } from './motion-in-view';
import { MotionNode, type NodeSettings } from './motion-node';
import type { ShapeFacts } from './motion-path';
import { useFollowed } from './motion-ref';
import { deepStyle, isShorthand, nativeStyle, turnOf, type MotionValues, type Step } from './motion-style';
import type { useLayoutMoves } from './motion-layout';
import type { Softness } from './motion-soft';
import type { DragProps, LayoutProps, MotionProps, OnMotion, WithMotion } from './motion-types';
import { inheriting } from './motion-transition';
import { isMotionValue, type MotionValue } from './motion-value';
import { Content } from './text-content';

type Style = { [name: string]: any };
type Rest = { [name: string]: any };

/** The motion element a view belongs to, for `useAnimate`, which is given the view. */
const nodes = new WeakMap<object, MotionNode>();
export const nodeOf = (view: object | null | undefined): MotionNode | undefined => (view ? nodes.get(view) : undefined);

/** Motion's props that say nothing on a phone, or do not move yet. */
const LEFT_OUT = /^(?:whileHover|onHover(?:Start|End)|layout(?:Dependency|Scroll|Root))$/;

/** What a box says about its content rather than about itself. */
const INSIDE = /^(?:padding|gap$|rowGap$|columnGap$|flexDirection$|flexWrap$|alignItems$|alignContent$|justifyContent$)/;

export interface MotionOptions {
  /** puts its content in a box of its own, whose size is known while the element is on its way to `auto` */
  measures?: boolean;
  /** for a shape of an SVG, which shows Motion's values as attributes: it has no style of its own */
  shape?: ShapeRules;
  /** `useLayoutMoves` of motion-layout, for an element with `layout` or `layoutId` */
  layout?: typeof useLayoutMoves;
  /** `softly(…)` of motion-soft, for an element whose `filter` moves */
  soft?: (Host: ComponentType<any>) => ComponentType<any>;
  /** `DragSurface` of motion-drag, for an element that is dragged or listens to a finger that moves */
  drag?: ComponentType<{ node: MotionNode; props: DragProps; view: RefObject<HostInstance | null>; isPresent: boolean; children: ReactElement }>;
}

/** What `layout` and `layoutId` come with. */
const LAYS = /^(?:layout(?:Id|Crossfade)?|onLayoutAnimation(?:Start|Complete))$/;
/** What `drag` and `onPan` come with. */
const DRAGS = /^(?:drag[A-Z]?\w*|on(?:Drag\w*|Pan\w*|DirectionLock|MeasureDragConstraints))$/;

export interface ShapeRules {
  /** a worklet */
  props: (values: MotionValues, facts: ShapeFacts) => { [name: string]: unknown };
  facts: (attributes: Rest) => ShapeFacts;
  /** its transform before anything has moved */
  transform: (values: MotionValues, facts: ShapeFacts) => number[];
}

/**
 * Words are in a Text by the time a motion element gets them, or the host is one itself: its children are elements. Only a
 * host that wraps its own words, such as a Button, is given them bare.
 */
type Given = Omit<WithMotion<object>, 'children'> & Rest & { children?: ReactElement };

type Shared = { [key: string]: SharedValue<any> };

function readAll(values: Shared): MotionValues {
  'worklet';
  const now: MotionValues = {};
  for (const key of Object.keys(values)) now[key] = values[key]?.value;
  return now;
}

/** What a host is given so that the values show on it: a style that moves, or for a shape attributes that do. */
type UseMoving = (values: Shared, transform: readonly Step[] | null, facts: ShapeFacts | null, origin: any, depth: Depth | null) => Rest;
const useMovingStyle: UseMoving = (values, transform, _facts, origin, depth) => {
  const { width, height } = Dimensions.get('window');
  const turning = useMemo((): Turning | null => (depth ? { values, own: transform, origin, window: { width, height }, turn: turnOf } : null), [!depth, values, transform, origin, width, height]);
  const { chain = null, turns = false, isSorted = false, tell } = depth ?? {};
  useLayoutEffect(() => {
    if (turns && turning) tell?.(turning);
  }, [turns, turning, tell]);
  const style = useAnimatedStyle(() => {
    const now = nativeStyle(readAll(values), transform, { width, height });
    return turning ? deepStyle(now, turning, chain, turns, isSorted) : now;
  });
  return { style };
};
const movingProps = ({ props }: ShapeRules): UseMoving => {
  return function useMovingProps(values, _transform, facts) {
    return { animatedProps: useAnimatedProps(() => (facts ? props(readAll(values), facts) : {})) };
  };
};

/** The point a finger is at, as Motion hands it to `onTap`. */
const pointOf = ({ nativeEvent }: GestureResponderEvent): { point: { x: number; y: number } } => ({ point: { x: nativeEvent.pageX, y: nativeEvent.pageY } });

/**
 * A component with Motion's props: `const MotionCard = createMotion(Card)`. It takes `initial`, `animate`, `exit`,
 * `variants`, `transition`, `whileTap` and the rest as motion.div does, and `style` can hold motion values and the short
 * names `x`, `scale` and `rotate`. The animations run on the UI thread, with Motion's own springs and curves.
 */
export function createMotion<P extends object>(Host: ComponentType<P>, { shape, measures = false, layout: useMoves, soft, drag: Surface }: MotionOptions = {}): (props: OnMotion<P>) => ReactNode {
  const Shown = soft ? soft(Host) : (Host as ComponentType<any>);
  const isSoft = Shown !== Host;
  const Animated = createAnimatedComponent(Shown) as ComponentType<Rest>;
  const useMoving = shape ? movingProps(shape) : useMovingStyle;

  function MotionElement(all: OnMotion<P>): ReactNode {
    const { initial, animate, exit, whileTap, whileFocus, whileInView, whileDrag, viewport, variants, transition, custom, inherit, onAnimationStart, onAnimationComplete, onTap, onTapStart, onTapCancel, onViewportEnter, onViewportLeave, style, ref, children, depth = null, ...others } = all as Given & { depth?: Depth | null };
    const rest = Object.fromEntries(Object.entries(others as Rest).filter(([name]) => !LEFT_OUT.test(name) && !DRAGS.test(name) && !LAYS.test(name))) as Rest;
    const drags: DragProps = Surface ? Object.fromEntries(Object.entries(others as Rest).filter(([name]) => DRAGS.test(name))) : {};
    const lays: LayoutProps = useMoves ? Object.fromEntries(Object.entries(others as Rest).filter(([name]) => LAYS.test(name))) : {};
    const props: MotionProps = { ...drags, ...lays, initial, animate, exit, whileTap, whileFocus, whileInView, whileDrag, variants, transition, custom, inherit, onAnimationStart, onAnimationComplete } as MotionProps;

    const [isPressed, setPressed] = useState(false);
    const asks = typeof style === 'function';
    const given = named(StyleSheet.flatten(asks ? (style as (state: { pressed: boolean }) => Style)({ pressed: isPressed }) : (style as Style)) ?? {});
    const plain: Style = {};
    for (const [key, value] of Object.entries(given as Style)) if (!isMotionValue(value) && !isShorthand(key)) plain[key] = value;

    const outside = use(MotionParent);
    const parent = outside?.node ?? null;
    const around = use(MotionSettingsContext);
    const still = useStill();
    const presence = use(PresenceContext);
    // what a shape looks like stands in its attributes
    const settings: NodeSettings = { props, style: (shape ? { ...rest, ...given } : given) as Style, transition: around.transition, still, presence: { initial: presence?.initial !== false, custom: presence?.custom } };
    const [node] = useState(() => new MotionNode(parent, settings));

    // the values on the UI thread, as one object that is another one only when there is a new value
    const [version, setVersion] = useState(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const values = useMemo((): Shared => Object.fromEntries([...node.cells].flatMap(([key, cell]) => (isSoft && key === 'filter' ? [] : [[key, cell.shared]]))), [node, version]);
    const transform = useSame(plain['transform'] ?? null);
    const facts = useSame(shape ? shape.facts({ ...rest, ...given }) : null);
    const moving = useMoving(values, transform, facts, useSame(plain['transformOrigin']), depth);
    const [turned] = useState(() => (shape && facts && node.isTurned() ? shape.transform(node.start(), facts) : null));

    const softness: Softness | null = isSoft ? { cell: node.cells.get('filter')?.shared, first: node.start()['filter'] } : null;

    const view = useRef<HostInstance>(null);
    const follow = useFollowed(ref);
    const take = useCallback(
      (instance: HostInstance | null) => {
        follow(instance);
        view.current = instance;
        node.view = instance as MotionNode['view'];
        if (instance) nodes.set(instance, node);
      },
      [node, follow],
    );

    // a side that goes to `auto` goes to the size of the content, which a box inside it has whatever the outside does
    const measured = useRef<{ sizes: { width: number; height: number } | null; waiting: (() => void)[] }>({ sizes: null, waiting: [] });
    const border = (...sides: string[]): number => sides.reduce((sum, side) => sum + ((plain[`border${side}Width`] as number | undefined) ?? (plain['borderWidth'] as number | undefined) ?? 0), 0);
    const edges = { width: border('Left', 'Right'), height: border('Top', 'Bottom') };
    node.natural = (key, then) => {
      if (!measures) return then(null);
      const tell = (): void => then((measured.current.sizes?.[key] ?? 0) + edges[key]);
      if (measured.current.sizes) tell();
      else measured.current.waiting.push(tell);
    };
    const onContent = ({ nativeEvent: { layout } }: LayoutChangeEvent): void => {
      measured.current.sizes = { width: layout.width, height: layout.height };
      for (const tell of measured.current.waiting.splice(0)) tell();
    };

    useLayoutEffect(() => {
      node.onNewValue = () => setVersion((n) => n + 1);
      node.update(settings);
    });
    useLayoutEffect(() => node.mount(), [node, animate !== null && typeof animate === 'object' && 'start' in animate ? animate : null]);
    useEffect(() => void node.react());

    const id = useId();
    const isPresent = presence?.isPresent ?? true;
    // the option is one of the component, so every render of it calls the same hooks
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const moves = useMoves?.(node, lays, view, inheriting(transition, around.transition) ?? around.transition, { still, isPresent, drags: !!drags.drag });
    const goBack = useRef(moves?.leave);
    goBack.current = moves?.leave;
    const register = presence?.register;
    const leave = useRef(presence?.onExitComplete);
    leave.current = presence?.onExitComplete;
    useEffect(() => register?.(id), [register, id]);
    useEffect(() => {
      const moved = node.turn('exit', !isPresent);
      if (!isPresent) void Promise.all([moved, goBack.current?.()]).then(() => leave.current?.(id));
    }, [node, isPresent, id]);

    // the outermost element of what leaves stands apart from then on, where it was: the others close the gap
    const pops = !!presence?.pops && !isPresent && outside?.presence !== presence.id;
    const [popped, setPopped] = useState<Style | null>(null);
    useLayoutEffect(() => {
      const box = view.current;
      setPopped(pops && box ? { position: 'absolute', left: box.offsetLeft, top: box.offsetTop, width: box.offsetWidth, height: box.offsetHeight } : null);
    }, [pops]);

    const watches = !!(whileInView || onViewportEnter || onViewportLeave);
    const seen = useRef({ onViewportEnter, onViewportLeave });
    seen.current = { onViewportEnter, onViewportLeave };
    const { root, once, margin, amount } = viewport ?? {};
    useEffect(() => {
      if (!watches || !view.current) return undefined;
      return watchView(view.current, { ...(root ? { root } : {}), once: !!once, ...(margin ? { margin } : {}), ...(amount === undefined ? {} : { amount }) }, (isInView) => {
        void node.turn('whileInView', isInView);
        if (isInView) seen.current.onViewportEnter?.();
        else seen.current.onViewportLeave?.();
      });
    }, [node, watches, root, once, margin, amount]);

    const touches =
      whileTap || onTap || onTapStart || onTapCancel
        ? {
            onTouchStart: (event: GestureResponderEvent) => {
              rest['onTouchStart']?.(event);
              if (rest['disabled']) return;
              void node.turn('whileTap', true);
              onTapStart?.(event, pointOf(event));
            },
            onTouchEnd: (event: GestureResponderEvent) => {
              rest['onTouchEnd']?.(event);
              if (!node.isOn('whileTap')) return;
              void node.turn('whileTap', false);
              const box = view.current?.getBoundingClientRect();
              const { point } = pointOf(event);
              const isInside = !box || (point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom);
              (isInside ? onTap : onTapCancel)?.(event, { point });
            },
            onTouchCancel: (event: GestureResponderEvent) => {
              rest['onTouchCancel']?.(event);
              // a drag takes the touch from the view, which stays pressed until the finger has gone
              node.whenFree(() => {
                if (!node.isOn('whileTap')) return;
                void node.turn('whileTap', false);
                onTapCancel?.(event, pointOf(event));
              });
            },
          }
        : null;
    const pressed = asks
      ? {
          onPressIn: (event: GestureResponderEvent) => {
            setPressed(true);
            rest['onPressIn']?.(event);
          },
          onPressOut: (event: GestureResponderEvent) => {
            setPressed(false);
            rest['onPressOut']?.(event);
          },
        }
      : null;
    const focus = whileFocus
      ? {
          onFocus: (event: unknown) => {
            void node.turn('whileFocus', true);
            rest['onFocus']?.(event);
          },
          onBlur: (event: unknown) => {
            void node.turn('whileFocus', false);
            rest['onBlur']?.(event);
          },
        }
      : null;

    const labels = JSON.stringify([initial, animate, whileTap, whileInView, whileFocus, whileDrag, exit].map((label) => (typeof label === 'string' || Array.isArray(label) ? label : label === false)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const context = useMemo(() => ({ node, presence: presence?.id }), [node, presence?.id, labels]);
    const box = measures ? parted(plain) : { outside: plain, inside: null };
    const shown = (
      <Animated {...rest} {...touches} {...pressed} {...focus} {...(turned ? { transform: turned } : {})} {...moves?.props} {...(softness ? { softness } : {})} {...moving} ref={take} style={shape ? box.outside : [box.outside, popped, moving.style]}>
        {box.inside && children !== undefined ? <View style={box.inside} onLayout={onContent}><Content style={rest['textStyle']} row={!!rest['row']}>{children}</Content></View> : children}
      </Animated>
    );
    return <MotionParent value={context}>{Surface ? <Surface node={node} props={drags} view={view} isPresent={isPresent}>{shown}</Surface> : shown}</MotionParent>;
  }
  MotionElement.displayName = `Motion(${(Host as { displayName?: string }).displayName ?? Host.name ?? 'Component'})`;
  return MotionElement;
}

/** Shows a motion value as text. Only this is drawn again when the value changes, not the component it is in. */
export function MotionNumber({ value }: { value: MotionValue<number> | MotionValue<string> | MotionValue<number | string> }): ReactNode {
  const [shown, setShown] = useState<number | string>(() => value.get());
  useLayoutEffect(() => {
    setShown(value.get());
    return (value as MotionValue<number | string>).on('change', setShown);
  }, [value]);
  return <Text>{shown}</Text>;
}

/** A style with a motion value for `background`, which on a phone is that of its colour. */
function named(style: Style): Style {
  const { background, ...rest } = style;
  return isMotionValue(background) ? { ...rest, backgroundColor: background } : style;
}

/** A style in two: what the outside of a box looks like, and how its content stands in it. */
function parted(style: Style): { outside: Style; inside: Style } {
  const outside: Style = {};
  const inside: Style = { flexShrink: 0 };
  for (const [key, value] of Object.entries(style)) (INSIDE.test(key) ? inside : outside)[key] = value;
  return { outside, inside };
}

/** The value of before when this one says the same, so that a worklet is not made again for nothing. */
function useSame<T>(value: T): T {
  const kept = useRef(value);
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value;
  return kept.current;
}
