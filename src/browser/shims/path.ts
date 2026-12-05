/**
 * node:path for the browser build: POSIX only, with `/` as the working directory. Backslashes are read as `/`, so a
 * Windows-looking path from a caller still resolves inside the virtual root.
 */
import { normalizeAbsolute } from '../vfs.js';

export const sep = '/';
export const delimiter = ':';

const slashes = (p: string): string => p.replace(/\\/g, '/');

export function isAbsolute(p: string): boolean {
  return slashes(p).startsWith('/');
}

export function resolve(...paths: string[]): string {
  let out = '';
  for (let i = paths.length - 1; i >= 0; i--) {
    const p = slashes(paths[i] ?? '');
    if (!p) continue;
    out = out ? `${p}/${out}` : p;
    if (p.startsWith('/')) break;
  }
  return normalizeAbsolute(out.startsWith('/') ? out : `/${out}`);
}

export function normalize(p: string): string {
  const s = slashes(p);
  if (s.startsWith('/')) return normalizeAbsolute(s) + (s.length > 1 && s.endsWith('/') ? '/' : '');
  const parts: string[] = [];
  for (const part of s.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(part);
  }
  return (parts.join('/') || '.') + (s.endsWith('/') && parts.length ? '/' : '');
}

export function join(...paths: string[]): string {
  const joined = paths.filter(Boolean).join('/');
  return joined ? normalize(joined) : '.';
}

export function dirname(p: string): string {
  const s = slashes(p).replace(/\/+$/, '');
  if (!s) return slashes(p).startsWith('/') ? '/' : '.';
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  return i === 0 ? '/' : s.slice(0, i);
}

export function basename(p: string, ext?: string): string {
  const s = slashes(p).replace(/\/+$/, '');
  const base = s.slice(s.lastIndexOf('/') + 1);
  return ext && base.endsWith(ext) && base !== ext ? base.slice(0, -ext.length) : base;
}

export function extname(p: string): string {
  const base = basename(p);
  const i = base.lastIndexOf('.');
  return i <= 0 ? '' : base.slice(i);
}

export function relative(from: string, to: string): string {
  const a = resolve(from).split('/').filter(Boolean);
  const b = resolve(to).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

export function parse(p: string): { root: string; dir: string; base: string; ext: string; name: string } {
  const base = basename(p);
  const ext = extname(p);
  return { root: isAbsolute(p) ? '/' : '', dir: dirname(p), base, ext, name: ext ? base.slice(0, -ext.length) : base };
}

const path = { sep, delimiter, isAbsolute, resolve, normalize, join, dirname, basename, extname, relative, parse };
export const posix = path;
export const win32 = path;
export default { ...path, posix: path, win32: path };
