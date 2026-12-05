import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve, isAbsolute } from 'node:path';
import * as t from '@babel/types';
import { readFontMetrics } from './sfnt.js';
import { fallbackMetrics, type FallbackMetrics } from './fallback.js';

/** One font file of a next/font call, read from where the call names it. */
export interface FontFile {
  /** the path as the source wrote it (`./Geist-Regular.woff2`) */
  written: string;
  bytes: Buffer;
  /** the @font-face `format()` Next.js writes for its extension */
  format: string;
  mime: string;
  weight?: string;
  style?: string;
}

/** What a next/font call asks for, in the terms Next.js's own loader builds its CSS from. */
export interface FontRequest {
  files: FontFile[];
  display: string;
  /** a `@font-face` declaration the call adds (`declarations`), in order */
  declarations: [string, string][];
  /** families the call lists after its own (`fallback`) */
  fallback: string[];
  /** the CSS variable the call names (`variable`) */
  variable?: string;
  /** the weight and style the font object reports (Next: those of the only file, if there is one) */
  weight?: string;
  style?: string;
  /** Next.js's adjusted fallback face, unless the call turns it off */
  adjust: FallbackMetrics | null;
  /** where the files came from, said in the generated file */
  source: string;
  /** Google Fonts: the @font-face rules Google answered, their files already data URLs (the family is renamed when written) */
  faceCss?: string;
}

const FORMATS: Record<string, [string, string]> = {
  woff2: ['woff2', 'font/woff2'],
  woff: ['woff', 'font/woff'],
  ttf: ['truetype', 'font/ttf'],
  otf: ['opentype', 'font/otf'],
};

const DISPLAY = new Set(['auto', 'block', 'swap', 'fallback']);

/** Why a call is not carried (said in the next-font warning), or the call's request. */
export type Carried = { request: FontRequest } | { refused: string };

/** A literal value of a next/font option: strings, numbers, booleans, arrays and objects of them; undefined otherwise. */
export function literal(node: t.Node | null | undefined): unknown {
  if (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node)) return node.value;
  if (t.isTemplateLiteral(node) && node.expressions.length === 0) return node.quasis[0]?.value.cooked;
  if (t.isArrayExpression(node)) {
    const items = node.elements.map((e) => (t.isSpreadElement(e) ? undefined : literal(e)));
    return items.every((v) => v !== undefined) ? items : undefined;
  }
  if (t.isObjectExpression(node)) {
    const out: Record<string, unknown> = {};
    for (const p of node.properties) {
      if (!t.isObjectProperty(p) || p.computed) return undefined;
      const key = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
      const value = literal(p.value);
      if (key === null || value === undefined) return undefined;
      out[key] = value;
    }
    return out;
  }
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node)) return literal(node.expression);
  return undefined;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined);

/** The category of Next.js's fallback face: Times New Roman only when the call names it. */
function adjustFor(option: unknown, files: FontFile[]): FallbackMetrics | null | string {
  if (option === false) return null;
  if (option !== undefined && option !== 'Arial' && option !== 'Times New Roman' && option !== true) return `adjustFontFallback ${JSON.stringify(option)} is not one Next.js takes`;
  // the file nearest weight 400, normal style, the thinner on a tie (pickFontFileForFallbackGeneration)
  const weightNumber = (w: string): number => (w === 'normal' ? 400 : w === 'bold' ? 700 : Number(w));
  const distance = (w: string | undefined): number => {
    if (!w) return 0;
    const [a = NaN, b] = w.trim().split(/ +/).map(weightNumber);
    if (b === undefined) return a - 400;
    if (a <= 400 && b >= 400) return 0;
    return Math.abs(a - 400) < Math.abs(b - 400) ? a - 400 : b - 400;
  };
  let picked: FontFile | undefined;
  for (const f of files) {
    if (!picked) {
      picked = f;
      continue;
    }
    const used = distance(picked.weight);
    const current = distance(f.weight);
    if (used === current && (f.style === undefined || f.style === 'normal')) picked = f;
    else if (Math.abs(current) < Math.abs(used)) picked = f;
    else if (Math.abs(used) === Math.abs(current) && current < used) picked = f;
  }
  const metrics = picked ? readFontMetrics(picked.bytes) : null;
  if (!metrics) return `the metrics of ${picked?.written ?? 'its file'} that Next.js's adjusted fallback face is built from could not be read`;
  return fallbackMetrics(metrics, option === 'Times New Roman' ? 'serif' : 'sans-serif');
}

