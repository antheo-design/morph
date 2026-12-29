import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as t from '@babel/types';
import type { Project } from '../analyzer/deps.js';
import type { AnalyzeResult, FontsOptions } from '../types.js';
import { parseSource } from '../analyzer/parse.js';
import { literal, type Carried, type FontFile } from './local.js';
import type { FallbackMetrics } from './fallback.js';
import { readFontMetrics } from './sfnt.js';

/**
 * next/font/google, carried only behind the `fonts` option: the conversion asks Google Fonts for the CSS Next.js would
 * ask for (the same URL, built from the project's own `next` package data, with the same browser User-Agent Next sends)
 * and for the files that CSS names, and writes them into the output as next/font/local's files are. Nothing is fetched
 * without the option; with it, only https://fonts.googleapis.com (the CSS) and https://fonts.gstatic.com (the files).
 */
export type FontsOption = FontsOptions;

/**
 * The User-Agent Next.js sends to Google Fonts (a plain desktop Chrome, nothing that names this machine or this tool):
 * Google picks the file format from it.
 */
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/104.0.0.0 Safari/537.36';
const CSS_HOST = 'fonts.googleapis.com';
const FILE_HOST = 'fonts.gstatic.com';
const DISPLAY = new Set(['auto', 'block', 'swap', 'fallback']);
const MIME: Record<string, [string, string]> = { woff2: ['font/woff2', 'woff2'], woff: ['font/woff', 'woff'], ttf: ['font/ttf', 'truetype'], otf: ['font/otf', 'opentype'] };

/**
 * What each Google font call of a conversion became: by its project while it runs, and by the analysis in its result for
 * verify's React page. The files are held for as long as the result is, and each result has its own.
 */
const byProject = new WeakMap<Project, Map<string, Carried>>();
const byAnalysis = new WeakMap<AnalyzeResult, Map<string, Carried>>();

/** The key of one call: the loader and its options as they are at run time. */
export function googleKey(loader: string, options: t.Node | undefined): string {
  return `${loader}\0${JSON.stringify(options ? literal(options) : undefined)}`;
}

/** What a Google font call became under the option, or undefined when the option was not given. */
export function googleCarried(project: Project, key: string): Carried | undefined {
  return byProject.get(project)?.get(key);
}

/** The Google font calls the conversion with this analysis carried (verify gives React's page the same files). */
export function googleCarriedBy(analysis: AnalyzeResult): Map<string, Carried> | undefined {
  return byAnalysis.get(analysis);
}

export interface NextFontData {
  families: Record<string, { weights: string[]; styles: string[]; axes?: { tag: string; min: number; max: number }[]; subsets: string[] }>;
  capsize: Record<string, { category: string; ascent: number; descent: number; lineGap: number; unitsPerEm: number; xWidthAvg: number }>;
}

/** Google's font list and the fallback measures, from the project's own `next` package (data files, read as JSON). */
export function nextFontData(root: string): NextFontData | string {
  const next = join(root, 'node_modules', 'next');
  const families = join(next, 'dist', 'compiled', '@next', 'font', 'dist', 'google', 'font-data.json');
  const capsize = join(next, 'dist', 'server', 'capsize-font-metrics.json');
  if (!existsSync(families) || !existsSync(capsize)) return "the project has no installed next package whose Google font data the request is built from";
  return { families: JSON.parse(readFileSync(families, 'utf8')) as NextFontData['families'], capsize: JSON.parse(readFileSync(capsize, 'utf8')) as NextFontData['capsize'] };
}

/** next/font's getFontAxes and getGoogleFontsUrl. */
export function googleUrl(family: string, weights: string[], styles: string[], axes: { tag: string; min: number; max: number }[] | undefined, selected: string[] | undefined, display: string): string | null {
  const ital = styles.includes('italic') ? [...(styles.includes('normal') ? ['0'] : []), '1'] : undefined;
  let wght: string[] | undefined;
  let variableAxes: [string, string][] | undefined;
  if (weights[0] === 'variable') {
    if (!axes) return null;
    for (const { tag, min, max } of axes) {
      if (tag === 'wght') wght = [`${min}..${max}`];
      else if (selected?.includes(tag)) (variableAxes ??= []).push([tag, `${min}..${max}`]);
    }
  } else wght = weights;
  const variants: [string, string][][] = [];
  if (wght) {
    for (const w of wght) {
      if (!ital) variants.push([['wght', w], ...(variableAxes ?? [])]);
      else for (const i of ital) variants.push([['ital', i], ['wght', w], ...(variableAxes ?? [])]);
    }
  } else if (variableAxes) variants.push([...variableAxes]);
  if (variableAxes) {
    for (const v of variants) {
      v.sort(([a], [b]) => {
        const al = a.charCodeAt(0) > 96;
        const bl = b.charCodeAt(0) > 96;
        if (al && !bl) return -1;
        if (bl && !al) return 1;
        return a > b ? 1 : -1;
      });
    }
  }
  const sortValues = (a: string, b: string): number => {
    if (a.includes(',') && b.includes(',')) {
      const [ap = '', as = ''] = a.split(',', 2);
      const [bp = '', bs = ''] = b.split(',', 2);
      return ap === bp ? parseInt(as) - parseInt(bs) : parseInt(ap) - parseInt(bp);
    }
    return parseInt(a) - parseInt(b);
  };
  let url = `https://${CSS_HOST}/css2?family=${family.replace(/ /g, '+')}`;
  const first = variants[0];
  if (first) url = `${url}:${first.map(([k]) => k).join(',')}@${variants.map((v) => v.map(([, val]) => val).join(',')).sort(sortValues).join(';')}`;
  return `${url}&display=${display}`;
}

