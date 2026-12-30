/**
 * The browser build's file system: the sources handed to one conversion, held in memory under one virtual root.
 * The node:fs and node:path shims read from here. Only a temporary folder is ever written to, and it is memory too.
 */

/** Where the virtual project sits. Paths are POSIX, absolute, with no trailing slash. */
export const VFS_ROOT = '/project';

/** Text, or the bytes of a picture that a .morph file carries. */
export type Contents = string | Uint8Array;

const files = new Map<string, string>();
/** Files of Morph's own, outside the project: they stay from one conversion to the next. */
const carried = new Map<string, string>();

/** Where a step that needs a folder of its own gets one (shims/cleanup.ts); what is written there goes with the folder. */
export const TEMP_ROOT = '/tmp';
const temporary = new Map<string, Contents>();

/** Writes a file into a temporary folder; anywhere else there is nothing to write to. */
export function writeTemporary(p: string, contents: Contents): void {
  const file = normalizeAbsolute(p);
  if (!file.startsWith(`${TEMP_ROOT}/`)) throw new Error(`${file}: the browser build of morph writes to its temporary folder only`);
  temporary.set(file, contents);
}

export function dropTemporary(dir: string): void {
  const prefix = `${normalizeAbsolute(dir)}/`;
  for (const key of temporary.keys()) if (key.startsWith(prefix)) temporary.delete(key);
}

export function carry(p: string, contents: string): void {
  carried.set(normalizeAbsolute(p), contents);
}

/** POSIX-normalises an absolute path: collapses `//`, `.` and `..`, drops a trailing slash, and turns `\` into `/`. */
export function normalizeAbsolute(p: string): string {
  const parts: string[] = [];
  for (const part of p.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return '/' + parts.join('/');
}

/** Replaces the whole file system with `sources` (paths relative to the root, as `src/button.tsx`). */
export function setFiles(sources: Record<string, string>): void {
  files.clear();
  for (const [rel, contents] of Object.entries(sources)) files.set(normalizeAbsolute(`${VFS_ROOT}/${rel}`), contents);
}

export function readVfs(p: string): Contents | undefined {
  const file = normalizeAbsolute(p);
  return files.get(file) ?? carried.get(file) ?? temporary.get(file);
}

export function isVfsFile(p: string): boolean {
  const file = normalizeAbsolute(p);
  return files.has(file) || carried.has(file) || temporary.has(file);
}

export function isVfsDir(p: string): boolean {
  const dir = normalizeAbsolute(p);
  if (dir === '/') return true;
  const prefix = dir + '/';
  for (const all of [files, temporary]) for (const key of all.keys()) if (key.startsWith(prefix)) return true;
  return false;
}

/** The names directly inside a folder (files and folders), like readdirSync. */
export function listVfsDir(p: string): string[] {
  const dir = normalizeAbsolute(p);
  const prefix = dir === '/' ? '/' : dir + '/';
  const names = new Set<string>();
  for (const key of [...files.keys(), ...temporary.keys()]) {
    if (!key.startsWith(prefix)) continue;
    const name = key.slice(prefix.length).split('/')[0];
    if (name) names.add(name);
  }
  return [...names];
}
