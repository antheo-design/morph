import * as Haptics from 'expo-haptics';
import { Vibration } from 'react-native';

/** `navigator.vibrate`. A short buzz is a tap of the phone's haptic engine; a pattern runs on the vibrator. */
export function vibrate(pattern: number | readonly number[]): boolean {
  const list = typeof pattern === 'number' ? [pattern] : [...pattern];
  if (list.every((ms) => ms === 0)) Vibration.cancel();
  else if (list.length === 1 && (list[0] ?? 0) <= 40) {
    Haptics.impactAsync((list[0] ?? 0) <= 15 ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  } else {
    // a browser starts with a buzz, React Native with a wait. iOS buzzes for its own length, whatever is asked.
    Vibration.vibrate(list.length === 1 ? (list[0] ?? 0) : [0, ...list]);
  }
  return true;
}
