import type { ReactElement } from 'react';
import { useReducedMotion } from 'react-native-reanimated';

/** Tells markup outside of a component, which can use no hook, whether the person asked their phone for less motion. */
export function Calm({ children }: { children: (reduceMotion: boolean) => ReactElement }): ReactElement {
  return children(useReducedMotion());
}
