import { BlurView } from 'expo-blur';
import { processColor, StyleSheet, useColorScheme } from 'react-native';

/** The strongest blur of iOS, in points. */
const MOST = 30;

/**
 * What is behind a box, blurred, as `backdrop-filter: blur()` does. Android blurs only what a BlurTargetView holds, which
 * a component cannot put around the screen it stands on: there a cover in the same tone takes its place.
 */
export function Frost({ blur, box }: { /** in points */ blur: number; box?: { backgroundColor?: any } }) {
  const scheme = useColorScheme();
  const tone = isDark(box?.backgroundColor) ?? scheme === 'dark' ? 'dark' : 'light';
  return <BlurView style={StyleSheet.absoluteFill} tint={tone} intensity={Math.min(100, Math.max(1, Math.round((blur / MOST) * 100)))} />;
}

/** Whether a colour is a dark one; undefined for one that says nothing, or that only the system knows. */
function isDark(colour: any): boolean | undefined {
  const made = colour == null ? null : processColor(colour);
  if (typeof made !== 'number' || made >>> 24 === 0) return undefined;
  return ((made >> 16) & 255) * 0.299 + ((made >> 8) & 255) * 0.587 + (made & 255) * 0.114 < 128;
}
