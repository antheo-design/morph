import { Children, cloneElement, createContext, Fragment, isValidElement, use, useEffect, useImperativeHandle, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode, type Ref } from 'react';
import { I18nManager, StyleSheet, useWindowDimensions, type HostInstance, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useAnimatedStyle, useDerivedValue, useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { over, type Given } from './lib-moved';
import { Content } from './text-content';
import { SlideDrag, type DragHeard, type DragRules } from './lib-slides-drag';
import { Swiper as Engine, swipers, watchSwipers, type SwiperOptions, type SwiperSlideElement } from './lib-swiper-core';
import type { SwiperEvents } from './lib-swiper-options';
import { isStacked, poseOf, type Pose, type Seat } from './lib-swiper-poses';

/**
 * Swiper for React, for a phone: a finger, a button or the clock moves the slides, on the UI thread. The boxes Swiper puts
 * on a page stand in the markup of whoever uses it, so that they are styled there: these components only move them.
 */

export type { Swiper as SwiperClass, SwiperOptions } from './lib-swiper-core';

type Handlers = { [E in keyof SwiperEvents as `on${Capitalize<E>}`]?: SwiperEvents[E] };

export interface SwiperRef {
  swiper: Engine;
}

export interface SwiperProps extends Omit<SwiperOptions, 'on'>, Handlers {
  on?: SwiperOptions['on'];
  onSwiper?: (swiper: Engine) => void;
  tag?: string;
  wrapperTag?: string;
  className?: string;
  style?: any;
  id?: string;
  children?: ReactNode;
  ref?: Ref<SwiperRef>;
}

const Around = createContext<Engine | null>(null);
const Place = createContext(-1);
const Posed = createContext<{ pose: SharedValue<Pose>; seat: Seat; space: number } | null>(null);

/** The options and the handlers among what a Swiper is given. */
function read({ on, ...props }: Omit<SwiperProps, 'children' | 'ref' | 'onSwiper'>): { options: SwiperOptions; handlers: Map<string, (...args: any[]) => void> } {
  const options: Record<string, unknown> = {};
  const handlers = new Map<string, (...args: any[]) => void>();
  for (const [name, handler] of Object.entries(on ?? {})) if (handler) handlers.set(name, handler);
  for (const [name, value] of Object.entries(props)) {
    if (/^on[A-Z]/.test(name) && typeof value === 'function') handlers.set(name.charAt(2).toLowerCase() + name.slice(3), value as (...args: any[]) => void);
    else options[name] = value;
  }
  return { options: options as unknown as SwiperOptions, handlers };
}

/** What a set of options says, without what is another object each time. */
function said(value: unknown): string {
  const seen = new Set<unknown>();
  return JSON.stringify(value, (name, one: unknown) => {
    if (name === 'children' || name === 'style' || typeof one === 'function') return undefined;
    if (one instanceof Engine) return `swiper ${ids.get(one) ?? (ids.set(one, ids.size), ids.get(one))}`;
    if (typeof one !== 'object' || one === null) return one;
    if (seen.has(one) || !(Array.isArray(one) || Object.getPrototypeOf(one) === Object.prototype)) return undefined;
    seen.add(one);
    return one;
  });
}
const ids = new Map<Engine, number>();

export function Swiper({ children, ref, onSwiper, ...props }: SwiperProps): ReactNode {
  const { options, handlers } = read(props);
  const window = useWindowDimensions();
  const [swiper] = useState(() => {
    const made = new Engine();
    made.sign = I18nManager.isRTL ? -1 : 1;
    made.take(options, window);
    return made;
  });
  const says = `${said(options)} ${window.width} ${window.height}`;
  const known = useRef(says);
  useLayoutEffect(() => {
    swiper.listen(handlers);
    if (known.current === says) return;
    known.current = says;
    swiper.take(options, window);
    swiper.update();
    keepTime(swiper);
  });
  useLayoutEffect(() => {
    if (swiper.params.init === false) return undefined;
    swiper.init();
    onSwiper?.(swiper);
    return () => void swiper.destroy();
  }, [swiper]);
  // the clock starts when the slides are there to be seen
  useEffect(() => keepTime(swiper), [swiper]);
  useImperativeHandle(ref, () => ({ swiper }), [swiper]);
  return <Around value={swiper}>{children}</Around>;
}

function keepTime(swiper: Engine): void {
  const wants = swiper.has('autoplay');
  if (wants && !swiper.autoplay.running) swiper.autoplay.start();
  if (!wants) swiper.autoplay.stop();
}

/** The instance around a component. */
export function useSwiper(): Engine {
  const swiper = use(Around);
  if (!swiper) throw new Error('useSwiper is for what stands in a Swiper.');
  return swiper;
}

const nothing = (): (() => void) => () => {};

/** Draws again whenever the Swiper around says something else. */
function useAround(): Engine | null {
  const swiper = use(Around);
  useSyncExternalStore(swiper?.watch ?? nothing, swiper?.round ?? (() => 0));
  return swiper;
}

export interface SlideData {
  isActive: boolean;
  isVisible: boolean;
  isFullyVisible: boolean;
  isPrev: boolean;
  isNext: boolean;
  /** the small picture of the slide another Swiper shows */
  isThumb: boolean;
}

const dataOf = (state: string): SlideData => {
  const words = state.split(' ');
  return { isActive: words.includes('active'), isVisible: words.includes('visible'), isFullyVisible: words.includes('whole'), isPrev: words.includes('prev'), isNext: words.includes('next'), isThumb: words.includes('thumb') };
};

/** What the slide around a component is just now. */
export function useSwiperSlide(): SlideData {
  const swiper = use(Around);
  const index = use(Place);
  return dataOf(useSyncExternalStore(swiper?.watch ?? nothing, () => swiper?.stateOf(index) ?? ''));
}

/** `<SwiperSlide>{({ isActive }) => …}</SwiperSlide>` */
export function SwiperInside({ children }: { children: (slide: SlideData) => ReactNode }): ReactNode {
  return <Content>{children(useSwiperSlide())}</Content>;
}

// ---- the boxes

/** The box of a Swiper: a finger on it moves the slides. */
export function SwiperFrame({ children }: { children: ReactElement<Given> }): ReactNode {
  const swiper = useAround();
  const [take] = useState(() => (view: HostInstance | null) => {
    if (!view) return undefined;
    if (swiper) swiper.el = view;
    return () => {
      if (swiper) swiper.el = null;
    };
  });
  if (!swiper) return children;
  const { params } = swiper;
  return (
    <SlideDrag at={swiper.at} rules={swiper.rules} heard={swiper.drag} isOn={swiper.allowTouchMove && swiper.enabled && !swiper.isLocked} isAcross={swiper.isAcross} near={Math.max(1, params.threshold)}>
      {over(children, { ref: take }, null, false)}
    </SlideDrag>
  );
}

/** The row the slides stand in, which moves. */
export function SwiperRow({ children }: { children: ReactElement<Given> }): ReactNode {
  const swiper = useAround();
  const at = swiper?.at;
  const isAcross = swiper?.isAcross ?? true;
  const lies = !!swiper && isStacked(swiper.effect());
  const sign = swiper?.sign ?? 1;
  const { autoHeight = false, speed = 0 } = swiper?.params ?? {};
  const tall = autoHeight && isAcross ? (swiper?.slides[swiper.activeIndex]?.across ?? 0) : 0;
  const style = useAnimatedStyle(() => {
    const by = lies ? 0 : -(at?.value ?? 0) * (isAcross ? sign : 1);
    return { transform: [isAcross ? { translateX: by } : { translateY: by }], ...(tall ? { height: withTiming(tall, { duration: speed }) } : {}) };
  }, [at, isAcross, lies, sign, tall, speed]);
  const eased = (StyleSheet.flatten(children.props['style'] as StyleProp<ViewStyle>) as Given | undefined)?.['transitionTimingFunction'] as string | string[] | undefined;
  const [take] = useState(() => (view: (HostInstance & { offsetWidth?: number; offsetHeight?: number }) | null) => {
    if (!swiper || !view) return undefined;
    swiper.wrapperEl = view;
    const { offsetWidth = 0, offsetHeight = 0 } = view;
    if (offsetWidth && !swiper.width) [swiper.width, swiper.height] = [offsetWidth, offsetHeight];
    return () => {
      swiper.wrapperEl = null;
    };
  });
  useLayoutEffect(() => {
    const [ease] = [eased].flat();
    if (swiper) swiper.ease = typeof ease === 'string' ? ease : 'ease';
  }, [swiper, eased]);
  // all sizes are known by now, so the slides stand in their places when they are first seen
  useLayoutEffect(() => {
    if (swiper?.width) swiper.update();
  }, [swiper]);
  if (!swiper) return children;
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent): void => {
    if (Math.abs(layout.width - swiper.width) < 0.5 && Math.abs(layout.height - swiper.height) < 0.5) return;
    swiper.emit('beforeResize');
    [swiper.width, swiper.height] = [layout.width, layout.height];
    // only the way the slides go counts for where they stand, and a container's width for its options
    if (swiper.params.breakpointsBase === 'container') swiper.take(swiper.passedParams, swiper.window);
    swiper.update();
    swiper.emit('resize');
  };
  return over(children, { ref: take, onLayout: measure }, [{ flexDirection: isAcross ? 'row' : 'column' }, tall ? { alignItems: 'flex-start' } : null, style]);
}

