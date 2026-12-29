import { useCallback, useState, type ReactNode, type Ref } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View, type HostInstance, type LayoutChangeEvent, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { byAnchor, place, type Placing, type Rect, type Size } from './lib-place';
import { viewProps } from './element-props';
import { Part, resolved, type ByState, type Moved, type Movers } from './lib-part';
import { useLeaving } from './lib-shown';
import { IDLE, onSide, useTold, type HearState, type PartState } from './lib-state';
import { Content } from './text-content';
import { PageText } from './text-scope';

/** What covers the app: React Native's Modal, which the back button and gesture close. It comes and goes as its parts say. Contexts reach into it. */
export function Layer({ children, onDismiss }: { children?: ReactNode; onDismiss: () => void }): ReactNode {
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onDismiss}>
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none"><Content>{children}</Content></View>
    </Modal>
  );
}

/** The Portal of a part that has its layer in its Content. On the web it puts that on the page, where no text style from around the part reaches. */
export function Portal({ children }: { children?: ReactNode; forceMount?: boolean; container?: unknown }): ReactNode {
  return <PageText>{children}</PageText>;
}

/** Takes a press outside the content. It is under the content, so what stands on it keeps its own presses. */
export function Outside({ onPress }: { onPress: () => void }): ReactNode {
  return <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onPress} />;
}

/** The element something hangs on, measured where it is on the screen. */
export function useAnchor(): { anchor: Rect | null; measure: (node: HostInstance | null) => void } {
  const [anchor, setAnchor] = useState<Rect | null>(null);
  const measure = useCallback((node: HostInstance | null) => {
    node?.measureInWindow((x, y, width, height) => {
      if (![x, y, width, height].every(Number.isFinite)) return;
      setAnchor((old) => (old && old.x === x && old.y === y && old.width === width && old.height === height ? old : { x, y, width, height }));
    });
  }, []);
  return { anchor, measure };
}

export interface FloatingProps extends Placing {
  /** the look of the web's classes is in `style`; kept so that callers type check */
  className?: string;
  [data: `data-${string}`]: unknown;
  anchor: Rect | null;
  children?: ReactNode;
  style?: ByState<Moved<ViewStyle | TextStyle>>;
  textStyle?: ByState<Moved<TextStyle>>;
  /** what it is in besides being open, and `open: false` while it leaves */
  state?: Partial<PartState>;
  /** hears how long it takes to leave */
  stay?: (time: number) => void;
  /** draws it, when its style moves */
  moving?: Movers;
  role?: 'dialog' | 'menu' | 'tooltip' | 'listbox';
  'aria-label'?: string;
  id?: string;
  ref?: Ref<HostInstance>;
  onState?: HearState;
  /** the element inside is the box, with the place and the look of this one */
  asChild?: boolean;
}

/** The content of a popover or a menu, beside its anchor; in the middle of the screen while the anchor is not known. */
export function Floating({ anchor, children, style, textStyle, state, stay, moving, role, ref, id, onState, side, align, sideOffset, alignOffset, avoidCollisions, collisionPadding, asChild, ...props }: FloatingProps): ReactNode {
  const screen = useWindowDimensions();
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent): void => {
    const { width, height } = event.nativeEvent.layout;
    setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
  };
  const at = anchor ? place(anchor, size, screen, { side, align, sideOffset, alignOffset, avoidCollisions, collisionPadding }) : { left: Math.max(0, (screen.width - size.width) / 2), top: Math.max(0, (screen.height - size.height) / 2), side: side ?? 'bottom' };
  const now = { ...IDLE, open: true, ...state, ...onSide(at.side) };
  useTold(onState, now);
  const own = resolved(style, now) as StyleProp<ViewStyle>;
  const kept = useLeaving(now.open, own, stay);
  const sized = byAnchor(StyleSheet.flatten(own), anchor, screen, at.side, { align, sideOffset, collisionPadding });
  const limits = { maxHeight: screen.height - 32, maxWidth: screen.width - 16 };
  const there = { position: 'absolute', left: at.left, top: at.top } as const;
  const called = { ref, id, role: role === 'listbox' ? ('list' as const) : role };
  // the child may say how it is placed itself (`relative`), so the place is that of a box around it
  if (asChild)
    return (
      <View onLayout={onLayout} onStartShouldSetResponder={() => true} style={[limits, there]}>
        <Part {...props} {...called} state={now} style={[own, sized, kept] as StyleProp<ViewStyle>} textStyle={textStyle} asChild>
          {children}
        </Part>
      </View>
    );
  const Box = moving?.View ?? View;
  return (
    <Box {...viewProps(props)} {...called} onLayout={onLayout} onStartShouldSetResponder={() => true} style={[limits, own, sized, { ...there, margin: 0 }, kept]}>
      <Content style={resolved(textStyle, now)}>{children}</Content>
    </Box>
  );
}
