import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { View, type HostInstance, type LayoutChangeEvent, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import Animated, { type CSSCallbackProps, type CSSStyle, type CSSTransitionEvent } from 'react-native-reanimated';

export interface MovingRowProps extends Omit<ViewProps, 'style'>, CSSCallbackProps {
  ref?: Ref<HostInstance>;
  /** how much of its height the row shows: 1 for `grid-template-rows: 1fr`, 0 for `0fr` */
  share: number;
  /** with the transition of its `height` */
  style?: StyleProp<ViewStyle | CSSStyle<ViewStyle>>;
}

/**
 * A grid of one row that opens and closes by a transition of `grid-template-rows` between `0fr` and `1fr`. While it moves
 * it has a height of its own, from nothing to that of what is in it; once it is open it is as high as that by itself, so
 * what grows in it later takes its room at once, as on the web.
 */
export function MovingRow({ share, style, onCSSTransitionRun, onCSSTransitionStart, onCSSTransitionEnd, onCSSTransitionCancel, ...others }: MovingRowProps): ReactNode {
  // words are in a Text by the time they get here
  const { children, ...props } = others as Omit<typeof others, 'children'> & { children?: ReactElement };
  const [height, setHeight] = useState<number | undefined>(share ? undefined : 0);
  const content = useRef(0);
  const shown = useRef(share);

  useLayoutEffect(() => {
    if (shown.current === share) return;
    shown.current = share;
    if (share) return setHeight(content.current || undefined);
    // nothing leads from "as high as it needs" to 0: it is given the height it has first
    setHeight((now) => now ?? content.current);
    const frame = requestAnimationFrame(() => setHeight(0));
    return () => cancelAnimationFrame(frame);
  }, [share]);

  const measured = (event: LayoutChangeEvent): void => {
    content.current = event.nativeEvent.layout.height;
    if (share) setHeight((now) => (now === undefined ? now : content.current));
  };
  // it is the height that moves here, and the rows on the web
  const told = (handler: ((event: CSSTransitionEvent) => void) | undefined) => handler && ((event: CSSTransitionEvent) => handler(event.propertyName === 'height' ? { ...event, propertyName: 'gridTemplateRows' } : event));
  const ended = (event: CSSTransitionEvent): void => {
    if (event.propertyName === 'height' && share) setHeight(undefined);
    told(onCSSTransitionEnd)?.(event);
  };
  return (
    <Animated.View {...props} onCSSTransitionRun={told(onCSSTransitionRun)} onCSSTransitionStart={told(onCSSTransitionStart)} onCSSTransitionEnd={ended} onCSSTransitionCancel={told(onCSSTransitionCancel)} style={[style, { overflow: 'hidden', height }]}>
      <View onLayout={measured} style={{ flexShrink: 0 }}>
        {children}
      </View>
    </Animated.View>
  );
}
