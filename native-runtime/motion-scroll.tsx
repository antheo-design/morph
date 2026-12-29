import { createContext, use, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type ReactNode, type Ref, type RefObject } from 'react';
import { useWindowDimensions, type HostInstance, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from 'react-native';
import Animated, { makeMutable, useAnimatedReaction, useAnimatedScrollHandler, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { attach } from './element-ref';
import { useMotionValue } from './motion-hooks';
import { meetingOf, progressOf, type Axis, type ScrollOffset } from './motion-offsets';
import type { MotionValue } from './motion-value';

interface Scrolled {
  x: Axis;
  y: Axis;
}

/** What scrolls, as `useScroll` finds it: by the ref of the scroll view, or by standing in it. */
export interface Scroller {
  state: SharedValue<Scrolled>;
  view: HostInstance | null;
  /** the box in it that holds what it scrolls */
  content: () => HostInstance | null;
  /** it goes across, and not down */
  isAcross: boolean;
  /** the one it stands in itself */
  around: Scroller | null;
  /** told when the content or the scroll view gets another size */
  resized: Set<() => void>;
}

const scrollers = new WeakMap<object, Scroller>();
const Around = createContext<Scroller | null>(null);
export const NOWHERE: Axis = { at: 0, content: 0, seen: 0 };

function put(state: SharedValue<Scrolled>, part: 'content' | 'seen', width: number, height: number): void {
  'worklet';
  const { x, y } = state.value;
  state.value = { x: { ...x, [part]: width }, y: { ...y, [part]: height } };
}

/** Those of a ScrollView, whose style may also move: by a transition, or by a style of Reanimated. */
export type MotionScrollProps = Omit<ScrollViewProps, 'style' | 'onScroll'> & {
  ref?: Ref<any>;
  style?: ComponentProps<typeof Animated.ScrollView>['style'];
  onScroll?: ScrollViewProps['onScroll'];
};

/**
 * A ScrollView that `useScroll` can follow: by its ref (`useScroll({ container: ref })`), or from any component in it
 * (`useScroll()`). Put a screen in one for what follows the page on the web.
 */
export function MotionScroll(all: MotionScrollProps): ReactNode {
  // words are in a Text by the time they come here: what it scrolls are elements
  const { ref, onLayout, onContentSizeChange, onScroll, children, ...props } = all as Omit<MotionScrollProps, 'children'> & { children?: ReactElement };
  const outer = use(Around);
  const [scroller] = useState((): Scroller => {
    const made: Scroller = { state: makeMutable<Scrolled>({ x: NOWHERE, y: NOWHERE }), view: null, content: () => contentOf(made.view), isAcross: false, around: null, resized: new Set() };
    return made;
  });
  scroller.isAcross = props.horizontal === true;
  scroller.around = outer;
  const { state } = scroller;
  const hear = useRef(onScroll);
  hear.current = onScroll;
  const [tell] = useState(() => (event: NativeScrollEvent) => hear.current?.({ nativeEvent: event, currentTarget: scroller.view, target: scroller.view, preventDefault: nothing, stopPropagation: nothing } as unknown as NativeSyntheticEvent<NativeScrollEvent>));
  const isHeard = onScroll !== undefined;
  const follow = useAnimatedScrollHandler((event) => {
    const { x, y } = state.value;
    state.value = { x: { ...x, at: event.contentOffset.x }, y: { ...y, at: event.contentOffset.y } };
    if (isHeard) scheduleOnRN(tell, event);
  });
  const detach = useRef<(() => void) | null>(null);
  const [take] = useState(() => (view: any) => {
    detach.current?.();
    detach.current = view ? attach(given.current, view) : null;
    scroller.view = view;
    if (view) scrollers.set(view, scroller);
  });
  const given = useRef(ref);
  given.current = ref;
  const resize = (part: 'content' | 'seen', width: number, height: number): void => {
    scheduleOnUI(put, state, part, width, height);
    for (const tell of scroller.resized) tell();
  };
  return (
    <Around value={scroller}>
      <Animated.ScrollView
        scrollEventThrottle={16}
        {...props}
        ref={take}
        onScroll={follow}
        onLayout={(event) => {
          onLayout?.(event);
          resize('seen', event.nativeEvent.layout.width, event.nativeEvent.layout.height);
        }}
        onContentSizeChange={(width, height) => {
          onContentSizeChange?.(width, height);
          resize('content', width, height);
        }}
      >
        {children}
      </Animated.ScrollView>
    </Around>
  );
}

const nothing = (): void => undefined;

/** The box a ScrollView puts around its children. */
const contentOf = (view: HostInstance | null): HostInstance | null => (view as { getInnerViewRef?: () => HostInstance | null } | null)?.getInnerViewRef?.() ?? null;

/** The scroll view around a component that goes across, or down. */
export function useScrollerOf(axis: 'x' | 'y'): Scroller | null {
  let at = use(Around);
  while (at && at.isAcross !== (axis === 'x')) at = at.around;
  return at;
}

export type { ScrollOffset };

export interface ScrollOptions {
  container?: RefObject<HostInstance | null>;
  /** what is followed on its way through the container; without one it is the whole content */
  target?: RefObject<HostInstance | null>;
  offset?: readonly ScrollOffset[];
}

export interface ScrollValues {
  scrollX: MotionValue<number>;
  scrollY: MotionValue<number>;
  /** from 0 to 1 */
  scrollXProgress: MotionValue<number>;
  scrollYProgress: MotionValue<number>;
}

/** Where the target is in the content, for both axes; null while it is the content itself. */
interface Place {
  x: { at: number; size: number };
  y: { at: number; size: number };
}

const isSame = (a: Place | null, b: Place | null): boolean => JSON.stringify(a) === JSON.stringify(b);

function placeIn(scroller: Scroller, target: HostInstance): Place | null {
  const around = scroller.view?.getBoundingClientRect();
  if (!around) return null;
  const box = target.getBoundingClientRect();
  const { x, y } = scroller.state.value;
  return { x: { at: box.left - around.left + x.at, size: box.width }, y: { at: box.top - around.top + y.at, size: box.height } };
}

/** The scroll view a view stands in. */
function scrollerAround(view: HostInstance): Scroller | null {
  let at: { parentNode?: unknown } | null = view as unknown as { parentNode?: unknown };
  while (at) {
    const found = scrollers.get(at);
    if (found) return found;
    at = (at.parentNode ?? null) as { parentNode?: unknown } | null;
  }
  return null;
}

/**
 * Motion's `useScroll`: how far a scroll view is scrolled, and how far a target is on its way through it, as motion values
 * that move on the UI thread. The scroll view is a MotionScroll: the one of `container`, else the one around the target or
 * around the component.
 */
export function useScroll({ container, target, offset }: ScrollOptions = {}): ScrollValues {
  const values = { scrollX: useMotionValue(0), scrollY: useMotionValue(0), scrollXProgress: useMotionValue(0), scrollYProgress: useMotionValue(0) };
  const around = use(Around);
  const [scroller, setScroller] = useState<Scroller | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  useEffect(() => {
    const view = target?.current ?? null;
    const found = container ? (container.current && scrollers.get(container.current)) : ((view && scrollerAround(view)) ?? around);
    setScroller(found ?? null);
    if (!found || !view) return undefined;
    const measure = (): void => setPlace((before) => {
      const now = placeIn(found, view);
      return isSame(before, now) ? before : now;
    });
    measure();
    found.resized.add(measure);
    return () => void found.resized.delete(measure);
  }, [container, target, around]);
  const said = JSON.stringify(offset ?? ['start start', 'end end']);
  const window = useWindowDimensions();
  const meetings = useMemo(() => (JSON.parse(said) as ScrollOffset[]).map((one) => meetingOf(one, window)), [said, window]);
  const [none] = useState(() => makeMutable<Scrolled>({ x: NOWHERE, y: NOWHERE }));
  const state = scroller?.state ?? none;
  const { scrollX, scrollY, scrollXProgress, scrollYProgress } = values;
  useAnimatedReaction(
    () => state.value,
    ({ x, y }) => {
      scrollX.set(x.at);
      scrollY.set(y.at);
      scrollXProgress.set(progressOf(x, place?.x ?? null, meetings));
      scrollYProgress.set(progressOf(y, place?.y ?? null, meetings));
    },
    [state, place, meetings],
  );
  return values;
}
