/**
 * node:fs for the browser build: reads come from the in-memory file system (../vfs.ts), writes are refused. Only the
 * calls morph's compile path makes are here.
 */
import { isVfsDir, isVfsFile, listVfsDir, normalizeAbsolute, readVfs } from '../vfs.js';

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

export function readFileSync(p: string): string {
  const contents = readVfs(p);
  if (contents === undefined) throw noEntry(p, 'open');
  return contents;
}

export interface BrowserStats {
  size: number;
  isFile(): boolean;
  isDirectory(): boolean;
}

export function statSync(p: string): BrowserStats {
  const contents = readVfs(p);
  if (contents !== undefined) return { size: new TextEncoder().encode(contents).length, isFile: () => true, isDirectory: () => false };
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

export const writeFileSync = (): never => readOnly('writeFileSync');
export const appendFileSync = (): never => readOnly('appendFileSync');
export const mkdirSync = (): never => readOnly('mkdirSync');
export const mkdtempSync = (): never => readOnly('mkdtempSync');
export const rmSync = (): never => readOnly('rmSync');

export default { existsSync, readFileSync, statSync, realpathSync, readdirSync, writeFileSync, appendFileSync, mkdirSync, mkdtempSync, rmSync };
