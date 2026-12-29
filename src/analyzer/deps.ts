import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { ModuleImport, ProjectOptions } from '../types.js';
import { CompileCache } from '../utils/freshness.js';
import { isInside } from '../utils/fs-safe.js';
import type { ProjectAnswers } from './answers.js';
import { isSheet } from './sheets.js';

export interface Project {
  root: string;
  /** prefix aliases: { '@/': '<root>/src/' } (a tsconfig `paths` key ending in `*`) */
  aliases: Record<string, string>;
  /** exact aliases: { '@/lib/utils': '<root>/lib/utils' } (a tsconfig `paths` key with no `*`) */
  exact: Record<string, string>;
  /** files whose text is not the one on disk, by absolute path: a learned rule rewrote them for this conversion (src/learns) */
  rewritten?: ReadonlyMap<string, string>;
  /** set when something other than the folder on disk answers what a conversion asks about the project (a .morph file) */
  answers?: ProjectAnswers;
  /** React Native: what cannot be native is refused, and not put in a web view (`webViews: false`) */
  nativeOnly?: boolean;
  /** React Native: the app turns on the newer filters of iOS (`iosFilters`) */
  iosFilters?: boolean;
  /** React Native: the app has a build of its own, not Expo Go (`ownBuild`) */
  ownBuild?: boolean;
}

/**
 * The nearest folder above `file` holding a tsconfig.json, else a package.json. Where there is neither, it is the folder
 * Morph runs in when the file is inside it, so that files beside each other's folders find one another, else the file's own.
 */
export function findProjectRoot(file: string): string {
  let dir = dirname(resolve(file));
  let pkg: string | null = null;
  for (;;) {
    if (existsSync(join(dir, 'tsconfig.json'))) return dir;
    if (!pkg && existsSync(join(dir, 'package.json'))) pkg = dir;
    const parent = dirname(dir);
    if (parent === dir) return pkg ?? withoutProject(resolve(file));
    dir = parent;
  }
}

function withoutProject(file: string): string {
  const here = resolve();
  // someone's home or a whole drive is no project
  return isInside(here, file) && dirname(here) !== here && here !== resolve(homedir()) ? here : dirname(file);
}

/** JSON with comments and trailing commas (tsconfig) to plain JSON, leaving strings untouched. */
function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** What a tsconfig chain says about `paths`: the entries and the folder TypeScript resolves them from. */
interface PathsConfig {
  /** `baseUrl`, absolute (resolved from the file that sets it) */
  baseUrl?: string;
  paths?: Record<string, string[]>;
  /** the folder of the file that sets `paths`: their base when no `baseUrl` is set */
  pathsDir?: string;
}

