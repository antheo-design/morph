import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { CompileCache } from '../utils/freshness.js';
import { projectCompilerOptions } from '../utils/tsconfig.js';
import { parseVariant, pathKey, sourceHost } from './library-files.js';

/**
 * The package's own folder (the first one up from here with a node_modules): the virtual files sit in a folder inside
 * it, so `vue`, `svelte`, `motion-v` and the rest resolve from its node_modules, offline.
 */
export const MORPH_ROOT = ((): string => {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, 'node_modules', 'typescript'))) return dir;
    const up = dirname(dir);
    if (up === dir) return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
    dir = up;
  }
})();

export const key = pathKey;

/** The libraries a check runs with when the compiled project names none: today's language and the DOM. */
const DEFAULT_LIB = ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'];

/**
 * The libraries of the project being compiled (its tsconfig's `lib`, read as the TypeOracle reads it): the output may
 * call what its source could (`findLastIndex`), so the check knows the same library. Without a project, a tsconfig or a
 * `lib`, esnext with the DOM.
 */
function projectLib(projectRoot: string | null): string[] {
  const lib = projectRoot === null ? undefined : projectCompilerOptions(ts, projectRoot)?.lib;
  return lib?.length ? lib.map((l) => basename(l)) : [...DEFAULT_LIB];
}

/** What a Vite + Vue or SvelteKit scaffold's tsconfig sets, strict, with no emit; the libraries are the project's. */
export function baseOptions(projectRoot: string | null): ts.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: projectLib(projectRoot),
    types: [],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    esModuleInterop: true,
    resolveJsonModule: true,
    allowImportingTsExtensions: true,
    verbatimModuleSyntax: true,
    useDefineForClassFields: true,
    forceConsistentCasingInFileNames: true,
  };
}

