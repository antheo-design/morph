import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * What iOS draws of `filter` on a box. React Native 0.88 draws two there in every app, and the others from iOS 16.4 on in
 * an app that turns on its newer filters (`"ReactNativeReleaseLevel": "canary"` in the Info.plist, which turns on the rest
 * of that release level too). `iosFilters` says that the app does.
 */

const ALWAYS = /^(?:brightness|opacity)$/;
const NEWER = /^(?:blur|grayscale|saturate|contrast|hue-rotate|drop-shadow)$/;

export const isOnIos = (name: string): boolean => ALWAYS.test(name);

/** Whether a view of SwiftUI around a box draws it there in every app (native-runtime/skin-filter.tsx). */
export const isDrawnAround = (name: string): boolean => NEWER.test(name) || name === 'invert';

const UNLESS = "unless the app turns on React Native's newer filters";

export const notOnIos = (name: string): string => `iOS does not draw ${name}() on a box${NEWER.test(name) ? `, ${UNLESS}` : ''}`;

export const UNKNOWN_ON_IOS = `what it does shows only when it runs, and iOS draws nothing but brightness() and opacity(), ${UNLESS}`;

export const DRAWN_AROUND = 'what it does shows only when it runs: iOS draws all but sepia()';

/** Whether the app.json of a project turns them on, in a build of the app itself: Expo Go is built without. */
export function turnsOnFilters(root: string): boolean {
  try {
    const { expo } = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')) as { expo?: { ios?: { infoPlist?: Record<string, unknown> } } };
    return expo?.ios?.infoPlist?.['ReactNativeReleaseLevel'] === 'canary';
  } catch {
    // there is none, or it is not JSON that can be read
    return false;
  }
}

/** A message as it is for an app that turned them on; null for one that says something else. */
export function withNewerFilters(message: string): string | null {
  const at = message.indexOf(UNLESS);
  if (at === -1) return null;
  return message.includes(UNKNOWN_ON_IOS) ? message.replace(UNKNOWN_ON_IOS, 'what it does shows only when it runs: iOS draws all but sepia() and invert(), from iOS 16.4 on') : `${message.slice(0, message.lastIndexOf('iOS does not draw', at))}iOS draws ${/draw ([\w-]+\(\))/.exec(message)?.[1] ?? 'it'} on a box from iOS 16.4 on.`;
}