function readJsonc(file: string): unknown {
  try {
    return JSON.parse(stripJsonc(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  } catch {
    return null;
  }
}

/** The file an `extends` entry names: a relative or absolute path, else a package in a node_modules above `dir`. */
function extendedFile(dir: string, spec: string): string | null {
  const withJson = (p: string): string | null => (isFile(p) ? p : isFile(p + '.json') ? p + '.json' : isFile(join(p, 'tsconfig.json')) ? join(p, 'tsconfig.json') : null);
  if (spec.startsWith('.') || spec.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(spec)) return withJson(resolve(dir, spec));
  for (let d = dir; ; d = dirname(d)) {
    const hit = withJson(join(d, 'node_modules', spec));
    if (hit) return hit;
    if (dirname(d) === d) return null;
  }
}

/**
 * `baseUrl` and `paths` of a tsconfig, following `extends` (a string or a list, later entries and the file itself
 * overriding earlier ones) as TypeScript does: each option keeps the folder of the file that set it.
 */
function readPathsConfig(file: string, seen: Set<string> = new Set()): PathsConfig {
  if (seen.has(file)) return {};
  seen.add(file);
  const config = readJsonc(file);
  if (!config || typeof config !== 'object') return {};
  const dir = dirname(file);
  let out: PathsConfig = {};
  const ext = 'extends' in config ? config.extends : undefined;
  for (const spec of typeof ext === 'string' ? [ext] : Array.isArray(ext) ? ext : []) {
    if (typeof spec !== 'string') continue;
    const parent = extendedFile(dir, spec);
    if (parent) out = { ...out, ...readPathsConfig(parent, seen) };
  }
  const options = 'compilerOptions' in config && config.compilerOptions && typeof config.compilerOptions === 'object' ? config.compilerOptions : null;
  if (options && 'baseUrl' in options && typeof options.baseUrl === 'string') out.baseUrl = resolve(dir, options.baseUrl);
  if (options && 'paths' in options && options.paths && typeof options.paths === 'object') {
    const paths: Record<string, string[]> = {};
    for (const [key, targets] of Object.entries(options.paths)) {
      if (Array.isArray(targets)) paths[key] = targets.filter((x): x is string => typeof x === 'string');
    }
    out.paths = paths;
    out.pathsDir = dir;
  }
  return out;
}

/** The configs a tsconfig lists under `references`. */
function referenced(file: string): string[] {
  const config = readJsonc(file);
  const list = config && typeof config === 'object' && 'references' in config && Array.isArray(config.references) ? (config.references as unknown[]) : [];
  return list.flatMap((r) => (r && typeof r === 'object' && 'path' in r && typeof r.path === 'string' ? (extendedFile(dirname(file), `./${r.path}`) ?? []) : []));
}

/**
 * `compilerOptions.paths` of the root tsconfig (through `extends`), relative to `baseUrl` or else to the file that sets
 * them: a key ending in `*` is a prefix alias ({ "@/*": ["./src/*"] } becomes { "@/": "<root>/src/" }), a key with
 * no `*` an exact one ({ "@/lib/utils": ["./lib/utils"] }). Where the root one has none, the configs it references are
 * looked at. A `*` elsewhere in a key has no prefix form and is left
 * to TypeScript (the import then stays a package import).
 */
function readAliases(root: string): Pick<Project, 'aliases' | 'exact'> {
  const file = join(root, 'tsconfig.json');
  const aliases: Record<string, string> = {};
  const exact: Record<string, string> = {};
  if (!existsSync(file)) return { aliases, exact };
  // Vite's and Nuxt's root config only lists the project's others: the first that has `paths` says them for the app
  const config = [readPathsConfig(file), ...referenced(file).map((f) => readPathsConfig(f))].find((c) => c.paths) ?? {};
  const base = config.baseUrl ?? config.pathsDir ?? root;
  for (const [key, targets] of Object.entries(config.paths ?? {})) {
    const first = targets[0];
    if (!first) continue;
    const star = key.indexOf('*');
    if (star === -1 && !first.includes('*')) exact[key] = resolve(base, first);
    // `"*": [...]` (every bare import) has no prefix to tell a project file from a package: left to TypeScript
    else if (star > 0 && star === key.length - 1 && first.indexOf('*') === first.length - 1) {
      const dir = first.slice(0, -1);
      aliases[key.slice(0, -1)] = resolve(base, dir) + (dir === '' || /[\\/]$/.test(dir) ? '/' : '');
    }
  }
  return { aliases, exact };
}

export function makeProject(entry: string, options: ProjectOptions = {}): Project {
  const root = resolve(options.root ?? findProjectRoot(entry));
  const read = options.aliases ? { aliases: options.aliases, exact: {} } : readAliases(root);
  return { root, ...read };
}

/** Whether `source` names a project file through a tsconfig alias (exact or prefix), whether or not the file exists. */
export function isAliased(source: string, project: Project): boolean {
  return Object.hasOwn(project.exact, source) || Object.keys(project.aliases).some((a) => source.startsWith(a));
}

const typesMajor = new CompileCache<number | null>();

/**
 * The major version of React's type declarations (`@types/react`) the project compiles with, found in the nearest
 * node_modules at or above its root; null when there are none. Looked up once per conversion.
 */
export function reactTypesMajor(root: string): number | null {
  return typesMajor.get(root, () => {
    for (let dir = resolve(root); ; dir = dirname(dir)) {
      const file = join(dir, 'node_modules', '@types', 'react', 'package.json');
      if (existsSync(file)) {
        try {
          const pkg: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
          const version = pkg && typeof pkg === 'object' && 'version' in pkg ? pkg.version : undefined;
          const major = typeof version === 'string' ? Number.parseInt(version, 10) : Number.NaN;
          return Number.isFinite(major) ? major : null;
        } catch {
          return null;
        }
      }
      if (dirname(dir) === dir) return null;
    }
  });
}

const REACT = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client']);
/** The packages Framer Motion's React API is imported from. */
export const MOTION_PACKAGES = new Set(['framer-motion', 'motion/react', 'motion/react-client', 'motion/react-m']);
const NEXT_APP = new Set(['next/navigation', 'next/router', 'next/headers', 'next/server', 'next/dynamic', 'next/script', 'next/cache']);
const NEXT_WEB = new Set(['next/image', 'next/link']);
const ICONS = new Set(['lucide-react']);
/** Framework-free packages: they run the same in Vue, Svelte and a React Native JS engine (DOM ones on the web only). */
const AGNOSTIC = new Set([
  'clsx', 'classnames', 'tailwind-merge', 'class-variance-authority', 'motion', 'gsap', 'three', 'ogl', 'culori', 'colord',
  'chroma-js', 'simplex-noise', 'nanoid', 'zod', 'date-fns', 'd3', 'swiper', 'popmotion', 'bezier-easing', 'tinycolor2',
]);
/** The parts of state libraries that know no framework. */
const NEUTRAL = /^(?:redux|@reduxjs\/toolkit|@reduxjs\/toolkit\/query|(?:zustand|jotai)\/vanilla(?:\/\w+)?|zustand\/middleware(?:\/\w+)?)$/;
/** App-level state, styling runtimes and React-only UI libraries: out of scope for a component compiler. */
const UNSUPPORTED: Record<string, string> = {
  'redux': 'Redux store (app-level state)',
  'react-redux': 'Redux store (app-level state)',
  '@reduxjs/toolkit': 'Redux store (app-level state)',
  'zustand': 'zustand store (app-level state)',
  'jotai': 'jotai atoms (app-level state)',
  'recoil': 'Recoil atoms (app-level state)',
  'styled-components': 'styled-components (CSS-in-JS runtime)',
  '@emotion/styled': 'Emotion (CSS-in-JS runtime)',
  '@emotion/react': 'Emotion (CSS-in-JS runtime)',
  '@react-three/fiber': 'react-three-fiber (React renderer)',
  '@react-three/drei': 'drei (react-three-fiber helpers)',
  '@tanstack/react-query': 'React Query (app-level data)',
  'swr': 'SWR (app-level data)',
};

export function packageName(source: string): string {
  const parts = source.split('/');
  return source.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? source);
}

export function classifyImport(source: string): ModuleImport['kind'] {
  if (isSheet(source)) return 'css';
  if (source.startsWith('.') || source.startsWith('/')) return 'local';
  if (REACT.has(source)) return 'react';
  if (MOTION_PACKAGES.has(source)) return 'motion';
  if (source.startsWith('next/font/')) return 'next-font';
  if (NEXT_WEB.has(source)) return 'next-web';
  if (NEXT_APP.has(source) || source === 'next' || source.startsWith('next/')) return 'next-app';
  if (ICONS.has(source)) return 'icons';
  if (NEUTRAL.test(source)) return 'agnostic';
  const pkg = packageName(source);
  if (UNSUPPORTED[pkg]) return 'unsupported';
  // `swiper/react`, `@lottiefiles/player/react-lottie`: a package's React binding, whatever the package is
  if (source.slice(pkg.length + 1).split('/').some((segment) => /^react($|[-.])/.test(segment))) return 'react-lib';
  if (AGNOSTIC.has(pkg) || pkg.startsWith('d3-')) return 'agnostic';
  // UI SDK's framework-free core, and the adapters a converted UI SDK component imports (ir/ui-sdk)
  if (pkg === '@ui-sdk/core' || pkg === '@ui-sdk/vue' || pkg === '@ui-sdk/svelte' || pkg === '@ui-sdk/angular') return 'agnostic';
  if (/react|radix|headlessui|vaul|cmdk|sonner/.test(source)) return 'react-lib';
  return 'unknown';
}

export function unsupportedReason(source: string): string {
  return UNSUPPORTED[packageName(source)] ?? source;
}

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mts'];

function isFile(p: string): boolean {
  return existsSync(p) && statSync(p).isFile();
}

/** Applies an alias, if one matches: an exact key first, else the longest matching prefix (TypeScript's order). */
export function applyAlias(source: string, project: Project): string | null {
  if (Object.hasOwn(project.exact, source)) return project.exact[source] ?? null;
  let best: string | null = null;
  for (const prefix of Object.keys(project.aliases)) {
    if (source.startsWith(prefix) && (best === null || prefix.length > best.length)) best = prefix;
  }
  return best === null ? null : (project.aliases[best] ?? '') + source.slice(best.length);
}

/**
 * Resolves a relative or aliased import to a file inside the project, trying the TypeScript extensions and index files.
 * Returns null when nothing matches or when the file would be outside the project root.
 */
export function resolveLocal(fromFile: string, source: string, project: Project): string | null {
  let known = resolved.get(project);
  if (!known) resolved.set(project, (known = new Map()));
  const asked = `${dirname(fromFile)}\n${source}`;
  const before = known.get(asked);
  if (before !== undefined) return before;
  for (const candidate of localCandidates(fromFile, source, project)) {
    if (!project.rewritten?.has(resolve(candidate)) && !isFile(candidate)) continue;
    const found = isInside(project.root, candidate) ? resolve(candidate) : null;
    known.set(asked, found);
    return found;
  }
  return null;
}

/** The files found so far. A conversion asks for the same few thousands of times, and each time the disk would answer. */
const resolved = new WeakMap<Project, Map<string, string | null>>();

/** Every path a relative or aliased import may stand for, in the order they are tried; none for a package. */
export function localCandidates(fromFile: string, source: string, project: Project): string[] {
  const aliased = applyAlias(source, project);
  if (!aliased && !source.startsWith('.')) return [];
  const base = aliased ?? resolve(dirname(fromFile), source);
  return [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => join(base, 'index' + e))];
}
