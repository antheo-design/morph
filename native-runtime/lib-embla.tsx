import { cloneElement, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, createContext, use, type ReactElement, type ReactNode, type Ref } from 'react';
import { useWindowDimensions, View, type HostInstance } from 'react-native';
import { useAnimatedReaction, useAnimatedStyle } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { EmblaCarousel, globals, type EmblaCarouselType, type EmblaOptionsType, type EmblaPluginType } from './lib-embla-core';
import { over, type Given } from './lib-moved';
import { roundOf } from './lib-slides';
import { SlideDrag } from './lib-slides-drag';

export type { EmblaCarouselType, EmblaEventType, EmblaOptionsType, EmblaPluginType } from './lib-embla-core';

/** The ref of the box the slides move in. On a phone it carries the carousel, which the box asks for. */
export type EmblaViewportRefType = ((view: any) => void) & { carousel: EmblaCarousel };
export type UseEmblaCarouselType = [EmblaViewportRefType, EmblaCarouselType | undefined];

const said = (options: unknown): string => JSON.stringify(options, (_, value: unknown) => (typeof value === 'function' ? String(value) : value)) ?? '';

/** `embla-carousel-react`. */
function useEmblaCarousel(options?: EmblaOptionsType, plugins?: EmblaPluginType[]): UseEmblaCarouselType {
  const [carousel] = useState(() => new EmblaCarousel());
  const [api, setApi] = useState<EmblaCarouselType | undefined>(undefined);
  const window = useWindowDimensions();
  // plugins are made anew each time it is drawn: another one is one with other options
  const says = `${said(options)} ${said(plugins?.map((one) => [one.name, one.options]))} ${window.width} ${window.height}`;
  const known = useRef('');
  if (!known.current) {
    known.current = says;
    carousel.take(options, plugins);
  }
  useLayoutEffect(() => {
    if (known.current === says) return;
    known.current = says;
    carousel.take(options, plugins);
    carousel.reInit();
  });
  useEffect(() => {
    const look = (): void => setApi(carousel.isOn ? carousel : undefined);
    carousel.start();
    look();
    const stop = carousel.watch(look);
    return () => {
      stop();
      carousel.destroy();
    };
  }, [carousel]);
  const ref = useMemo((): EmblaViewportRefType => Object.assign(() => {}, { carousel }), [carousel]);
  return [ref, api];
}
useEmblaCarousel.globalOptions = undefined as EmblaOptionsType | undefined;
Object.defineProperty(useEmblaCarousel, 'globalOptions', { get: () => globals.options, set: (options: EmblaOptionsType | undefined) => (globals.options = options) });

export default useEmblaCarousel;

type Box = ReactElement<Given>;

const Around = createContext<EmblaCarousel | null>(null);

/** The box the slides move in, by the ref it was given. Any other ref is one like any other. */
export function EmblaView({ of, children }: { of: Ref<any> | undefined; children: Box }): ReactNode {
  const carousel = (of as Partial<EmblaViewportRefType> | null | undefined)?.carousel;
  if (!(carousel instanceof EmblaCarousel)) return cloneElement(children, { ref: of });
  return <Viewport carousel={carousel}>{children}</Viewport>;
}

function Viewport({ carousel, children }: { carousel: EmblaCarousel; children: Box }): ReactNode {
  useSyncExternalStore(carousel.watch, () => carousel.version);
  const [take] = useState(() => (view: HostInstance | null) => {
    carousel.view = view;
  });
  return (
    <Around value={carousel}>
      <SlideDrag at={carousel.at} rules={carousel.rules} heard={carousel.drag} isOn={carousel.isDragged} isAcross={carousel.isAcross} near={Math.max(1, carousel.options.dragThreshold)}>
        {over(children, { ref: take, onLayout: carousel.look }, null, false)}
      </SlideDrag>
    </Around>
  );
}

/** The row the slides stand in, which moves. `whole`: a component of the project's draws it, so a box around it moves. */
export function EmblaRow({ whole, children }: { whole?: boolean; children: ReactElement }): ReactNode {
  const carousel = use(Around);
  if (!carousel) return children;
  return <Row carousel={carousel} whole={!!whole}>{whole ? <View>{children}</View> : (children as Box)}</Row>;
}

function Row({ carousel, whole, children }: { carousel: EmblaCarousel; whole: boolean; children: Box }): ReactNode {
  useSyncExternalStore(carousel.watch, () => carousel.version);
  const { at, isAcross, track, sign, isFollowed, isOn, turnRounds, moved } = carousel;
  const { loops, room, starts, sizes, total } = track;
  const style = useAnimatedStyle(() => (isOn ? { transform: [isAcross ? { translateX: -at.value * sign } : { translateY: -at.value }] } : {}), [at, isAcross, sign, isOn]);
  const [take] = useState(() => (view: HostInstance | null) => {
    carousel.row = whole ? ((view?.children[0] as HostInstance | undefined) ?? null) : view;
  });
  // the slides may be others each time this is drawn
  useLayoutEffect(() => carousel.look());
  useAnimatedReaction(
    () => (loops ? starts.map((start, i) => roundOf(at.value, room, start, sizes[i] ?? 0, total)) : []),
    (now, before) => {
      if (loops && now.join() !== before?.join()) scheduleOnRN(turnRounds, now);
    },
    [at, loops, room, starts, sizes, total],
  );
  useAnimatedReaction(
    () => at.value,
    (now, before) => {
      if (isFollowed && before !== null && now !== before) scheduleOnRN(moved);
    },
    [at, isFollowed],
  );
  return over(children, { ref: take, onLayout: carousel.look }, style);
}
