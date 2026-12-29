import { useLayoutEffect, useRef, useState, type ComponentProps, type ComponentRef, type ComponentType, type ReactNode, type Ref } from 'react';
import type { HostInstance, Image, ScrollView } from 'react-native';
import Animated from 'react-native-reanimated';
import { attach } from './element-ref';

/**
 * A ref for a component of Reanimated. React calls a ref again when a render gives another function, so that it always
 * holds the values of the last render. A component of Reanimated calls it once, as its view comes, and would keep the
 * values of the first. What this returns never changes, and hands the view to whichever ref is given now.
 */
export function useFollowed<T>(ref: Ref<T> | undefined): (instance: T | null) => void {
  const view = useRef<T | null>(null);
  const [take] = useState(() => (instance: T | null): void => {
    view.current = instance;
  });
  useLayoutEffect(() => (ref && view.current !== null ? attach(ref, view.current) : undefined), [ref]);
  return take;
}

type Following<Moving extends ComponentType<any>, Instance> = (props: Omit<ComponentProps<Moving>, 'ref'> & { ref?: Ref<Instance> }) => ReactNode;

/** A component of Reanimated whose ref may be another one in each render, as anywhere else in React. */
export function followsRef<Instance, Moving extends ComponentType<any> = ComponentType<any>>(Moves: Moving, name: string): Following<Moving, Instance> {
  function Follows({ ref, ...props }: { ref?: Ref<Instance> }): ReactNode {
    const Host = Moves as ComponentType<any>;
    return <Host {...props} ref={useFollowed(ref)} />;
  }
  Follows.displayName = name;
  return Follows as Following<Moving, Instance>;
}

export const MovingView = followsRef<HostInstance, typeof Animated.View>(Animated.View, 'MovingView');
export const MovingText = followsRef<HostInstance, typeof Animated.Text>(Animated.Text, 'MovingText');
export const MovingImage = followsRef<ComponentRef<typeof Image>, typeof Animated.Image>(Animated.Image, 'MovingImage');
export const MovingScrollView = followsRef<ComponentRef<typeof ScrollView>, typeof Animated.ScrollView>(Animated.ScrollView, 'MovingScrollView');
