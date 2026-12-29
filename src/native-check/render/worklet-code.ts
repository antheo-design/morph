import { throughPlugin } from './babel.js';

/** A file that says none of these words holds no worklet, and Babel is slow to load. */
const MENTIONS = /worklet|reanimated|gesture|skia|animated/i;

/**
 * The code of an emitted file as an app's build makes it: Expo runs every file through the Babel plugin of
 * react-native-worklets, which decides what is a worklet and what each one captures. Running the real plugin is how the
 * render check knows that a callback would crash on the UI thread. The code comes back unchanged when it has no
 * worklets, or when the project has neither the plugin nor Babel, for then it can have no worklets either.
 */
export const workletCode = (code: string, path: string, root: string): string =>
  (MENTIONS.test(code) ? throughPlugin(code, path, root, 'react-native-worklets/plugin', { syntax: ['typescript', ...(path.endsWith('.ts') ? [] : ['jsx'])], map: true }) : null) ?? code;

/** Some packages ship their source with Flow types in it, which an app's build takes out. Null when it cannot. */
export const withoutFlow = (code: string, path: string, root: string): string | null => throughPlugin(code, path, root, '@babel/plugin-transform-flow-strip-types', { syntax: ['jsx', ['flow', { all: true }]] as unknown as string[], map: false });
