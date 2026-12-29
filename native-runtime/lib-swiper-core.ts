import type { HostInstance } from 'react-native';
import { Easing, makeMutable, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { placeOf, progressOf, slideAt, stopAfter, stopNear, stopOf, trackOf, type Track } from './lib-slides';
import type { DragHeard, DragRules } from './lib-slides-drag';
import { USUAL, type AutoplayOptions, type FreeModeOptions, type NavigationOptions, type SwiperEvents, type SwiperOptions, type SwiperParams } from './lib-swiper-options';
import type { Effect } from './lib-swiper-poses';

export type { AutoplayOptions, NavigationOptions, PaginationOptions, ScrollbarOptions, SwiperEvents, SwiperOptions } from './lib-swiper-options';

type Handler = (...args: any[]) => void;

/** A module of Swiper, by which it is told what it may do. All of them are here already, so each is only its name. */
export interface SwiperModule {
  readonly module: string;
}

const module = (name: string): SwiperModule => ({ module: name });
export const A11y = module('a11y');
export const Autoplay = module('autoplay');
export const Controller = module('controller');
export const EffectCards = module('cards');
export const EffectCoverflow = module('coverflow');
export const EffectCreative = module('creative');
export const EffectCube = module('cube');
export const EffectFade = module('fade');
export const EffectFlip = module('flip');
export const FreeMode = module('freeMode');
export const Grid = module('grid');
export const HashNavigation = module('hashNavigation');
export const History = module('history');
export const Keyboard = module('keyboard');
export const Manipulation = module('manipulation');
export const Mousewheel = module('mousewheel');
export const Navigation = module('navigation');
export const Pagination = module('pagination');
export const Parallax = module('parallax');
export const Scrollbar = module('scrollbar');
export const Thumbs = module('thumbs');
export const Virtual = module('virtual');
export const Zoom = module('zoom');

/** Modules that count for every Swiper: `Swiper.use([Navigation])` of older versions. */
const forAll = new Set<string>();

/** Every Swiper on the screen, for the controls that stand outside of theirs. */
export const swipers = new Set<Swiper>();
const watchers = new Set<() => void>();
export const watchSwipers = (watch: () => void): (() => void) => {
  watchers.add(watch);
  return () => void watchers.delete(watch);
};
const tellWatchers = (): void => {
  for (const watch of watchers) watch();
};

/** A slide as `swiper.slides` has it. */
export interface SwiperSlideElement {
  /** the view it is on the screen, when it is there */
  view: HostInstance | null;
  size: number;
  across: number;
  autoplay: number | null;
  readonly dataset: { readonly swiperSlideIndex: string };
  getAttribute: (name: string) => string | null;
}

const plain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !('current' in value) && Object.getPrototypeOf(value) === Object.prototype;

/** The coverage of one set of options by another: options in options are put together, and `undefined` says nothing. */
function put(under: SwiperOptions, over: SwiperOptions): SwiperOptions {
  const all: Record<string, unknown> = { ...under };
  for (const [name, value] of Object.entries(over)) {
    if (value === undefined) continue;
    const known = all[name];
    all[name] = plain(value) && plain(known) && name !== 'breakpoints' ? { ...known, ...value } : value;
  }
  return all as SwiperOptions;
}

/**
 * What moves the slides of a Swiper: the instance `onSwiper` gives. It has the names of Swiper's own, with two differences:
 * its slides stay in their order in a loop, so `activeIndex` is `realIndex` there, and `translate` counts on from round to round.
 */
export class Swiper {
  /** `Swiper.use([Navigation])` */
  static use(modules: readonly SwiperModule[] | SwiperModule): void {
    for (const one of [modules].flat() as SwiperModule[]) forAll.add(one.module);
  }

  /** how far the slides have gone, in points */
  readonly at = makeMutable(0);
  readonly rules = makeMutable<DragRules>({ sign: 1, first: 0, last: 0, ratio: 1, give: 0.85, canNext: true, canPrev: true, follows: true, tells: false });

  params: SwiperParams = { ...USUAL };
  originalParams: SwiperOptions = {};
  passedParams: SwiperOptions = {};
  modules: readonly SwiperModule[] = [];
  el: HostInstance | null = null;
  wrapperEl: HostInstance | null = null;
  slides: SwiperSlideElement[] = [];
  width = 0;
  height = 0;
  size = 0;
  initialized = false;
  destroyed = false;
  enabled = true;
  allowTouchMove = true;
  animating = false;
  isLocked = false;
  previousIndex = 0;
  swipeDirection: 'prev' | 'next' | undefined = undefined;
  clickedIndex: number | undefined = undefined;
  clickedSlide: SwiperSlideElement | undefined = undefined;
  currentBreakpoint: string | null = null;
  touches = { startX: 0, startY: 0, currentX: 0, currentY: 0, diff: 0 };
  /** 1, or -1 where slides go from right to left */
  sign: 1 | -1 = 1;
  /** how the row gets from one slide to the next, as the author's style of it says */
  ease = 'ease';
  window = { width: 0, height: 0 };

  track: Track = trackOf(0, [], { space: 0, isCentered: false, isBounded: false, before: 0, after: 0, group: 1, skip: 0, loops: false, isGathered: false });
  /** the place it rests at or is on its way to */
  stop = 0;
  /** where that is */
  private place = 0;
  private duration = 0;
  private turn = 0;
  private began = 0;
  private from = 0;
  private readonly heard = new Map<string, Set<Handler>>();
  private written: ReadonlyMap<string, Handler> = new Map();
  private readonly any = new Set<Handler>();
  private readonly seen = new Set<() => void>();
  private version = 0;

  // ---- what it is told

  /** Whether a module is there, and its option not turned off. */
  has(name: string): boolean {
    const isThere = forAll.has(name) || this.modules.some((one) => one?.module === name);
    if (!isThere) return false;
    const said = (this.params as unknown as Record<string, unknown>)[name];
    return typeof said === 'object' && said !== null ? (said as { enabled?: boolean }).enabled !== false : !!said || name === 'a11y';
  }

  /** The options as they are now: the width of the screen may ask for others. */
  take(options: SwiperOptions, window: { width: number; height: number }): void {
    this.window = window;
    this.passedParams = options;
    this.modules = (options.modules ?? []) as readonly SwiperModule[];
    const base = put({ ...USUAL }, options);
    this.originalParams = base;
    const { breakpoints, breakpointsBase = 'window' } = base;
    const wide = breakpointsBase === 'container' ? this.width : window.width;
    const tall = breakpointsBase === 'container' ? this.height : window.height;
    const from = (key: string): number => (key.startsWith('@') ? Number.parseFloat(key.slice(1)) * tall : Number.parseFloat(key));
    const point = Object.keys(breakpoints ?? {}).filter((key) => from(key) <= wide).sort((a, b) => from(b) - from(a))[0] ?? null;
    const next = put(base, (point !== null && breakpoints?.[point as `${number}`]) || {}) as SwiperParams;
    if (next.effect === 'fade' || next.effect === 'cube' || next.effect === 'flip') Object.assign(next, { slidesPerView: 1, slidesPerGroup: 1, spaceBetween: 0 });
    // what was written into `params.navigation` while it ran stays, as long as the options do not say it themselves
    for (const name of ['navigation', 'pagination', 'scrollbar'] as const) {
      const [before, now] = [(this.params as SwiperParams | undefined)?.[name], next[name]];
      if (typeof before === 'object' && typeof now === 'object') Object.assign(next, { [name]: { ...before, ...Object.fromEntries(Object.entries(now).filter(([, value]) => value !== undefined && value !== null)) } });
    }
    this.params = next;
    this.enabled = next.enabled;
    this.allowTouchMove = next.allowTouchMove;
    if (point !== this.currentBreakpoint) {
      this.currentBreakpoint = point;
      if (this.initialized) this.emit('breakpoint', next);
    }
  }

  get isAcross(): boolean {
    return this.params.direction !== 'vertical';
  }
  isHorizontal(): boolean {
    return this.isAcross;
  }
  isVertical(): boolean {
    return !this.isAcross;
  }
  get rtl(): boolean {
    return this.sign === -1;
  }
  get allowSlideNext(): boolean {
    return this.params.allowSlideNext;
  }
  set allowSlideNext(allow: boolean) {
    this.params.allowSlideNext = allow;
    this.rule();
  }
  get allowSlidePrev(): boolean {
    return this.params.allowSlidePrev;
  }
  set allowSlidePrev(allow: boolean) {
    this.params.allowSlidePrev = allow;
    this.rule();
  }

  /** The points between two slides. */
  get space(): number {
    const { spaceBetween } = this.params;
    const space = Number.parseFloat(String(spaceBetween)) || 0;
    return typeof spaceBetween === 'string' && spaceBetween.endsWith('%') ? (space / 100) * this.size : space;
  }

  /** The length of every slide, or null when each has its own. */
  get slideSize(): number | null {
    const { slidesPerView } = this.params;
    if (slidesPerView === 'auto') return null;
    const many = Number(slidesPerView) || 1;
    return Math.max(0, (this.size - this.space * (many - 1)) / many);
  }

  /** What the slides are drawn by. */
  effect(): Effect {
    const { effect, coverflowEffect: flow = {}, cardsEffect: cards = {}, creativeEffect: made = {}, fadeEffect, flipEffect } = this.params;
    if (effect === 'slide' || !(forAll.has(effect) || this.modules.some((one) => one?.module === effect))) return { kind: 'slide' };
    if (effect === 'fade') return { kind: 'fade', isCrossed: !!fadeEffect?.crossFade };
    if (effect === 'coverflow') return { kind: 'coverflow', rotate: flow.rotate ?? 50, stretch: flow.stretch ?? 0, depth: flow.depth ?? 100, scale: flow.scale ?? 1, modifier: flow.modifier ?? 1 };
    if (effect === 'cards') return { kind: 'cards', offset: cards.perSlideOffset ?? 8, turn: cards.rotate === false ? 0 : (cards.perSlideRotate ?? 2) };
    if (effect === 'flip') return { kind: 'flip', isLimited: flipEffect?.limitRotation !== false };
    if (effect === 'cube') return { kind: 'cube' };
    return { kind: 'creative', prev: made.prev ?? {}, next: made.next ?? {}, limit: made.limitProgress ?? 1, factor: made.progressMultiplier ?? 1, isDeep: made.perspective !== false };
  }

  // ---- where it is

  get activeIndex(): number {
    return slideAt(this.track, this.stop);
  }
  get realIndex(): number {
    return this.activeIndex;
  }
  get snapIndex(): number {
    const count = this.track.rests.length || 1;
    return ((this.stop % count) + count) % count;
  }
  get snapGrid(): readonly number[] {
    return this.track.rests;
  }
  get slidesGrid(): readonly number[] {
    return this.track.starts;
  }
  get slidesSizesGrid(): readonly number[] {
    return this.track.sizes;
  }
  get translate(): number {
    return -this.place * this.sign;
  }
  get progress(): number {
    return progressOf(this.track, this.place);
  }
  get isBeginning(): boolean {
    return !this.track.loops && this.place <= this.track.first + 0.5;
  }
  get isEnd(): boolean {
    return !this.track.loops && this.place >= this.track.last - 0.5;
  }
  get visibleSlidesIndexes(): number[] {
    return this.slides.flatMap((_, i) => (this.isVisible(i) ? [i] : []));
  }
  get visibleSlides(): SwiperSlideElement[] {
    return this.visibleSlidesIndexes.flatMap((i) => this.slides[i] ?? []);
  }
  getTranslate(): number {
    return this.at.value * -this.sign;
  }
  minTranslate(): number {
    return -this.track.first * this.sign;
  }
  maxTranslate(): number {
    return -this.track.last * this.sign;
  }
  slidesPerViewDynamic(): number {
    return this.visibleSlidesIndexes.length;
  }

  private isVisible(slide: number, whole = false): boolean {
    const { starts, sizes, total, loops, room } = this.track;
    const size = sizes[slide] ?? 0;
    const start = starts[slide] ?? 0;
    const round = loops && total ? Math.round((this.place + room / 2 - start - size / 2) / total) * total : 0;
    const left = start + round - this.place;
    return whole ? left >= -1 && left + size <= room + 1 : left < room - 1 && left + size > 1;
  }

  /** What a slide is just now, as Swiper's classes and `useSwiperSlide` say it. */
  stateOf(slide: number): string {
    const count = this.slides.length;
    const active = this.activeIndex;
    const beside = (by: number): boolean => slide === (this.track.loops ? (active + by + count) % count : active + by);
    const thumbs = [...swipers].some((main) => main.thumbs === this && main.realIndex === slide);
    return [slide === active && 'active', beside(-1) && count > 1 && 'prev', beside(1) && count > 1 && 'next', this.isVisible(slide) && 'visible', this.isVisible(slide, true) && 'whole', thumbs && 'thumb'].filter(Boolean).join(' ');
  }

  /** The Swiper of small pictures that follows this one. */
  get thumbs(): Swiper | null {
    const swiper = this.has('thumbs') ? this.params.thumbs?.swiper : null;
    return swiper instanceof Swiper && !swiper.destroyed ? swiper : null;
  }

  // ---- its place on the screen

  /** Works out where everything stands. What it shows stays the same slide. */
  update(): void {
    const { params } = this;
    this.size = this.isAcross ? this.width : this.height;
    const fixed = this.slideSize;
    const sizes = this.slides.map((slide) => fixed ?? slide.size);
    const many = typeof params.slidesPerView === 'number' ? params.slidesPerView : 1;
    const loops = params.loop && this.slides.length > Math.max(1, Math.ceil(many) - (params.centeredSlides ? 1 : 0));
    const active = this.activeIndex;
    const round = this.track.loops && loops ? Math.floor(this.stop / (this.track.rests.length || 1)) : 0;
    const wasLocked = this.isLocked;
    this.track = trackOf(this.size, sizes, {
      space: this.space, isCentered: params.centeredSlides, isBounded: params.centeredSlidesBounds, before: params.slidesOffsetBefore, after: params.slidesOffsetAfter,
      group: Math.max(1, params.slidesPerGroupAuto && fixed ? Math.floor(many) : params.slidesPerGroup), skip: params.slidesPerGroupSkip, loops, isGathered: params.centerInsufficientSlides,
    });
    this.isLocked = params.watchOverflow && !loops && this.size > 0 && this.track.rests.length < 2;
    this.stop = (this.track.restOf[Math.min(Math.max(0, this.slides.length - 1), active)] ?? 0) + round * this.track.rests.length;
    this.rule();
    const place = placeOf(this.track, this.stop);
    if (!this.animating || Math.abs(place - this.place) > 0.5) {
      this.turn++;
      this.animating = false;
      this.at.value = place;
    }
    this.place = place;
    if (this.initialized && this.isLocked !== wasLocked) this.emit(this.isLocked ? 'lock' : 'unlock');
    if (this.initialized) this.emit('update');
    this.tell();
  }
  updateSize(): void {
    this.update();
  }
  updateSlides(): void {
    this.update();
  }
  updateSlidesClasses(): void {
    this.tell();
  }
  updateAutoHeight(): void {
    this.tell();
  }

  /** What the UI thread keeps to while a finger moves the slides. */
  rule(): void {
    const { track, params } = this;
    this.rules.value = {
      sign: this.sign, first: track.loops ? null : track.first, last: track.loops ? null : track.last, ratio: params.touchRatio, give: params.resistance ? params.resistanceRatio : 0,
      canNext: params.allowSlideNext, canPrev: params.allowSlidePrev && !params.oneWayMovement, follows: params.followFinger, tells: this.isFollowed(),
    };
  }

  /** Whether each move of a finger is worth telling the JavaScript thread. */
  private isFollowed(): boolean {
    return this.freedom !== null || this.any.size > 0 || !!this.params.watchSlidesProgress || this.has('controller') || ['progress', 'setTranslate', 'sliderMove', 'touchMove'].some((name) => this.hears(name));
  }

  /** How it glides on by itself after a swipe, when it does. */
  private get freedom(): FreeModeOptions | null {
    const { freeMode } = this.params;
    return this.has('freeMode') ? (typeof freeMode === 'object' ? freeMode : {}) : null;
  }

  // ---- going somewhere

  /** Goes to a stop, and tells of it as Swiper does. */
  private go(stop: number, speed: number, isTold: boolean, way?: 'next' | 'prev' | 'reset', to = placeOf(this.track, stop), ease = this.ease): boolean {
    const before = this.activeIndex;
    const was = this.stop;
    const wasSnap = this.snapIndex;
    this.stop = stop;
    const isOther = this.activeIndex !== before;
    const direction = way ?? (stop > was ? 'next' : stop < was ? 'prev' : 'reset');
    if (direction !== 'reset') this.swipeDirection = direction;
    if (isTold) this.emit('beforeTransitionStart', speed, false);
    if (isTold && isOther) this.emit('beforeSlideChangeStart');
    this.moveTo(to, speed);
    if (isOther) this.previousIndex = before;
    this.tell();
    if (this.snapIndex !== wasSnap) this.emit('snapIndexChange');
    if (isOther) {
      this.emit('activeIndexChange');
      this.emit('realIndexChange');
      this.emit('slideChange');
      this.follow();
    }
    const starts = (): void => {
      if (!isTold) return;
      this.emit('transitionStart');
      if (isOther) {
        this.emit('slideChangeTransitionStart');
        if (direction !== 'reset') this.emit(direction === 'next' ? 'slideNextTransitionStart' : 'slidePrevTransitionStart');
      } else this.emit('slideResetTransitionStart');
    };
    const ends = (): void => {
      this.animating = false;
      this.tell();
      if (!isTold) return;
      this.emit('transitionEnd');
      if (isOther) {
        this.emit('slideChangeTransitionEnd');
        if (direction !== 'reset') this.emit(direction === 'next' ? 'slideNextTransitionEnd' : 'slidePrevTransitionEnd');
      } else this.emit('slideResetTransitionEnd');
    };
    starts();
    if (speed > 0 && this.at.value !== to) {
      this.animating = true;
      this.run(to, speed, ease, ends);
    } else {
      this.at.value = to;
      ends();
    }
    return true;
  }

  /** Moves the slides on the UI thread; `done` only when nothing came between. */
  private run(to: number, speed: number, ease: string, done: () => void): void {
    const turn = ++this.turn;
    const ended = (): void => {
      if (turn === this.turn && !this.destroyed) done();
    };
    this.at.value = withTiming(to, { duration: speed, easing: easingOf(ease) }, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(ended);
    });
  }

  /** Says where the slides are or will be. */
  private moveTo(to: number, speed: number): void {
    const [wasFirst, wasLast] = [this.isBeginning, this.isEnd];
    this.turn++;
    this.place = to;
    this.duration = speed;
    this.emit('setTransition', speed);
    this.emit('setTranslate', this.translate);
    this.emit('progress', this.progress);
    if (this.isBeginning && !wasFirst) this.emit('reachBeginning');
    if (this.isEnd && !wasLast) this.emit('reachEnd');
    if ((this.isBeginning && !wasFirst) || (this.isEnd && !wasLast)) this.emit('toEdge');
    if ((wasFirst && !this.isBeginning) || (wasLast && !this.isEnd)) this.emit('fromEdge');
    this.lead(speed);
  }

  /** Takes the Swipers with it that it controls. */
  private lead(speed: number): void {
    const { controller } = this.params;
    if (!this.has('controller') || !controller?.control || typeof controller.control === 'string') return;
    for (const other of [controller.control].flat() as Swiper[]) {
      if (other === this || other.destroyed) continue;
      const share = controller.inverse ? 1 - this.progress : this.progress;
      other.setProgress(share, speed);
    }
  }

  /** Shows the small picture of the slide that is shown. */
  private follow(): void {
    const { thumbs } = this;
    if (!thumbs) return;
    thumbs.tell();
    if (!thumbs.isVisible(this.realIndex, true)) thumbs.slideTo(this.realIndex);
  }

  slideTo(index = 0, speed: number = this.params.speed, runCallbacks = true): boolean {
    if (!this.track.rests.length || !this.enabled || this.destroyed) return false;
    if (this.animating && this.params.preventInteractionOnTransition) return false;
    return this.go(stopOf(this.track, Number(index), this.stop), speed, runCallbacks);
  }
  slideToLoop(index = 0, speed: number = this.params.speed, runCallbacks = true): boolean {
    return this.slideTo(index, speed, runCallbacks);
  }
  slideNext(speed: number = this.params.speed, runCallbacks = true): boolean {
    return this.step(1, speed, runCallbacks);
  }
  slidePrev(speed: number = this.params.speed, runCallbacks = true): boolean {
    return this.step(-1, speed, runCallbacks);
  }
  private step(by: 1 | -1, speed: number, isTold: boolean): boolean {
    const { rests, loops } = this.track;
    if (!rests.length || !this.enabled || this.destroyed) return false;
    if (this.animating && this.params.preventInteractionOnTransition) return false;
    const next = this.stop + by;
    if (!loops && (next < 0 || next >= rests.length)) return this.params.rewind && rests.length > 1 ? this.go(by > 0 ? 0 : rests.length - 1, speed, isTold, by > 0 ? 'next' : 'prev') : false;
    return this.go(next, speed, isTold, by > 0 ? 'next' : 'prev');
  }
  slideReset(speed: number = this.params.speed, runCallbacks = true): boolean {
    return this.go(this.stop, speed, runCallbacks, 'reset');
  }
  slideToClosest(speed: number = this.params.speed, runCallbacks = true): boolean {
    return this.go(stopNear(this.track, this.at.value), speed, runCallbacks);
  }

  /** Puts the slides at a place, over the time `setTransition` said. */
  setTranslate(translate: number): void {
    const to = translate * -this.sign;
    this.place = to;
    this.stop = stopNear(this.track, to);
    this.turn++;
    if (this.duration > 0) this.at.value = withTiming(to, { duration: this.duration, easing: easingOf(this.ease) });
    else this.at.value = to;
    this.emit('setTranslate', translate);
    this.tell();
  }
  setTransition(duration: number): void {
    this.duration = duration;
    this.emit('setTransition', duration);
  }
  translateTo(translate = 0, speed: number = this.params.speed): boolean {
    this.setTransition(speed);
    this.setTranslate(translate);
    return true;
  }
  setProgress(progress: number, speed = 0): void {
    const { first, last, total, loops } = this.track;
    this.translateTo((first + progress * (loops ? total : last - first)) * -this.sign, speed);
  }

  // ---- under a finger

  readonly drag: DragHeard = {
    down: () => {
      this.autoplay.touch(true);
      this.emit('touchStart', null);
    },
    up: () => {
      this.autoplay.touch(false);
      this.emit('touchEnd', null);
    },
    begin: (at) => {
      this.turn++;
      this.animating = false;
      this.began = Date.now();
      this.from = stopNear(this.track, at);
      this.place = at;
      this.emit('sliderFirstMove', null);
    },
    move: (at, by) => {
      this.touches.diff = -by;
      this.place = at;
      const before = this.activeIndex;
      // a carousel that glides freely has the slide it is at, and not the one it began at
      if (this.freedom) this.stop = stopNear(this.track, at);
      this.emit('touchMove', null);
      this.emit('sliderMove', null);
      this.emit('progress', this.progress);
      this.emit('setTranslate', this.translate);
      this.lead(0);
      if (this.activeIndex !== before) this.changed(before);
      else if (this.params.watchSlidesProgress) this.tell();
    },
    end: (at, by, speed) => {
      this.swipeDirection = by > 0 ? 'next' : 'prev';
      this.autoplay.wasMoved();
      if (this.freedom) return this.glide(at, speed, this.freedom);
      const { shortSwipes, longSwipes, longSwipesMs, longSwipesRatio, speed: takes, followFinger, allowSlideNext, allowSlidePrev } = this.params;
      const way = by > 0 ? 1 : -1;
      const from = followFinger ? at : at + by;
      let stop = (way > 0 ? allowSlideNext : allowSlidePrev) ? stopAfter(this.track, this.from, from, { took: Date.now() - this.began, way, shortSwipes, longSwipes, longSwipesMs, longSwipesRatio }) : this.from;
      if (!this.track.loops) stop = Math.min(this.track.rests.length - 1, Math.max(0, stop));
      this.go(stop, takes, true, stop === this.stop ? 'reset' : undefined);
    },
  };

  private changed(before: number): void {
    this.previousIndex = before;
    this.emit('activeIndexChange');
    this.emit('realIndexChange');
    this.emit('slideChange');
    this.follow();
    this.tell();
  }

  /** Goes on after a finger let go, less and less, and back from beyond the ends. */
  private glide(at: number, speed: number, { momentum = true, momentumRatio = 1, momentumVelocityRatio = 1, momentumBounce = true, momentumBounceRatio = 1, minimumVelocity = 0.02, sticky = false }: FreeModeOptions): void {
    const { first, last, loops } = this.track;
    const ends = (place: number): number => (loops ? place : Math.min(last, Math.max(first, place)));
    const isFast = Math.abs(speed) / 1000 > minimumVelocity;
    const takes = 1000 * momentumRatio;
    let to = momentum && isFast ? at + (speed * momentumVelocityRatio * momentumRatio) / 2 : at;
    if (sticky) to = placeOf(this.track, stopNear(this.track, ends(to)));
    const rest = ends(to);
    const before = this.activeIndex;
    this.stop = stopNear(this.track, rest);
    this.moveTo(rest, takes);
    this.emit('transitionStart');
    if (this.activeIndex !== before) this.changed(before);
    if (rest === at) return this.emit('transitionEnd');
    this.animating = true;
    const done = (): void => {
      this.animating = false;
      this.tell();
      this.emit('transitionEnd');
    };
    const isPast = rest !== to && momentumBounce && at >= first && at <= last;
    if (!isPast) return this.run(rest, at < first || at > last ? this.params.speed : takes, 'ease-out', done);
    // it runs a little past the end and comes back
    const past = Math.min(20, Math.abs(to - rest) * 0.1) * momentumBounceRatio * Math.sign(to - rest);
    this.emit('momentumBounce');
    this.run(rest + past, Math.max(120, (Math.abs(rest - at) / Math.max(1, Math.abs(speed))) * 1500), 'ease-out', () => this.run(rest, this.params.speed, 'ease', done));
  }

  /** A finger that touched a slide without moving it. */
  pressed(slide: number, event: unknown): void {
    this.clickedIndex = slide;
    this.clickedSlide = this.slides[slide];
    this.emit('tap', event);
    this.emit('click', event);
    if (this.params.slideToClickedSlide && slide !== this.activeIndex) this.slideTo(slide);
    for (const main of swipers) if (main.thumbs === this) main.slideTo(slide);
  }

  // ---- by itself

  readonly autoplay = new Clock(this);

  // ---- telling others

  /** The handlers written on the component, which are others at each render. */
  listen(handlers: ReadonlyMap<string, Handler>): void {
    this.written = handlers;
    this.rule();
  }
  hears(name: string): boolean {
    return this.written.has(name) || !!this.heard.get(name)?.size;
  }
  on(events: string, handler: Handler): this {
    for (const name of events.split(' ')) {
      let all = this.heard.get(name);
      if (!all) this.heard.set(name, (all = new Set()));
      all.add(handler);
    }
    this.rule();
    return this;
  }
  once(events: string, handler: Handler): this {
    const only: Handler = (...args) => {
      this.off(events, only);
      handler(...args);
    };
    return this.on(events, only);
  }
  off(events: string, handler?: Handler): this {
    for (const name of events.split(' ')) {
      if (handler) this.heard.get(name)?.delete(handler);
      else this.heard.delete(name);
    }
    return this;
  }
  onAny(handler: Handler): this {
    this.any.add(handler);
    return this;
  }
  offAny(handler: Handler): this {
    this.any.delete(handler);
    return this;
  }
  emit(name: keyof SwiperEvents | (string & {}), ...args: unknown[]): void {
    if (this.destroyed && !/estroy/.test(name)) return;
    this.written.get(name)?.(this, ...args);
    for (const handler of [...(this.heard.get(name) ?? [])]) handler(this, ...args);
    for (const handler of [...this.any]) handler(name, this, ...args);
  }

  /** For what is drawn by it: asks again when it is told. */
  readonly watch = (seen: () => void): (() => void) => {
    this.seen.add(seen);
    return () => void this.seen.delete(seen);
  };
  readonly round = (): number => this.version;
  tell(): void {
    this.version++;
    for (const seen of [...this.seen]) seen();
  }

  // ---- its life

  init(): this {
    if (this.initialized) return this;
    this.emit('beforeInit');
    this.stop = stopOf(this.track, this.params.initialSlide, 0);
    this.place = placeOf(this.track, this.stop);
    this.at.value = this.place;
    this.initialized = true;
    this.destroyed = false;
    swipers.add(this);
    tellWatchers();
    this.emit('init');
    this.emit('afterInit');
    this.tell();
    return this;
  }
  enable(): void {
    this.enabled = true;
    this.params.enabled = true;
    this.tell();
  }
  disable(): void {
    this.enabled = false;
    this.params.enabled = false;
    this.tell();
  }
  changeDirection(direction: 'horizontal' | 'vertical' = this.isAcross ? 'vertical' : 'horizontal'): this {
    this.params.direction = direction;
    this.update();
    this.emit('changeDirection');
    return this;
  }
  destroy(): null {
    if (this.destroyed) return null;
    this.emit('beforeDestroy');
    this.autoplay.end();
    this.turn++;
    this.at.value = this.place;
    this.emit('destroy');
    this.destroyed = true;
    this.initialized = false;
    swipers.delete(this);
    tellWatchers();
    return null;
  }

  /** The controls that turn its slides, when it has them. */
  get navigation(): NavigationOptions {
    const { navigation } = this.params;
    if (typeof navigation === 'object') return navigation;
    return {};
  }
}

