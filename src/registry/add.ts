import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import type { Diagnostic, EmittedFile, Status, TargetResult, WebTarget } from '../types.js';
import { compileFile, worst } from '../pipeline.js';
import { applyAlias, makeProject, packageName } from '../analyzer/deps.js';
import { makeTempDir } from '../utils/cleanup.js';
import { MorphError } from '../utils/errors.js';
import { bytesOf, isInside, resolveInside, toPosix, writeInside } from '../utils/fs-safe.js';
import { runRepair } from '../ai/repair.js';
import type { ProviderName } from '../ai/provider.js';
import { loadRegistryItems, type LoadOptions, type LoadedItem } from './load.js';
import type { RegistryFile } from './item.js';
import { safeRelativePath } from './paths.js';

/**
 * `antheo-morph add <url-or-file>` (v0.3 Milestone B): a shadcn-format registry item (Aceternity and Magic UI use the
 * same format) converted to the Vue, Svelte or Angular project in the working folder. The item and its dependencies
 * are read through the SSRF guard (load.ts, fetch.ts), laid out in a managed temp folder as a shadcn project
 * (`@/*` for the folder's root), compiled by the full pipeline with validation and the strict type check, and written
 * under the output folder through `writeInside`. Nothing is written when a file would be overwritten without
 * `overwrite`, or when a file stays unsupported. The `npm install` line is printed, never run.
 */

/**
 * The folder of React's types that come with morph. The item is laid out in a temp folder, and a Vue, Svelte or Angular
 * project has no such types: without them a class component has no props to bridge, and an inherited prop has no type.
 */
function reactTypes(): string[] {
  try {
    return [toPosix(dirname(dirname(createRequire(import.meta.url).resolve('@types/react/package.json'))))];
  } catch {
    return [];
  }
}

export interface AddOptions extends LoadOptions {
  /** the target; default: the one framework the project's package.json depends on (vue, svelte, @angular/core) */
  target?: WebTarget;
  /** the project folder (default: the working directory): its package.json picks the target, its tsconfig the layout */
  projectDir?: string;
  /** where the files go; default: the folder the project's `@/*` path alias points to, else the project folder */
  out?: string;
  /** replace files that exist and differ (default: refuse, and write nothing) */
  overwrite?: boolean;
  /** bridge mode for a file the compiler refuses (writes the React original beside the wrapper) */
  bridge?: boolean;
  /** assisted mode for a file the compiler refuses: the provider to ask */
  ai?: { provider: ProviderName; model?: string };
  /** run the strict type check (default true) */
  typecheck?: boolean;
  /** TESTS ONLY: told the managed temp folder's path once it exists (to prove it is removed in every outcome) */
  onTempDir?: (dir: string) => void;
}

export interface AddEntry {
  /** the item's file, as laid out (`components/ui/button.tsx`) */
  file: string;
  status: Status;
  diagnostics: Diagnostic[];
}

export interface AddResult {
  /** the item the user named */
  item: string;
  source: string;
  target: WebTarget;
  /** the output folder, absolute */
  out: string;
  status: Status;
  entries: AddEntry[];
  /** files written (absolute); empty when nothing was written */
  written: string[];
  /** files that already held exactly this content */
  unchanged: string[];
  /** why nothing was written, when nothing was */
  refused: string | null;
  /** the packages the output imports that the project's package.json does not list */
  install: string[];
  /** `npm install ...` for `install`, or null when there is nothing to install; printed, never run */
  installCommand: string | null;
  /** npm packages the items declare that no output file imports (not needed by the converted files) */
  declaredOnly: string[];
  /** the items read, the root first */
  items: { name: string; source: string }[];
  /** registryDependencies not followed, each with its reason */
  skipped: string[];
  /** what was read but not applied (cssVars, css, the deprecated tailwind field, envVars), and other notes */
  notes: string[];
  /** the root item's install message */
  docs: string | null;
}

const CODE = /\.(tsx|ts|jsx|js|mts)$/;
const COMPONENT_FILE = /\.(tsx|jsx)$/;
const PLACEABLE = /\.(tsx|ts|jsx|js|mts|css|json)$/;

