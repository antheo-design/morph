import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { OverAppInside } from './lib-over-app';
import { cssBackground, cssColor, cssLength, cssNumber, cssShadow, cssWeight, parts, type Css } from './look-css';
import { MovingView } from './motion-ref';
import { TextScope } from './text-scope';

/** `react-hot-toast`: the same calls and the same look, drawn with the views of a phone. */

export type ToastType = 'success' | 'error' | 'loading' | 'blank' | 'custom';
export type ToastPosition = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
export type Renderable = ReactElement | string | null;
export type ValueFunction<Value, Given> = (given: Given) => Value;
export type ValueOrFunction<Value, Given> = Value | ValueFunction<Value, Given>;

export interface IconTheme {
  primary: string;
  secondary: string;
}

/** As it is written for a page, or as the conversion has written it for a phone. */
type ToastStyle = CSSProperties | StyleProp<TextStyle>;

export interface Toast {
  type: ToastType;
  id: string;
  toasterId?: string;
  message: ValueOrFunction<Renderable, Toast>;
  icon?: Renderable;
  duration?: number;
  pauseDuration: number;
  position?: ToastPosition;
  removeDelay?: number;
  ariaProps: { role: 'status' | 'alert'; 'aria-live': 'assertive' | 'off' | 'polite' };
  style?: ToastStyle;
  className?: string;
  iconTheme?: IconTheme;
  createdAt: number;
  visible: boolean;
  dismissed: boolean;
  height?: number;
}

export type ToastOptions = Partial<Pick<Toast, 'id' | 'icon' | 'duration' | 'ariaProps' | 'className' | 'style' | 'position' | 'iconTheme' | 'toasterId' | 'removeDelay'>>;
export type DefaultToastOptions = ToastOptions & { [type in ToastType]?: ToastOptions };

export const resolveValue = <Value, Given>(value: ValueOrFunction<Value, Given>, given: Given): Value => (typeof value === 'function' ? (value as ValueFunction<Value, Given>)(given) : value);

const MOST = 20;
const HOME = 'default';
/** The time a toast that was dismissed has to leave the screen. */
const LEAVES = 1000;

let toasts: readonly Toast[] = [];
const listeners = new Set<() => void>();
const removals = new Map<string, ReturnType<typeof setTimeout>>();
const listen = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const all = (): readonly Toast[] => toasts;
function change(next: readonly Toast[]): void {
  toasts = next;
  for (const listener of listeners) listener();
}

type Message = ValueOrFunction<Renderable, Toast>;
type Show = (message: Message, options?: ToastOptions) => string;
let last = 0;

const show = (type: ToastType): Show => (message, options) => {
  const id = options?.id || String(++last);
  const known = toasts.find((one) => one.id === id);
  const made: Toast = { createdAt: Date.now(), visible: true, dismissed: false, type, ariaProps: { role: 'status', 'aria-live': 'polite' }, message, pauseDuration: 0, ...options, id };
  clearTimeout(removals.get(id));
  removals.delete(id);
  if (known) change(toasts.map((one) => (one === known ? { ...known, ...made } : one)));
  else change([made, ...toasts].slice(0, MOST));
  return id;
};

const isMeant = (one: Toast, id: string | undefined, toaster: string | undefined): boolean => (id === undefined || one.id === id) && (toaster === undefined || (one.toasterId ?? HOME) === toaster);

function dismiss(id?: string, toaster?: string): void {
  const gone = toasts.filter((one) => isMeant(one, id, toaster) && !one.dismissed);
  if (!gone.length) return;
  change(toasts.map((one) => (gone.includes(one) ? { ...one, dismissed: true, visible: false } : one)));
  for (const { id: each, removeDelay = LEAVES } of gone) {
    clearTimeout(removals.get(each));
    removals.set(each, setTimeout(() => remove(each), removeDelay));
  }
}

function remove(id?: string, toaster?: string): void {
  for (const one of toasts) {
    if (!isMeant(one, id, toaster)) continue;
    clearTimeout(removals.get(one.id));
    removals.delete(one.id);
  }
  change(toasts.filter((one) => !isMeant(one, id, toaster)));
}

