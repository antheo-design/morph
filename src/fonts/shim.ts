import { readFileSync } from 'node:fs';
import * as t from '@babel/types';
import { parseSource } from '../analyzer/parse.js';
import { literal, localFontRequest, type Carried } from './local.js';
import { fontHash, fontParts } from './carry.js';
import { googleKey } from './google.js';

/**
 * The `next/font/local` module the React original is bundled with in verify, for one importing file: each call of that
 * file whose font the converter carries returns the same font object and adds the same CSS (the same file's bytes, the
 * same faces and class) the converted output does, as Next.js would serve that file. A call the converter does not carry
 * returns `fallback`, the object the converted output then has too.
 */
export function localFontShim(importer: string, projectRoot: string, fallback: Record<string, unknown>): string {
  const ast = parseSource(readFileSync(importer, 'utf8'), importer);
  const loaders = new Set<string>();
  for (const s of ast.program.body) {
    if (t.isImportDeclaration(s) && s.source.value === 'next/font/local') for (const sp of s.specifiers) if (t.isImportDefaultSpecifier(sp)) loaders.add(sp.local.name);
  }
  const fonts: Record<string, { hash: string; css: string; object: Record<string, unknown> }> = {};
  for (const s of ast.program.body) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
    for (const d of decl.declarations) {
      if (!t.isIdentifier(d.id) || !t.isCallExpression(d.init) || !t.isIdentifier(d.init.callee) || !loaders.has(d.init.callee.name)) continue;
      const carried = localFontRequest(d.init, importer, projectRoot);
      if ('refused' in carried) continue;
      const options = d.init.arguments[0];
      const key = JSON.stringify(literal(options));
      const hash = fontHash(carried.request);
      fonts[key] = { hash, ...fontParts(carried.request, d.id.name, hash) };
    }
  }
  return [
    `const fonts = ${JSON.stringify(fonts)};`,
    `const fallback = ${JSON.stringify(fallback)};`,
    'export default function localFont(options) {',
    '  const font = fonts[JSON.stringify(options)];',
    '  if (!font) return fallback;',
    '  if (!document.querySelector(`style[data-font="${font.hash}"]`)) {',
    "    const style = document.createElement('style');",
    '    style.dataset.font = font.hash;',
    '    style.textContent = font.css;',
    '    document.head.append(style);',
    '  }',
    '  return font.object;',
    '}',
    '',
  ].join('\n');
}

/**
 * The `next/font/google` module the React original is bundled with in verify under the fonts option, for one importing
 * file: a call the conversion carried returns the same object and adds the same CSS (the same downloaded files) as the
 * converted output; any other call returns `fallbackFor(loader)`, the object the converted output then has too.
 */
export function googleFontShim(importer: string, carried: Map<string, Carried>, fallbackFor: (loader: string) => Record<string, unknown>): string {
  const ast = parseSource(readFileSync(importer, 'utf8'), importer);
  const names = new Map<string, string>();
  for (const s of ast.program.body) {
    if (!t.isImportDeclaration(s) || s.source.value !== 'next/font/google') continue;
    for (const sp of s.specifiers) if (t.isImportSpecifier(sp)) names.set(t.isIdentifier(sp.imported) ? sp.imported.name : sp.imported.value, sp.local.name);
  }
  const fonts: Record<string, { hash: string; css: string; object: Record<string, unknown> }> = {};
  for (const [key, c] of carried) {
    const loader = key.split('\0')[0] ?? '';
    if (!names.has(loader) || 'refused' in c) continue;
    const hash = fontHash(c.request);
    fonts[key] = { hash, ...fontParts(c.request, localNameOf(ast, names.get(loader) ?? loader, key) ?? loader, hash) };
  }
  const lines = [`const fonts = ${JSON.stringify(fonts)};`, 'function load(key, fallback) {', '  const font = fonts[key];', '  if (!font) return fallback;', '  if (!document.querySelector(`style[data-font="${font.hash}"]`)) {', "    const style = document.createElement('style');", '    style.dataset.font = font.hash;', '    style.textContent = font.css;', '    document.head.append(style);', '  }', '  return font.object;', '}'];
  for (const loader of names.keys()) lines.push(`export const ${loader} = (options) => load(${JSON.stringify(loader)} + '\\0' + JSON.stringify(options), ${JSON.stringify(fallbackFor(loader))});`);
  return `${lines.join('\n')}\n`;
}

/** The const a call with this key is assigned to in the file (the family name of the converted output comes from it). */
function localNameOf(ast: t.File, local: string, key: string): string | null {
  for (const s of ast.program.body) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (!t.isVariableDeclaration(decl)) continue;
    for (const d of decl.declarations) {
      if (t.isIdentifier(d.id) && t.isCallExpression(d.init) && t.isIdentifier(d.init.callee, { name: local }) && googleKey(key.split('\0')[0] ?? '', d.init.arguments[0]) === key) return d.id.name;
    }
  }
  return null;
}