/** Where a file goes in the temp project (a shadcn layout, `@/*` = the root): from its target, its registry path, or its type. */
function placeFile(f: RegistryFile): string {
  if (f.target) {
    const t = f.target.replace(/^@components\//, 'components/').replace(/^@ui\//, 'components/ui/').replace(/^@lib\//, 'lib/').replace(/^@hooks\//, 'hooks/');
    return safeRelativePath(t, `target ${f.target}`);
  }
  const m = /^registry\/[^/]+\/([^/]+)\/(.+)$/.exec(f.path);
  if (m) {
    const [, kind = '', rest = ''] = m;
    const head = kind === 'ui' ? 'components/ui' : kind === 'lib' ? 'lib' : kind === 'hooks' ? 'hooks' : 'components';
    return safeRelativePath(`${head}/${rest}`, `path ${f.path}`);
  }
  const name = basename(f.path);
  const head = f.type === 'registry:ui' ? 'components/ui' : f.type === 'registry:lib' ? 'lib' : f.type === 'registry:hook' ? 'hooks' : 'components';
  return safeRelativePath(`${head}/${name}`, `path ${f.path}`);
}

/**
 * Why a laid-out path is not taken, or null when it is: a file at the project root (a tsconfig.json, a package.json, a
 * vite.config.ts that tooling would read or run), under a dot folder or a dot file (.git, .npmrc), or under
 * node_modules (which would change what the compile and the type check resolve). Such a file is never written, to the
 * temp project or to the output.
 */
export function unplaceable(at: string): string | null {
  const segments = at.split('/');
  if (segments.length < 2) return 'the project root, where configuration files live';
  if (segments.some((s) => s.startsWith('.'))) return 'a path with a segment that starts with "."';
  if (segments.some((s) => s.toLowerCase() === 'node_modules')) return 'under node_modules';
  return null;
}

/**
 * The shadcn aliases of an item's code, rewritten for the temp project: `@/registry/<style>/ui/x` to
 * `@/components/ui/x` (lib, hooks likewise; any other folder to `@/components/`). `@/components/...`, `@/lib/...` and
 * `@/hooks/...` stay, and so does every package: the npm `cn` package newer items import (`import { cn } from "cn"`)
 * is framework-neutral and is not the same function as clsx with tailwind-merge (a few class pairs merge differently),
 * so the output imports it as the item does and the install line names it.
 */
export function rewriteImports(code: string): string {
  return code.replace(/(\bfrom\s*|\bimport\s*)(['"])([^'"\r\n]+)\2/g, (all, head: string, q: string, spec: string) => {
    let next = spec;
    const m = /^@\/registry\/[^/]+\/([^/]+)\/(.+)$/.exec(spec);
    if (m) {
      const [, kind = '', rest = ''] = m;
      next = `@/${kind === 'ui' ? 'components/ui' : kind === 'lib' ? 'lib' : kind === 'hooks' ? 'hooks' : 'components'}/${rest}`;
    }
    return next === spec ? all : `${head}${q}${next}${q}`;
  });
}

const UTILS = "import { clsx, type ClassValue } from 'clsx';\nimport { twMerge } from 'tailwind-merge';\n\nexport function cn(...inputs: ClassValue[]) {\n  return twMerge(clsx(inputs));\n}\n";

/** The project's package.json: its dependency names, or null when there is none. */
function projectPackages(projectDir: string): Set<string> | null {
  const file = join(projectDir, 'package.json');
  if (!existsSync(file)) return null;
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new MorphError('add-target', `${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const names = new Set<string>();
  if (typeof pkg === 'object' && pkg !== null) {
    for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const deps: unknown = Reflect.get(pkg, key);
      if (typeof deps === 'object' && deps !== null) for (const name of Object.keys(deps)) names.add(name);
    }
  }
  return names;
}

/** The target from the project's package.json, or a MorphError when it has none or several. */
export function detectTarget(projectDir: string): WebTarget {
  const names = projectPackages(projectDir);
  if (!names) throw new MorphError('add-target', `No package.json in ${projectDir}: pass --target vue, svelte or angular.`);
  const found: WebTarget[] = [];
  if (names.has('vue')) found.push('vue');
  if (names.has('svelte')) found.push('svelte');
  if (names.has('@angular/core')) found.push('angular');
  if (found.length === 1 && found[0]) return found[0];
  if (!found.length) throw new MorphError('add-target', `${join(projectDir, 'package.json')} depends on none of vue, svelte and @angular/core: pass --target vue, svelte or angular.`);
  throw new MorphError('add-target', `${join(projectDir, 'package.json')} depends on ${found.join(' and ')}: pass --target to choose one.`);
}

/** The default output folder: where the project's `@/*` alias points (`src/` in most templates), else the project folder. */
function defaultOut(projectDir: string): string {
  const project = makeProject(join(projectDir, 'index.ts'), { root: projectDir });
  const probe = applyAlias('@/__morph__', project);
  if (!probe) return projectDir;
  const dir = dirname(resolve(probe));
  return isInside(projectDir, dir) ? dir : projectDir;
}

export const FRAMEWORK: Record<WebTarget, (pkg: string) => boolean> = {
  vue: (p) => p === 'vue',
  svelte: (p) => p === 'svelte',
  angular: (p) => p.startsWith('@angular/'),
};

/** The bare packages an emitted file imports. */
export function importedPackages(files: EmittedFile[]): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    if (!CODE.test(f.path) && !/\.(vue|svelte)$/.test(f.path)) continue;
    for (const m of f.contents.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\r\n]+)\1/g)) {
      const spec = m[2] ?? '';
      if (!spec || spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('@/') || spec.startsWith('node:') || spec.startsWith('virtual:')) continue;
      out.add(packageName(spec));
    }
  }
  return out;
}