function promise<Value>(work: Promise<Value> | (() => Promise<Value>), said: { loading: Renderable; success?: ValueOrFunction<Renderable, Value>; error?: ValueOrFunction<Renderable, any> }, options?: DefaultToastOptions): Promise<Value> {
  const id = toast.loading(said.loading, { ...options, ...options?.loading });
  const running = typeof work === 'function' ? work() : work;
  const end = (type: 'success' | 'error', message: Renderable | undefined): void => {
    if (message) toast[type](message, { id, ...options, ...options?.[type] });
    else dismiss(id);
  };
  running.then((value) => end('success', said.success && resolveValue(said.success, value)), (reason: unknown) => end('error', said.error && resolveValue(said.error, reason)));
  return running;
}

export const toast = Object.assign(show('blank'), {
  success: show('success'),
  error: show('error'),
  loading: show('loading'),
  custom: show('custom'),
  dismiss,
  dismissAll: (toaster?: string) => dismiss(undefined, toaster),
  remove,
  removeAll: (toaster?: string) => remove(undefined, toaster),
  promise,
});
export default toast;

const LASTS: Readonly<Record<ToastType, number>> = { blank: 4000, error: 4000, success: 2000, loading: Infinity, custom: 4000 };

/** The toasts of a toaster with what it says of all of them. */
export function useToasterStore(options: DefaultToastOptions = {}, toaster: string = HOME): { toasts: Toast[]; pausedAt: number | undefined } {
  const every = useSyncExternalStore(listen, all, all);
  const mine = every
    .filter((one) => (one.toasterId ?? HOME) === toaster)
    .map((one): Toast => {
      const { success: _s, error: _e, loading: _l, blank: _b, custom: _c, ...shared } = options;
      const own = options[one.type];
      return { ...shared, ...own, ...one, removeDelay: one.removeDelay ?? own?.removeDelay ?? shared.removeDelay, duration: one.duration ?? own?.duration ?? shared.duration ?? LASTS[one.type], style: together(shared.style, own?.style, one.style) };
    });
  return { toasts: mine, pausedAt: undefined };
}

interface Handlers {
  updateHeight: (id: string, height: number) => void;
  startPause: () => void;
  endPause: () => void;
  calculateOffset: (toast: Toast, options?: { reverseOrder?: boolean; gutter?: number; defaultPosition?: ToastPosition }) => number;
}