/** Gives each slide its number. */
export function SwiperSlides({ children }: { children?: ReactNode }): ReactNode {
  const swiper = use(Around);
  const all = flat(children).filter((child): child is ReactElement => isValidElement(child));
  useLayoutEffect(() => {
    if (!swiper || swiper.slides.length === all.length) return;
    swiper.slides = Array.from({ length: all.length }, (_, i) => swiper.slides[i] ?? slideOf(i));
    swiper.update();
    if (swiper.initialized) swiper.emit('slidesLengthChange');
  }, [swiper, all.length]);
  return all.map((child, i) => <Place key={child.key ?? i} value={i}>{child}</Place>);
}

const flat = (children: ReactNode): ReactNode[] => Children.toArray(children).flatMap((child) => (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? flat(child.props.children) : [child]));

const slideOf = (index: number): SwiperSlideElement => ({
  view: null, size: 0, across: 0, autoplay: null,
  dataset: { swiperSlideIndex: String(index) },
  getAttribute: (name) => (name === 'data-swiper-slide-index' ? String(index) : null),
});

/** One slide, around the box that is drawn for it. */
export function SwiperSlide({ children, virtualIndex: _virtual, zoom: _zoom, lazy: _lazy, ...props }: { children?: ReactElement<Given> | ((slide: SlideData) => ReactElement<Given>); virtualIndex?: number; zoom?: boolean; lazy?: boolean; 'data-swiper-autoplay'?: number | string }): ReactNode {
  const swiper = useAround();
  const index = use(Place);
  const slide = useSwiperSlide();
  const wait = props['data-swiper-autoplay'];
  const [mine] = useState(() => slideOf(index));
  useLayoutEffect(() => {
    if (!swiper || index < 0) return;
    mine.autoplay = wait === undefined ? null : Number(wait);
    const known = swiper.slides[index];
    if (known === mine) return;
    swiper.slides[index] = Object.assign(mine, { dataset: { swiperSlideIndex: String(index) }, getAttribute: slideOf(index).getAttribute });
    if (mine.size) swiper.update();
  }, [swiper, index, wait, mine]);
  const [take] = useState(() => (view: (HostInstance & { offsetWidth?: number; offsetHeight?: number }) | null) => {
    mine.view = view;
    if (!view) return;
    const { offsetWidth = 0, offsetHeight = 0 } = view;
    if (offsetWidth && !mine.size) [mine.size, mine.across] = swiper?.isAcross === false ? [offsetHeight, offsetWidth] : [offsetWidth, offsetHeight];
  });
  const [down] = useState({ x: 0, y: 0 });
  const box = typeof children === 'function' ? children(slide) : children;
  if (!swiper || !box) return box ?? null;
  const { isAcross, params } = swiper;
  const size = swiper.slideSize;
  const isLast = index === swiper.slides.length - 1;
  const gap = isLast && !params.loop ? 0 : swiper.space;
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent): void => {
    const [along, across] = isAcross ? [layout.width, layout.height] : [layout.height, layout.width];
    if (Math.abs(along - mine.size) < 0.5 && Math.abs(across - mine.across) < 0.5) return;
    [mine.size, mine.across] = [along, across];
    swiper.update();
  };
  const shape: ViewStyle = { flexShrink: 0, ...(isAcross ? { marginEnd: gap, ...(size ? { width: size } : null) } : { marginBottom: gap, ...(size ? { height: size } : null) }), ...(params.autoHeight && isAcross ? { height: 'auto' } : null) };
  const heard = {
    onLayout: measure,
    onTouchStart: ({ nativeEvent: { pageX, pageY } }: { nativeEvent: { pageX: number; pageY: number } }) => Object.assign(down, { x: pageX, y: pageY }),
    onTouchEnd: (event: { nativeEvent: { pageX: number; pageY: number } }) => {
      const { pageX, pageY } = event.nativeEvent;
      if (Math.hypot(pageX - down.x, pageY - down.y) < 10) swiper.pressed(index, event);
    },
    ref: take,
  };
  const { virtual } = params;
  const { addSlidesBefore = 0, addSlidesAfter = 0 } = typeof virtual === 'object' ? virtual : {};
  const away = index - swiper.activeIndex;
  const many = Math.ceil(Number(params.slidesPerView) || 1) + 1;
  const isFar = swiper.has('virtual') && (away < -many - addSlidesBefore || away > many + addSlidesAfter);
  const shown = isFar ? cloneElement(box, { children: null }) : box;
  // one that never moves by itself is a plain box
  if (swiper.effect().kind === 'slide' && !params.loop) return over(shown, heard, shape, false);
  return <PosedSlide swiper={swiper} index={index} heard={heard} shape={shape} isActive={slide.isActive}>{shown}</PosedSlide>;
}

