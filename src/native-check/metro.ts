/** In the order Expo's bundler tries them. */
const EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js', '.jsx', '.json', '.cjs'];

/**
 * The file a path in an import means, as Metro, the bundler of React Native, finds it: that very file, else the path with
 * an ending added, a phone's own version first (`button.ios.tsx`, `button.native.tsx`), else the index of a folder. Metro
 * never puts one ending in the place of another, so `./size.js` does not find size.ts, though TypeScript does. Without a
 * platform only the plain file is meant.
 */
export function metroFile(base: string, platform: string | null, has: (path: string) => boolean): string | null {
  if (has(base)) return base;
  const suffixes = platform === null ? [''] : [`.${platform}`, '.native', ''];
  for (const start of [base, `${base}/index`]) for (const ext of EXTENSIONS) for (const suffix of suffixes) if (has(`${start}${suffix}${ext}`)) return `${start}${suffix}${ext}`;
  return null;
}

/** Files an import may name that are no code: pictures, fonts, sounds. */
export const ASSET = /\.(?:png|jpe?g|gif|webp|ttf|otf|mp3|mp4|wav|lottie)$/;
