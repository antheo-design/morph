import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { PACKAGE_RANGES } from '../targets/native/machine/packages.js';
import { MorphError } from '../utils/errors.js';
import { isInside, resolveInside, writeInside } from '../utils/fs-safe.js';
import { PHONE_APP } from './app.generated.js';
import type { PhoneComponent } from './component.js';

/** What Morph wrote into the folder and what was in it then, so that it never writes over a file a person has changed. */
interface Record_ {
  morph: 'phone-app';
  files: Record<string, string>;
}
const RECORD = '.antheo-morph.json';
/** made anew for each component and after each edit; the folder's README says so */
const OURS = /^src\/(?:component\/|shown\.ts$)/;
const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 24);

export interface WrittenApp {
  folder: string;
  /** paths that were written this time */
  written: string[];
  /** paths Morph has something new for, left as they are because a person has changed them */
  kept: string[];
  /** whether the packages of the app changed, so that they have to be installed (again) */
  install: boolean;
}

/**
 * Writes the Expo app that shows one component on a phone, or brings one it wrote before up to date. The component's files are
 * always the newest; every other file belongs to the person as soon as they change it.
 */
export function writeApp(to: string, component: PhoneComponent, { port }: { port: number }): WrittenApp {
  const folder = resolve(to);
  const before = recordOf(folder);
  if (!before && existsSync(folder) && readdirSync(folder).length) throw new MorphError('folder-in-use', `${to} has other files in it. Name an empty folder for the app, or one that Morph made.`);
  if (!component.files.size) throw new MorphError('not-converted', `${component.name} could not be converted to React Native: ${component.diagnostics.find((d) => d.severity === 'error')?.message ?? 'nothing was written.'}`);
  mkdirSync(folder, { recursive: true });

  const code = new Map([...Object.entries(PHONE_APP), ...component.files]);
  const now = (path: string): string | null => (existsSync(join(folder, path)) ? readFileSync(join(folder, path), 'utf8').replace(/\r\n/g, '\n') : null);
  const files = new Map([...code, ['package.json', packageJson(code, now('package.json'))], ['app.json', appJson(component.name, port, now('app.json'))], ['tsconfig.json', TSCONFIG], ['.gitignore', 'node_modules/\n.expo/\ndist/\nexpo-env.d.ts\n'], ['README.md', readme(component.name)]]);

  const record: Record_ = { morph: 'phone-app', files: { ...before?.files } };
  const out: WrittenApp = { folder, written: [], kept: [], install: files.get('package.json') !== now('package.json') };
  for (const [path, text] of files) {
    const there = now(path);
    if (there !== text) {
      // merged above: what the person put into them is still there
      const merged = path === 'package.json' || path === 'app.json';
      if (there !== null && !OURS.test(path) && !merged && record.files[path] !== hash(there)) {
        out.kept.push(path);
        continue;
      }
      writeInside(folder, path, text);
      out.written.push(path);
    }
    record.files[path] = hash(text);
  }
  // files of the component as it was before this edit
  for (const path of Object.keys(record.files)) {
    if (files.has(path) || !OURS.test(path)) continue;
    rmSync(resolveInside(folder, path), { force: true });
    delete record.files[path];
  }
  writeInside(folder, RECORD, `${JSON.stringify(record, null, 2)}\n`);
  return out;
}

function recordOf(folder: string): Record_ | null {
  try {
    const read = JSON.parse(readFileSync(join(folder, RECORD), 'utf8')) as Partial<Record_>;
    if (read.morph !== 'phone-app' || !read.files || typeof read.files !== 'object') return null;
    // it says which files to take away, and the folder may come from a stranger's repository: a path that is not written as we
    // write one (a backslash is a step on Windows), or that leads out of the folder, makes it no record of ours
    const ours = (path: string): boolean => !/[\\:]/.test(path) && path.split('/').every((part) => part !== '' && part !== '.' && part !== '..') && isInside(folder, path);
    return Object.keys(read.files).every(ours) ? (read as Record_) : null;
  } catch {
    return null;
  }
}

/** Packages that others need and no file imports. */
const ALONG: Readonly<Record<string, readonly string[]>> = {
  expo: ['expo-constants', 'expo-status-bar', 'react-native', 'react'],
  'expo-router': ['react-native-screens', 'expo-linking'],
  'react-native-reanimated': ['react-native-worklets'],
};
/** the app's own, which the compiler's list has no need of */
const RANGES: Readonly<Record<string, string>> = { 'expo-constants': '~58.0.16', 'expo-status-bar': '~58.0.6', ...PACKAGE_RANGES };

/** The packages the code imports, by name. */
export function packagesOf(code: ReadonlyMap<string, string>): string[] {
  const found = new Set<string>(['expo']);
  for (const [path, text] of code) {
    if (!/\.[cm]?[jt]sx?$/.test(path)) continue;
    for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
      if (/^[./]/.test(fileName)) continue;
      found.add(fileName.split('/').slice(0, fileName.startsWith('@') ? 2 : 1).join('/'));
    }
  }
  for (const name of found) for (const other of ALONG[name] ?? []) found.add(other);
  return [...found].sort();
}

function packageJson(code: ReadonlyMap<string, string>, there: string | null): string {
  const old = parsed(there);
  const { dependencies = {}, devDependencies = {} } = old as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  // a version the person chose stays; one nobody here knows is the newest, which `expo install --check` then sets right
  const wanted = Object.fromEntries(packagesOf(code).map((name) => [name, dependencies[name] ?? RANGES[name] ?? '*']));
  const all = { ...dependencies, ...wanted };
  const next = {
    name: 'morph-phone',
    version: '1.0.0',
    private: true,
    main: 'index.ts',
    scripts: { start: 'expo start', check: 'tsc --noEmit' },
    ...old,
    dependencies: Object.fromEntries(Object.keys(all).sort().map((name) => [name, all[name]])),
    devDependencies: { '@types/react': '~19.3.0', typescript: '~6.0.3', ...devDependencies },
  };
  return `${JSON.stringify(next, null, 2)}\n`;
}

function appJson(name: string, port: number, there: string | null): string {
  const { expo = {} } = parsed(there) as { expo?: Record<string, unknown> };
  const extra = { ...(expo.extra as Record<string, unknown> | undefined), morphPort: port };
  return `${JSON.stringify({ expo: { name, slug: 'morph-phone', version: '1.0.0', orientation: 'default', userInterfaceStyle: 'automatic', scheme: 'morphphone', ...expo, extra } }, null, 2)}\n`;
}

function parsed(text: string | null): Record<string, unknown> {
  if (text === null) return {};
  try {
    const read: unknown = JSON.parse(text);
    if (read && typeof read === 'object' && !Array.isArray(read)) return read as Record<string, unknown>;
  } catch {
    // said below
  }
  throw new MorphError('bad-json', 'The app’s package.json or app.json is not JSON any more. Put it right, or name an empty folder.');
}

const TSCONFIG = `${JSON.stringify({ extends: 'expo/tsconfig.base', compilerOptions: { strict: true } }, null, 2)}\n`;

const readme = (name: string): string => `# ${name} on a phone

Morph wrote this Expo app. It shows ${name} as a native component and takes its state from your laptop, and back.

    npm install
    npx expo start

Open it with Expo Go on the phone, on the same Wi-Fi as the laptop, and type the code that \`antheo-morph live --phone\` shows.
What passes between the two is the component's state, not encrypted, so use a network you trust.

\`src/component/\` and \`src/shown.ts\` are written again whenever your React file changes. Every other file is yours: once you
change one, Morph leaves it alone.
`;