/** A slide that the effect, or the next round of a loop, puts somewhere else. */
function PosedSlide({ swiper, index, heard, shape, isActive, children }: { swiper: Engine; index: number; heard: Given; shape: ViewStyle; isActive: boolean; children: ReactElement<Given> }): ReactNode {
  const { at, track, params, space } = swiper;
  const effect = swiper.effect();
  const start = track.starts[index] ?? 0;
  const size = track.sizes[index] ?? 0;
  const seat: Seat = { start, size, across: swiper.slides[index]?.across ?? 0, rest: params.centeredSlides ? start + size / 2 - track.room / 2 : start - (track.loops ? 0 : params.slidesOffsetBefore), room: track.room, total: track.total, loops: track.loops, isAcross: swiper.isAcross, sign: swiper.sign };
  const says = JSON.stringify([effect, seat, space]);
  const pose = useDerivedValue(() => poseOf(effect, at.value, seat, space), [at, says]);
  const lies = isStacked(effect);
  const isPlain = effect.kind === 'slide';
  const style = useAnimatedStyle(() => {
    const { steps, origin, opacity, zIndex } = pose.value;
    return isPlain ? { transform: steps } : lies ? { transform: steps, transformOrigin: origin, opacity, zIndex } : { transform: steps, zIndex };
  }, [pose, isPlain, lies]);
  const known = useRef({ pose, seat, space });
  if (known.current.pose !== pose || known.current.space !== space || JSON.stringify(known.current.seat) !== JSON.stringify(seat)) known.current = { pose, seat, space };
  return <Posed value={known.current}>{over(children, heard, [shape, lies ? { pointerEvents: isActive ? 'auto' : 'none' } : null, style])}</Posed>;
}