const NAMED: { readonly [name: string]: readonly [number, number, number, number] } = { ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };

/** A timing function as CSS writes it. */
function easingOf(ease: string): ((t: number) => number) | { factory: () => (t: number) => number } {
  if (ease === 'linear') return Easing.linear;
  const [a = 0.25, b = 0.1, c = 0.25, d = 1] = NAMED[ease] ?? (/^cubic-bezier\((.*)\)$/.exec(ease)?.[1] ?? '').split(',').filter(Boolean).map(Number);
  return Easing.bezier(a, b, c, d);
}

/** Turns the slides by itself. */
class Clock {
  running = false;
  paused = false;
  timeLeft = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private until = 0;
  private waits = 0;
  private wasDragged = false;
  private stopHearing: (() => void) | null = null;

  constructor(private readonly swiper: Swiper) {}

  private get options(): AutoplayOptions {
    const { autoplay } = this.swiper.params;
    return typeof autoplay === 'object' ? autoplay : {};
  }

  start(): boolean {
    if (this.running || !this.swiper.initialized) return false;
    this.running = true;
    this.paused = false;
    this.swiper.emit('autoplayStart');
    this.wind();
    return true;
  }
  stop(): boolean {
    if (!this.running) return false;
    this.end();
    this.swiper.emit('autoplayStop');
    return true;
  }
  pause(): void {
    if (!this.running || this.paused) return;
    this.paused = true;
    this.timeLeft = Math.max(0, this.until - Date.now());
    this.clear();
    this.swiper.emit('autoplayPause');
  }
  resume(): void {
    if (!this.running || !this.paused) return;
    this.paused = false;
    this.wind(this.timeLeft);
    this.swiper.emit('autoplayResume');
  }