/** Ambient declarations every bundler project has (Vite's client types): stylesheets, and the classes of CSS modules. */
export const AMBIENT = [
  ...['css', 'scss', 'sass', 'less'].map((ending) => `declare module '*.module.${ending}' { const classes: { readonly [name: string]: string }; export default classes; }`),
  ...['css', 'scss', 'sass', 'less'].map((ending) => `declare module '*.${ending}';`),
  ...['svg', 'png', 'jpg', 'jpeg', 'jfif', 'gif', 'webp', 'avif', 'bmp', 'ico', 'mp4', 'webm', 'mov', 'm4v', 'ogv', 'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'pdf', 'woff', 'woff2', 'ttf', 'otf', 'eot'].map((ending) => `declare module '*.${ending}' { const src: string; export default src; }`),
  '',
].join('\n');

/**
 * What the disk answered outside the virtual folder (is this file there, this folder, what does this package.json say):
 * every program's module resolution asks the same of the same packages. Kept for one conversion (utils/freshness).
 */
const existsCache = new CompileCache<boolean>();
const dirCache = new CompileCache<boolean>();
const textCache = new CompileCache<string | undefined>();

/** Files every check shares, generated once (absolute path, forward slashes): parsed once, like library files. */
const shared = new Map<string, { text: string; parsed: Map<string, ts.SourceFile> }>();

export function shareFile(path: string, text: string): void {
  shared.set(key(path), { text, parsed: new Map() });
}

/**
 * A compiler host over a virtual folder inside the package: files in `virtual` (absolute paths, forward slashes) are
 * read from memory, the rest from disk. `scriptKind` picks how a virtual file is parsed (a .svelte file holds TS).
 */
export function createVirtualHost(options: ts.CompilerOptions, root: string, virtual: Map<string, string>, scriptKind?: (file: string) => ts.ScriptKind | undefined, projectRoot: string | null = null): ts.CompilerHost {
  // installed declaration files come parsed from the process's one store of them
  const host = sourceHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  const directoryExists = host.directoryExists?.bind(host);
  const rootKey = key(root);
  const inRoot = (p: string): boolean => p === rootKey || p.startsWith(rootKey + '/');
  // the compiled project's packages: the virtual folder's own node_modules is the project's (the nearest one that has
  // the package, walking up from the project), so TypeScript finds them before the compiler's, by its own resolution
  const projectModules = projectRoot ? nodeModulesChain(projectRoot) : [];
  const modulesKey = `${rootKey}/node_modules`;
  const packageDir = new Map<string, string | null>();
  const toProject = (k: string): string | null => {
    if (!projectModules.length || !k.startsWith(modulesKey + '/')) return null;
    const rest = k.slice(modulesKey.length + 1);
    const parts = rest.split('/');
    const pkg = rest.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? '');
    if (!pkg || (rest.startsWith('@') && parts.length < 2) || FRAMEWORK_PACKAGES.test(pkg)) return null;
    let dir = packageDir.get(pkg);
    if (dir === undefined) {
      dir = projectModules.find((m) => existsSync(join(m, pkg))) ?? null;
      packageDir.set(pkg, dir);
    }
    return dir ? key(join(dir, rest)) : null;
  };
  const dirs = new Set<string>();
  for (const f of virtual.keys()) {
    for (let d = dirname(f).replace(/\\/g, '/'); d.length >= rootKey.length; d = dirname(d).replace(/\\/g, '/')) {
      if (dirs.has(d)) break;
      dirs.add(d);
      if (d === rootKey) break;
    }
  }
  host.getCurrentDirectory = () => root;
  host.readFile = (f) => {
    const k = key(f);
    const text = virtual.get(k) ?? shared.get(k)?.text;
    const mapped = text === undefined ? toProject(k) : null;
    if (mapped) return readFile(mapped);
    if (text !== undefined || inRoot(k)) return text;
    // package.json files are read again by every program's module resolution
    return textCache.get(k, () => readFile(f));
  };
  host.fileExists = (f) => {
    const k = key(f);
    if (virtual.has(k) || shared.has(k)) return true;
    const mapped = toProject(k);
    if (mapped) return fileExists(mapped);
    if (inRoot(k)) return false;
    return existsCache.get(k, () => fileExists(f));
  };
  host.directoryExists = (d) => {
    const k = key(d);
    if (dirs.has(k)) return true;
    if (k === modulesKey) return projectModules.length > 0;
    const mapped = toProject(k);
    if (mapped) return directoryExists ? directoryExists(mapped) : true;
    // a scope folder (`node_modules/@radix-ui`): there when the project has it
    if (projectModules.length && k.startsWith(modulesKey + '/@') && !k.slice(modulesKey.length + 1).includes('/')) return projectModules.some((m) => existsSync(join(m, k.slice(modulesKey.length + 1))));
    if (inRoot(k)) return false;
    for (const s of shared.keys()) if (s.startsWith(k + '/')) return true;
    return dirCache.get(k, () => (directoryExists ? directoryExists(d) : true));
  };
  host.getSourceFile = (f, language, onError, create) => {
    const k = key(f);
    const text = virtual.get(k);
    if (text !== undefined) {
      const kind = scriptKind?.(k);
      return ts.createSourceFile(f, text, language, true, kind);
    }
    const mapped = toProject(k);
    if (mapped) {
      // read where it is, named where TypeScript found it (its own imports resolve from there, through this host)
      const source = readFile(mapped);
      return source === undefined ? undefined : ts.createSourceFile(f, source, language, true);
    }
    if (inRoot(k)) return undefined;
    const generated = shared.get(k);
    if (!generated) return getSourceFile(f, language, onError, create);
    const variant = parseVariant(language);
    let source = generated.parsed.get(variant);
    if (!source) generated.parsed.set(variant, (source = ts.createSourceFile(f, generated.text, language, true)));
    return source;
  };
  host.writeFile = () => {};
  return host;
}

/**
 * The packages the output's own code imports for its framework (the target's runtime, its motion and icon packages):
 * they resolve from the compiler's node_modules, whose versions the emitters write for. Every other package resolves
 * from the compiled project first.
 */
