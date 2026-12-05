import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { MorphError } from '../utils/errors.js';
import { resolveInside } from '../utils/fs-safe.js';
import { MAX_REGISTRY_BYTES, fetchRegistryText, type RegistryFetchOptions } from './fetch.js';
import { MAX_FILES, parseRegistryItem, type RegistryItem } from './item.js';

/** At most this many `registryDependencies` are followed (fetched or read) for one `add`. */
export const MAX_DEPENDENCIES = 10;
/**
 * The shadcn registry's built-in items. Facts (notes v03/web-facts.md, 4 Dec 2026): the docs' `/r/{name}.json` gave 404
 * for a plain component; the CLI's own source uses `https://ui.shadcn.com/r/styles/{style}/{name}.json` with the
 * fallback style `new-york-v4`, and both were verified live there.
 */
export const BUILTIN_REGISTRY = 'https://ui.shadcn.com/r/styles/{style}/{name}.json';
export const DEFAULT_STYLE = 'new-york-v4';

export interface LoadOptions extends RegistryFetchOptions {
  /** the `{style}` of built-in item URLs (default new-york-v4) */
  style?: string;
  /** TESTS ONLY, programmatic: the URL template for plain names and `@shadcn/<name>` (default BUILTIN_REGISTRY) */
  builtinUrl?: string;
}

export interface LoadedItem {
  item: RegistryItem;
  /** the URL or absolute file path it came from */
  source: string;
  /** the item the user named (false for a dependency) */
  root: boolean;
}

export interface LoadResult {
  items: LoadedItem[];
  /** dependencies not followed, each with the reason */
  skipped: string[];
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const NAMESPACED = /^(@[a-zA-Z0-9](?:[a-zA-Z0-9-_]*[a-zA-Z0-9])?)\/(.+)$/;
const GITHUB = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(#[A-Za-z0-9_.-]+)?$/;
const STYLE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const isUrl = (s: string): boolean => /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s);

function readLocal(path: string): { source: string; text: string } {
  const full = resolve(path);
  if (!existsSync(full) || !statSync(full).isFile()) throw new MorphError('not-found', `Registry item not found: ${path}`);
  const size = statSync(full).size;
  if (size > MAX_REGISTRY_BYTES) throw new MorphError('registry-too-large', `${path} is ${size} bytes; the limit is ${MAX_REGISTRY_BYTES}.`);
  return { source: full, text: readFileSync(full, 'utf8') };
}

type Ref = { kind: 'url'; url: string } | { kind: 'file'; path: string } | { kind: 'skip'; reason: string };

/** Where a `registryDependencies` entry points, judged against the item that names it. */
function refFor(dep: string, from: LoadedItem, options: LoadOptions): Ref {
  const builtin = (name: string): Ref => {
    if (!NAME.test(name) || name.length > 128) return { kind: 'skip', reason: `"${dep.slice(0, 80)}" is not an item name` };
    const style = options.style ?? DEFAULT_STYLE;
    if (!STYLE.test(style)) throw new MorphError('registry-url', `"${style}" is not a registry style name.`);
    return { kind: 'url', url: (options.builtinUrl ?? BUILTIN_REGISTRY).replace('{style}', encodeURIComponent(style)).replace('{name}', encodeURIComponent(name)) };
  };
  if (isUrl(dep)) return { kind: 'url', url: dep };
  const ns = NAMESPACED.exec(dep);
  if (ns) {
    if (ns[1] === '@shadcn') return builtin(ns[2] ?? '');
    return { kind: 'skip', reason: `"${dep.slice(0, 80)}": the ${ns[1]} namespace is configured in a project's components.json, which morph does not read; add that item by its URL` };
  }
  if (dep.startsWith('./') || dep.startsWith('../') || dep.endsWith('.json')) {
    // registry content from the network never makes morph read a local file
    if (isUrl(from.source)) return { kind: 'skip', reason: `"${dep.slice(0, 80)}": a local path named by an item fetched from a URL is not read` };
    return { kind: 'file', path: resolveInside(dirname(from.source), dep) };
  }
  if (GITHUB.test(dep)) return { kind: 'skip', reason: `"${dep.slice(0, 80)}": GitHub registry references are not followed; add that item by its URL` };
  if (NAME.test(dep)) return builtin(dep);
  return { kind: 'skip', reason: `"${dep.slice(0, 80)}" is not a reference morph follows` };
}

/**
 * Reads the item the user named (an https URL or a local .json file) and the items it depends on, breadth first:
 * at most 10 dependencies followed, each URL or file once (so a cycle ends), at most 30 files in all. Every URL goes
 * through the SSRF guard (fetch.ts).
 */
export async function loadRegistryItems(input: string, options: LoadOptions = {}): Promise<LoadResult> {
  const first = isUrl(input) ? await fetchRegistryText(input, options).then((r) => ({ source: r.url, text: r.text })) : readLocal(input);
  const root: LoadedItem = { item: parseRegistryItem(first.text, first.source), source: first.source, root: true };
  const items: LoadedItem[] = [root];
  const skipped: string[] = [];
  const visited = new Set<string>([first.source, isUrl(input) ? input : resolve(input)]);
  let followed = 0;
  let files = root.item.files.length;
  const queue: LoadedItem[] = [root];
  while (queue.length) {
    const from = queue.shift();
    if (!from) break;
    for (const dep of from.item.registryDependencies) {
      const ref = refFor(dep, from, options);
      if (ref.kind === 'skip') {
        skipped.push(`${from.item.name} -> ${ref.reason}`);
        continue;
      }
      const key = ref.kind === 'url' ? ref.url : ref.path;
      if (visited.has(key)) continue;
      visited.add(key);
      if (followed >= MAX_DEPENDENCIES) {
        skipped.push(`${from.item.name} -> "${dep.slice(0, 80)}": not followed, at most ${MAX_DEPENDENCIES} dependencies are followed`);
        continue;
      }
      followed++;
      const got = ref.kind === 'url' ? await fetchRegistryText(ref.url, options).then((r) => ({ source: r.url, text: r.text })) : readLocal(ref.path);
      if (visited.has(got.source) && got.source !== key) continue;
      visited.add(got.source);
      const loaded: LoadedItem = { item: parseRegistryItem(got.text, got.source), source: got.source, root: false };
      files += loaded.item.files.length;
      if (files > MAX_FILES) throw new MorphError('registry-too-many-files', `The item and its dependencies have more than ${MAX_FILES} files; at most ${MAX_FILES} are taken.`);
      items.push(loaded);
      queue.push(loaded);
    }
  }
  return { items, skipped };
}
