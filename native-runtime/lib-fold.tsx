import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import { joined, Part, resolved, type OwnProps } from './lib-part';
import { useLeaving, useShown } from './lib-shown';
import { IDLE } from './lib-state';

export interface FoldProps extends OwnProps {
  open: boolean;
  /** it is there while it is closed as well, out of sight */
  forceMount?: boolean;
}

/**
 * What unfolds: the content of a collapsible or of an accordion's item. It stays until the animation of its closed state is
 * over. One that goes to or from its whole height (`var(--radix-accordion-content-height)`, `auto` here) is played with that
 * height in points, measured before anything is drawn.
 */
export function Fold({ open, forceMount, state, style, ref, ...props }: FoldProps): ReactNode {
  const { isThere, stay } = useShown(open);
  const now = { ...IDLE, ...state, open };
  const own = resolved(style, { ...now, disabled: !!(props.disabled || state?.disabled) }) as StyleProp<ViewStyle>;
  const kept = useLeaving(open, own, stay);
  const frames = framesOf(own);
  const isMeasured = frames !== null && asksHeight(frames);
  const node = useRef<HostInstance | null>(null);
  const hold = useCallback((next: HostInstance | null) => {
    node.current = next;
  }, []);
  const [height, setHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!isMeasured || !isThere) return;
    const { height: high } = (node.current as unknown as Measured | null)?.getBoundingClientRect() ?? { height: 0 };
    if (high) setHeight(high);
  }, [isMeasured, isThere, open]);
  if (!isThere && !forceMount) return null;
  const played = !isMeasured ? kept : [kept, { animationName: height === null ? 'none' : withHeight(frames, height) } as ViewStyle];
  return <Part {...props} ref={joined(ref, hold)} hidden={!isThere} state={{ ...state, open }} style={(at) => [resolved(style, at) as StyleProp<ViewStyle>, played]} />;
}

interface Measured {
  getBoundingClientRect: () => { height: number };
}

type Frames = Readonly<Record<string, object>>;

/** The steps of an animation, as they are written or as `css.create` keeps them. */
function framesOf(style: StyleProp<ViewStyle>): Frames | null {
  const { animationName } = (StyleSheet.flatten(style) ?? {}) as { animationName?: Frames | { cssRules: Frames } | string };
  if (!animationName || typeof animationName !== 'object' || Array.isArray(animationName)) return null;
  return 'cssRules' in animationName ? (animationName.cssRules as Frames) : animationName;
}

const asksHeight = (frames: Frames): boolean => Object.values(frames).some((step) => 'height' in step && step.height === 'auto');

const withHeight = (frames: Frames, height: number): Frames => Object.fromEntries(Object.entries(frames).map(([at, step]) => [at, 'height' in step && step.height === 'auto' ? { ...step, height } : step]));
