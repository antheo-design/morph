import { useMemo, useState, type ComponentType, type ReactNode, type Ref } from 'react';
import { Pressable, type HostInstance, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { createAnimatedComponent, type CSSCallbackProps, type CSSStyle } from 'react-native-reanimated';
import { useFollowed } from './motion-ref';

interface State {
  pressed: boolean;
  focused: boolean;
}

/** A style with the CSS that Reanimated plays in it: `transitionProperty`, `animationName`. */
export type MovingStyle = StyleProp<(ViewStyle & TextStyle) | CSSStyle<ViewStyle & TextStyle>>;
type Moving<P> = Omit<P, 'style'> & CSSCallbackProps & { style?: MovingStyle | ((state: State) => MovingStyle) };

/** What a component that tells its style about a press, or about the focus, has at least. */
interface Asking {
  style?: unknown;
  onPressIn?: unknown;
  onPressOut?: unknown;
  onFocus?: unknown;
  onBlur?: unknown;
  ref?: Ref<object>;
}

type Handler = ((event: never) => void) | null | undefined;

/**
 * A component whose style can be a function of a press or of the focus, with a style that moves: `createMoving(Button)`.
 * Reanimated reads a style and not a function, so the function is called here, and what `transitionProperty` names goes
 * from the one answer to the other as CSS says.
 */
export function createMoving<P extends object>(Host: ComponentType<P>): (props: Moving<P>) => ReactNode {
  const Animated = createAnimatedComponent(Host as ComponentType<any>) as ComponentType<any>;

  function MovingHost(props: Moving<P>): ReactNode {
    const { style, onPressIn, onPressOut, onFocus, onBlur, ref } = props as Asking;
    const take = useFollowed(ref);
    const [state, setState] = useState<State>({ pressed: false, focused: false });
    const asks = typeof style === 'function';
    const heard = useMemo(() => {
      if (!asks) return null;
      const tell = (change: Partial<State>, handler: unknown) => (event: never) => {
        setState((now) => ({ ...now, ...change }));
        (handler as Handler)?.(event);
      };
      return { onPressIn: tell({ pressed: true }, onPressIn), onPressOut: tell({ pressed: false }, onPressOut), onFocus: tell({ focused: true }, onFocus), onBlur: tell({ focused: false }, onBlur) };
    }, [asks, onPressIn, onPressOut, onFocus, onBlur]);
    return <Animated {...props} {...heard} ref={take} style={asks ? (style as (state: State) => MovingStyle)(state) : style} />;
  }
  MovingHost.displayName = `Moving(${(Host as { displayName?: string }).displayName ?? Host.name ?? 'Component'})`;
  return MovingHost;
}

/** A Pressable whose look goes from one state to the next as its transition says. */
export const MovingPressable: (props: Moving<PressableProps & { ref?: Ref<HostInstance> }>) => ReactNode = createMoving(Pressable as ComponentType<PressableProps & { ref?: Ref<HostInstance> }>);
