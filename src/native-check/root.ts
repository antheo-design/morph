import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** The environment variable naming a folder whose node_modules holds React Native and Expo, for projects without them. */
export const NATIVE_KIT_VARIABLE = 'MORPH_NATIVE_KIT';

const holdsReactNative = (dir: string): boolean => existsSync(join(dir, 'node_modules', 'react-native', 'package.json'));

/**
 * The folder whose node_modules the native output is type checked against: the project's own (the nearest one at or
 * above its root that has react-native), else the folder MORPH_NATIVE_KIT names, else none. A converted web project
 * usually has no React Native yet, which is what the variable is for.
 */
export function nativeTypesRoot(project: { root: string } | null): string | null {
  if (project) {
    for (let dir = resolve(project.root); ; dir = dirname(dir)) {
      if (holdsReactNative(dir)) return dir;
      if (dirname(dir) === dir) break;
    }
  }
  const kit = process.env[NATIVE_KIT_VARIABLE];
  return kit && holdsReactNative(kit) ? resolve(kit) : null;
}

/** Why there is nothing to check against, in one sentence that says what to do. */
export function noTypesReason(): string {
  const kit = process.env[NATIVE_KIT_VARIABLE];
  if (kit) return `${NATIVE_KIT_VARIABLE} names a folder whose node_modules has no react-native, and neither has the project: install react-native in one of them.`;
  return `the project has no react-native in its node_modules: install it there, or set ${NATIVE_KIT_VARIABLE} to a folder that has it.`;
}
