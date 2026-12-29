import { useEffect, useRef, useState, type ComponentType, type ReactElement, type ReactNode } from 'react';
import { ScrollView, type HostInstance, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { attach } from './element-ref';

export interface SnapScrollProps {
  /** what scrolls: a ScrollView when nothing is said */
  of?: ComponentType<any>;
  /** `scroll-snap-align` of what is in it; without one it scrolls freely */
  align?: 'start' | 'center' | 'end';
  /** `scroll-padding` of the box and `scroll-margin` of its children, added up, on the side they begin and the one they end */
  before?: number;
  after?: number;
  /** the padding at each side of what it scrolls across, where that is a share of the width of the box and points: `[0.5, -64]` */
  start?: readonly [share: number, points: number];
  end?: readonly [share: number, points: number];
  horizontal?: boolean;
  contentContainerStyle?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  onContentSizeChange?: (width: number, height: number) => void;
  ref?: any;
  children?: ReactNode;
  [prop: string]: any;
}

type Scrolls = HostInstance & { getInnerViewRef?: () => HostInstance | null };

/**
 * `scroll-snap-type` for children of any size. A ScrollView by itself stops at even distances from the very start of its
 * content, whatever padding stands there. This measures where each child is, and tells it the stops one by one.
 */
export function SnapScroll(all: SnapScrollProps): ReactNode {
  // words are in a Text by the time they come here: what it scrolls are elements
  const { of: Scroll = ScrollView, align, before = 0, after = 0, start, end, horizontal = false, contentContainerStyle, onLayout, onContentSizeChange, ref, children, ...props } = all as Omit<SnapScrollProps, 'children'> & { children?: ReactElement };
  const [places, setPlaces] = useState<Places | null>(null);
  const view = useRef<Scrolls | null>(null);
  const given = useRef(ref);
  given.current = ref;
  const [take] = useState(() => (host: Scrolls | null) => {
    if (!host) return undefined;
    view.current = host;
    const detach = attach(given.current, host);
    return () => {
      view.current = null;
      detach();
    };
  });
  const measure = (): void => {
    const found = placesIn(view.current, horizontal);
    if (found) setPlaces((was) => (JSON.stringify(was) === JSON.stringify(found) ? was : found));
  };
  // a child that comes, goes or grows need not change how large all of it is
  useEffect(measure);
  const stops = align && places ? stopsOf(places, align, before, after) : [];
  const seen = places?.seen ?? 0;
  return (
    <Scroll
      {...props}
      contentContainerStyle={start || end ? [contentContainerStyle, start && { paddingLeft: padOf(start, seen) }, end && { paddingRight: padOf(end, seen) }] : contentContainerStyle}
      {...(stops.length ? { snapToOffsets: stops } : {})}
      horizontal={horizontal}
      ref={take}
      onLayout={(event: LayoutChangeEvent) => {
        onLayout?.(event);
        measure();
      }}
      onContentSizeChange={(width: number, height: number) => {
        onContentSizeChange?.(width, height);
        measure();
      }}
    >
      {children}
    </Scroll>
  );
}

interface Places {
  /** how much of the content is seen, and how much there is */
  seen: number;
  all: number;
  children: { at: number; size: number }[];
}

function placesIn(view: Scrolls | null, across: boolean): Places | null {
  const content = view?.getInnerViewRef?.();
  if (!view || !content) return null;
  const sizeOf = (one: HostInstance): number => (across ? one.offsetWidth : one.offsetHeight);
  const children: Places['children'] = [];
  for (const child of content.children as unknown as Iterable<HostInstance>) {
    child.measureLayout(content, (left, top, width, height) => void children.push(across ? { at: left, size: width } : { at: top, size: height }));
  }
  return { seen: sizeOf(view), all: sizeOf(content), children };
}

/** A padding of a share of the box and points, once it is known how wide that is; none is less than nothing. */
export const padOf = ([share, points]: readonly [share: number, points: number], seen: number): number => (seen ? Math.max(0, seen * share + points) : 0);

/** Where it stops, from the first to the last, each once and none past the end. */
export function stopsOf({ seen, all, children }: Places, align: 'start' | 'center' | 'end', before: number, after: number): number[] {
  if (!seen) return [];
  const last = Math.max(0, all - seen);
  const stops = children.map(({ at, size }) => {
    const [start, end] = [at - before, at + size + after - seen];
    return Math.round(Math.min(last, Math.max(0, align === 'start' ? start : align === 'end' ? end : (start + end) / 2)));
  });
  return [...new Set(stops)].sort((a, b) => a - b);
}