/** The toasts with their clocks, for a list of one's own. */
export function useToaster(options?: DefaultToastOptions, toaster: string = HOME): { toasts: Toast[]; handlers: Handlers } {
  const { toasts: mine } = useToasterStore(options, toaster);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const latest = useRef(mine);
  latest.current = mine;
  const clocks = mine.map((one) => `${one.id} ${one.createdAt} ${one.duration} ${one.pauseDuration} ${one.visible}`).join();
  useEffect(() => {
    if (pausedAt !== null) return undefined;
    const timers = latest.current.map((one) => {
      const { id, duration = 0, pauseDuration, createdAt, visible } = one;
      return visible && Number.isFinite(duration) ? setTimeout(() => dismiss(id, toaster), Math.max(0, duration + pauseDuration - (Date.now() - createdAt))) : undefined;
    });
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, [clocks, pausedAt, toaster]);
  const handlers: Handlers = {
    updateHeight: (id, height) => {
      if (toasts.some((one) => one.id === id && one.height !== height)) change(toasts.map((one) => (one.id === id ? { ...one, height } : one)));
    },
    startPause: () => setPausedAt((at) => at ?? Date.now()),
    endPause: () => {
      if (pausedAt === null) return;
      const late = Date.now() - pausedAt;
      change(toasts.map((one) => ((one.toasterId ?? HOME) === toaster ? { ...one, pauseDuration: one.pauseDuration + late } : one)));
      setPausedAt(null);
    },
    calculateOffset: (one, { reverseOrder = false, gutter = 8, defaultPosition } = {}) => {
      const same = mine.filter((other) => (other.position ?? defaultPosition) === (one.position ?? defaultPosition) && other.height);
      const at = same.findIndex((other) => other.id === one.id);
      const before = same.filter((other, i) => i < at && other.visible).length;
      const seen = same.filter((other) => other.visible);
      return (reverseOrder ? seen.slice(before + 1) : seen.slice(0, before)).reduce((sum, { height = 0 }) => sum + height + gutter, 0);
    },
  };
  return { toasts: mine, handlers };
}

const OF_TEXT = /^(?:color|font(?:Size|Weight|Style|Family)|letterSpacing|lineHeight|text(?:Align|Transform))$/;
const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const;

const together = (...styles: (ToastStyle | undefined)[]): Record<string, Css> => (StyleSheet.flatten(styles as StyleProp<TextStyle>) ?? {}) as Record<string, Css>;

/** A style as it is written for a page or for a phone, as the styles of a box and of the words in it. */
function styleOf(css: ToastStyle | undefined): { box: ViewStyle; words: TextStyle } {
  const all = together(css);
  const box: Record<string, unknown> = {};
  const words: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(all)) {
    if (value === undefined || value === null || value === '') continue;
    const text = String(value);
    if (name === 'background') box.backgroundColor = cssBackground(text);
    else if (/color$/i.test(name)) (name === 'color' ? words : box)[name] = cssColor(text);
    else if (name === 'backgroundImage' && text === 'none') continue;
    else if (name === 'boxShadow' && typeof value === 'string') box.boxShadow = text === 'none' ? undefined : cssShadow(text);
    else if (name === 'fontWeight') words.fontWeight = cssWeight(value);
    else if (name === 'lineHeight') words.lineHeight = /[a-z]/.test(text) ? cssLength(value) : (cssNumber(value) ?? 1) * (cssLength(all.fontSize ?? 16) as number);
    else if (/^border(?:Top|Right|Bottom|Left)?$/.test(name)) {
      const [width = 0, style, color] = text === 'none' ? [] : parts(text, ' ');
      Object.assign(box, { [`${name}Width`]: cssLength(width), [`${name}Color`]: cssColor(color ?? 'black'), ...(style && style !== 'solid' ? { borderStyle: style } : {}) });
    } else if (/^(?:padding|margin)(?:Vertical|Horizontal)?$/.test(name)) {
      // always side by side: on a phone the style of a side wins over that of an axis, and that over the shorthand, whatever comes last
      const [, space, axis] = /^(padding|margin)(.*)$/.exec(name)!;
      const [top, right = top, bottom = top, left = right] = parts(text, ' ').map((one) => cssLength(one));
      for (const [i, side] of SIDES.entries()) if (!axis || (axis === 'Vertical') === (i % 2 === 0)) box[`${space}${side}`] = [top, right, bottom, left][i];
    } else if (OF_TEXT.test(name)) words[name] = typeof value === 'number' || /^[\d.]+(?:px|rem)$/.test(text) ? cssLength(value) : value;
    else if (name === 'opacity' || name === 'zIndex' || /^flex(?:Grow|Shrink)?$/.test(name)) box[name] = cssNumber(value);
    else box[name] = typeof value === 'number' ? value : (cssLength(value) ?? value);
  }
  return { box: box as ViewStyle, words: words as TextStyle };
}

interface IconProps extends Partial<IconTheme> {
  children?: undefined;
}

/** A round mark that springs up. */
function Mark({ color, line, d }: { color: string; line: string; d: string }): ReactNode {
  const seen = useSharedValue(0);
  useEffect(() => {
    seen.value = withDelay(100, withTiming(1, { duration: 300, easing: Easing.bezier(0.175, 0.885, 0.32, 1.275) }));
  }, [seen]);
  const moved = useAnimatedStyle(() => ({ opacity: Math.min(1, seen.value), transform: [{ scale: seen.value }] }));
  return (
    <MovingView style={[{ width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: color }, moved]}>
      <Svg width={20} height={20} viewBox="0 0 20 20"><Path d={d} stroke={line} strokeWidth={2} fill="none" /></Svg>
    </MovingView>
  );
}

export const CheckmarkIcon = ({ primary = '#61d345', secondary = '#fff' }: IconProps): ReactNode => <Mark color={primary} line={secondary} d="M6 10.5l3 3 5.5-7" />;
export const ErrorIcon = ({ primary = '#ff4b4b', secondary = '#fff' }: IconProps): ReactNode => <Mark color={primary} line={secondary} d="M6 6l8 8M14 6l-8 8" />;
export const LoaderIcon = ({ primary = '#616161' }: IconProps): ReactNode => <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator size={14} color={primary} /></View>;