/** Converts a registry item into the project. See the module comment. */
export async function addFromRegistry(input: string, options: AddOptions = {}): Promise<AddResult> {
  const projectDir = resolve(options.projectDir ?? process.cwd());
  const target = options.target ?? detectTarget(projectDir);
  if (target !== 'vue' && target !== 'svelte' && target !== 'angular') throw new MorphError('add-target', `add writes vue, svelte or angular, not "${String(target)}".`);
  const out = resolve(options.out ?? defaultOut(projectDir));
  const { items, skipped } = await loadRegistryItems(input, options);
  const root = items[0];
  if (!root) throw new MorphError('registry-item', 'No item was read.');
  const notes = items.flatMap((i) => i.item.notes);

  // the shadcn project in a managed temp folder, removed in every outcome (finally)
  const work = makeTempDir();
  try {
    options.onTempDir?.(work.dir);
    const placed = new Map<string, { from: LoadedItem; file: RegistryFile }>();
    for (const loaded of items) {
      for (const f of loaded.item.files) {
        if (!PLACEABLE.test(f.path)) {
          notes.push(`${loaded.item.name}: ${f.path} was not used (only code, CSS and JSON files are converted).`);
          continue;
        }
        const at = placeFile(f);
        const refused = unplaceable(at);
        if (refused) {
          notes.push(`${loaded.item.name}: ${f.path} was left out: it would land at ${at}, ${refused}; it is not written anywhere.`);
          continue;
        }
        const before = placed.get(at);
        if (before) {
          // the same file named by two items (a shared helper): the first one read is kept
          if (before.file.content !== f.content) notes.push(`${at} is given by ${before.from.item.name} and by ${loaded.item.name} with different contents; ${before.from.item.name}'s is used.`);
          continue;
        }
        placed.set(at, { from: loaded, file: f });
      }
    }
    writeInside(work.dir, 'tsconfig.json', `${JSON.stringify({ compilerOptions: { jsx: 'react-jsx', strict: true, target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', baseUrl: '.', paths: { '@/*': ['./*'] }, typeRoots: reactTypes(), types: [] } }, null, 2)}\n`);
    let wantsUtils = false;
    for (const [at, { file }] of placed) {
      const contents = CODE.test(at) ? rewriteImports(file.content) : file.content;
      if (CODE.test(at) && /(['"])@\/lib\/utils\1/.test(contents)) wantsUtils = true;
      writeInside(work.dir, at, contents);
    }
    if (wantsUtils && !['lib/utils.ts', 'lib/utils.tsx', 'lib/utils.js'].some((p) => placed.has(p))) {
      writeInside(work.dir, 'lib/utils.ts', UTILS);
      notes.push('lib/utils.ts (cn as clsx with tailwind-merge, the helper shadcn projects have at that path) was added, because the item imports it and no item read provides it.');
    }

    // compile every component file of the item the user named
    const entries: AddEntry[] = [];
    const results: TargetResult[] = [];
    const reactSources: string[] = [];
    for (const [at, { from }] of placed) {
      if (!from.root || !COMPONENT_FILE.test(at)) continue;
      const file = join(work.dir, at);
      const compiled = await compileFile(file, { root: work.dir, targets: [target], ...(options.typecheck === false ? { typecheck: false } : {}), ...(options.bridge ? { bridge: true } : {}), ...(options.signal ? { signal: options.signal } : {}) });
      let result = compiled.targets[0];
      if (!result) continue;
      // a file with no component (a helper the components import) is converted where it is imported; one the compiler
      // refuses (a class component, which the analysis does not count as a component) is reported
      if (!compiled.analysis.components.some((c) => c.exported) && !result.diagnostics.some((d) => d.severity === 'error')) {
        notes.push(`${at} exports no component; it is used only where the item's components import it.`);
        continue;
      }
      if (options.ai && result.status === 'unsupported') {
        const r = await runRepair(file, { target, provider: options.ai.provider, ...(options.ai.model ? { model: options.ai.model } : {}), root: work.dir, ...(options.signal ? { signal: options.signal } : {}) });
        if (r.accepted) result = r.result;
      }
      if (result.status === 'bridged') reactSources.push(at);
      entries.push({ file: at, status: result.status, diagnostics: result.diagnostics });
      results.push(result);
    }
    if (!entries.length) throw new MorphError('registry-item', `${root.item.name} has no component file to convert (.tsx or .jsx exporting a component).`);
    const status = worst(entries.map((e) => e.status));

    // every emitted file once (two entries share their imports)
    const files = new Map<string, EmittedFile>();
    for (const r of results) for (const f of r.files) if (!files.has(f.path)) files.set(f.path, f);
    // bridge mode: the wrapper imports the React original, which goes beside it with the files it imports
    if (reactSources.length) {
      for (const [at] of placed) if (!files.has(at)) files.set(at, { path: at, contents: readFileSync(join(work.dir, at), 'utf8'), kind: 'module' });
      notes.push('Bridged files import the React original, written beside them with the files it imports; the project needs react and react-dom, and must build those files with React\'s JSX (README, Bridge mode).');
    }

    // packages: what the output imports, minus the framework and what package.json already lists
    const have = projectPackages(projectDir) ?? new Set<string>();
    const imported = importedPackages([...files.values()]);
    const declared = new Map<string, string>();
    for (const i of items) for (const d of [...i.item.dependencies, ...i.item.devDependencies]) {
      const at = d.indexOf('@', 1);
      declared.set(at > 0 ? d.slice(0, at) : d, d);
    }
    if (reactSources.length) for (const [name] of declared) imported.add(name);
    const install = [...imported].filter((p) => !FRAMEWORK[target](p) && !have.has(p)).sort().map((p) => declared.get(p) ?? p);
    const declaredOnly = [...declared.keys()].filter((p) => !imported.has(p)).sort();

    const base = { item: root.item.name, source: root.source, target, out, status, entries, install, installCommand: install.length ? `npm install ${install.join(' ')}` : null, declaredOnly, items: items.map((i) => ({ name: i.item.name, source: i.source })), skipped, notes, docs: root.item.docs ?? null };
    if (status === 'unsupported') return { ...base, written: [], unchanged: [], refused: 'a file stays unsupported, so nothing was written; retry with --bridge, with --ai, or write the file yourself and prove it with antheo-morph gate in your AI editor' };

    // nothing is written when any file would be overwritten without --overwrite
    const plan = [...files.values()].map((f) => ({ f, dest: resolveInside(out, f.path) }));
    const unchanged: string[] = [];
    const conflicts: string[] = [];
    for (const { f, dest } of plan) {
      if (!existsSync(dest)) continue;
      if (readFileSync(dest, 'utf8') === f.contents) unchanged.push(dest);
      else conflicts.push(dest);
    }
    if (conflicts.length && !options.overwrite) return { ...base, written: [], unchanged, refused: `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} already exist with other contents (${conflicts.map((c) => toPosix(c)).join(', ')}); nothing was written. Pass --overwrite to replace them.` };
    mkdirSync(out, { recursive: true });
    const written: string[] = [];
    for (const { f, dest } of plan) {
      if (unchanged.includes(dest)) continue;
      written.push(writeInside(out, f.path, bytesOf(f)));
    }
    return { ...base, written, unchanged, refused: null };
  } finally {
    await work.dispose();
  }
}