/** The shade an effect lays over a slide that is turned away. */
export function SwiperShade({ side, children }: { side: 'before' | 'after'; children: ReactElement<Given> }): ReactNode {
  const swiper = useAround();
  const pose = use(Posed)?.pose;
  const style = useAnimatedStyle(() => ({ opacity: Math.min(1, pose?.value[side] ?? 0) }), [pose, side]);
  const { effect, coverflowEffect, cardsEffect, cubeEffect, flipEffect, creativeEffect } = swiper?.params ?? {};
  const asked = { coverflow: coverflowEffect?.slideShadows, cards: cardsEffect?.slideShadows, cube: cubeEffect?.slideShadows, flip: flipEffect?.slideShadows, creative: !!(creativeEffect?.prev?.shadow || creativeEffect?.next?.shadow) }[effect as 'cards'];
  const isDrawn = !!pose && effect !== 'slide' && effect !== 'fade' && asked !== false && (side === 'before' || (effect !== 'cards' && effect !== 'creative'));
  return isDrawn ? over(children, { pointerEvents: 'none' }, style) : null;
}

/** `data-swiper-parallax`: what moves more or less than the slide it is in. */
export function SwiperParallax({ x = 0, y = 0, opacity = 1, scale = 1, children }: { x?: number | string; y?: number | string; opacity?: number | string; scale?: number | string; children: ReactElement<Given> }): ReactNode {
  const swiper = useAround();
  const seat = use(Posed)?.seat;
  const index = use(Place);
  const at = swiper?.at;
  const isOn = !!swiper?.has('parallax');
  const start = seat?.start ?? swiper?.track.starts[index] ?? 0;
  const size = (seat?.size ?? swiper?.track.sizes[index] ?? 0) + (swiper?.space ?? 0) || 1;
  const { first = 0, last = 0, total = 0, loops = false, room = 0 } = swiper?.track ?? {};
  const rest = swiper?.params.centeredSlides ? start + size / 2 - room / 2 : start;
  const [box, setBox] = useState({ width: 0, height: 0 });
  const style = useAnimatedStyle(() => {
    const now = at?.value ?? 0;
    const round = loops && total ? Math.round((now - rest) / total) * total : 0;
    // what stands in no slide goes with the whole way
    const gone = index < 0 ? (last > first ? (now - first) / (last - first) : 0) : Math.max(-1, Math.min(1, (now - rest - round) / size));
    const by = (value: number | string, whole: number): number => (typeof value === 'string' && value.endsWith('%') ? (Number.parseFloat(value) / 100) * whole : Number.parseFloat(String(value)) || 0) * gone;
    const to = (value: number | string): number => 1 - (1 - Number(value)) * Math.abs(gone);
    return { transform: [{ translateX: by(x, box.width) }, { translateY: by(y, box.height) }, { scale: to(scale) }], ...(Number(opacity) === 1 ? {} : { opacity: to(opacity) }) };
  }, [at, rest, size, first, last, total, loops, index, x, y, opacity, scale, box]);
  return isOn ? over(children, { onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => setBox(({ width, height }) => (width === layout.width && height === layout.height ? { width, height } : { width: layout.width, height: layout.height })) }, style) : children;
}

