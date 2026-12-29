import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Image, Pressable, StyleSheet, View, type HostInstance, type ViewStyle } from 'react-native';
import { syntheticEvent, type EventHandler, type SyntheticEvent } from './element-events';
import { attach } from './element-ref';
import { pressableProps, viewProps } from './element-props';
import type { ElementAttributes } from './element-types';

/** What a ref to a `<video>` or an `<audio>` gives. */
export interface MediaElement extends HostInstance {
  play(): Promise<void>;
  pause(): void;
  load(): void;
  readonly paused: boolean;
  readonly duration: number;
  currentTime: number;
  volume: number;
  muted: boolean;
  loop: boolean;
  playbackRate: number;
}

/** Sent by a player: `event.currentTarget` is the element, whose `currentTime` and `duration` it asks for. */
export type MediaHandler = EventHandler<SyntheticEvent<MediaElement>>;

export interface MediaAttributes extends Omit<ElementAttributes, 'children'> {
  src?: string;
  autoPlay?: boolean;
  controls?: boolean;
  loop?: boolean;
  muted?: boolean;
  preload?: string;
  onPlay?: MediaHandler;
  onPlaying?: MediaHandler;
  onPause?: MediaHandler;
  onEnded?: MediaHandler;
  onTimeUpdate?: MediaHandler;
  onDurationChange?: MediaHandler;
  onLoadedMetadata?: MediaHandler;
  onLoadedData?: MediaHandler;
  onCanPlay?: MediaHandler;
  onVolumeChange?: MediaHandler;
  onRateChange?: MediaHandler;
  onError?: MediaHandler;
}

export interface VideoAttributes extends MediaAttributes {
  /** the picture shown until it plays */
  poster?: string;
  playsInline?: boolean;
  width?: number | string;
  height?: number | string;
}

export interface VideoProps extends VideoAttributes {
  ref?: Ref<MediaElement>;
}

/** A `<video>`, played by expo-video: the phone's own player, with its own controls when `controls` asks for them. */
export function Video({ ref, src, poster, autoPlay = false, controls = false, loop = false, muted = false, width, height, onPlay, onPlaying, onPause, onEnded, onTimeUpdate, onDurationChange, onLoadedMetadata, onLoadedData, onCanPlay, onVolumeChange, onRateChange, onError, ...props }: VideoProps): ReactNode {
  const player = useVideoPlayer(src ?? null, (made) => {
    made.loop = loop;
    made.muted = muted;
    if (autoPlay) made.play();
  });
  useEffect(() => {
    player.loop = loop;
    player.muted = muted;
  }, [player, loop, muted]);
  const element = useRef<MediaElement>(null);
  const handlers = { onPlay, onPlaying, onPause, onEnded, onTimeUpdate, onDurationChange, onLoadedMetadata, onLoadedData, onCanPlay, onVolumeChange, onRateChange, onError };
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const asksTime = !!onTimeUpdate;
  useEffect(() => {
    // a browser tells the time about four times a second
    if (asksTime) player.timeUpdateEventInterval = 0.25;
    const send = (...names: (keyof typeof handlers)[]): void => {
      for (const name of names) if (element.current) latest.current[name]?.(syntheticEvent(name.slice(2).toLowerCase(), element.current, null));
    };
    const heard = [
      player.addListener('playingChange', ({ isPlaying }) => {
        if (isPlaying) setPlayed(true);
        if (isPlaying) send('onPlay', 'onPlaying');
        else send('onPause');
      }),
      player.addListener('playToEnd', () => send('onEnded')),
      player.addListener('timeUpdate', () => send('onTimeUpdate')),
      player.addListener('sourceLoad', () => send('onDurationChange', 'onLoadedMetadata')),
      player.addListener('volumeChange', () => send('onVolumeChange')),
      player.addListener('mutedChange', () => send('onVolumeChange')),
      player.addListener('playbackRateChange', () => send('onRateChange')),
      player.addListener('statusChange', ({ status }) => {
        if (status === 'readyToPlay') send('onLoadedData', 'onCanPlay');
        else if (status === 'error') send('onError');
      }),
    ];
    return () => heard.forEach((listener) => listener.remove());
  }, [player, asksTime]);

  const [played, setPlayed] = useState(false);
  const { style, ...shared } = viewProps(props);
  const [wide, tall] = [length(width), length(height)];
  const size = { width: wide, height: tall, aspectRatio: wide === undefined || tall === undefined ? 16 / 9 : undefined };
  const film = {
    ref: (view: VideoView | null) => {
      if (!view) return undefined;
      element.current = playable(view as unknown as HostInstance, player);
      return attach(ref, element.current);
    },
    player,
    nativeControls: controls,
    contentFit: 'contain' as const,
  };
  const pressed = !!props.onClick;
  if (!pressed && !poster) return <VideoView {...shared} {...film} style={[size, style as ViewStyle]} />;
  const inside = (
    <>
      <VideoView {...film} style={StyleSheet.absoluteFill} />
      {!!poster && !played && <Image src={poster} resizeMode="contain" style={[StyleSheet.absoluteFill, styles.poster]} />}
    </>
  );
  if (!pressed) return <View {...shared} style={[size, style]}>{inside}</View>;
  return <Pressable {...pressableProps(props)} style={[size, style]}>{inside}</Pressable>;
}

/** `640` and `'640'` are points; a share of what is around it stays one. */
function length(value: number | string | undefined): number | `${number}%` | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' && value.endsWith('%') ? (value as `${number}%`) : Number.parseFloat(String(value));
}

// presses go to the player's own controls under it
const styles = StyleSheet.create({ poster: { pointerEvents: 'none' } });

type Player = ReturnType<typeof useVideoPlayer>;

/** Gives the native view what a browser's media element has, played by `player`. */
function playable(view: HostInstance, player: Player): MediaElement {
  const field = (name: 'currentTime' | 'volume' | 'muted' | 'loop' | 'playbackRate'): PropertyDescriptor => ({
    configurable: true,
    get: () => player[name],
    set: (value: never) => {
      player[name] = value;
    },
  });
  return Object.defineProperties(view, {
    play: { configurable: true, value: async () => player.play() },
    pause: { configurable: true, value: () => player.pause() },
    load: { configurable: true, value: () => player.replay() },
    paused: { configurable: true, get: () => !player.playing },
    duration: { configurable: true, get: () => player.duration },
    currentTime: field('currentTime'),
    volume: field('volume'),
    muted: field('muted'),
    loop: field('loop'),
    playbackRate: field('playbackRate'),
  }) as MediaElement;
}

/** An `<audio>`. Nothing shows without `controls`, as in the browser. */
export function Audio({ style, controls, ...props }: MediaAttributes & { ref?: Ref<MediaElement> }): ReactNode {
  return <Video {...props} controls={controls} style={[controls ? { width: 300, height: 54 } : { position: 'absolute', width: 0, height: 0 }, style]} />;
}

/** what `:has(> video)` looks for */
Video.tag = 'video';