const FRAMEWORK_PACKAGES = /^(vue|@vue\/[^/]+|svelte|motion|motion-v|lucide-vue-next|@lucide\/vue|@lucide\/svelte|@angular\/[^/]+|rxjs|tslib)(\/|$)/;

/** Every node_modules folder from the project's root up to the drive's, nearest first. */
function nodeModulesChain(projectRoot: string): string[] {
  const out: string[] = [];
  for (let dir = resolve(projectRoot); ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules');
    if (existsSync(candidate)) out.push(candidate);
    if (dirname(dir) === dir) return out;
  }
}

/** The compiled project's own compiler options (its tsconfig: `paths`, `baseUrl`, module resolution). */
function projectOptions(projectRoot: string): ts.CompilerOptions {
  const options = projectCompilerOptions(ts, projectRoot) ?? {};
  return { ...options, moduleResolution: options.moduleResolution ?? ts.ModuleResolutionKind.Bundler, module: options.module ?? ts.ModuleKind.ESNext, resolveJsonModule: true, noEmit: true };
}

/**
 * Resolves the bare imports of the checked files (`class-variance-authority`, `clsx`) where the compiled project's
 * own code finds them: each virtual file stands where its source stands in the project (its path under `virtualRoot`
 * is its path under `projectRoot`), so the lookup walks up from there through the project's node_modules, with the
 * project's tsconfig `paths`. Only a package (a node_modules file) or a declaration file is taken: the project's own
 * React sources are never part of the check. Undefined when the project does not have it (the caller falls back to
 * the compiler's own copy).
 */
export function projectModuleResolver(projectRoot: string, virtualRoot: string): (name: string, containingFile: string) => ts.ResolvedModuleFull | undefined {
  // no file system (the browser build): nothing to find
  if (!ts.sys) return () => undefined;
  const options = projectOptions(projectRoot);
  const cache = ts.createModuleResolutionCache(projectRoot, (f) => f, options);
  const rootKey = key(virtualRoot);
  return (name, containingFile) => {
    if (name.startsWith('.') || name.startsWith('/') || FRAMEWORK_PACKAGES.test(name)) return undefined;
    const k = key(containingFile);
    if (!k.startsWith(rootKey + '/')) return undefined;
    const standIn = join(projectRoot, k.slice(rootKey.length + 1));
    const found = ts.resolveModuleName(name, standIn, options, ts.sys, cache).resolvedModule;
    if (!found) return undefined;
    const file = found.resolvedFileName.replace(/\\/g, '/');
    return found.isExternalLibraryImport || file.endsWith('.d.ts') || file.includes('/node_modules/') ? found : undefined;
  };
}

/**
 * Installs module resolution on a host: `special` first (a generated file, a shim), then the compiled project's own
 * packages, then TypeScript's resolution from the virtual folder (the compiler's node_modules).
 */
export function resolveWithProject(host: ts.CompilerHost, options: ts.CompilerOptions, root: string, projectRoot: string | null, special?: (name: string, containingFile: string) => ts.ResolvedModuleFull | undefined): void {
  const cache = ts.createModuleResolutionCache(root, (f) => f, options);
  const fromProject = projectRoot ? projectModuleResolver(projectRoot, root) : null;
  host.resolveModuleNameLiterals = (literals, containingFile, redirected, compilerOptions, containingSourceFile) =>
    literals.map((literal) => {
      const name = literal.text;
      const own = special?.(name, containingFile) ?? fromProject?.(name, containingFile);
      if (own) return { resolvedModule: own };
      const mode = ts.getModeForUsageLocation(containingSourceFile, literal, compilerOptions);
      return ts.resolveModuleName(name, containingFile, compilerOptions, host, cache, redirected, mode);
    });
}

/** Offsets of the line starts of a text, for offset → line lookups. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

/** 0-based line and column of an offset. */
export function lineCol(starts: number[], offset: number): { line: number; col: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, col: offset - (starts[lo] ?? 0) };
}

export function messageOf(d: ts.Diagnostic): string {
  return `TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`;
}
