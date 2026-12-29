import { Appearance, AppState } from 'react-native';

export type Scheme = 'light' | 'dark';

/** The look the app was last told to have, as the `dark` class of a page stays there until code takes it away. */
let wanted: Scheme | null = null;
/** What the phone is set to while the app looks different: React Native then answers with the look of the app. */
let covered: Scheme | null = null;

/** The scheme the phone is set to, whatever the app shows: what `prefers-color-scheme` asks. */
export function phoneScheme(): Scheme {
  return covered ?? (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light');
}

/**
 * Shows the app light or dark, or as the phone is set (`null`). Where the phone is set to the wanted look anyway nothing
 * is laid over it: only then does the app hear that the setting changes, and code that follows it can answer.
 */
export function setScheme(scheme: Scheme | null): void {
  // for as long as the app runs, like the page whose class this stands for
  if (scheme && !isListening) {
    Appearance.addChangeListener(heard);
    AppState.addEventListener('change', heard);
  }
  isListening ||= scheme !== null;
  wanted = scheme;
  show();
}
let isListening = false;

/**
 * The phone was set to something else: the app keeps the look it was told to have. Not while another app is in front: iOS
 * then shows this one light and dark in turn to take its pictures, and what is heard is not the setting.
 */
function heard(): void {
  if (AppState.currentState === 'active' && wanted && !covered && phoneScheme() !== wanted) show();
}

function show(): void {
  const phone = phoneScheme();
  const wasCovered = covered !== null;
  covered = wanted && wanted !== phone ? phone : null;
  if (covered) Appearance.setColorScheme(wanted === 'dark' ? 'dark' : 'light');
  else if (wasCovered) Appearance.setColorScheme('unspecified');
}
