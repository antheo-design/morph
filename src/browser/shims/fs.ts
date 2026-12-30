/**
 * node:fs for the browser build: reads come from the in-memory file system (../vfs.ts), and writes go to a temporary
 * folder there or are refused. Only the calls morph's compile path makes are here.
 */
import { isVfsDir, isVfsFile, listVfsDir, normalizeAbsolute, readVfs, writeTemporary, type Contents } from '../vfs.js';

function noEntry(p: string, call: string): Error {
  const error = new Error(`ENOENT: no such file or directory, ${call} '${p}'`) as Error & { code: string };
  error.code = 'ENOENT';
  return error;
}

function readOnly(call: string): never {
  throw new Error(`${call}: the browser build of morph has no writable file system`);
}

export function existsSync(p: string): boolean {
  return isVfsFile(p) || isVfsDir(p);
}

/** Text comes back as text whether an encoding is named or not; bytes only when none is, as in Node. */
export function readFileSync(p: string, encoding?: string): Contents {
  const contents = readVfs(p);
  if (contents === undefined) throw noEntry(p, 'open');
  return encoding && typeof contents !== 'string' ? new TextDecoder().decode(contents) : contents;
}

export interface BrowserStats {
  size: number;
  isFile(): boolean;
  isDirectory(): boolean;
}

export function statSync(p: string): BrowserStats {
  const contents = readVfs(p);
  if (contents !== undefined) return { size: typeof contents === 'string' ? new TextEncoder().encode(contents).length : contents.length, isFile: () => true, isDirectory: () => false };
  if (isVfsDir(p)) return { size: 0, isFile: () => false, isDirectory: () => true };
  throw noEntry(p, 'stat');
}

/** No symlinks in memory: a path is its own real path. */
export function realpathSync(p: string): string {
  if (!existsSync(p)) throw noEntry(p, 'realpath');
  return normalizeAbsolute(p);
}

export interface BrowserEntry {
  name: string;
  isFile(): boolean;
  isDirectory(): boolean;
}

export function readdirSync(p: string): string[];
export function readdirSync(p: string, options: { withFileTypes: true }): BrowserEntry[];
export function readdirSync(p: string, options?: { withFileTypes?: boolean }): string[] | BrowserEntry[] {
  if (!isVfsDir(p)) throw noEntry(p, 'scandir');
  const names = listVfsDir(p);
  return options?.withFileTypes ? names.map((name) => ({ name, isFile: () => isVfsFile(`${p}/${name}`), isDirectory: () => isVfsDir(`${p}/${name}`) })) : names;
}

export const writeFileSync = (p: string, contents: Contents): void => writeTemporary(p, contents);
/** A folder is there once a file is in it. */
export const mkdirSync = (): void => {};
export const appendFileSync = (): never => readOnly('appendFileSync');
export const mkdtempSync = (): never => readOnly('mkdtempSync');
export const rmSync = (): never => readOnly('rmSync');

export default { existsSync, readFileSync, statSync, realpathSync, readdirSync, writeFileSync, appendFileSync, mkdirSync, mkdtempSync, rmSync };
