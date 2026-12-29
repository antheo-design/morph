import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { View, type HostInstance, type LayoutChangeEvent } from 'react-native';
import { createAnimatedComponent, makeMutable, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { attach } from './element-ref';
import { NOWHERE, useScrollerOf, type Scroller } from './motion-scroll';
import type { Axis } from './motion-offsets';
import { flatOf } from './skin-box';

export interface StickyProps {
  /** what the element is: a View when nothing is said */
  of?: ComponentType<any>;
  /** `of` is a component of Reanimated already */
  moves?: boolean;
  /** how far from each edge of what scrolls it stops */
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
  /** its `z-index`; what sticks lies over what scrolls by in any case */
  over?: number;
  /** how many boxes further out the one is that it does not leave: 1 for the box around it, 3 for a cell and its table */
  up?: number;
  style?: any;
  children?: ReactNode;
  ref?: any;
  onLayout?: (event: LayoutChangeEvent) => void;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

/** Where it stands in the content on one axis while nothing is scrolled, and the part of the content it stays in. */
interface Stand {
  at: number;
  size: number;
  from: number;
  to: number;
}

const NO_STAND: Stand = { at: 0, size: 0, from: 0, to: 0 };
const still = makeMutable({ x: NOWHERE, y: NOWHERE });

/**
 * `position: sticky`: it goes along with what scrolls until it would leave the edge it is told, and never leaves the box
 * it is in. React Native keeps only children of the ScrollView itself in place, at the top; this follows the scroll views
 * around it (`MotionScroll`) on the UI thread, so it may stand anywhere in them.
 */
export function Sticky({ of = View, moves = false, top, bottom, left, right, over = 1, up = 1, style, ref, onLayout, ...props }: StickyProps): ReactNode {
  const Host = moves ? of : animated(of);
  const [across, down] = [useScrollerOf('x'), useScrollerOf('y')];
  const [x, y] = [useSharedValue(NO_STAND), useSharedValue(NO_STAND)];
  const view = useRef<HostInstance | null>(null);
  const given = useRef(ref);
  given.current = ref;
  const [take] = useState(() => (host: HostInstance | null) => {
    if (!host) return undefined;
    view.current = host;
    const detach = attach(given.current, host);
    return () => {
      view.current = null;
      detach?.();
    };
  });
  const measure = (): void => {
    if (!view.current) return;
    if (down) y.value = standIn(down, view.current, up, 'y') ?? y.value;
    if (across) x.value = standIn(across, view.current, up, 'x') ?? x.value;
  };
  const latest = useRef(measure);
  latest.current = measure;
  useEffect(() => {
    const tell = (): void => latest.current();
    tell();
    for (const scroller of [across, down]) scroller?.resized.add(tell);
    return () => {
      for (const scroller of [across, down]) scroller?.resized.delete(tell);
    };
  }, [across, down, up]);
  const [scrolledX, scrolledY] = [across?.state ?? still, down?.state ?? still];
  const own = flatOf(style).transform;
  const turned = Array.isArray(own) ? own : NONE;
  const kept = useAnimatedStyle(() => ({
    transform: [{ translateX: shift(scrolledX.value.x, x.value, left, right) }, { translateY: shift(scrolledY.value.y, y.value, top, bottom) }, ...turned],
  }));
  return (
    <Host
      {...props}
      ref={take}
      onLayout={(event: LayoutChangeEvent) => {
        onLayout?.(event);
        measure();
      }}
      style={[style, { zIndex: over }, kept]}
    />
  );
}

const NONE: any[] = [];

/** How far it is from its place, so that it stays in sight. */
function shift(scrolled: Axis, { at, size, from, to }: Stand, start: number | undefined, end: number | undefined): number {
  'worklet';
  let by = 0;
  // the end is asked first: where both cannot be, the start wins
  if (end !== undefined && scrolled.seen > 0) by = Math.max(Math.min(0, scrolled.at + scrolled.seen - end - at - size), Math.min(0, from - at));
  if (start !== undefined) by = Math.max(by, Math.min(Math.max(0, scrolled.at + start - at), Math.max(0, to - at - size)));
  return by;
}

/** Measured without what moves it: `measureLayout` leaves transforms out. */
function standIn(scroller: Scroller, view: HostInstance, up: number, axis: 'x' | 'y'): Stand | null {
  const content = scroller.content();
  const own = content && placeOf(view, content, axis);
  if (!content || !own) return null;
  let around: HostInstance | null = view;
  for (let step = 0; step < up && around && around !== content; step++) around = ((around as unknown as { parentNode?: unknown }).parentNode as HostInstance | null | undefined) ?? null;
  const box = placeOf(around ?? content, content, axis) ?? own;
  return { ...own, from: box.at, to: box.at + box.size };
}

function placeOf(view: HostInstance, content: HostInstance, axis: 'x' | 'y'): { at: number; size: number } | null {
  let found: { at: number; size: number } | null = null;
  view.measureLayout(content, (left, top, width, height) => (found = axis === 'x' ? { at: left, size: width } : { at: top, size: height }));
  return found;
}

const made = new Map<ComponentType<any>, ComponentType<any>>();

function animated(of: ComponentType<any>): ComponentType<any> {
  let host = made.get(of);
  if (!host) made.set(of, (host = createAnimatedComponent(of) as ComponentType<any>));
  return host;
}
