import { damaged } from './json.js';

/** Names Windows gives to devices, whatever the ending. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** Characters no system shows, or that a file system reads as something else. */
const ODD = /[\\:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/**
 * Whether a path of a .morph file stays inside the folder the file is unpacked in, on every system: relative, with forward
 * slashes, no step up, no drive, and no name that a file system reads as something else (`GIT~1` is a name Windows gives to
 * `.git`).
 */
export function isSafePath(path: string): boolean {
  if (!path || path.length > 240 || ODD.test(path) || path.startsWith('/')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !/[. ]$/.test(part) && !/~\d/.test(part) && !DEVICE.test(part));
}

/** What each kind of file in a .morph file may be called. Nothing in one is a program, a hook or a setting. */
export const ENDINGS = {
  code: /\.(?:tsx?|jsx?|mts|mjs)$/,
  style: /\.css$/i,
  data: /\.json$/i,
  asset: /\.(?:woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif|svg|ico|css)$/i,
} as const;
export type FileKind = keyof typeof ENDINGS;

/**
 * Files a tool looks for by their name and then runs or obeys: `package.json` with its scripts, `vite.config.ts`,
 * `gulpfile.js`. They say how a project is built and are no part of a component.
 */
const OBEYED: readonly RegExp[] = [
  /\.(?:config|conf|workspace|setup)\.[^.]+$/,
  /^(?:[jt]sconfig(?:\..+)?|package|package-lock|npm-shrinkwrap|composer|bower|deno|jsr|vercel|netlify|now|wrangler|firebase|nx|turbo|lerna|rush|angular|ionic|capacitor|app|eas|nodemon|lefthook|cypress|biome|tslint|renovate)\.json$/,
  /^(?:gulpfile|gruntfile|jakefile|makefile|webpackfile|pnpmfile)(?:\.[^.]+)+$/,
];

/** Why no .morph file has a file of that path, as the end of a sentence; null when one may. */
export function notInMorph(path: string): string | null {
  const parts = path.toLowerCase().split('/');
  const name = parts[parts.length - 1]!;
  if (parts.includes('node_modules')) return 'which is no part of a component';
  if (parts.some((p) => p.startsWith('.'))) return 'and what is in a file or folder whose name starts with a dot is for a tool, which is no part of a component';
  return OBEYED.some((r) => r.test(name)) ? 'which a tool finds by its name and obeys, so it is no part of a component' : null;
}

/** The paths of a file, none unsafe and no two the same file, also where capitals do not count. */
export class SafePaths {
  private readonly seen = new Set<string>();

  take(path: string, kind: FileKind): string {
    if (!isSafePath(path)) throw damaged(`It names a file ${JSON.stringify(path.slice(0, 120))}, and a path in it has to stay inside its own folder.`);
    const not = notInMorph(path);
    if (not) throw damaged(`It holds ${path}, ${not}.`);
    if (!ENDINGS[kind].test(path)) throw damaged(`${path} is said to be ${SAID[kind]}, and its name says it is something else.`);
    const key = path.toLowerCase();
    if (this.seen.has(key)) throw damaged(`It holds ${path} twice.`);
    this.seen.add(key);
    return path;
  }
}
const SAID: Readonly<Record<FileKind, string>> = { code: 'code', style: 'a style sheet', data: 'JSON data', asset: 'a font, an image or a style sheet' };
