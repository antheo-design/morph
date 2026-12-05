import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import * as t from '@babel/types';
import type { Diagnostic, EmittedFile } from '../types.js';
import type { FontRequest } from './local.js';

/**
 * The font files a conversion carries, one generated module per next/font call, kept per conversion (keyed by its
 * diagnostics list, as the other once-per-conversion helper files are) until the pipeline writes them.
 */
const carried = new WeakMap<Diagnostic[], Map<string, EmittedFile>>();

/** A family name as CSS quotes it. */
const quote = (family: string): string => `'${family}'`;

/** The CSS Next.js writes for a font (next/font's loader and its postcss plugin), with our class and family names. */
export function fontCss(request: FontRequest, names: { family: string; className: string; variableClass: string }): { css: string; fontFamily: string } {
  const rules: string[] = [];
  const custom = request.declarations.some(([prop]) => prop === 'font-family');
  // Google's rules as they came (the fonts option), each face's family renamed as Next.js's postcss plugin renames it
  if (request.faceCss) rules.push(request.faceCss.replace(/font-family: [^;]*;/g, `font-family: ${quote(names.family)};`));
  for (const file of request.faceCss ? [] : request.files) {
    const props: [string, string][] = [...request.declarations];
    if (!custom) props.push(['font-family', quote(names.family)]);
    props.push(['src', `url(data:${file.mime};base64,${file.bytes.toString('base64')}) format('${file.format}')`], ['font-display', request.display]);
    if (file.weight) props.push(['font-weight', file.weight]);
    if (file.style) props.push(['font-style', file.style]);
    rules.push(`@font-face {\n${props.map(([p, v]) => `  ${p}: ${v};`).join('\n')}\n}`);
  }
  // the family of the first face (its own name, or the one its declarations give)
  const family = custom ? (request.declarations.find(([p]) => p === 'font-family')?.[1] ?? names.family).replace(/['"]/g, '') : names.family;
  const fallbackFamily = request.adjust ? quote(`${family} Fallback`) : null;
  if (request.adjust && fallbackFamily) {
    const a = request.adjust;
    rules.push(`@font-face {\n  font-family: ${fallbackFamily};\n  src: local("${a.fallbackFont}");\n  ascent-override: ${a.ascentOverride};\n  descent-override: ${a.descentOverride};\n  line-gap-override: ${a.lineGapOverride};\n  size-adjust: ${a.sizeAdjust};\n}`);
  }
  const fontFamily = [quote(family), ...(fallbackFamily ? [fallbackFamily] : []), ...request.fallback].join(', ');
  const isRange = (v: string): boolean => v.trim().includes(' ');
  const classProps = [`font-family: ${fontFamily};`, ...(request.weight && !isRange(request.weight) ? [`font-weight: ${request.weight};`] : []), ...(request.style && !isRange(request.style) ? [`font-style: ${request.style};`] : [])];
  rules.push(`.${names.className} {\n  ${classProps.join('\n  ')}\n}`);
  if (request.variable) rules.push(`.${names.variableClass} {\n  ${request.variable}: ${fontFamily};\n}`);
  return { css: `${rules.join('\n')}\n`, fontFamily };
}

/** The font object Next.js hands the component: `{ className, style, variable? }`. */
export function fontObject(request: FontRequest, names: { className: string; variableClass: string }, fontFamily: string): Record<string, unknown> {
  const weight = request.weight !== undefined && !Number.isNaN(Number(request.weight)) ? Number(request.weight) : undefined;
  const style = request.style && !request.style.trim().includes(' ') ? request.style : undefined;
  return {
    className: names.className,
    style: { fontFamily, ...(weight !== undefined ? { fontWeight: weight } : {}), ...(style ? { fontStyle: style } : {}) },
    ...(request.variable ? { variable: names.variableClass } : {}),
  };
}

/** A short name for a font request: its files' bytes and its options. */
export function fontHash(request: FontRequest): string {
  const digest = createHash('sha256');
  for (const f of request.files) digest.update(f.bytes);
  digest.update(JSON.stringify({ ...request, files: request.files.map((f) => [f.written, f.weight, f.style]) }));
  return digest.digest('hex').slice(0, 6);
}

/** The CSS and the font object of one next/font call, under names made from its hash. */
export function fontParts(request: FontRequest, localName: string, hash: string): { css: string; object: Record<string, unknown> } {
  const names = { family: `__${localName}_${hash}`, className: `__className_${hash}`, variableClass: `__variable_${hash}` };
  const { css, fontFamily } = fontCss(request, names);
  return { css, object: fontObject(request, names, fontFamily) };
}

/**
 * The generated module for one next/font call: its CSS, added to the document once (no document on a server: the
 * class then has no rule until the module runs in the browser), and the font object as its default export.
 */
function moduleText(request: FontRequest, localName: string, hash: string): string {
  const { css, object } = fontParts(request, localName, hash);
  return [
    `// antheo-morph: the font \`${localName}\` loads in React, carried with the output (from ${request.source}).`,
    `// The same file Next.js serves, as a data URL, with the @font-face rules${request.adjust ? ', the adjusted fallback face' : ''} and the class Next.js`,
    "// writes. The font's own licence applies to the file.",
    `const css = ${JSON.stringify(css)};`,
    '',
    `if (typeof document !== 'undefined' && !document.querySelector('style[data-font="${hash}"]')) {`,
    "  const style = document.createElement('style');",
    `  style.dataset.font = '${hash}';`,
    '  style.textContent = css;',
    '  document.head.append(style);',
    '}',
    '',
    `export default ${JSON.stringify(object, null, 2).replace(/"([A-Za-z]+)":/g, '$1:')};`,
    '',
  ].join('\n');
}

/**
 * Carries one next/font call: registers its module for the conversion and returns the import to add and the name the
 * call becomes. `fromPath` is the output path of the file that makes the call.
 */
export function carryFont(diagnostics: Diagnostic[], request: FontRequest, localName: string, fromPath: string, importName: string): { importDecl: t.ImportDeclaration; value: t.Identifier } {
  const hash = fontHash(request);
  const dir = posix.dirname(fromPath);
  const path = posix.join(dir === '.' ? '' : dir, 'next-font', `${localName}-${hash}.ts`);
  let files = carried.get(diagnostics);
  if (!files) carried.set(diagnostics, (files = new Map()));
  if (!files.has(path)) files.set(path, { path, contents: moduleText(request, localName, hash), kind: 'module' });
  const value = t.identifier(importName);
  let rel = posix.relative(dir, path.replace(/\.ts$/, ''));
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return { importDecl: t.importDeclaration([t.importDefaultSpecifier(value)], t.stringLiteral(rel)), value };
}

/** The font modules the conversion's files asked for, once each. */
export function carriedFontFiles(diagnostics: Diagnostic[]): EmittedFile[] {
  return [...(carried.get(diagnostics)?.values() ?? [])];
}
