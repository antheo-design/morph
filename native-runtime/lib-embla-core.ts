import { Dimensions, I18nManager, type HostInstance } from 'react-native';
import { cancelAnimation, Easing, makeMutable, withDecay, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { placeOf, progressOf, roundOf, stopNear, stopOf, trackAlong, type Track } from './lib-slides';
import type { DragHeard, DragRules } from './lib-slides-drag';

/** Embla Carousel, by the names it has: a finger or the code moves the row of slides, on the UI thread. */

export type EmblaEventType = 'init' | 'pointerDown' | 'pointerUp' | 'slidesChanged' | 'slidesInView' | 'scroll' | 'select' | 'settle' | 'destroy' | 'reInit' | 'resize' | 'slideFocusStart' | 'slideFocus' | (string & {});
type Heard = (api: EmblaCarouselType, event: EmblaEventType) => void;

type Align = 'start' | 'center' | 'end' | number | ((viewSize: number, snapSize: number, index: number) => number);

interface Options {
  active: boolean;
  align: Align;
  axis: 'x' | 'y';
  container: string | HostInstance | null;
  slides: string | readonly HostInstance[] | null;
  containScroll: 'trimSnaps' | 'keepSnaps' | '' | false;
  direction: 'ltr' | 'rtl';
  slidesToScroll: 'auto' | number;
  dragFree: boolean;
  dragThreshold: number;
  inViewThreshold: number | number[];
  loop: boolean;
  skipSnaps: boolean;
  duration: number;
  startIndex: number;
  watchDrag: boolean | ((api: EmblaCarouselType, event: any) => boolean | void);
  watchResize: boolean | ((api: EmblaCarouselType, entries: any) => boolean | void);
  watchSlides: boolean | ((api: EmblaCarouselType, records: any) => boolean | void);
  watchFocus: boolean | ((api: EmblaCarouselType, event: any) => boolean | void);
}
export type EmblaOptionsType = Partial<Options> & { breakpoints?: { [query: string]: Partial<Options> } };

export interface EmblaPluginType {
  name: string;
  options: any;
  init: (api: EmblaCarouselType, options: OptionsHandler) => void;
  destroy: () => void;
  [method: string]: any;
}
export type EmblaPluginsType = { [name: string]: EmblaPluginType };

export interface OptionsHandler {
  mergeOptions: <A extends object, B extends object>(first: A, second?: B) => A & B;
  optionsAtMedia: <A extends object>(options: A) => A;
  optionsMediaQueries: (options: readonly object[]) => never[];
}

const USUAL: Options = {
  active: true, align: 'center', axis: 'x', container: null, slides: null, containScroll: 'trimSnaps', direction: 'ltr', slidesToScroll: 1, dragFree: false, dragThreshold: 10, inViewThreshold: 0,
  loop: false, skipSnaps: false, duration: 25, startIndex: 0, watchDrag: true, watchResize: true, watchSlides: true, watchFocus: true,
};

/** `(min-width: 768px) and (orientation: portrait)`, as the window is now. */
function holds(query: string): boolean {
  const { width, height } = Dimensions.get('window');
  return query.split(/\s+and\s+/i).every((one) => {
    const [, bound, side, size] = /\(\s*(min|max)-(width|height)\s*:\s*([\d.]+)(?:px)?\s*\)/i.exec(one) ?? [];
    if (bound) return bound.toLowerCase() === 'min' ? (side === 'width' ? width : height) >= Number(size) : (side === 'width' ? width : height) <= Number(size);
    const [, way] = /\(\s*orientation\s*:\s*(portrait|landscape)\s*\)/i.exec(one) ?? [];
    return way ? (way === 'portrait') === height >= width : /^\s*(?:all|screen)\s*$/i.test(one);
  });
}

const handler: OptionsHandler = {
  mergeOptions: (first, second) => ({ ...first, ...second }) as never,
  optionsAtMedia: (options) => {
    const { breakpoints = {}, ...rest } = options as { breakpoints?: Record<string, object> };
    return Object.assign({}, rest, ...Object.entries(breakpoints).filter(([query]) => holds(query)).map(([, more]) => more)) as never;
  },
  optionsMediaQueries: () => [],
};

/** One in motion takes this many milliseconds for each step of `duration`. */
const STEP = 20;

export class EmblaCarousel {
  /** where the row is, in points towards the last slide */
  readonly at: SharedValue<number> = makeMutable(0);
  readonly rules: SharedValue<DragRules> = makeMutable<DragRules>({ sign: 1, first: 0, last: 0, ratio: 1, give: 0.85, canNext: true, canPrev: true, follows: true, tells: false });
  options: Options = USUAL;
  view: HostInstance | null = null;
  row: HostInstance | null = null;
  track: Track = trackAlong({ room: 0, starts: [], sizes: [], gap: 0 }, { align: () => 0, group: 1, contain: 'trim', loops: false });
  isOn = false;
  private given: EmblaOptionsType = {};
  private all: readonly EmblaPluginType[] = [];
  private running: EmblaPluginType[] = [];
  private stop = 0;
  private before = 0;
  private turn = 0;
  private shown = '';
  private readonly rounds = new Map<HostInstance, number>();
  private readonly heard = new Map<string, Set<Heard>>();
  private readonly seen = new Set<() => void>();

  // ---- what the components ask

  get isAcross(): boolean {
    return this.options.axis !== 'y';
  }
  get sign(): number {
    return this.isAcross && (this.options.direction === 'rtl' || I18nManager.isRTL) ? -1 : 1;
  }
  get isDragged(): boolean {
    return this.isOn && this.options.active && this.options.watchDrag !== false && this.track.rests.length > 1;
  }
  /** Hears of anything the components draw. */
  readonly watch = (see: () => void): (() => void) => {
    this.seen.add(see);
    return () => void this.seen.delete(see);
  };
  version = 0;
  private draw(): void {
    this.version++;
    for (const see of [...this.seen]) see();
  }

  // ---- where the slides are

  /** Takes the sizes of the slides from the screen; true when something else stands there than before. */
  measure(): boolean {
    const { view, row, options } = this;
    if (!view || !row) return false;
    const slides = this.slideNodes();
    const across = this.isAcross;
    let room = 0;
    // this answers at once, and leaves out what only moves a view and not its place
    row.measureLayout(view, (_x, _y, width, height) => void (room = across ? width : height));
    const rects = slides.map((slide) => {
      let rect = { start: 0, size: 0 };
      slide.measureLayout(row, (left, top, width, height) => void (rect = { start: across ? (this.sign > 0 ? left : room - left - width) : top, size: across ? width : height }));
      return rect;
    });
    const says = JSON.stringify([room, rects.map(({ start, size }) => [Math.round(start * 2), Math.round(size * 2)])]);
    if (says === this.shown) return false;
    this.shown = says;
    const [first, second] = rects;
    const { align, slidesToScroll, containScroll, loop } = options;
    this.track = trackAlong(
      { room, starts: rects.map(({ start }) => start), sizes: rects.map(({ size }) => size), gap: first && second ? Math.max(0, second.start - first.start - first.size) : 0 },
      {
        align: typeof align === 'function' ? align : (space, size) => (typeof align === 'number' ? space * align : align === 'start' ? 0 : align === 'end' ? space - size : (space - size) / 2),
        group: slidesToScroll === 'auto' ? 0 : Math.max(1, slidesToScroll), contain: containScroll ? (containScroll === 'keepSnaps' ? 'keep' : 'trim') : null, loops: loop,
      },
    );
    return true;
  }

  /** Stands each slide of a loop in the round that is seen. The numbers come from the UI thread when one of them changes. */
  readonly turnRounds = (rounds: readonly number[]): void => {
    this.slideNodes().forEach((slide, i) => {
      const round = rounds[i] ?? 0;
      if ((this.rounds.get(slide) ?? 0) === round) return;
      this.rounds.set(slide, round);
      const by = round * this.track.total * (this.isAcross ? this.sign : 1);
      slide.setNativeProps({ style: { transform: [this.isAcross ? { translateX: by } : { translateY: by }] } });
    });
  };

  // ---- its life

  take(options: EmblaOptionsType | undefined, plugins: readonly EmblaPluginType[] | undefined): void {
    this.given = options ?? {};
    this.all = plugins ?? [];
    this.options = { ...USUAL, ...globals.options, ...handler.optionsAtMedia(this.given) } as Options;
  }

  start(): void {
    if (!this.view || !this.row || this.isOn) return;
    this.measure();
    if (!this.track.sizes.length) return;
    this.isOn = true;
    this.stop = stopOf(this.track, this.options.startIndex, 0);
    this.before = this.stop;
    this.at.value = placeOf(this.track, this.stop);
    this.rule();
    this.plug();
    this.draw();
  }
  private plug(): void {
    const isActive = (one: EmblaPluginType): boolean => (handler.optionsAtMedia((one.options ?? {}) as { active?: boolean }) as { active?: boolean }).active !== false;
    this.running = this.options.active ? this.all.filter(isActive) : [];
    for (const one of this.running) one.init(this, handler);
  }
  private unplug(): void {
    for (const one of this.running) one.destroy();
    this.running = [];
  }

  private rule(): void {
    const { track } = this;
    this.rules.value = { sign: this.sign, first: track.loops ? null : track.first, last: track.loops ? null : track.last, ratio: 1, give: 0.85, canNext: true, canPrev: true, follows: true, tells: false };
  }

  /** The sizes on the screen may be others: the slide that is shown stays. */
  readonly look = (): void => {
    if (!this.isOn) return this.start();
    const count = this.track.sizes.length;
    if (!this.measure()) return;
    const isOther = this.track.sizes.length !== count;
    const { watchSlides, watchResize } = this.options;
    const watch = isOther ? watchSlides : watchResize;
    if (!watch || (typeof watch === 'function' && watch(this, []) === false)) return;
    this.emit(isOther ? 'slidesChanged' : 'resize');
    this.again();
  };

  private again(): void {
    this.unplug();
    const slide = this.track.slideOf[this.selectedScrollSnap()] ?? 0;
    this.shown = '';
    this.measure();
    this.stop = stopOf(this.track, slide, this.track.loops ? this.stop : 0);
    this.turn++;
    this.at.value = placeOf(this.track, this.stop);
    this.rule();
    this.plug();
    this.draw();
    this.emit('reInit');
  }

  readonly reInit = (options?: EmblaOptionsType, plugins?: readonly EmblaPluginType[]): void => {
    if (options || plugins) this.take(options ? { ...this.given, ...options } : this.given, plugins ?? this.all);
    if (this.isOn) this.again();
    else this.start();
  };
  readonly destroy = (): void => {
    if (!this.isOn) return;
    this.isOn = false;
    this.turn++;
    cancelAnimation(this.at);
    this.unplug();
    this.emit('destroy');
    this.heard.clear();
    this.draw();
  };

  // ---- going somewhere

  private go(stop: number, isJump: boolean, to = placeOf(this.track, stop), ms = Math.max(1, this.options.duration) * STEP): void {
    const isOther = stop !== this.stop;
    if (isOther) [this.before, this.stop] = [this.stop, stop];
    const turn = ++this.turn;
    const done = (): void => {
      if (turn !== this.turn || !this.isOn) return;
      this.emit('settle');
    };
    if (isJump || this.at.value === to) {
      this.at.value = to;
      if (isOther) this.emit('select');
      return done();
    }
    this.at.value = withTiming(to, { duration: ms, easing: Easing.out(Easing.exp) }, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(done);
    });
    if (isOther) this.emit('select');
  }
  readonly scrollTo = (index: number, jump = false): void => {
    const { rests, loops } = this.track;
    if (!this.isOn || !rests.length) return;
    const wanted = Math.min(rests.length - 1, Math.max(0, index));
    // in a loop it goes the shorter way
    this.go(loops ? wanted + Math.round((this.stop - wanted) / rests.length) * rests.length : wanted, jump);
  };
  readonly scrollNext = (jump = false): void => {
    if (this.canScrollNext()) this.go(this.stop + 1, jump);
  };
  readonly scrollPrev = (jump = false): void => {
    if (this.canScrollPrev()) this.go(this.stop - 1, jump);
  };
  readonly canScrollNext = (): boolean => this.isOn && this.options.active && this.track.rests.length > 0 && (this.track.loops || this.stop < this.track.rests.length - 1);
  readonly canScrollPrev = (): boolean => this.isOn && this.options.active && this.track.rests.length > 0 && (this.track.loops || this.stop > 0);

  private indexOf(stop: number): number {
    const { length } = this.track.rests;
    return length ? ((stop % length) + length) % length : 0;
  }
  readonly selectedScrollSnap = (): number => this.indexOf(this.stop);
  readonly previousScrollSnap = (): number => this.indexOf(this.before);
  /** how far along each stop is: 0 to 1 */
  readonly scrollSnapList = (): number[] => {
    const { rests, first, last, total, loops } = this.track;
    return rests.map((rest) => (loops ? (total ? (rest - first) / total : 0) : last > first ? (rest - first) / (last - first) : 0));
  };
  readonly scrollProgress = (): number => progressOf(this.track, this.at.value);

  // ---- what is there

  readonly rootNode = (): HostInstance => this.view as HostInstance;
  readonly containerNode = (): HostInstance => this.row as HostInstance;
  readonly slideNodes = (): HostInstance[] => (Array.isArray(this.options.slides) ? (this.options.slides as HostInstance[]) : this.row ? ([...this.row.children] as HostInstance[]) : []);
  readonly plugins = (): any => Object.fromEntries(this.running.map((one) => [one.name, one]));
  readonly slidesInView = (): number[] => {
    const { starts, sizes, total, loops, room } = this.track;
    const at = this.at.value;
    const [threshold = 0] = [this.options.inViewThreshold].flat();
    return starts.flatMap((start, i) => {
      const size = sizes[i] ?? 0;
      const from = start + (loops ? roundOf(at, room, start, size, total) * total : 0) - at;
      const share = (Math.min(room, from + size) - Math.max(0, from)) / (size || 1);
      return share > 0.005 && share >= threshold ? [i] : [];
    });
  };
  readonly slidesNotInView = (): number[] => {
    const seen = this.slidesInView();
    return this.track.sizes.flatMap((_, i) => (seen.includes(i) ? [] : [i]));
  };
  /** The part of its insides that effects made for it ask for. */
  readonly internalEngine = (): EngineType => {
    const { track, options, sign } = this;
    const registry = track.rests.map((_, stop) => track.sizes.flatMap((__, i) => (track.restOf[i] === stop ? [i] : [])));
    return {
      options, slideRegistry: registry, scrollSnaps: track.rests.map((rest) => -rest * sign), location: { get: () => -this.at.value * sign },
      slideLooper: { loopPoints: track.loops ? this.slideNodes().map((slide, index) => ({ index, target: () => (this.rounds.get(slide) ?? 0) * track.total * sign })) : [], canLoop: () => track.loops },
    };
  };

  // ---- who hears of it

  readonly on = (event: EmblaEventType, hear: Heard): this => {
    let all = this.heard.get(event);
    if (!all) this.heard.set(event, (all = new Set()));
    all.add(hear);
    if (event === 'scroll' || event === 'slidesInView') this.draw();
    return this;
  };
  readonly off = (event: EmblaEventType, hear: Heard): this => {
    this.heard.get(event)?.delete(hear);
    return this;
  };
  readonly emit = (event: EmblaEventType): this => {
    for (const hear of [...(this.heard.get(event) ?? [])]) hear(this, event);
    return this;
  };
  /** Whether each step of the row is worth telling. */
  get isFollowed(): boolean {
    return !!(this.heard.get('scroll')?.size || this.heard.get('slidesInView')?.size);
  }
  private inView = '';
  readonly moved = (): void => {
    if (!this.isOn) return;
    this.emit('scroll');
    const seen = this.slidesInView().join();
    if (seen === this.inView) return;
    this.inView = seen;
    this.emit('slidesInView');
  };

  // ---- under a finger

  private began = 0;
  readonly drag: DragHeard = {
    down: () => {
      const { watchDrag } = this.options;
      if (typeof watchDrag === 'function') watchDrag(this, null);
      this.emit('pointerDown');
    },
    up: () => void this.emit('pointerUp'),
    begin: () => {
      this.turn++;
      this.began = this.stop;
    },
    move: () => {},
    end: (at, _by, speed) => {
      const { track, options } = this;
      if (options.dragFree) return this.glide(speed);
      const near = stopNear(track, at);
      const isFlick = Math.abs(speed) > 300;
      const way = speed > 0 ? 1 : -1;
      const flung = options.skipSnaps ? stopNear(track, at + speed * 0.25) : this.began + way;
      const wanted = isFlick ? (way > 0 ? Math.max(near, flung) : Math.min(near, flung)) : near;
      this.go(track.loops ? wanted : Math.min(track.rests.length - 1, Math.max(0, wanted)), false);
    },
  };

  /** Rolls out by the speed of the finger and stops anywhere. */
  private glide(speed: number): void {
    const { track } = this;
    const from = this.at.value;
    if (!track.loops && (from < track.first || from > track.last)) return this.go(from < track.first ? 0 : track.rests.length - 1, false);
    const turn = ++this.turn;
    const done = (at: number): void => {
      if (turn !== this.turn || !this.isOn) return;
      this.reach(stopNear(this.track, at));
      this.emit('settle');
    };
    const { at } = this;
    at.value = withDecay({ velocity: speed, deceleration: 0.996, ...(track.loops ? {} : { clamp: [track.first, track.last] as [number, number] }) }, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(done, at.value);
    });
  }
  private reach(stop: number): void {
    if (stop === this.stop) return;
    [this.before, this.stop] = [this.stop, stop];
    this.emit('select');
  }
}

export type EmblaCarouselType = EmblaCarousel;

export interface EngineType {
  options: Options;
  /** the slides of each stop */
  slideRegistry: number[][];
  scrollSnaps: number[];
  location: { get: () => number };
  slideLooper: { loopPoints: { index: number; target: () => number }[]; canLoop: () => boolean };
}

/** What holds for every carousel: `useEmblaCarousel.globalOptions`. */
export const globals: { options: EmblaOptionsType | undefined } = { options: undefined };