// ---- what turns the slides, in the Swiper or anywhere else

/** Which control is meant: a selector as `navigation` names it, or the ref of the element. */
export type ControlOf = string | { readonly current: unknown } | undefined;

type Named = 'prevEl' | 'nextEl' | 'el';

function isMeant(swiper: Engine, option: 'navigation' | 'pagination' | 'scrollbar', name: Named, of: ControlOf, around: Engine | null): boolean {
  if (!swiper.has(option)) return false;
  const said = (swiper.params as Given)[option] as Given | boolean;
  const named = typeof said === 'object' ? [said[name]].flat().filter(Boolean) : [];
  // its own controls, which it draws when it is given none
  if (of === undefined) return swiper === around && !named.length;
  return named.some((one) => (typeof of === 'string' ? one === of : one === of || (of.current !== null && one === of.current)));
}

/** The Swipers a control is for. */
function useMeant(option: 'navigation' | 'pagination' | 'scrollbar', name: Named, of: ControlOf): Engine[] {
  const around = use(Around);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const find = (): Engine[] => [...(of === undefined ? (around ? [around] : []) : swipers)].filter((one) => isMeant(one, option, name, of, around));
  useLayoutEffect(() => {
    let undo: (() => void)[] = [];
    const look = (): void => {
      for (const one of undo) one();
      // one that is told of its controls later is watched too
      undo = [...(of === undefined ? (around ? [around] : []) : swipers)].map((one) => one.watch(redraw));
      redraw();
    };
    look();
    const stop = watchSwipers(look);
    return () => {
      stop();
      for (const one of undo) one();
    };
  }, [around, typeof of === 'string' ? of : (of?.current ?? of)]);
  return find();
}

