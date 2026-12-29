import type { HostInstance } from 'react-native';
import type { CreativePose } from './lib-swiper-poses';
import type { Swiper } from './lib-swiper-core';

/** What a Swiper is told, by the names Swiper gives it. */

/** a control: a selector, the element, or the ref that holds it */
type Element = HostInstance | string | { readonly current: unknown } | null | undefined;

export interface AutoplayOptions {
  delay?: number;
  disableOnInteraction?: boolean;
  pauseOnMouseEnter?: boolean;
  reverseDirection?: boolean;
  stopOnLastSlide?: boolean;
  waitForTransition?: boolean;
}

export interface NavigationOptions {
  enabled?: boolean;
  prevEl?: Element | readonly Element[];
  nextEl?: Element | readonly Element[];
  addIcons?: boolean;
  hideOnClick?: boolean;
  disabledClass?: string;
  hiddenClass?: string;
  lockClass?: string;
  navigationDisabledClass?: string;
}

export interface PaginationOptions {
  enabled?: boolean;
  el?: Element | readonly Element[];
  type?: 'bullets' | 'fraction' | 'progressbar' | 'custom';
  clickable?: boolean;
  hideOnClick?: boolean;
  dynamicBullets?: boolean;
  dynamicMainBullets?: number;
  progressbarOpposite?: boolean;
  bulletElement?: string;
  renderBullet?: (index: number, className: string) => string;
  renderFraction?: (currentClass: string, totalClass: string) => string;
  renderProgressbar?: (fillClass: string) => string;
  renderCustom?: (swiper: Swiper, current: number, total: number) => string;
  formatFractionCurrent?: (number: number) => number | string;
  formatFractionTotal?: (number: number) => number | string;
  [className: `${string}Class`]: string | undefined;
}

export interface ScrollbarOptions {
  enabled?: boolean;
  el?: Element;
  hide?: boolean;
  draggable?: boolean;
  snapOnRelease?: boolean;
  dragSize?: number | 'auto';
  [className: `${string}Class`]: string | undefined;
}

export interface FreeModeOptions {
  enabled?: boolean;
  momentum?: boolean;
  momentumRatio?: number;
  momentumVelocityRatio?: number;
  momentumBounce?: boolean;
  momentumBounceRatio?: number;
  minimumVelocity?: number;
  sticky?: boolean;
}

export interface SwiperOptions {
  init?: boolean;
  enabled?: boolean;
  direction?: 'horizontal' | 'vertical';
  oneWayMovement?: boolean;
  initialSlide?: number;
  speed?: number;
  cssMode?: boolean;
  width?: number | null;
  height?: number | null;
  autoHeight?: boolean;
  effect?: 'slide' | 'fade' | 'cube' | 'coverflow' | 'flip' | 'creative' | 'cards';
  slidesPerView?: number | 'auto';
  spaceBetween?: number | string;
  slidesPerGroup?: number;
  slidesPerGroupSkip?: number;
  slidesPerGroupAuto?: boolean;
  centeredSlides?: boolean;
  centeredSlidesBounds?: boolean;
  centerInsufficientSlides?: boolean;
  slidesOffsetBefore?: number;
  slidesOffsetAfter?: number;
  normalizeSlideIndex?: boolean;
  watchOverflow?: boolean;
  roundLengths?: boolean;
  touchRatio?: number;
  touchAngle?: number;
  simulateTouch?: boolean;
  shortSwipes?: boolean;
  longSwipes?: boolean;
  longSwipesRatio?: number;
  longSwipesMs?: number;
  followFinger?: boolean;
  allowTouchMove?: boolean;
  threshold?: number;
  touchMoveStopPropagation?: boolean;
  touchStartPreventDefault?: boolean;
  touchStartForcePreventDefault?: boolean;
  touchReleaseOnEdges?: boolean;
  touchEventsTarget?: 'container' | 'wrapper';
  resistance?: boolean;
  resistanceRatio?: number;
  edgeSwipeDetection?: boolean | string;
  edgeSwipeThreshold?: number;
  allowSlidePrev?: boolean;
  allowSlideNext?: boolean;
  swipeHandler?: unknown;
  noSwiping?: boolean;
  noSwipingClass?: string;
  noSwipingSelector?: string;
  passiveListeners?: boolean;
  nested?: boolean;
  focusableElements?: string;
  grabCursor?: boolean;
  preventClicks?: boolean;
  preventClicksPropagation?: boolean;
  slideToClickedSlide?: boolean;
  preventInteractionOnTransition?: boolean;
  watchSlidesProgress?: boolean;
  loop?: boolean;
  loopAddBlankSlides?: boolean;
  loopAdditionalSlides?: number;
  loopPreventsSliding?: boolean;
  /** of older versions */
  loopedSlides?: number;
  loopFillGroupWithBlank?: boolean;
  preloadImages?: boolean;
  rewind?: boolean;
  breakpoints?: { [width: number | string]: SwiperOptions };
  breakpointsBase?: string;
  observer?: boolean;
  observeParents?: boolean;
  observeSlideChildren?: boolean;
  resizeObserver?: boolean;
  updateOnWindowResize?: boolean;
  setWrapperSize?: boolean;
  virtualTranslate?: boolean;
  uniqueNavElements?: boolean;
  runCallbacksOnInit?: boolean;
  lazyPreloadPrevNext?: number;
  lazyPreloaderClass?: string;
  lazy?: boolean | object;
  swiperElementNodeName?: string;
  createElements?: boolean;
  url?: string | null;
  userAgent?: string | null;
  modules?: readonly unknown[];
  autoplay?: AutoplayOptions | boolean;
  navigation?: NavigationOptions | boolean;
  pagination?: PaginationOptions | boolean;
  scrollbar?: ScrollbarOptions | boolean;
  freeMode?: FreeModeOptions | boolean;
  coverflowEffect?: { rotate?: number; stretch?: number | string; depth?: number; scale?: number; modifier?: number; slideShadows?: boolean };
  cardsEffect?: { perSlideOffset?: number; perSlideRotate?: number; rotate?: boolean; slideShadows?: boolean };
  creativeEffect?: { prev?: CreativePose; next?: CreativePose; limitProgress?: number; progressMultiplier?: number; perspective?: boolean; shadowPerProgress?: boolean };
  cubeEffect?: { slideShadows?: boolean; shadow?: boolean; shadowOffset?: number; shadowScale?: number };
  fadeEffect?: { crossFade?: boolean };
  flipEffect?: { limitRotation?: boolean; slideShadows?: boolean };
  thumbs?: { swiper?: Swiper | string | null; slideThumbActiveClass?: string; thumbsContainerClass?: string; multipleActiveThumbs?: boolean; autoScrollOffset?: number };
  controller?: { control?: Swiper | readonly Swiper[] | string | null; inverse?: boolean; by?: 'slide' | 'container' };
  virtual?: boolean | { enabled?: boolean; slides?: readonly unknown[]; cache?: boolean; addSlidesBefore?: number; addSlidesAfter?: number; renderExternal?: unknown; renderExternalUpdate?: boolean; renderSlide?: unknown };
  parallax?: boolean | { enabled?: boolean };
  keyboard?: boolean | object;
  mousewheel?: boolean | object;
  a11y?: boolean | object;
  zoom?: boolean | object;
  grid?: { rows?: number; fill?: 'row' | 'column' };
  hashNavigation?: boolean | object;
  history?: boolean | object;
  on?: Partial<SwiperEvents>;
  [className: `${string}Class`]: string | undefined;
}

