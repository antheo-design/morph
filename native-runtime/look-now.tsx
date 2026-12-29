import type { ReactElement } from 'react';
import { useColorScheme, useWindowDimensions } from 'react-native';

/** What a style can ask of the phone. */
export interface Phone {
  dark: boolean;
  /** of the window, in points */
  width: number;
  height: number;
}

/**
 * Markup outside of a component (a constant, a function that makes a row, a class) that looks different in the dark or on
 * a wide screen. No hook can be used there, so this asks, and draws it again when the answer changes.
 */
export function Now({ children }: { children: (phone: Phone) => ReactElement }): ReactElement {
  const dark = useColorScheme() === 'dark';
  const { width, height } = useWindowDimensions();
  return children({ dark, width, height });
}
