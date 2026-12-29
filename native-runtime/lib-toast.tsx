import { createContext, use, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { PanResponder, useWindowDimensions, type PanResponderGestureState, type StyleProp, type ViewStyle } from 'react-native';
import { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { viewProps } from './element-props';
import { OverAppInside } from './lib-over-app';
import { Part, resolved, type PartProps } from './lib-part';
import { IDLE, Told, useControlled } from './lib-state';
import { MovingView } from './motion-ref';
import { Content } from './text-content';
import { TextScope, useTextStyle } from './text-scope';

/** Radix Toast. Its Viewport hangs over the app wherever it is written, and a toast stands in there. */

type Direction = 'up' | 'down' | 'left' | 'right';

/** The toasts of a Provider, in the order they came. */
class Shown {
  private entries: readonly { id: string; node: ReactElement }[] = [];
  private readonly listeners = new Set<() => void>();

  readonly list = (): readonly { id: string; node: ReactElement }[] => this.entries;
  readonly listen = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  put(id: string, node: ReactElement): void {
    this.set(this.entries.some((entry) => entry.id === id) ? this.entries.map((entry) => (entry.id === id ? { id, node } : entry)) : [...this.entries, { id, node }]);
  }

  remove(id: string): void {
    if (this.entries.some((entry) => entry.id === id)) this.set(this.entries.filter((entry) => entry.id !== id));
  }

  private set(entries: Shown['entries']): void {
    this.entries = entries;
    for (const listener of this.listeners) listener();
  }
}

interface Around {
  shown: Shown;
  duration: number;
  swipeDirection: Direction;
  swipeThreshold: number;
}

const Around = createContext<Around | null>(null);
const Leave = createContext<() => void>(() => undefined);

export interface ProviderProps {
  children?: ReactNode;
  duration?: number;
  swipeDirection?: Direction;
  swipeThreshold?: number;
  /** the word a screen reader says before each toast: a phone reads the toast itself */
  label?: string;
}

export function Provider({ children, duration = 5000, swipeDirection = 'right', swipeThreshold = 50, label: _label }: ProviderProps): ReactNode {
  const [shown] = useState(() => new Shown());
  const around = useMemo(() => ({ shown, duration, swipeDirection, swipeThreshold }), [shown, duration, swipeDirection, swipeThreshold]);
  return <Around value={around}>{children}</Around>;
}

function useAround(): Around {
  const around = use(Around);
  if (!around) throw new Error('A part of a toast stands outside its Provider');
  return around;
}

export interface ViewportProps extends PartProps {
  hotkey?: string[];
  label?: string;
}

export function Viewport({ children, hotkey: _hotkey, label, asChild: _asChild, ...props }: ViewportProps): ReactNode {
  const { shown } = useAround();
  const entries = useSyncExternalStore(shown.listen, shown.list, shown.list);
  if (!entries.length && !children) return null;
  return (
    <OverAppInside>
      <Part aria-label={label} {...props} base={{ pointerEvents: 'box-none' }}>
        {children}
        {entries.map(({ id, node }) => <Kept key={id}>{node}</Kept>)}
      </Part>
    </OverAppInside>
  );
}

const Kept = ({ children }: { children: ReactElement }): ReactElement => children;

export interface RootProps extends PartProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  duration?: number;
  type?: 'foreground' | 'background';
  forceMount?: boolean;
  onPause?: () => void;
  onResume?: () => void;
}

/** The toast itself draws nothing where it is written: it is handed to the Viewport, with the style of the text around it. */
export function Root({ open, defaultOpen = true, onOpenChange, forceMount, ...props }: RootProps): ReactNode {
  const { shown } = useAround();
  const [isOpen, set] = useControlled(open, defaultOpen, onOpenChange);
  const [stays, setStays] = useState(isOpen);
  if (isOpen && !stays) setStays(true);
  const id = useId();
  const text = useTextStyle();
  const node = stays || forceMount ? <TextScope style={text}><Toast {...props} isOpen={isOpen} leave={() => set(false)} gone={() => setStays(false)} /></TextScope> : null;
  useEffect(() => {
    if (node) shown.put(id, node);
    else shown.remove(id);
  });
  useEffect(() => () => shown.remove(id), [shown, id]);
  return null;
}

const IN = { duration: 200, easing: Easing.out(Easing.quad) };
const OUT = { duration: 150, easing: Easing.in(Easing.quad) };

const isAcross = (direction: Direction): boolean => direction === 'left' || direction === 'right';
/** How far a finger went the way a toast is swiped away. */
const along = (direction: Direction, { dx, dy }: Pick<PanResponderGestureState, 'dx' | 'dy'>): number => (direction === 'right' ? dx : direction === 'left' ? -dx : direction === 'down' ? dy : -dy);

interface ToastProps extends Omit<RootProps, 'open' | 'defaultOpen' | 'onOpenChange' | 'forceMount'> {
  isOpen: boolean;
  leave: () => void;
  gone: () => void;
}

function Toast({ isOpen, leave, gone, duration: own, type = 'foreground', onPause, onResume, children, style, textStyle, onState, ref, id, ...props }: ToastProps): ReactNode {
  const { duration, swipeDirection: direction, swipeThreshold } = useAround();
  const screen = useWindowDimensions();
  const [isHeld, setHeld] = useState(false);
  const lasts = own ?? duration;
  const left = useRef(lasts);
  const latest = useRef({ leave, gone, onPause, onResume });
  useLayoutEffect(() => {
    latest.current = { leave, gone, onPause, onResume };
  });

  // its time stops while a finger is on it
  useEffect(() => {
    left.current = lasts;
  }, [lasts, isOpen]);
  useEffect(() => {
    if (!isOpen || isHeld || !Number.isFinite(lasts) || lasts <= 0) return undefined;
    const from = Date.now();
    const timer = setTimeout(() => latest.current.leave(), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(0, left.current - (Date.now() - from));
    };
  }, [isOpen, isHeld, lasts]);

  const seen = useSharedValue(0);
  const offset = useSharedValue(0);
  const isSwiped = useRef(false);
  useEffect(() => {
    const done = (): void => latest.current.gone();
    if (isOpen) {
      isSwiped.current = false;
      offset.value = 0;
      seen.value = withTiming(1, IN);
      return;
    }
    if (isSwiped.current) offset.value = withTiming(isAcross(direction) ? screen.width : screen.height, OUT);
    seen.value = withTiming(0, OUT, (finished) => {
      if (finished) scheduleOnRN(done);
    });
    // it goes the way it was swiped when it goes, whatever the size of the screen becomes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  const moved = useAnimatedStyle(() => {
    const at = direction === 'left' || direction === 'up' ? -offset.value : offset.value;
    return { opacity: seen.value, transform: [direction === 'left' || direction === 'right' ? { translateX: at } : { translateY: at }] };
  });
  const drag = useMemo(() => {
    const hold = (on: boolean): void => {
      setHeld(on);
      (on ? latest.current.onPause : latest.current.onResume)?.();
    };
    const back = (): void => {
      hold(false);
      offset.value = withTiming(0, IN);
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      // what is pressed inside keeps its touches, until the finger moves the way the toast goes
      onMoveShouldSetPanResponder: (_event, { dx, dy }) => along(direction, { dx, dy }) > 10 && Math.abs(isAcross(direction) ? dx : dy) > Math.abs(isAcross(direction) ? dy : dx),
      onPanResponderGrant: () => hold(true),
      onPanResponderMove: (_event, gesture) => {
        offset.value = Math.max(0, along(direction, gesture));
      },
      onPanResponderRelease: (_event, gesture) => {
        if (along(direction, gesture) < swipeThreshold) return back();
        isSwiped.current = true;
        hold(false);
        latest.current.leave();
      },
      onPanResponderTerminate: back,
    });
  }, [direction, offset, swipeThreshold]);
  const now = { ...IDLE, open: isOpen };
  return (
    <Leave value={leave}>
      <MovingView role="status" aria-live={type === 'foreground' ? 'assertive' : 'polite'} {...viewProps(props)} {...drag.panHandlers} ref={ref} id={id} style={[resolved(style, now) as StyleProp<ViewStyle>, moved]}>
        <Content style={resolved(textStyle, now)}>{children}</Content>
        {onState ? <Told hear={onState} state={now} /> : null}
      </MovingView>
    </Leave>
  );
}

export function Title(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export function Description(props: PartProps): ReactNode {
  return <Part {...props} />;
}

export function Close(props: PartProps): ReactNode {
  const leave = use(Leave);
  return <Part role="button" {...props} act={leave} />;
}

/** `altText` is how else to do what the button does, for who does not reach it in time. */
export function Action({ altText, ...props }: PartProps & { altText: string }): ReactNode {
  return altText.trim() ? <Close aria-description={altText} {...props} /> : null;
}

// the names Radix also gives them
export { Provider as ToastProvider, Viewport as ToastViewport, Root as Toast, Title as ToastTitle, Description as ToastDescription, Action as ToastAction, Close as ToastClose };
