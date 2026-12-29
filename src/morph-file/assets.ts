import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import * as t from '@babel/types';
import { parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import type { Diagnostic } from '../types.js';
import { isInside, toPosix } from '../utils/fs-safe.js';
import type { MorphFile } from './file.js';
import { ENDINGS, isSafePath, notInMorph } from './paths.js';

/** The largest single asset a .morph file carries. */
export const MAX_ASSET_BYTES = 2 ** 20;

/** The files a style sheet names: `url(./dots.svg)`, `@import './reset.css'`. */
function namedInSheet(css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const urls = [...code.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
  const sheets = [...code.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/g)].map((m) => m[1] ?? m[2] ?? '');
  return [...urls, ...sheets];
}

/** The files code names by a path relative to its own: what `localFont({ src: './Inter.woff2' })` reads. */
function namedInCode(code: string, file: string): string[] {
  const out: string[] = [];
  t.traverseFast(parseSource(code, file).program, (n) => {
    if (t.isStringLiteral(n)) out.push(n.value);
    if (t.isTemplateLiteral(n) && n.expressions.length === 0) out.push(n.quasis[0]?.value.cooked ?? '');
  });
  return out;
}

/**
 * The fonts and images a component names, read from beside the files that name them. One that is not in the project is left
 * out in silence, since it is missing there as well; one too large to carry is told.
 */
export function gatherAssets(nodes: readonly GraphNode[], root: string): { assets: MorphFile['assets']; notes: Diagnostic[]; leftOut: ReadonlySet<string> } {
  const found = new Map<string, Uint8Array>();
  const notes: Diagnostic[] = [];
  const leftOut = new Set<string>();
  const known = new Set(nodes.flatMap((n) => (n.picture ? [] : [n.file])));
  const look = (file: string, rel: string, names: readonly string[]): void => {
    for (const name of names) {
      const path = name.replace(/[?#].*$/, '');
      if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(path) || !ENDINGS.asset.test(path) || (!path.startsWith('.') && !rel.endsWith('.css'))) continue;
      carry(resolve(dirname(file), path), rel);
    }
  };
  const carry = (full: string, rel: string): void => {
    if (known.has(full) || !isInside(root, full) || !existsSync(full) || !statSync(full).isFile()) return;
    known.add(full);
    const at = toPosix(relative(root, full));
    const not = isSafePath(at) ? notInMorph(at) : 'whose name does not work on every system';
    if (not) {
      leftOut.add(at);
      notes.push({ code: 'morph-asset-left-out', severity: 'warning', message: `The .morph file does not carry ${at}, ${not}. Keep it beside the file, or give it another place.`, file: rel });
      return;
    }
    const { size } = statSync(full);
    if (size > MAX_ASSET_BYTES) {
      leftOut.add(at);
      notes.push({ code: 'morph-asset-left-out', severity: 'warning', message: `${at} is ${Math.ceil(size / 1024)} KB and is not carried in the .morph file; the most is ${MAX_ASSET_BYTES / 1024} KB. Keep it beside the file.`, file: rel });
      return;
    }
    const bytes = readFileSync(full);
    found.set(at, new Uint8Array(bytes));
    if (at.endsWith('.css')) look(full, at, namedInSheet(bytes.toString('utf8')));
  };
  for (const n of nodes) if (!n.data) look(n.file, n.rel, n.css ? namedInSheet(n.code) : namedInCode(n.code, n.file));
  // what an import reaches by an alias has no name that starts here
  for (const n of nodes) if (n.picture) carry(n.file, nodes.find((by) => by.deps.includes(n.file))?.rel ?? n.rel);
  return { assets: [...found].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, bytes]) => ({ path, bytes })), notes, leftOut };
}