type Told = (swiper: Swiper) => void;
type Touched = (swiper: Swiper, event: any) => void;

/** What it tells, by the names Swiper gives it: `onSlideChange` in markup hears `slideChange`. */
export interface SwiperEvents {
  beforeInit: Told;
  init: Told;
  afterInit: Told;
  beforeDestroy: Told;
  destroy: Told;
  slideChange: Told;
  slideChangeTransitionStart: Told;
  slideChangeTransitionEnd: Told;
  slideNextTransitionStart: Told;
  slideNextTransitionEnd: Told;
  slidePrevTransitionStart: Told;
  slidePrevTransitionEnd: Told;
  slideResetTransitionStart: Told;
  slideResetTransitionEnd: Told;
  beforeSlideChangeStart: Told;
  beforeTransitionStart: (swiper: Swiper, speed: number, internal: unknown) => void;
  transitionStart: Told;
  transitionEnd: Told;
  activeIndexChange: Told;
  realIndexChange: Told;
  snapIndexChange: Told;
  touchStart: Touched;
  touchMove: Touched;
  touchMoveOpposite: Touched;
  touchEnd: Touched;
  sliderMove: Touched;
  sliderFirstMove: Touched;
  click: Touched;
  tap: Touched;
  doubleTap: Touched;
  doubleClick: Touched;
  progress: (swiper: Swiper, progress: number) => void;
  setTranslate: (swiper: Swiper, translate: number) => void;
  setTransition: (swiper: Swiper, duration: number) => void;
  reachBeginning: Told;
  reachEnd: Told;
  toEdge: Told;
  fromEdge: Told;
  resize: Told;
  beforeResize: Told;
  update: Told;
  observerUpdate: Told;
  breakpoint: (swiper: Swiper, params: SwiperOptions) => void;
  changeDirection: Told;
  orientationchange: Told;
  lock: Told;
  unlock: Told;
  loopFix: Told;
  beforeLoopFix: Told;
  slidesLengthChange: Told;
  snapGridLengthChange: Told;
  slidesGridLengthChange: Told;
  slidesUpdated: Told;
  momentumBounce: Told;
  autoplay: Told;
  autoplayStart: Told;
  autoplayStop: Told;
  autoplayPause: Told;
  autoplayResume: Told;
  autoplayTimeLeft: (swiper: Swiper, timeLeft: number, percentage: number) => void;
  navigationNext: Told;
  navigationPrev: Told;
  navigationHide: Told;
  navigationShow: Told;
  paginationUpdate: (swiper: Swiper, element: any) => void;
  paginationRender: (swiper: Swiper, element: any) => void;
  paginationHide: Told;
  paginationShow: Told;
}

/** What it does until it is told otherwise. */
export const USUAL = {
  enabled: true, direction: 'horizontal', initialSlide: 0, speed: 300, autoHeight: false, effect: 'slide', slidesPerView: 1, spaceBetween: 0, slidesPerGroup: 1, slidesPerGroupSkip: 0,
  slidesPerGroupAuto: false, centeredSlides: false, centeredSlidesBounds: false, centerInsufficientSlides: false, slidesOffsetBefore: 0, slidesOffsetAfter: 0, watchOverflow: true, touchRatio: 1, shortSwipes: true,
  longSwipes: true, longSwipesRatio: 0.5, longSwipesMs: 300, followFinger: true, allowTouchMove: true, threshold: 5, resistance: true, resistanceRatio: 0.85, allowSlidePrev: true, allowSlideNext: true,
  slideToClickedSlide: false, preventInteractionOnTransition: false, loop: false, rewind: false, oneWayMovement: false,
} as const satisfies SwiperOptions;

export type SwiperParams = SwiperOptions & { [name in keyof typeof USUAL]-?: NonNullable<SwiperOptions[name]> };
