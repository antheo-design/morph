import type { EmblaCarouselType, EmblaPluginType, OptionsHandler } from './lib-embla-core';

interface Options {
  active: boolean;
  delay: number | ((snaps: number[], api: EmblaCarouselType) => number[]);
  jump: boolean;
  playOnInit: boolean;
  stopOnFocusIn: boolean;
  stopOnInteraction: boolean;
  stopOnMouseEnter: boolean;
  stopOnLastSnap: boolean;
  rootNode: ((root: any) => any) | null;
}
export type AutoplayOptionsType = Partial<Options> & { breakpoints?: { [query: string]: Partial<Options> } };

export interface AutoplayType extends EmblaPluginType {
  play: (jump?: boolean) => void;
  stop: () => void;
  reset: () => void;
  isPlaying: () => boolean;
  timeUntilNext: () => number | null;
}

/** `embla-carousel-autoplay`: goes on by itself. A finger on the slides holds it, and ends it unless `stopOnInteraction` is false. */
function Autoplay(given: AutoplayOptionsType = {}): AutoplayType {
  let api: EmblaCarouselType | null = null;
  let options: Options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let [isOn, isHeld, due] = [false, false, 0];

  const clear = (): void => {
    clearTimeout(timer);
    timer = undefined;
    due = 0;
  };
  const wait = (): void => {
    clear();
    if (!isOn || isHeld || !api) return;
    const { delay } = options;
    const ms = typeof delay === 'function' ? (delay(api.scrollSnapList(), api)[api.selectedScrollSnap()] ?? 4000) : delay;
    due = Date.now() + ms;
    timer = setTimeout(next, ms);
    api.emit('autoplay:timerset');
  };
  const next = (): void => {
    if (!api) return;
    const isLast = api.selectedScrollSnap() === api.scrollSnapList().length - 1;
    if (isLast && options.stopOnLastSnap) return stop();
    if (api.canScrollNext()) api.scrollNext(options.jump);
    else api.scrollTo(0, options.jump);
    api.emit('autoplay:select');
    wait();
  };
  const play = (jump?: boolean): void => {
    if (jump !== undefined) options.jump = jump;
    if (!isOn) api?.emit('autoplay:play');
    isOn = true;
    wait();
  };
  const stop = (): void => {
    clear();
    if (isOn) api?.emit('autoplay:stop');
    isOn = false;
  };
  const hold = (): void => {
    isHeld = true;
    clear();
  };
  const release = (): void => {
    isHeld = false;
    if (options.stopOnInteraction) stop();
    else wait();
  };
  return {
    name: 'autoplay',
    options: given,
    init(carousel: EmblaCarouselType, { optionsAtMedia }: OptionsHandler) {
      const was = isOn;
      const isFirst = api !== carousel;
      api = carousel;
      options = { active: true, delay: 4000, jump: false, playOnInit: true, stopOnFocusIn: true, stopOnInteraction: true, stopOnMouseEnter: false, stopOnLastSnap: false, rootNode: null, ...optionsAtMedia(given) };
      carousel.on('pointerDown', hold).on('pointerUp', release);
      if (carousel.scrollSnapList().length > 1 && (isFirst ? options.playOnInit : was)) play();
    },
    destroy() {
      clear();
      api?.off('pointerDown', hold).off('pointerUp', release);
    },
    play,
    stop,
    reset: () => {
      if (isOn) wait();
    },
    isPlaying: () => isOn,
    timeUntilNext: () => (due ? Math.max(0, due - Date.now()) : null),
  };
}
Autoplay.globalOptions = undefined as AutoplayOptionsType | undefined;

export default Autoplay;
