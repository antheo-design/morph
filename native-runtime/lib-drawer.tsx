import { createContext, use, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { PanResponder, useWindowDimensions, type PanResponderGestureState, type ViewStyle } from 'react-native';
import { css, cubicBezier, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { MOVING } from './motion-part';
import { MovingView } from './motion-ref';
import { Close, Content as Sheet, Description, Overlay as Shade, Portal, Root as Dialog, Title, Trigger, useDialog, type ContentProps, type RootProps } from './lib-dialog';
import { Part, type Moved, type PartProps } from './lib-part';
import type { Side } from './lib-place';
import { onSide } from './lib-state';

/** vaul's Drawer: a dialog that slides in from an edge of the screen, and goes when it is dragged back there. */
export { Close, Description, Portal, Title, Trigger };

export interface DrawerProps extends RootProps {
  /** the edge it comes from, which its styles ask for as `data-[vaul-drawer-direction=…]` */
  direction?: Side;
  shouldScaleBackground?: boolean;
  /** with `false` neither the back button, a press outside nor a drag closes it */
  dismissible?: boolean;
  /** how much of itself it has to be dragged to close, as vaul counts it */
  closeThreshold?: number;
  snapPoints?: unknown[];
}

interface Drawer {
  direction: Side;
  dismissible: boolean;
  closeThreshold: number;
}

const Around = createContext<Drawer>({ direction: 'bottom', dismissible: true, closeThreshold: 0.25 });

export function Root({ direction = 'bottom', shouldScaleBackground: _scale, dismissible = true, closeThreshold = 0.25, snapPoints: _snaps, ...props }: DrawerProps): ReactNode {
  return <Around value={{ direction, dismissible, closeThreshold }}><Dialog {...props} stays={!dismissible} /></Around>;
}

export const NestedRoot = Root;

/** The way it opens and settles, and the speed in points per millisecond at which a flick closes it: vaul's own numbers. */
const SLIDE = { duration: 500, easing: Easing.bezier(0.32, 0.72, 0, 1) };
const FADES = { animationDuration: SLIDE.duration, animationTimingFunction: cubicBezier(0.32, 0.72, 0, 1) } as const;
const fades = css.create({
  in: { animationName: { from: { opacity: 0 }, to: { opacity: 1 } }, ...FADES },
  out: { animationName: { from: { opacity: 1 }, to: { opacity: 0 } }, ...FADES },
});

/** What is behind it comes and goes with it, as vaul's own style sheet says. */
export function Overlay({ style, ...props }: PartProps & { forceMount?: boolean }): ReactNode {
  return <Shade {...props} moving={MOVING} style={[({ open }) => (open ? fades.in : fades.out) as Moved<ViewStyle>, style]} state={onSide(use(Around).direction)} />;
}

const FLICK = 0.4;

/** How far a finger went towards the edge the drawer came from. */
const towards = (direction: Side, { dx, dy }: PanResponderGestureState): number => (direction === 'bottom' ? dy : direction === 'top' ? -dy : direction === 'right' ? dx : -dx);

/** Pulled the wrong way it gives a little, and less the further it is pulled. */
const held = (moved: number): number => (moved >= 0 ? moved : -8 * Math.log1p(-moved / 8));

function useSlide({ direction, dismissible, closeThreshold }: Drawer, { open, set, stay }: ReturnType<typeof useDialog>): ContentProps['view'] {
  const screen = useWindowDimensions();
  const isUpright = direction === 'top' || direction === 'bottom';
  const size = useRef(0);
  const offset = useSharedValue(isUpright ? screen.height : screen.width);
  // however it is closed, it slides out from where it is before it is gone
  useLayoutEffect(() => {
    if (!size.current) return;
    if (open) offset.value = withTiming(0, SLIDE);
    else {
      stay(SLIDE.duration);
      offset.value = withTiming(size.current, SLIDE);
    }
  }, [open, stay, offset]);
  const style = useAnimatedStyle(() => {
    const at = direction === 'top' || direction === 'left' ? -offset.value : offset.value;
    return { transform: [direction === 'top' || direction === 'bottom' ? { translateY: at } : { translateX: at }] };
  });
  const drag = useMemo(() => {
    const settle = (): void => {
      offset.value = withTiming(0, SLIDE);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // what is pressed inside keeps its touches, until the finger moves the way the drawer goes
      onMoveShouldSetPanResponder: (_event, gesture) => dismissible && Math.abs(isUpright ? gesture.dy : gesture.dx) > Math.max(6, Math.abs(isUpright ? gesture.dx : gesture.dy)),
      onPanResponderMove: (_event, gesture) => {
        if (dismissible) offset.value = held(towards(direction, gesture));
      },
      onPanResponderRelease: (_event, gesture) => {
        if (!dismissible) return;
        const moved = towards(direction, gesture);
        const speed = towards(direction, { ...gesture, dx: gesture.vx, dy: gesture.vy });
        settle();
        if (moved > 0 && (speed >= FLICK || moved >= size.current * closeThreshold)) set(false);
      },
      onPanResponderTerminate: settle,
    });
  }, [closeThreshold, direction, dismissible, isUpright, offset, set]);
  return {
    as: MovingView,
    props: {
      ...drag.panHandlers,
      onLayout: ({ nativeEvent: { layout } }) => {
        const isFirst = size.current === 0;
        size.current = isUpright ? layout.height : layout.width;
        if (!isFirst) return;
        offset.value = size.current;
        offset.value = withTiming(0, SLIDE);
      },
    },
    style,
  };
}

function Sliding(props: ContentProps): ReactNode {
  const drawer = use(Around);
  const dialog = useDialog();
  const view = useSlide(drawer, dialog);
  return <Sheet {...props} view={view} state={onSide(drawer.direction)} />;
}

export function Content(props: ContentProps): ReactNode {
  // each time it opens it slides in from the start
  return useDialog().isThere || props.forceMount ? <Sliding {...props} /> : null;
}

export function Handle(props: PartProps & { preventCycle?: boolean }): ReactNode {
  return <Part {...props} accessible={false} base={{ width: 32, height: 5, borderRadius: 16, backgroundColor: '#e2e2e4', opacity: 0.7, alignSelf: 'center' }} />;
}

/** vaul's own name for the whole: `<Drawer.Root>`, `<Drawer.Content>`. */
export const Drawer = Object.assign((props: Parameters<typeof Root>[0]) => <Root {...props} />, { Root, NestedRoot, Trigger, Portal, Overlay, Content, Title, Description, Close, Handle });