/** next/font's calculateSizeAdjustValues for a Google family (capsize measures Next ships). */
export function googleFallback(family: string, capsize: NextFontData['capsize']): FallbackMetrics | null {
  const formatName = (s: string): string => s.replace(/(?:^\w|[A-Z]|\b\w)/g, (word, index: number) => (index === 0 ? word.toLowerCase() : word.toUpperCase())).replace(/\s+/g, '');
  const m = capsize[formatName(family)];
  if (!m) return null;
  const fallbackName = m.category === 'serif' ? 'Times New Roman' : 'Arial';
  const f = capsize[formatName(fallbackName)];
  if (!f) return null;
  const sizeAdjust = m.xWidthAvg ? m.xWidthAvg / m.unitsPerEm / (f.xWidthAvg / f.unitsPerEm) : 1;
  const pct = (v: number): string => `${Math.abs(v * 100).toFixed(2)}%`;
  return { fallbackFont: fallbackName, ascentOverride: pct(m.ascent / (m.unitsPerEm * sizeAdjust)), descentOverride: pct(m.descent / (m.unitsPerEm * sizeAdjust)), lineGapOverride: pct(m.lineGap / (m.unitsPerEm * sizeAdjust)), sizeAdjust: pct(sizeAdjust) };
}

/** The most a downloaded stylesheet and a downloaded font file may weigh (Google's are a few KB and under 200 KB). */
export const MAX_CSS_BYTES = 256 * 1024;
export const MAX_FONT_BYTES = 2 * 1024 * 1024;

/**
 * One GET over https to an allowed host, no redirect followed, a plain browser User-Agent and nothing else that names
 * this machine. The answer is kept in the cache under the hash of its URL (never under a name taken from the answer),
 * and refused when it is larger than `maxBytes`, from the cache too.
 */
function get(url: string, host: string, option: FontsOption, maxBytes: number): Promise<Buffer> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== host || parsed.port !== '' || parsed.username || parsed.password) return Promise.reject(new Error(`${url} is not on https://${host}`));
  const cacheDir = option.cache ?? join(tmpdir(), 'antheo-morph-fonts');
  const cached = join(cacheDir, createHash('sha256').update(url).digest('hex'));
  const tooLarge = (): Error => new Error(`${url} is larger than ${maxBytes} bytes`);
  if (existsSync(cached)) {
    const body = readFileSync(cached);
    return body.length > maxBytes ? Promise.reject(tooLarge()) : Promise.resolve(body);
  }
  if (option.offline) return Promise.reject(new Error(`${url} is not in the font cache and the run is offline`));
  // every URL asked for is logged before it is asked: to the given file, else to requests.log in the cache folder
  const log = option.log ?? join(cacheDir, 'requests.log');
  mkdirSync(cacheDir, { recursive: true });
  appendFileSync(log, `${new Date().toISOString()} GET ${url}\n`);
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'GET', headers: { 'User-Agent': USER_AGENT }, timeout: 15000 }, (res) => {
      if (res.statusCode !== 200) {
        // (not read to its end, which may never come)
        res.destroy();
        reject(new Error(`${url} answered ${res.statusCode}${res.headers.location ? ' (a redirect, not followed)' : ''}`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) {
          req.destroy(tooLarge());
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => {
        if (size > maxBytes) return;
        const body = Buffer.concat(chunks);
        mkdirSync(cacheDir, { recursive: true });
        writeFileSync(cached, body);
        resolve(body);
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error(`${url} timed out`)));
    req.on('error', reject);
    req.end();
  });
}

