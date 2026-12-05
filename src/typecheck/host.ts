import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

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

export const key = (p: string): string => resolve(p).replace(/\\/g, '/');

/** The libraries a check runs with when the compiled project names none: today's language and the DOM. */
const DEFAULT_LIB = ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'];
let projectLib: string[] = DEFAULT_LIB;

/**
 * The libraries of the project being compiled (its tsconfig's `lib`, read as the TypeOracle reads it): the output may
 * call what its source could (`findLastIndex`), so the check knows the same library. Without a tsconfig or a `lib`,
 * esnext with the DOM.
 */
export function useProjectLib(root: string): void {
  projectLib = DEFAULT_LIB;
  const configPath = join(root, 'tsconfig.json');
  if (!existsSync(configPath)) return;
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) return;
  const lib = ts.parseJsonConfigFileContent(config.config, ts.sys, root).options.lib;
  if (lib?.length) projectLib = lib.map((l) => basename(l));
}

/** What a Vite + Vue or SvelteKit scaffold's tsconfig sets, strict, with no emit; the libraries are the project's. */
export function baseOptions(): ts.CompilerOptions {
  return {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: [...projectLib],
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

/** Ambient declarations every bundler project has (Vite's client types): stylesheet imports. */
export const AMBIENT = [
  "declare module '*.css';",
  "declare module '*.svg' { const src: string; export default src; }",
  "declare module '*.png' { const src: string; export default src; }",
  "declare module '*.jpg' { const src: string; export default src; }",
  "declare module '*.webp' { const src: string; export default src; }",
  '',
].join('\n');

/**
 * Parsed library files (lib.*.d.ts, node_modules types) and file probes outside the virtual folder are kept for the
 * life of the process: they are the same for every check, and parsing them is most of a cold run.
 */
const sourceCache = new Map<string, ts.SourceFile>();
const existsCache = new Map<string, boolean>();
const dirCache = new Map<string, boolean>();
const textCache = new Map<string, string | undefined>();

/** Files every check shares, generated once (absolute path, forward slashes): parsed once, like library files. */
const shared = new Map<string, string>();

export function shareFile(path: string, text: string): void {
  shared.set(key(path), text);
  for (const cache of [sourceCache, existsCache, dirCache, textCache]) for (const k of [...cache.keys()]) if (k.startsWith(key(path))) cache.delete(k);
}

/**
 * A compiler host over a virtual folder inside the package: files in `virtual` (absolute paths, forward slashes) are
 * read from memory, the rest from disk. `scriptKind` picks how a virtual file is parsed (a .svelte file holds TS).
 */
export function createVirtualHost(options: ts.CompilerOptions, root: string, virtual: Map<string, string>, scriptKind?: (file: string) => ts.ScriptKind | undefined, projectRoot: string | null = null): ts.CompilerHost {
  const host = ts.createCompilerHost(options, true);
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
    const text = virtual.get(k) ?? shared.get(k);
    const mapped = text === undefined ? toProject(k) : null;
    if (mapped) return readFile(mapped);
    if (text !== undefined || inRoot(k)) return text;
    // package.json files are read again by every program's module resolution
    if (!textCache.has(k)) textCache.set(k, readFile(f));
    return textCache.get(k);
  };
  host.fileExists = (f) => {
    const k = key(f);
    if (virtual.has(k) || shared.has(k)) return true;
    const mapped = toProject(k);
    if (mapped) return fileExists(mapped);
    if (inRoot(k)) return false;
    let hit = existsCache.get(k);
    if (hit === undefined) existsCache.set(k, (hit = fileExists(f)));
    return hit;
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
    let hit = dirCache.get(k);
    if (hit === undefined) dirCache.set(k, (hit = directoryExists ? directoryExists(d) : true));
    return hit;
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
    const version = typeof language === 'object' ? `${language.languageVersion}|${language.impliedNodeFormat ?? ''}` : String(language);
    const cacheKey = `${k}|${version}`;
    let sf = sourceCache.get(cacheKey);
    if (!sf) {
      const sharedText = shared.get(k);
      sf = sharedText !== undefined ? ts.createSourceFile(f, sharedText, language, true) : getSourceFile(f, language, onError, create);
      if (sf) sourceCache.set(cacheKey, sf);
    }
    return sf;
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

const projectOptionsCache = new Map<string, ts.CompilerOptions>();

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
  const hit = projectOptionsCache.get(projectRoot);
  if (hit) return hit;
  let options: ts.CompilerOptions = {};
  const configPath = join(projectRoot, 'tsconfig.json');
  if (existsSync(configPath)) {
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    if (!config.error) options = ts.parseJsonConfigFileContent(config.config, ts.sys, projectRoot).options;
  }
  const resolved: ts.CompilerOptions = { ...options, moduleResolution: options.moduleResolution ?? ts.ModuleResolutionKind.Bundler, module: options.module ?? ts.ModuleKind.ESNext, resolveJsonModule: true, noEmit: true };
  projectOptionsCache.set(projectRoot, resolved);
  return resolved;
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
