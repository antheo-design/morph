import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, posix, relative, resolve } from 'node:path';
import type { FormReader, FormUnit } from '../form/types.js';
import { isAliased, makeProject, resolveLocal } from '../analyzer/deps.js';
import { buildGraph } from '../pipeline.js';
import type { ProjectOptions, Target } from '../types.js';
import { picturesOut } from '../analyzer/pictures.js';
import { MorphError } from '../utils/errors.js';
import { MAX_INPUT_BYTES, toPosix } from '../utils/fs-safe.js';

/**
 * The files the two sides of a proof are read from: the React file with everything it imports from its project, and the
 * converted files, from a conversion or from a folder.
 */

/** Paths with forward slashes, relative to where the side has its root, and what stands in the files. */
export type Files = Map<string, string>;

const CODE = /\.(tsx?|jsx?|mts|mjs)$/;
const TEXT = /\.(tsx?|jsx?|mts|mjs|vue|svelte|css|json)$/;
/** More than any conversion writes; somebody gave the folder of a whole app then. */
const MOST = 2000;

/**
 * The React file and what it imports from its project, by their paths there. `resolveAliases` puts the file an alias of the
 * project leads to in the place of the alias, because only the project knows that `@app/lib/near` is no package.
 */
export function reactFiles(file: string, options: ProjectOptions = {}, target: Target | null = null): { entry: string; files: Files; resolveAliases: (unit: FormUnit) => FormUnit } {
  const at = resolve(file);
  if (!existsSync(at) || !statSync(at).isFile()) throw new MorphError('proof-no-file', `There is no file ${at}.`);
  const project = makeProject(at, options);
  const graph = buildGraph(at, project);
  const { diagnostics } = graph;
  // the address of a picture is read the way the conversion reads it
  const nodes = (target && picturesOut(graph.nodes, project, target, [])?.nodes) ?? graph.nodes;
  const entry = nodes.find((n) => n.file === at);
  if (!entry) throw new MorphError('proof-unreadable', diagnostics[0]?.message ?? `${at} cannot be read.`);
  const resolveAliases = (unit: FormUnit): FormUnit => {
    const here = resolve(project.root, unit.file);
    const imports = unit.imports.map((i) => {
      const found = isAliased(i.from, project) ? resolveLocal(here, i.from, project) : null;
      return found ? { ...i, from: posix.relative(posix.dirname(unit.file), toPosix(relative(project.root, found))).replace(/^(?!\.)/, './') } : i;
    });
    return { ...unit, imports };
  };
  return { entry: entry.rel, files: new Map(nodes.map((n) => [n.rel, n.code])), resolveAliases };
}

/** Every file of a folder that can be part of converted code. */
export function filesIn(folder: string): Files {
  const root = resolve(folder);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new MorphError('proof-no-folder', `There is no folder ${root}.`);
  const out: Files = new Map();
  const visit = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, e.name);
      if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) visit(at);
      if (!e.isFile() || !TEXT.test(e.name) || e.name.endsWith('.d.ts') || statSync(at).size > MAX_INPUT_BYTES) continue;
      if (out.size >= MOST) throw new MorphError('proof-large-folder', `${root} holds more than ${MOST} files. Give the folder that one conversion wrote.`);
      out.set(toPosix(relative(root, at)), readFileSync(at, 'utf8'));
    }
  };
  visit(root);
  return out;
}

/** `menuitem` for `ui/MenuItem.vue`, `menu-item.component.ts` and the component `MenuItem`. */
const bareName = (path: string): string => basename(path).replace(/\.component(?=\.\w+$)/, '').replace(/(\.svelte)?\.\w+$/, '').replace(/[-_.]/g, '').toLowerCase();

/**
 * The converted files of these components and hooks, and what those import, out of all files of a folder: a folder may
 * hold more than one conversion. Files are known by their names, as `MenuItem.vue`, `menu-item.vue` or `useMenu.ts`.
 */
export function filesOf(names: readonly string[], all: Files, ending: string): Files {
  const wanted = new Set(names.map(bareName));
  const queue = [...all.keys()].filter((f) => (f.endsWith(ending) || CODE.test(f)) && wanted.has(bareName(f)));
  const out: Files = new Map();
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (out.has(file)) continue;
    const code = all.get(file)!;
    out.set(file, code);
    for (const [, path] of code.matchAll(/(?:\bfrom|\bimport|\bimport\()\s*['"]([^'"\n]+)['"]/g)) {
      const found = resolved(path!, file, all, ending);
      if (found) queue.push(found);
    }
  }
  return out;
}

/** The file an import leads to. An alias (`@/`, `~/`, `$lib/`) leads to the one file whose path ends like it. */
function resolved(path: string, from: string, all: Files, ending: string): string | null {
  const alias = /^(?:@|~|\$\w+)\/(.+)$/.exec(path)?.[1];
  if (!alias && !path.startsWith('.')) return null;
  const base = alias ?? posix.join(posix.dirname(from), path);
  const ways = ['', '.ts', ending, '.js', '.tsx', '.svelte.ts', '/index.ts', '/index.js'].map((w) => base + w).concat(base.replace(/\.js$/, '.ts'));
  if (!alias) return ways.find((w) => all.has(w)) ?? null;
  const ends = [...all.keys()].filter((f) => ways.some((w) => f === w || f.endsWith(`/${w}`)));
  return ends.length === 1 ? ends[0]! : null;
}

/** The helper files Morph writes beside a component for a phone are not the component's code. */
const isHelper = (file: string): boolean => /(?:^|\/)morph-native\//.test(file);

/** Reads every file that holds code of the component. */
export function readAll(read: FormReader, files: Files, ending = ''): FormUnit[] {
  return [...files].filter(([f]) => (CODE.test(f) || (ending && f.endsWith(ending))) && !isHelper(f)).map(([file, code]) => read({ file, code, files }));
}
