import { existsSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { localCandidates, makeProject, resolveLocal, type Project } from '../analyzer/deps.js';
import type { FormSource, FormUnit } from '../form/types.js';
import { readerOf } from '../readers/index.js';
import type { Diagnostic, ProjectOptions } from '../types.js';
import { fileProblem, MorphError } from '../utils/errors.js';
import { isInside, readSourceFile, toPosix } from '../utils/fs-safe.js';

/** A component's file with every file of the project it needs, as text. Paths start at the project's root, with `/`. */
export interface Source {
  framework: FormSource;
  entry: string;
  /** what the framework's reader reads: components, composables, helpers, types */
  code: Map<string, string>;
  /** what goes along as it is: style sheets and JSON */
  beside: Map<string, string>;
  project: Project;
  diagnostics: Diagnostic[];
}

/** The most files one component may pull in, as for a React one. */
const MAX_FILES = 400;
const AS_IT_IS = new Set(['.css', '.json']);
const SCRIPT = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
/** the files an Angular component names in its decorator */
const COMPANIONS = /\b(?:templateUrl|styleUrls?)\s*:\s*(\[[^\]]*\]|'[^'\n]*'|"[^"\n]*"|`[^`]*`)/g;
/** what a `.ts` file is, by the package only that framework's code imports */
const PACKAGES: readonly [FormSource, RegExp][] = [
  ['angular', /^@angular\/core$/],
  ['vue', /^vue$/],
  ['svelte', /^svelte(?:\/|$)/],
  ['react', /^react$/],
];

/** The framework a file is written in; null when its name and its imports do not tell. */
export function frameworkOf(file: string, code: string): FormSource | null {
  if (/\.vue$/.test(file)) return 'vue';
  if (/\.svelte(?:\.[jt]s)?$/.test(file)) return 'svelte';
  if (/\.[jt]sx$/.test(file)) return 'react';
  const sources = importsOf(file, code);
  return PACKAGES.find(([, name]) => sources.some((s) => name.test(s)))?.[0] ?? null;
}

/** Reads a component's file and everything it imports from its project. `as`: its framework, when that is known. */
export function sourceOf(file: string, options: ProjectOptions = {}, as?: FormSource): Source {
  const entry = resolve(file);
  const project = withUsualAliases(makeProject(entry, options), options);
  const name = (path: string): string => toPosix(relative(project.root, path));
  const first = readSourceFile(project.root, entry);
  const framework = as ?? frameworkOf(entry, first);
  if (!framework) throw new MorphError('unknown-framework', `${name(entry)} does not import React, Vue, Svelte or Angular, so there is no telling which one it is written for. Name the file of the component itself.`);

  const source: Source = { framework, entry: name(entry), code: new Map(), beside: new Map(), project, diagnostics: [] };
  const seen = new Set([entry]);
  const queue = [entry];
  for (let path = queue.shift(); path; path = queue.shift()) {
    const rel = name(path);
    let text: string;
    let imports: string[] = [];
    try {
      text = path === entry ? first : readSourceFile(project.root, path);
      if (!AS_IT_IS.has(extname(path))) imports = importsOf(path, text);
    } catch (error) {
      if (!(error instanceof MorphError)) throw error;
      source.diagnostics.push(fileProblem(error, rel));
      continue;
    }
    (AS_IT_IS.has(extname(path)) ? source.beside : source.code).set(rel, text);
    for (const from of imports) {
      const found = resolveImport(path, from, project);
      if (!found && isMissing(path, from, project)) source.diagnostics.push({ code: 'unresolved-import', severity: 'error', message: outside(path, from, project) ? `${from} is outside the project, which is ${toPosix(project.root)}: the nearest folder with a tsconfig.json or package.json. Morph reads no files beyond it.` : `Could not find ${from}.`, file: rel });
      if (!found || seen.has(found)) continue;
      if (seen.size === MAX_FILES) {
        source.diagnostics.push({ code: 'graph-too-large', severity: 'error', message: `${source.entry} pulls in more than ${MAX_FILES} local files; the rest are not converted.`, file: source.entry });
        return source;
      }
      seen.add(found);
      queue.push(found);
    }
  }
  return source;
}

const CODE = /\.(?:vue|svelte|[cm]?[jt]sx?)$/;

/** The code of a component in the neutral form, a file each. */
export async function formsOf({ framework, code }: Source): Promise<FormUnit[]> {
  const read = await readerOf(framework);
  if (!read) throw new MorphError('no-reader', `Morph cannot read ${framework} files yet.`);
  return [...code].filter(([file]) => CODE.test(file)).map(([file, text]) => read({ file, code: text, files: code }));
}

/** Everything a file imports, by the text of the import. An Angular component's own template and styles count too. */
function importsOf(file: string, code: string): string[] {
  const scripts = /\.(?:vue|svelte)$/.test(file) ? [...code.matchAll(SCRIPT)].map((m) => m[1] ?? '') : [code];
  const named = /\.[cm]?[jt]s$/.test(file) ? [...code.matchAll(COMPANIONS)].flatMap((m) => [...(m[1] ?? '').matchAll(/(['"`])(.*?)\1/g)].map((q) => (/^\.{0,2}\//.test(q[2] ?? '') ? q[2]! : `./${q[2]}`))) : [];
  return [...scripts.flatMap((script) => ts.preProcessFile(script, true, true).importedFiles.map((f) => f.fileName)), ...named];
}

/** `./state.js` is what TypeScript calls `./state.ts`. */
function resolveImport(from: string, source: string, project: Project): string | null {
  return resolveLocal(from, source, project) ?? (/\.[cm]?js$/.test(source) ? resolveLocal(from, source.replace(/js$/, 'ts'), project) : null);
}

/**
 * Whether an import names a file of the project that is not there. A picture or a sheet Morph does not read is there; what
 * SvelteKit calls `./$types` is made by a build and holds types alone.
 */
function isMissing(from: string, source: string, project: Project): boolean {
  if (/(?:^|\/)\$types(?:\.[jt]s)?$/.test(source)) return false;
  const name = source.replace(/\?.*$/, '');
  if (name.startsWith('.')) return !existsSync(resolve(dirname(from), name));
  // a package may begin like an alias that does not end at a folder: `@*` and `@scope/name`
  const alias = Object.keys(project.aliases).find((a) => a.length > 1 && a.endsWith('/') && name.startsWith(a));
  return alias !== undefined && !existsSync(join(project.aliases[alias]!, name.slice(alias.length)));
}

/** Whether an import that was not found is there after all, above the folder of the project. */
const outside = (from: string, source: string, project: Project): boolean => localCandidates(from, source, project).some((c) => existsSync(c) && !isInside(project.root, c));

/**
 * Nuxt and SvelteKit write their aliases into a folder that is made by the first build, and a Vite project may set them in
 * its own config alone. Where the project says nothing of one, it means what it means in a new project.
 */
function withUsualAliases(project: Project, options: ProjectOptions): Project {
  if (options.aliases) return project;
  const { root } = project;
  const app = ['src', 'app'].map((dir) => join(root, dir)).find((dir) => existsSync(dir)) ?? root;
  const usual: Record<string, string> = { '@/': app, '~/': app, '$lib/': join(root, 'src', 'lib') };
  const aliases = { ...project.aliases };
  for (const [alias, dir] of Object.entries(usual)) if (!(alias in aliases) && existsSync(dir)) aliases[alias] = `${dir}/`;
  return { ...project, aliases };
}
