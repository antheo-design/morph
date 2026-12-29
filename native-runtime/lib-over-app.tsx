import { use, type ReactElement, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { initialWindowMetrics, SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

/** Over the app and what lies over that, with what a swipe there needs around it. Touches beside what it holds go to the app. */
export function OverApp({ children }: { children: ReactElement | ReactElement[] }): ReactNode {
  const held = <GestureHandlerRootView pointerEvents="box-none" style={StyleSheet.absoluteFill}>{children}</GestureHandlerRootView>;
  return Platform.OS === 'ios' ? <FullWindowOverlay>{held}</FullWindowOverlay> : held;
}

/** The same, away from the clock and the edges the phone keeps for itself. */
export function OverAppInside({ children }: { children: ReactElement | ReactElement[] }): ReactNode {
  const { top, right, bottom, left } = use(SafeAreaInsetsContext) ?? initialWindowMetrics?.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
  return <OverApp><View pointerEvents="box-none" style={{ position: 'absolute', top, right, bottom, left }}>{children}</View></OverApp>;
}
