import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { NativeConversion } from '../plan.js';
import { isCssModule } from '../../../analyzer/sheets.js';

/**
 * Tailwind's own compiler, run in Node on the project's own style sheet, so that a class means here what it means in the
 * browser: the project's theme, its `@utility` and `@custom-variant`, its plugins, its configuration file.
 */

export interface Compiled {
  css: string;
  /** what could not be read, in plain sentences */
  notes: string[];
}

const here = createRequire(import.meta.url);

/** Where projects keep the style sheet that loads Tailwind. */
const USUAL = ['src/app/globals.css', 'app/globals.css', 'src/index.css', 'src/styles/globals.css', 'styles/globals.css', 'src/globals.css', 'src/style.css', 'src/styles.css', 'src/main.css', 'src/app.css', 'app/app.css', 'app/tailwind.css', 'src/App.css', 'src/styles/index.css', 'src/styles/tailwind.css', 'src/tailwind.css', 'styles/tailwind.css', 'styles/index.css', 'globals.css', 'index.css', 'tailwind.css', 'app.css', 'src/assets/main.css', 'src/assets/css/main.css'];
const CONFIGS = ['tailwind.config.ts', 'tailwind.config.js', 'tailwind.config.mjs', 'tailwind.config.cjs'];
const LOADS = /@import\s+(?:url\()?["']tailwindcss|@tailwind\s+\w|@theme\b|@import\s+["']tw-animate/;

/** What of a conversion this needs: anyone with a project can ask. */
export type Styled = Pick<NativeConversion, 'project' | 'css'>;

interface Entry {
  file: string | null;
  code: string;
  config: string | null;
}

/** The style sheet that sets Tailwind up; the plain one when the project has none but uses its classes. */
function entryOf({ project, css }: Styled): Entry | null {
  const { root } = project;
  const config = CONFIGS.map((name) => join(root, name)).find(existsSync) ?? null;
  const read = (file: string): Entry | null => {
    if (!existsSync(file) || !statSync(file).isFile()) return null;
    const code = readFileSync(file, 'utf8');
    return LOADS.test(code) ? { file, code, config } : null;
  };
  const imported = css.find((sheet) => LOADS.test(sheet.code) && !isCssModule(sheet.file));
  if (imported) return { file: imported.file, code: imported.code, config };
  const components = json(join(root, 'components.json'));
  const named = property(property(components, 'tailwind'), 'css');
  for (const file of [...(typeof named === 'string' ? [join(root, named)] : []), ...USUAL.map((name) => join(root, name)), ...styleSheetsIn(root, 2)]) {
    const entry = read(file);
    if (entry) return entry;
  }
  if (config) return { file: null, code: '@tailwind base; @tailwind components; @tailwind utilities;', config };
  return null;
}

/** Style sheets near the root, where the usual places have none. */
function styleSheetsIn(folder: string, deeper: number): string[] {
  let names;
  try {
    names = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return names.flatMap((n) => {
    if (n.isFile()) return n.name.endsWith('.css') && !n.name.endsWith('.module.css') ? [join(folder, n.name)] : [];
    return deeper > 0 && n.isDirectory() && !/^(?:node_modules|\.|dist|build|public|out)/.test(n.name) ? styleSheetsIn(join(folder, n.name), deeper - 1) : [];
  });
}

function json(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const property = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined);

/** Whether the project says it uses Tailwind, or nothing says what it uses. */
export function usesTailwind(conversion: Styled): 'yes' | 'maybe' | 'no' {
  const { answers } = conversion.project;
  return answers ? answers.usesTailwind(() => askWhetherTailwind(conversion)) : askWhetherTailwind(conversion);
}

function askWhetherTailwind(conversion: Styled): 'yes' | 'maybe' | 'no' {
  if (entryOf(conversion)) return 'yes';
  const manifest = json(join(conversion.project.root, 'package.json'));
  if (manifest === null) return 'maybe';
  const listed = ['dependencies', 'devDependencies', 'peerDependencies'].some((kind) => property(property(manifest, kind), 'tailwindcss') !== undefined);
  return listed ? 'yes' : conversion.css.length ? 'no' : 'maybe';
}

/** Compiles the classes. Style sheets of the project that use Tailwind's own words (`@apply`) are compiled with it. */
export async function compileTailwind(conversion: Styled, candidates: readonly string[]): Promise<Compiled> {
  const { answers } = conversion.project;
  return answers ? answers.classRules(candidates, () => compileClasses(conversion, candidates)) : compileClasses(conversion, candidates);
}

async function compileClasses(conversion: Styled, candidates: readonly string[]): Promise<Compiled> {
  const entry = entryOf(conversion) ?? { file: null, code: '@import "tailwindcss";', config: null };
  const { root } = conversion.project;
  const base = entry.file ? dirname(entry.file) : root;
  const old = /@tailwind\s+(?:base|components|utilities)/.test(entry.code) && !/@import\s+["']tailwindcss/.test(entry.code);
  if (old) {
    const own = await version3(root, base, entry, candidates);
    if (own !== null) return { css: own, notes: [] };
  }
  return version4(root, base, entry, candidates, old);
}

/** The rules by which Tailwind takes away how a browser shows headings, lists and buttons. */
export function preflightSheet(): string {
  const file = packageOf('tailwindcss/preflight.css', dirname(fileURLToPath(import.meta.url)));
  return file ? readFileSync(file, 'utf8') : '';
}

/** A package as the project has it, or as Morph has it. */
function packageOf(name: string, root: string): string | null {
  for (const from of [createRequire(join(root, 'package.json')), here]) {
    try {
      return from.resolve(name);
    } catch {
      continue;
    }
  }
  return null;
}

/** Tailwind 3 is a PostCSS plugin; only the project's own copy knows its plugins and its configuration. */
async function version3(root: string, base: string, entry: Entry, candidates: readonly string[]): Promise<string | null> {
  const own = createRequire(join(root, 'package.json'));
  let manifest: string;
  try {
    manifest = own.resolve('tailwindcss/package.json');
  } catch {
    return null;
  }
  const version: unknown = property(json(manifest), 'version');
  if (typeof version !== 'string' || !version.startsWith('3.')) return null;
  const config = entry.config ? await loaded(entry.config) : {};
  // the project's own packages, which have no types here
  const tailwind = own('tailwindcss') as (config: unknown) => unknown;
  const postcss = createRequire(manifest)('postcss') as (plugins: unknown[]) => { process: (css: string, options: { from: string }) => Promise<{ css: string }> };
  const made = await postcss([tailwind({ ...(typeof config === 'object' ? config : {}), content: [{ raw: candidates.join(' '), extension: 'txt' }] })]).process(entry.code, { from: entry.file ?? join(base, 'morph.css') });
  return made.css;
}

/** Runs a configuration file or a plugin, whichever way it is written. */
async function loaded(file: string): Promise<unknown> {
  const made = await build({ entryPoints: [file], bundle: true, write: false, format: 'cjs', platform: 'node', packages: 'external', logLevel: 'silent' });
  const module: { exports: unknown } = { exports: {} };
  const run = new Function('module', 'exports', 'require', '__filename', '__dirname', made.outputFiles[0]?.text ?? '');
  run(module, module.exports, createRequire(file), file, dirname(file));
  return property(module.exports, 'default') ?? module.exports;
}

type Compiler = (css: string, options: {
  base: string;
  loadStylesheet: (id: string, base: string) => Promise<{ path: string; base: string; content: string }>;
  loadModule: (id: string, base: string) => Promise<{ path: string; base: string; module: unknown }>;
}) => Promise<{ build: (candidates: string[]) => string }>;

/** What Tailwind 4 did not have in 3 and what looks different there, for a project written for 3 whose own copy is not installed. */
const AS_IN_3 = `
@layer base {
  *, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--color-gray-200, currentcolor); }
  input::placeholder, textarea::placeholder { color: var(--color-gray-400, #9ca3af); }
  button:not(:disabled), [role="button"]:not(:disabled) { cursor: pointer; }
}
`;

async function version4(root: string, base: string, entry: Entry, candidates: readonly string[], old: boolean): Promise<Compiled> {
  const notes: string[] = [];
  const compile = await compilerOf(root);
  let code = entry.code;
  if (old) {
    const first = code.search(/@tailwind\s/);
    code = `${code.slice(0, first)}@import "tailwindcss";${entry.config ? `\n@config ${JSON.stringify(entry.config.replace(/\\/g, '/'))};` : ''}\n${AS_IN_3}${code.slice(first).replace(/@tailwind\s+(?:base|components|utilities|variants)\s*;/g, '')}`;
  }
  const options: Parameters<Compiler>[1] = {
    base,
    loadStylesheet: async (id, from) => {
      // a sheet from the network loads fonts, which an app brings with it
      const path = /^https?:/.test(id) ? null : styleSheet(id, from, root);
      if (!path && /^https?:/.test(id)) return { path: id, base: from, content: '' };
      if (!path) {
        notes.push(`The style sheet ${id} was not found, so its rules are missing.`);
        return { path: id, base: from, content: '' };
      }
      return { path, base: dirname(path), content: readFileSync(path, 'utf8') };
    },
    loadModule: async (id, from) => {
      const path = id.startsWith('.') || /^(?:[A-Za-z]:|\/)/.test(id) ? resolve(from, id) : packageOf(id, root);
      if (path && existsSync(path)) {
        try {
          return { path, base: dirname(path), module: await loaded(path) };
        } catch (error) {
          notes.push(`Tailwind's plugin or configuration ${id} could not be loaded: ${error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error)}`);
        }
      } else notes.push(`Tailwind's plugin ${id} is not installed, so its classes are missing.`);
      return { path: id, base: from, module: () => undefined };
    },
  };
  const compiler = await compile(code, options);
  return { css: compiler.build([...candidates]), notes };
}

/** Compiles a style sheet of the project that uses Tailwind's words, with the theme of the entry. */
export async function compileSheet(conversion: NativeConversion, file: string, code: string): Promise<string> {
  const { answers } = conversion.project;
  return answers ? answers.compiledSheet(file, () => compileWithTheme(conversion, file, code)) : compileWithTheme(conversion, file, code);
}

async function compileWithTheme(conversion: NativeConversion, file: string, code: string): Promise<string> {
  const entry = entryOf(conversion);
  const compile = await compilerOf(conversion.project.root);
  const { root } = conversion.project;
  const reference = /@reference\b/.test(code) ? '' : `@reference ${JSON.stringify(entry?.file ? entry.file.replace(/\\/g, '/') : 'tailwindcss')};\n`;
  const compiler = await compile(`${reference}${code}`, {
    base: dirname(file),
    loadStylesheet: async (id, from) => {
      const path = /^[A-Za-z]:|^\//.test(id) ? id : styleSheet(id, from, root);
      return { path: path ?? id, base: path ? dirname(path) : from, content: path ? readFileSync(path, 'utf8') : '' };
    },
    loadModule: async (id, from) => {
      const path = id.startsWith('.') ? resolve(from, id) : packageOf(id, root);
      return { path: path ?? id, base: from, module: path ? await loaded(path).catch(() => () => undefined) : () => undefined };
    },
  });
  return compiler.build([]);
}

const compilers = new Map<string, Promise<Compiler>>();

/** The project's Tailwind 4 when it has one, else the one Morph comes with. */
function compilerOf(root: string): Promise<Compiler> {
  const manifest = (() => {
    try {
      const own = createRequire(join(root, 'package.json')).resolve('tailwindcss/package.json');
      return String(property(json(own), 'version')).startsWith('4.') ? own : null;
    } catch {
      return null;
    }
  })();
  const file = manifest ? join(dirname(manifest), 'dist', 'lib.mjs') : null;
  const key = file && existsSync(file) ? file : '';
  let found = compilers.get(key);
  if (!found) {
    const load = key ? import(pathToFileURL(key).href) : import('tailwindcss');
    compilers.set(key, (found = load.then((module: { compile: unknown }) => module.compile as Compiler)));
  }
  return found;
}

/** The file behind an `@import` of a style sheet: a path, or a package's own `style`. */
function styleSheet(id: string, from: string, root: string): string | null {
  if (id === 'tailwindcss' || id.startsWith('tailwindcss/')) {
    const name = id === 'tailwindcss' ? 'tailwindcss/index.css' : id.endsWith('.css') ? id : `${id}.css`;
    return packageOf(name, root);
  }
  const near = [resolve(from, id), resolve(from, `${id}.css`)].find((f) => existsSync(f) && statSync(f).isFile());
  if (near || id.startsWith('.')) return near ?? null;
  const manifest = packageOf(`${id}/package.json`, root) ?? folderOf(id, root);
  if (manifest) {
    const about = json(manifest);
    const main = property(property(property(about, 'exports'), '.'), 'style') ?? property(about, 'style');
    if (typeof main === 'string') return join(dirname(manifest), main);
  }
  const file = packageOf(id, root) ?? packageOf(`${id}.css`, root);
  return file?.endsWith('.css') ? file : null;
}

/** A package that does not let its own package.json be asked for. */
function folderOf(id: string, root: string): string | null {
  for (let dir = root; ; dir = dirname(dir)) {
    const file = join(dir, 'node_modules', id, 'package.json');
    if (existsSync(file)) return file;
    if (dirname(dir) === dir) return null;
  }
}

export const isTailwindSheet = (code: string): boolean => /@apply\b|@reference\b|@variant\b|--spacing\(|--alpha\(|\btheme\(/.test(code);