/**
 * Reads a `next/font/local` call as Next.js's loader does (`validateLocalFontFunctionCall`): literal options only, each
 * file beside the calling file and inside the project.
 */
export function localFontRequest(call: t.CallExpression, sourceFile: string, projectRoot: string): Carried {
  if (call.arguments.length !== 1) return { refused: 'its call has no single options object' };
  const options = literal(call.arguments[0]);
  if (!isRecord(options)) return { refused: 'its options are not all literal values' };
  const display = options.display === undefined ? 'swap' : str(options.display);
  if (!display || !DISPLAY.has(display)) return { refused: `display ${JSON.stringify(options.display)} depends on when the file arrives, which a carried file does not reproduce` };
  const topWeight = str(options.weight);
  const topStyle = str(options.style);
  const entries = Array.isArray(options.src) ? options.src : typeof options.src === 'string' ? [{ path: options.src, weight: topWeight, style: topStyle }] : null;
  if (!entries?.length) return { refused: 'its src is not a path or a list of files' };
  const files: FontFile[] = [];
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry.path !== 'string') return { refused: 'an src entry has no literal path' };
    const ext = /\.(woff2|woff|ttf|otf)$/.exec(entry.path)?.[1];
    const format = ext ? FORMATS[ext] : undefined;
    if (!format) return { refused: `${entry.path} is not a woff2, woff, ttf or otf file` };
    if (!entry.path.startsWith('./') && !entry.path.startsWith('../')) return { refused: `${entry.path} is not a path relative to the file` };
    const full = resolve(dirname(sourceFile), entry.path);
    const rel = relative(projectRoot, full);
    if (rel.startsWith('..') || isAbsolute(rel)) return { refused: `${entry.path} is outside the project` };
    if (!existsSync(full) || !statSync(full).isFile()) return { refused: `${entry.path} is not in the project` };
    const weight = str(entry.weight);
    const style = str(entry.style);
    files.push({ written: entry.path, bytes: readFileSync(full), format: format[0], mime: format[1], ...(weight ? { weight } : {}), ...(style ? { style } : {}) });
  }
  const declarations: [string, string][] = [];
  if (options.declarations !== undefined) {
    if (!Array.isArray(options.declarations)) return { refused: 'its declarations are not a list' };
    for (const d of options.declarations) {
      if (!isRecord(d) || typeof d.prop !== 'string' || typeof d.value !== 'string') return { refused: 'a declaration is not a literal { prop, value }' };
      declarations.push([d.prop, d.value]);
    }
  }
  const fallback = options.fallback === undefined ? [] : Array.isArray(options.fallback) && options.fallback.every((f) => typeof f === 'string') ? options.fallback : null;
  if (!fallback) return { refused: 'its fallback is not a list of families' };
  if (options.variable !== undefined && typeof options.variable !== 'string') return { refused: 'its variable is not a literal name' };
  const adjust = adjustFor(options.adjustFontFallback, files);
  if (typeof adjust === 'string') return { refused: adjust };
  const only = files.length === 1 ? files[0] : undefined;
  return {
    request: {
      files,
      display,
      declarations,
      fallback,
      ...(typeof options.variable === 'string' ? { variable: options.variable } : {}),
      ...(only?.weight ? { weight: only.weight } : {}),
      ...(only?.style ? { style: only.style } : {}),
      adjust,
      source: `next/font/local, ${files.map((f) => f.written).join(', ')}`,
    },
  };
}