/** The first bytes of each font format (TrueType: 0x00010000 or 'true'; OpenType CFF: 'OTTO'). */
const MAGIC: Record<string, Buffer[]> = {
  woff2: [Buffer.from('wOF2', 'latin1')],
  woff: [Buffer.from('wOFF', 'latin1')],
  ttf: [Buffer.from([0, 1, 0, 0]), Buffer.from('true', 'latin1')],
  otf: [Buffer.from('OTTO', 'latin1'), Buffer.from([0, 1, 0, 0])],
};

/** The declarations a Google Fonts face may hold, each with the only values it may take. */
const FACE_VALUES: Record<string, RegExp> = {
  'font-family': /^'[^'\\;{}]{1,100}'$|^"[^"\\;{}]{1,100}"$/,
  'font-style': /^(normal|italic|oblique(?: -?\d{1,2}(?:\.\d+)?deg){0,2})$/,
  'font-weight': /^\d{1,3}(?: \d{1,3})?$/,
  'font-stretch': /^(normal|\d{1,3}(?:\.\d+)?%(?: \d{1,3}(?:\.\d+)?%)?)$/,
  'font-display': /^(auto|block|swap|fallback)$/,
  src: new RegExp(`^url\\(https://${FILE_HOST.replace(/\./g, '\\.')}/[A-Za-z0-9._/-]{1,300}\\) format\\('(woff2|woff|truetype|opentype)'\\)$`),
  'unicode-range': /^U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?(?:, ?U\+[0-9A-Fa-f?]{1,6}(?:-[0-9A-Fa-f]{1,6})?){0,400}$/,
};

/**
 * Google's CSS answer read as @font-face rules and nothing else: comments are dropped, every declaration must be one a
 * face takes with a value of the form Google writes, and anything else in the text (another rule, an @import, a
 * selector, a url on another host) refuses the whole answer. Returns the faces' declarations in order, or why not.
 */
export function fontFaces(css: string): [string, string][][] | string {
  const text = css.replace(/\/\*[^*]*\*\//g, '');
  const faces: [string, string][][] = [];
  const rest = text.replace(/@font-face\s*\{([^{}]*)\}/g, (_, body: string) => {
    const face: [string, string][] = [];
    for (const raw of body.split(';')) {
      const decl = raw.trim();
      if (!decl) continue;
      const colon = decl.indexOf(':');
      const prop = decl.slice(0, colon).trim();
      const value = decl.slice(colon + 1).trim();
      const allowed = colon > 0 ? FACE_VALUES[prop] : undefined;
      if (!allowed?.test(value)) {
        faces.length = 0;
        return '\u0000';
      }
      face.push([prop, value]);
    }
    faces.push(face);
    return '';
  });
  if (rest.includes('\u0000')) return 'holds a declaration a font face does not take from Google Fonts';
  if (rest.trim()) return 'holds something other than @font-face rules';
  if (!faces.length) return 'holds no @font-face rule';
  return faces;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): string[] | null => (v === undefined ? [] : typeof v === 'string' ? [v] : Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...new Set(v)] : null);