export interface Control {
  /** there is no slide that way */
  isDisabled: boolean;
  /** all the slides are on the screen */
  isLocked: boolean;
  press: () => void;
}

/** A button that turns to the next slide, or the one before. */
export function SwiperControl({ way, of, children }: { way: 'prev' | 'next'; of?: ControlOf; children: (control: Control) => ReactElement }): ReactNode {
  const all = useMeant('navigation', way === 'next' ? 'nextEl' : 'prevEl', of);
  const [first] = all;
  if (!first && of === undefined) return null;
  const isAtEnd = !!first && !first.params.rewind && !first.track.loops && first.size > 0 && (way === 'next' ? first.isEnd : first.isBeginning);
  return children({
    isDisabled: isAtEnd,
    isLocked: !!first?.isLocked,
    press: () => {
      for (const one of all) {
        if (way === 'next') one.slideNext();
        else one.slidePrev();
        one.emit(way === 'next' ? 'navigationNext' : 'navigationPrev');
      }
    },
  });
}

export interface Dots {
  all: { index: number; isActive: boolean; isPrev: boolean; isNext: boolean; label: string; press: (() => void) | undefined }[];
  type: 'bullets' | 'fraction' | 'progressbar' | 'custom';
  current: number | string;
  total: number | string;
  isLocked: boolean;
  isClickable: boolean;
}

/** What `pagination` shows. */
export function SwiperDots({ of, children }: { of?: ControlOf; children: (dots: Dots) => ReactElement | ReactElement[] }): ReactNode {
  const [swiper] = useMeant('pagination', 'el', of);
  if (!swiper) return null;
  const { pagination } = swiper.params;
  const { type = 'bullets', clickable = false, formatFractionCurrent: current = String, formatFractionTotal: total = String } = typeof pagination === 'object' ? pagination : {};
  const count = swiper.track.rests.length;
  const now = swiper.snapIndex;
  const isAt = (i: number, by: number): boolean => i === (swiper.track.loops ? (now + by + count) % count : now + by);
  return children({
    all: Array.from({ length: count }, (_, index) => ({
      index, isActive: index === now, isPrev: isAt(index, -1), isNext: isAt(index, 1), label: `Go to slide ${index + 1}`,
      press: clickable ? () => void swiper.slideTo(swiper.track.slideOf[index] ?? 0) : undefined,
    })),
    type, current: current(now + 1), total: total(count), isLocked: swiper.isLocked, isClickable: clickable,
  });
}