export function ToastIcon({ toast: { icon, type, iconTheme } }: { toast: Toast }): ReactNode {
  if (icon !== undefined) return typeof icon === 'string' ? <Text style={{ fontSize: 16 }}>{icon}</Text> : icon;
  if (type === 'success') return <CheckmarkIcon {...iconTheme} />;
  if (type === 'error') return <ErrorIcon {...iconTheme} />;
  return type === 'loading' ? <LoaderIcon {...iconTheme} /> : null;
}

const COME = { duration: 350, easing: Easing.bezier(0.21, 1.02, 0.73, 1) };
const GO = { duration: 400, easing: Easing.bezier(0.06, 0.71, 0.55, 1) };
const BAR: ViewStyle = { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', maxWidth: 350, paddingTop: 8, paddingRight: 10, paddingBottom: 8, paddingLeft: 10, borderRadius: 8, boxShadow: '0 3px 10px rgba(0, 0, 0, 0.1), 0 3px 3px rgba(0, 0, 0, 0.05)' };

interface ToastBarProps {
  toast: Toast;
  position?: ToastPosition;
  style?: ToastStyle;
  children?: (parts: { icon: Renderable; message: Renderable }) => Renderable;
}

/** What a toast says: words in a text of their own, markup as it is. */
function Said({ toast: one }: { toast: Toast }): ReactNode {
  const message = resolveValue(one.message, one);
  const { words } = styleOf(one.style);
  const look: TextStyle = { color: '#363636', fontSize: 16, lineHeight: (words.fontSize ?? 16) * 1.3, ...words };
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', flexShrink: 1, marginVertical: 4, marginHorizontal: 10 }}>
      {typeof message === 'string' ? <Text style={look}>{message}</Text> : <TextScope style={look}>{message}</TextScope>}
    </View>
  );
}

export function ToastBar({ toast: one, position, style, children }: ToastBarProps): ReactNode {
  const isTop = (one.position ?? position ?? 'top-center').startsWith('top');
  const seen = useSharedValue(0);
  useEffect(() => {
    seen.value = withTiming(one.visible ? 1 : 0, one.visible ? COME : GO);
  }, [one.visible, seen]);
  const moved = useAnimatedStyle(() => ({ opacity: seen.value, transform: [{ translateY: (1 - seen.value) * (isTop ? -80 : 80) }, { scale: 0.6 + 0.4 * seen.value }] }));
  const icon = <ToastIcon toast={one} />;
  const message = <Said toast={one} />;
  return (
    <MovingView {...one.ariaProps} style={[BAR, styleOf(together(style, one.style)).box, moved]}>
      {children ? children({ icon, message }) : <>{icon}{message}</>}
    </MovingView>
  );
}

export interface ToasterProps {
  position?: ToastPosition;
  toastOptions?: DefaultToastOptions;
  reverseOrder?: boolean;
  gutter?: number;
  containerStyle?: ToastStyle;
  containerClassName?: string;
  toasterId?: string;
  children?: (toast: Toast) => ReactElement;
}

const AT = { left: 'flex-start', center: 'center', right: 'flex-end' } as const;

export function Toaster({ position = 'top-center', toastOptions, reverseOrder = false, gutter = 8, containerStyle, toasterId, children }: ToasterProps): ReactNode {
  const { toasts: mine, handlers } = useToaster(toastOptions, toasterId);
  if (!mine.length) return null;
  const places = [...new Set(mine.map((one) => one.position ?? position))];
  const { box } = styleOf(containerStyle);
  return (
    <OverAppInside>
      {places.map((place) => {
        const isTop = place.startsWith('top');
        const here = mine.filter((one) => (one.position ?? position) === place);
        return (
          <View key={place} pointerEvents="box-none" style={[{ position: 'absolute', top: 16, right: 16, bottom: 16, left: 16, gap: gutter, flexDirection: isTop ? 'column' : 'column-reverse', alignItems: AT[place.slice(place.indexOf('-') + 1) as keyof typeof AT] }, box]}>
            {(reverseOrder ? [...here].reverse() : here).map((one) => (
              // a finger that rests on a toast stops its clock
              <Pressable key={one.id} accessible={false} pointerEvents={one.visible ? 'auto' : 'none'} onPressIn={handlers.startPause} onPressOut={handlers.endPause}>
                {one.type === 'custom' ? <TextScope>{resolveValue(one.message, one)}</TextScope> : children ? children(one) : <ToastBar toast={one} position={place} />}
              </Pressable>
            ))}
          </View>
        );
      })}
    </OverAppInside>
  );
}