/** One Google font call: Next.js's request for it, fetched, as a request the carried module is written from. */
async function googleRequest(loader: string, options: unknown, data: NextFontData, option: FontsOption): Promise<Carried> {
  const family = loader.replace(/_/g, ' ');
  const meta = data.families[family];
  if (!meta) return { refused: `${family} is not in Google Fonts' list of the project's next package` };
  if (options !== undefined && !isRecord(options)) return { refused: 'its options are not all literal values' };
  const o = options ?? {};
  const weights = list(o.weight);
  const styles = list(o.style);
  const axes = list(o.axes);
  if (!weights || !styles || !axes) return { refused: 'its weight, style or axes are not literal' };
  if (!weights.length) {
    if (!meta.weights.includes('variable')) return { refused: `${family} needs a weight` };
    weights.push('variable');
  }
  if (!styles.length) styles.push(meta.styles.length === 1 ? (meta.styles[0] ?? 'normal') : 'normal');
  if (weights.some((w) => !meta.weights.includes(w)) || styles.some((s) => !meta.styles.includes(s))) return { refused: `a weight or style ${family} does not have` };
  const display = o.display === undefined ? 'swap' : typeof o.display === 'string' ? o.display : '';
  if (!DISPLAY.has(display)) return { refused: `display ${JSON.stringify(o.display)} depends on when the file arrives, which a carried file does not reproduce` };
  const fallback = list(o.fallback);
  if (!fallback) return { refused: 'its fallback is not a list of families' };
  if (o.variable !== undefined && typeof o.variable !== 'string') return { refused: 'its variable is not a literal name' };
  const url = googleUrl(family, weights, styles, meta.axes, o.axes === undefined ? undefined : axes, display);
  if (!url) return { refused: `${family} has no axes for a variable request` };
  try {
    const faces = fontFaces((await get(url, CSS_HOST, option, MAX_CSS_BYTES)).toString('utf8'));
    if (typeof faces === 'string') return { refused: `Google Fonts' CSS for ${family} ${faces}` };
    const urls = [...new Set(faces.flatMap((face) => face.filter(([p]) => p === 'src').map(([, v]) => /^url\(([^)]+)\)/.exec(v)?.[1] ?? '')))];
    if (!urls.length) return { refused: `Google Fonts' CSS for ${family} names no file` };
    const files: FontFile[] = [];
    const dataUrls = new Map<string, string>();
    for (const fileUrl of urls) {
      const ext = /\.(woff2|woff|ttf|otf)$/.exec(fileUrl)?.[1];
      const kind = ext ? MIME[ext] : undefined;
      if (!ext || !kind) return { refused: `Google Fonts' CSS names ${fileUrl}, not a font file this conversion carries` };
      const bytes = await get(fileUrl, FILE_HOST, option, MAX_FONT_BYTES);
      // a file from the network is embedded only if it is the font its name says: the right signature, and our own
      // sfnt reader can read its metrics
      if (!MAGIC[ext]?.some((m) => bytes.subarray(0, 4).equals(m)) || readFontMetrics(bytes) === null) return { refused: `${fileUrl} is not a readable ${ext} font file` };
      files.push({ written: fileUrl, bytes, format: kind[1], mime: kind[0] });
      dataUrls.set(fileUrl, `data:${kind[0]};base64,${bytes.toString('base64')}`);
    }
    // the faces as we rebuild them from the checked declarations, each file as its data URL (never Google's text as is)
    const faceCss = faces.map((face) => `@font-face {\n${face.map(([p, v]) => `  ${p}: ${p === 'src' ? v.replace(/^url\(([^)]+)\)/, (_, u: string) => `url(${dataUrls.get(u) ?? u})`) : v};`).join('\n')}\n}`).join('\n');
    const adjust = o.adjustFontFallback === false ? null : googleFallback(family, data.capsize);
    return {
      request: {
        files,
        faceCss: faceCss.trim(),
        display,
        declarations: [],
        fallback,
        ...(typeof o.variable === 'string' ? { variable: o.variable } : {}),
        ...(weights.length === 1 && weights[0] !== 'variable' && weights[0] ? { weight: weights[0] } : {}),
        ...(styles.length === 1 && styles[0] ? { style: styles[0] } : {}),
        adjust,
        source: `Google Fonts, ${url}, downloaded at conversion time (the fonts option)`,
      },
    };
  } catch (error) {
    return { refused: `the download failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Fetches, before any file is emitted, every Google font a conversion's files call (module-level consts, as Next.js
 * takes them), so emitting stays synchronous. Only called when the fonts option is given.
 */
export async function prepareGoogleFonts(sources: { file: string; code: string }[], project: Project, analysis: AnalyzeResult, option: FontsOption): Promise<void> {
  const out = new Map<string, Carried>();
  byProject.set(project, out);
  byAnalysis.set(analysis, out);
  let data: NextFontData | string | null = null;
  for (const { file, code } of sources) {
    if (!/\.(tsx?|jsx?)$/.test(file) || !code.includes('next/font/google')) continue;
    const ast = parseSource(code, file);
    const loaders = new Map<string, string>();
    for (const s of ast.program.body) {
      if (!t.isImportDeclaration(s) || s.source.value !== 'next/font/google') continue;
      for (const sp of s.specifiers) if (t.isImportSpecifier(sp)) loaders.set(sp.local.name, t.isIdentifier(sp.imported) ? sp.imported.name : sp.imported.value);
    }
    for (const s of ast.program.body) {
      const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
      for (const d of decl.declarations) {
        if (!t.isCallExpression(d.init) || !t.isIdentifier(d.init.callee)) continue;
        const loader = loaders.get(d.init.callee.name);
        if (!loader) continue;
        const key = googleKey(loader, d.init.arguments[0]);
        if (out.has(key)) continue;
        data ??= nextFontData(project.root);
        const arg = d.init.arguments[0];
        const options = arg ? literal(arg) : undefined;
        out.set(key, typeof data === 'string' ? { refused: data } : arg && options === undefined ? { refused: 'its options are not all literal values' } : await googleRequest(loader, options, data, option));
      }
    }
  }
}