  /** A finger is on the slides, or has gone. */
  touch(isDown: boolean): void {
    if (!this.running) return;
    if (isDown) {
      this.wasDragged = false;
      this.pause();
    } else if (!this.wasDragged) this.resume();
    else if (this.options.disableOnInteraction === false) {
      this.paused = false;
      this.wind();
      this.swiper.emit('autoplayResume');
    } else this.stop();
  }
  wasMoved(): void {
    this.wasDragged = true;
  }

  end(): void {
    this.running = false;
    this.paused = false;
    this.clear();
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.ticker) clearInterval(this.ticker);
    this.stopHearing?.();
    this.timer = null;
    this.ticker = null;
    this.stopHearing = null;
  }

  private wind(left?: number): void {
    this.clear();
    const { swiper } = this;
    const { delay = 3000 } = this.options;
    const whole = swiper.slides[swiper.realIndex]?.autoplay ?? delay;
    this.waits = left ?? whole;
    this.until = Date.now() + this.waits;
    if (swiper.hears('autoplayTimeLeft')) {
      this.ticker = setInterval(() => {
        const time = Math.max(0, this.until - Date.now());
        swiper.emit('autoplayTimeLeft', time, whole ? time / whole : 0);
      }, 16);
    }
    this.timer = setTimeout(() => this.turn(), this.waits);
  }

  private turn(): void {
    const { swiper } = this;
    const { reverseDirection = false, stopOnLastSlide = false, waitForTransition = true } = this.options;
    const { speed } = swiper.params;
    const isLast = reverseDirection ? swiper.isBeginning : swiper.isEnd;
    if (isLast && stopOnLastSlide) return void this.stop();
    this.clear();
    const goesOn = (): void => {
      if (this.running && !this.paused) this.wind();
    };
    if (waitForTransition) {
      const hears = (): void => {
        this.stopHearing = null;
        swiper.off('transitionEnd', hears);
        goesOn();
      };
      swiper.on('transitionEnd', hears);
      this.stopHearing = () => swiper.off('transitionEnd', hears);
    }
    const count = swiper.snapGrid.length;
    if (isLast) swiper.slideTo(reverseDirection ? swiper.slides.length - 1 : 0, speed);
    else if (reverseDirection) swiper.slidePrev(speed);
    else swiper.slideNext(speed);
    swiper.emit('autoplay');
    // one slide alone never ends a transition
    if (!waitForTransition || count < 2) goesOn();
  }
}

export default Swiper;
