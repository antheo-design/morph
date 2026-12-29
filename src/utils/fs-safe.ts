import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { MorphError } from './errors.js';

/** The largest source file morph reads. */
export const MAX_INPUT_BYTES = 512 * 1024;

/** The real path of `p`, or of its nearest existing parent with the missing tail appended. */
function realish(p: string): string {
  const missing: string[] = [];
  let current = p;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    missing.unshift(current.slice(parent.length).replace(/^[\\/]+/, ''));
    current = parent;
  }
  const base = existsSync(current) ? realpathSync(current) : current;
  return missing.length ? resolve(base, ...missing) : base;
}

/** True when `child` is `root` itself or inside it, after both are resolved through symlinks. */
export function isInside(root: string, child: string): boolean {
  const realRoot = realish(resolve(root));
  const realChild = realish(resolve(root, child));
  const rel = relative(realRoot, realChild);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..'));
}

/** Resolves `p` against `root` and refuses anything that lands outside it (`..`, absolute paths, symlinks out). */
export function resolveInside(root: string, p: string): string {
  const full = resolve(root, p);
  if (!isInside(root, full)) {
    throw new MorphError('path-traversal', `Refused a path outside the project root: ${p}`);
  }
  return full;
}

/** Reads a UTF-8 source file inside `root`, refusing paths outside it and files over 512 KB. */
export function readSourceFile(root: string, p: string): string {
  const full = resolveInside(root, p);
  if (!existsSync(full)) throw new MorphError('not-found', `File not found: ${p}`);
  const size = statSync(full).size;
  if (size > MAX_INPUT_BYTES) {
    throw new MorphError('input-too-large', `${p} is ${Math.round(size / 1024)} KB; the limit is ${MAX_INPUT_BYTES / 1024} KB`);
  }
  return readFileSync(full, 'utf8');
}

/** Checks an in-memory source against the size limit. */
export function assertSourceSize(code: string, label: string): void {
  const bytes = Buffer.byteLength(code, 'utf8');
  if (bytes > MAX_INPUT_BYTES) {
    throw new MorphError('input-too-large', `${label} is ${Math.round(bytes / 1024)} KB; the limit is ${MAX_INPUT_BYTES / 1024} KB`);
  }
}

/** Writes `contents` to `rel` under `outRoot`, creating folders, refusing paths that escape it. */
export function writeInside(outRoot: string, rel: string, contents: string | Buffer): string {
  mkdirSync(outRoot, { recursive: true });
  const full = resolveInside(outRoot, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, contents);
  return full;
}

/** What a file of an output holds, as it goes to the disk: text, or the bytes of a picture. */
export const bytesOf = ({ contents, encoding }: { contents: string; encoding?: 'base64' }): string | Buffer => (encoding ? Buffer.from(contents, encoding) : contents);

/** Forward-slash form of a path, for output paths and reports. */
export function toPosix(p: string): string {
  return p.split(sep).join('/').replace(/\\/g, '/');
}
