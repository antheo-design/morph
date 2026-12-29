import { useCallback, useLayoutEffect, useRef, useState, type ComponentType, type ReactElement, type Ref } from 'react';
import { Platform, StyleSheet, View, type HostInstance, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { beSoft } from './element-soft';
import { flatOf } from './skin-box';
import { aroundOf, leftOf, REST, shadowOf, type Step } from './skin-filter-run';
import { splitStyle, withStyle } from './skin-split';

/*
 * SwiftUI draws the filters that React Native leaves out on iOS. Its package is only asked for there: Android draws them
 * all as they are.
 */
export const swift = Platform.OS === 'ios' ? (require('@expo/ui/swift-ui') as typeof import('@expo/ui/swift-ui')) : null;
const draws = Platform.OS === 'ios' ? (require('@expo/ui/swift-ui/modifiers') as typeof import('@expo/ui/swift-ui/modifiers')) : null;

type Modifiers = typeof import('@expo/ui/swift-ui/modifiers');
type Modifier = ReturnType<Modifiers['blur']>;

/** Which sides of an element are as long as what is in it; without one, nothing in it says how large it is. */
export type Fits = 'height' | 'width' | 'both';

export interface FilteredProps {
  /** the element: `View`, `Picture`, `Pressable` */
  filtered: ComponentType<any>;
  fits?: Fits;
  /** which of those what is around it may make longer */
  fills?: Fits;
  /** code writes to the style of the element: to the filter, and to what says where it is and how large */
  tells?: boolean;
  /** with the `filter` in it */
  style?: object | null | undefined | false | ((state: Touched) => unknown);
  children?: any;
  ref?: Ref<any>;
  onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

function modifierOf({ blur, contrast, grayscale, hueRotation, saturation, shadow }: Modifiers, { name, inside }: Step): Modifier {
  // a spring may swing past nothing
  const amount = name === 'hue-rotate' ? parseFloat(inside) || 0 : Math.max(0, parseFloat(inside) || 0);
  if (name === 'blur') return blur(amount);
  const share = inside.endsWith('%') ? amount / 100 : amount;
  if (name === 'grayscale') return grayscale(Math.min(1, share));
  if (name === 'saturate') return saturation(share);
  if (name === 'contrast') return contrast(share);
  // less than no contrast turns every tone over its middle
  if (name === 'invert') return contrast(1 - 2 * Math.min(1, share));
  if (name === 'hue-rotate') return hueRotation(amount);
  const { lengths, colour } = shadowOf(inside);
  return shadow({ x: lengths[0] ?? 0, y: lengths[1] ?? 0, radius: lengths[2] ?? 0, color: colour === 'transparent' ? '#00000000' : colour });
}

/** Whether a list has some names in it, in their order. */
function holds(names: readonly string[], some: readonly string[]): boolean {
  let at = 0;
  for (const name of names) if (name === some[at]) at++;
  return at === some.length;
}

/** The style of the element without what SwiftUI draws of it, which an app may have turned on in React Native too. */
export function unfiltered(style: any): any {
  if (typeof style === 'function') return (state: any) => unfiltered(style(state));
  const { filter } = flatOf(style);
  return filter === undefined ? style : [style, { filter: leftOf(filter) }];
}

/**
 * The view of SwiftUI: all over the box it stands in, or as large as what is in it, with that drawn through a filter.
 * `isTight` where the box has less room than its words ask for in one line, so that they wrap.
 */
export function FilterView({ filter, fits, isTight, pointerEvents, children }: { filter: unknown; fits?: Fits | undefined; isTight?: boolean; pointerEvents?: 'none' | 'box-none' | undefined; children: ReactElement }) {
  const known = useRef<string[]>([]);
  if (!swift || !draws) return children;
  const steps = aroundOf(filter);
  const names = steps.map(({ name }) => name);
  // one that goes stays, doing nothing: another list of them would make the views in it anew
  if (!holds(known.current, names)) known.current = names;
  const left = [...steps];
  const modifiers = known.current.map((name) => modifierOf(draws, left[0]?.name === name ? (left.shift() as Step) : { name, inside: REST[name] ?? '' }));
  return (
    <swift.Host style={fits ? styles.grows : StyleSheet.absoluteFill} pointerEvents={pointerEvents} ignoreSafeArea="all" modifiers={modifiers}>
      {/* what the element takes of the room around it, its words wrap in */}
      <swift.RNHostView {...(fits ? { matchContents: { vertical: fits !== 'width', horizontal: fits !== 'height' }, boundedByHost: fits === 'height' || !!isTight, ...GROWS } : FILL)}>{children}</swift.RNHostView>
    </swift.Host>
  );
}

/** What the style of a control may ask of it. */
export interface Touched {
  pressed: boolean;
  focused: boolean;
}

/** Whether a finger, or the focus, is on a control whose style asks for that: what stands around it has to know as well. */
export function useTouched(style: unknown, { onPressIn, onPressOut, onFocus, onBlur }: Record<string, any>): { state: Touched; told: Record<string, any> } {
  const [state, setState] = useState<Touched>({ pressed: false, focused: false });
  const tell = (change: Partial<Touched>, handler: unknown): unknown => both(() => setState((was) => ({ ...was, ...change })), handler as Parameters<typeof both>[1]);
  return { state, told: typeof style === 'function' ? { onPressIn: tell({ pressed: true }, onPressIn), onPressOut: tell({ pressed: false }, onPressOut), onFocus: tell({ focused: true }, onFocus), onBlur: tell({ focused: false }, onBlur) } : {} };
}

/** The filter that code writes to an element, whose ref is then the box around it: null for none. */
export function useTold(tells: boolean | undefined, ref: any): { told: string | null; box: any; own: any } {
  const [told, tell] = useState<string | null>(null);
  const take = useCallback(
    (view: HostInstance | null) => {
      if (view) beSoft(view, tell);
      if (typeof ref === 'function') return ref(view);
      if (ref) ref.current = view;
    },
    [ref],
  );
  return { told, box: tells ? take : undefined, own: tells ? undefined : ref };
}

/** What lets touches through has to do so with all that stands around it. */
export const touchesOf = (given: unknown): 'none' | 'box-none' | undefined => (given === 'none' || given === 'box-none' ? given : undefined);

/** The least and the most a side may be, which what is in the box keeps to as well when it says how large that is. */
export function limitsOf(style: any): ViewStyle {
  const { minWidth, minHeight, maxWidth, maxHeight } = flatOf(style);
  const points = Object.entries({ minWidth, minHeight, maxWidth, maxHeight }).filter(([, value]) => typeof value === 'number');
  return Object.fromEntries(points) as ViewStyle;
}

/** What the box around a filter, and what is in it, tell of each other. */
export interface Room {
  /** its words ask for more than there is in one line */
  isTight: boolean;
  /** how long the sides have to be that what is around the box makes longer */
  least: ViewStyle;
  onAround: ((event: LayoutChangeEvent) => void) | undefined;
  onInside: ((event: LayoutChangeEvent) => void) | undefined;
}

const has = (sides: Fits | undefined, side: 'width' | 'height'): boolean => sides === side || sides === 'both';

/** All the words in what an element is given: with others, it may ask for less. */
const wordsIn = (children: any): string => (Array.isArray(children) ? children.map(wordsIn).join('|') : typeof children === 'string' || typeof children === 'number' ? String(children) : typeof children === 'object' && children?.props ? wordsIn(children.props.children) : '');

/**
 * How the size of a box and that of what is in it go together. What is in it says how long it is by itself; the box may be
 * given less, so that words wrap, or more, which what is in it then fills.
 */
export function useRoom(fits: Fits | undefined, fills: Fits | undefined, children: unknown): Room {
  const [{ isTight, least }, set] = useState<{ isTight: boolean; least: { width?: number; height?: number } }>(ASKED);
  const seen = useRef<{ around: { width: number; height: number } | null; inside: { width?: number; height?: number } }>({ around: null, inside: {} });
  const weighs = has(fits, 'width') || !!fills;
  const weigh = useCallback(() => {
    const { around, inside } = seen.current;
    if (!around) return;
    const isLonger = (side: 'width' | 'height'): boolean => has(fills, side) && inside[side] !== undefined && around[side] > (inside[side] as number) + 0.5;
    const next = { isTight: has(fits, 'width') && inside.width !== undefined && inside.width > around.width + 0.5, least: { ...(isLonger('width') ? { width: around.width } : null), ...(isLonger('height') ? { height: around.height } : null) } };
    set((was) => (was.isTight === next.isTight && was.least.width === next.least.width && was.least.height === next.least.height ? was : next));
  }, [fits, fills]);
  const words = weighs ? wordsIn(children) : '';
  const known = useRef(words);
  useLayoutEffect(() => {
    if (known.current === words) return;
    known.current = words;
    set(ASKED);
  }, [words]);
  return {
    isTight,
    least: { ...(least.width === undefined ? null : { minWidth: least.width }), ...(least.height === undefined ? null : { minHeight: least.height }) },
    onAround: !weighs
      ? undefined
      : ({ nativeEvent: { layout } }) => {
          seen.current.around = { width: layout.width, height: layout.height };
          weigh();
        },
    onInside: !weighs
      ? undefined
      : ({ nativeEvent: { layout } }) => {
          // what it was made to be is not what it asks for
          const { inside } = seen.current;
          if (!isTight && !(least.width !== undefined && layout.width <= least.width)) inside.width = layout.width;
          if (!(least.height !== undefined && layout.height <= least.height)) inside.height = layout.height;
          weigh();
        },
  };
}

const ASKED = { isTight: false, least: {} };

/** One listener for two that want to know. */
export const both = <T,>(one: ((event: T) => void) | null | undefined, other: ((event: T) => void) | null | undefined): ((event: T) => void) | undefined =>
  one && other
    ? (event) => {
        one(event);
        other(event);
      }
    : (one ?? other ?? undefined);

/**
 * An element with a `filter`. On iOS a view of SwiftUI stands around it, in the place of the element and as large, and
 * blurs, greys or shades all that is in it.
 */
export function Filtered({ filtered: Host, fits, fills, tells, style, children, ref, onLayout, ...others }: FilteredProps) {
  const { isTight, least, onAround, onInside } = useRoom(fits, fills, children);
  const { state, told: touched } = useTouched(style, others);
  const { told, box: outer, own: inner } = useTold(tells, ref);
  if (!swift)
    return (
      <Host ref={ref} {...others} {...(onLayout ? { onLayout } : null)} style={style}>
        {children}
      </Host>
    );
  const box = flatOf(typeof style === 'function' ? style(state) : style);
  const { around, own } = splitStyle(style);
  const touches = touchesOf(others.pointerEvents ?? box.pointerEvents);
  const filter = told ?? box.filter;
  return (
    <View ref={outer} style={fits ? [ROOM, around] : around} pointerEvents={touches} onLayout={both(onAround, onLayout)}>
      <FilterView filter={filter} fits={fits} isTight={isTight} pointerEvents={touches}>
        <Host ref={inner} {...others} {...touched} {...(onInside ? { onLayout: onInside } : null)} style={withStyle(told === null ? unfiltered(own) : [own, { filter: leftOf(told) }], fits ? { ...limitsOf(around), ...least } : styles.fill)}>
          {children}
        </Host>
      </FilterView>
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 }, grows: { flexGrow: 1 } });

/** A box that is as wide as what is in it takes no more than there is, as in a browser. */
export const ROOM: ViewStyle = { maxWidth: '100%' };

/** The view between has the size of the box from the first frame on. Its types do not name `style`, which it hands on. */
const FILL: object = { style: styles.fill };
const GROWS: object = { style: styles.grows };