/** The bar that grows with the way the slides have gone. */
export function SwiperFill({ of, children }: { of?: ControlOf; children: ReactElement<Given> }): ReactNode {
  const [swiper] = useMeant('pagination', 'el', of);
  const at = swiper?.at;
  const { first = 0, last = 0, total = 0, loops = false, rests = [] } = swiper?.track ?? {};
  const isAcross = swiper?.isAcross ?? true;
  const count = rests.length || 1;
  const style = useAnimatedStyle(() => {
    const now = at?.value ?? 0;
    const gone = loops ? (total ? ((((now - first) % total) + total) % total) / total : 0) : last > first ? (now - first) / (last - first) : 0;
    const share = Math.max(0, Math.min(1, loops ? 1 / count + gone : (1 + gone * (count - 1)) / count));
    return { transform: [isAcross ? { scaleX: share } : { scaleY: share }], transformOrigin: 'left top' };
  }, [at, first, last, total, loops, count, isAcross]);
  return over(children, {}, style);
}

/** A scroll bar of the slides. */
export function SwiperBar({ of, children }: { of?: ControlOf; children: ReactElement<Given> }): ReactNode {
  const [swiper] = useMeant('scrollbar', 'el', of);
  const [length, setLength] = useState(0);
  const { scrollbar } = swiper?.params ?? {};
  const { draggable = false, snapOnRelease = false } = typeof scrollbar === 'object' ? scrollbar : {};
  const { first = 0, last = 0, room = 0 } = swiper?.track ?? {};
  const grip = last > first ? Math.max(20, (room / (last - first + room)) * length) : length;
  const rules = useSharedValue<DragRules | null>(null);
  useLayoutEffect(() => {
    rules.value = { sign: -(swiper?.sign ?? 1), first, last, ratio: length > grip ? (last - first) / (length - grip) : 0, give: 0, canNext: true, canPrev: true, follows: true, tells: false };
  }, [swiper, first, last, length, grip]);
  const [heard] = useState(
    (): DragHeard => ({
      down: () => swiper?.drag.down(),
      up: () => swiper?.drag.up(),
      begin: () => undefined,
      move: () => undefined,
      end: (at) => {
        if (snapOnRelease) swiper?.slideToClosest();
        else swiper?.setTranslate(at * -swiper.sign);
      },
    }),
  );
  if (!swiper || !swiper.params.scrollbar) return null;
  const isAcross = swiper.isAcross;
  const bar = over(children, { onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => setLength(isAcross ? layout.width : layout.height) }, swiper.isLocked ? { display: 'none' } : null, false);
  return (
    <Bar value={{ length, grip }}>
      <SlideDrag at={swiper.at} rules={rules as SharedValue<DragRules>} heard={heard} isOn={draggable} isAcross={isAcross} near={1}>
        {bar}
      </SlideDrag>
    </Bar>
  );
}
const Bar = createContext({ length: 0, grip: 0 });

/** The part of the scroll bar that shows where the slides are. */
export function SwiperGrip({ of, children }: { of?: ControlOf; children: ReactElement<Given> }): ReactNode {
  const [swiper] = useMeant('scrollbar', 'el', of);
  const { length, grip } = use(Bar);
  const at = swiper?.at;
  const { first = 0, last = 0 } = swiper?.track ?? {};
  const isAcross = swiper?.isAcross ?? true;
  const sign = swiper?.sign ?? 1;
  const style = useAnimatedStyle(() => {
    const gone = last > first ? ((at?.value ?? 0) - first) / (last - first) : 0;
    const by = Math.max(0, Math.min(1, gone)) * (length - grip) * (isAcross ? sign : 1);
    return isAcross ? { width: grip, transform: [{ translateX: by }] } : { height: grip, transform: [{ translateY: by }] };
  }, [at, first, last, length, grip, isAcross, sign]);
  return over(children, {}, style);
}
