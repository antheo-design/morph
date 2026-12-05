import { MorphError } from '../utils/errors.js';
import { MAX_INPUT_BYTES } from '../utils/fs-safe.js';
import { safeRelativePath } from './paths.js';

/**
 * A shadcn-format registry item (https://ui.shadcn.com/schema/registry-item.json, read 4 Dec 2026), parsed from
 * untrusted JSON by morph's own checks: every field it uses is typed and length-checked; fields it does not use are
 * named in `notes`, never acted on. Facts: `name` and `type` are required; `files[]` has `path`, `content`, `type` and,
 * for `registry:file` and `registry:page`, `target`; the `tailwind` field is deprecated (Tailwind v4 uses
 * `cssVars.theme`); newer items import `cn` from an npm package named `cn` and list it in `dependencies`.
 */

export const ITEM_TYPES = ['registry:lib', 'registry:block', 'registry:component', 'registry:ui', 'registry:hook', 'registry:theme', 'registry:page', 'registry:file', 'registry:style', 'registry:base', 'registry:font', 'registry:item'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
/** `files[].type`: the item types minus `registry:font`. */
export type FileType = Exclude<ItemType, 'registry:font'>;

/** At most this many files across an item and every item it depends on. */
export const MAX_FILES = 30;
const MAX_NAME = 128;
const MAX_TEXT = 2000;
const MAX_DOCS = 4000;
const MAX_LIST = 50;
const MAX_DEP_REF = 512;

export interface RegistryFile {
  /** the path as checked (relative, forward slashes) */
  path: string;
  content: string;
  type: FileType;
  /** the checked target path (relative to the project root), when given */
  target?: string;
}

export interface RegistryItem {
  name: string;
  type: ItemType;
  title?: string;
  description?: string;
  /** npm packages, `name` or `name@version` */
  dependencies: string[];
  devDependencies: string[];
  /** other items: names, `@namespace/name`, URLs, `owner/repo/item`, local paths (not yet resolved) */
  registryDependencies: string[];
  files: RegistryFile[];
  /** the item's install message (control characters removed) */
  docs?: string;
  /** what morph read but does not act on (`cssVars`, `css`, the deprecated `tailwind`, `envVars`, a font) */
  notes: string[];
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** an npm package name, optionally with a version or range after `@` */
const NPM_SPEC = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(@[A-Za-z0-9.^~<>=*|+ -]{1,64})?$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// control characters other than tab and newline are dropped from text that is printed
const printable = (s: string, max: number): string => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u001b]/g, '').slice(0, max);

function text(o: Record<string, unknown>, key: string, max: number, where: string): string | undefined {
  const v = o[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new MorphError('registry-item', `${where}: "${key}" must be a string.`);
  if (v.length > max) throw new MorphError('registry-item', `${where}: "${key}" is over ${max} characters.`);
  return v;
}

function list(o: Record<string, unknown>, key: string, where: string, check: (s: string, i: number) => void): string[] {
  const v = o[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new MorphError('registry-item', `${where}: "${key}" must be a list of strings.`);
  if (v.length > MAX_LIST) throw new MorphError('registry-item', `${where}: "${key}" has more than ${MAX_LIST} entries.`);
  const out: string[] = [];
  v.forEach((s: unknown, i: number) => {
    if (typeof s !== 'string' || !s.length) throw new MorphError('registry-item', `${where}: "${key}"[${i}] must be a non-empty string.`);
    check(s, i);
    out.push(s);
  });
  return out;
}

const isItemType = (v: unknown): v is ItemType => typeof v === 'string' && (ITEM_TYPES as readonly string[]).includes(v);

/** Parses one registry item from JSON text. `where` names it in errors (its URL or file). */
export function parseRegistryItem(json: string, where: string): RegistryItem {
  let raw: unknown;
  try {
    raw = JSON.parse(json.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new MorphError('registry-json', `${where} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(raw)) throw new MorphError('registry-item', `${where} is not a registry item (a JSON object).`);
  const name = text(raw, 'name', MAX_NAME, where);
  if (!name || !NAME.test(name)) throw new MorphError('registry-item', `${where}: "name" is required: letters, digits, ".", "_" and "-", at most ${MAX_NAME} characters.`);
  const type = raw['type'];
  if (!isItemType(type)) throw new MorphError('registry-item', `${where}: "type" must be one of ${ITEM_TYPES.join(', ')}.`);
  const title = text(raw, 'title', MAX_TEXT, where);
  const description = text(raw, 'description', MAX_TEXT, where);
  const docs = text(raw, 'docs', MAX_DOCS, where);
  const npm = (key: string) => (s: string, i: number): void => {
    if (s.length > 214 + 65 || !NPM_SPEC.test(s)) throw new MorphError('registry-item', `${where}: "${key}"[${i}] "${s.slice(0, 80)}" is not an npm package name.`);
  };
  const dependencies = list(raw, 'dependencies', where, npm('dependencies'));
  const devDependencies = list(raw, 'devDependencies', where, npm('devDependencies'));
  const registryDependencies = list(raw, 'registryDependencies', where, (s, i) => {
    if (s.length > MAX_DEP_REF || /[\u0000-\u001f\u007f\s]/.test(s)) throw new MorphError('registry-item', `${where}: "registryDependencies"[${i}] is not a valid reference.`);
  });
  const rawFiles = raw['files'] ?? [];
  if (!Array.isArray(rawFiles)) throw new MorphError('registry-item', `${where}: "files" must be a list.`);
  if (rawFiles.length > MAX_FILES) throw new MorphError('registry-too-many-files', `${where} has ${rawFiles.length} files; at most ${MAX_FILES} are taken.`);
  const files: RegistryFile[] = rawFiles.map((f: unknown, i: number) => {
    const at = `${where}: files[${i}]`;
    if (!isRecord(f)) throw new MorphError('registry-item', `${at} must be an object.`);
    const path = text(f, 'path', 1000, at);
    if (!path) throw new MorphError('registry-item', `${at}: "path" is required.`);
    const content = f['content'];
    if (typeof content !== 'string') throw new MorphError('registry-item', `${at}: "content" must be a string (an item without file contents cannot be added).`);
    if (Buffer.byteLength(content, 'utf8') > MAX_INPUT_BYTES) throw new MorphError('input-too-large', `${at}: "content" is over ${MAX_INPUT_BYTES / 1024} KB.`);
    const ft = f['type'];
    if (!isItemType(ft) || ft === 'registry:font') throw new MorphError('registry-item', `${at}: "type" must be a file type (${ITEM_TYPES.filter((t) => t !== 'registry:font').join(', ')}).`);
    const target = text(f, 'target', 1000, at);
    if ((ft === 'registry:file' || ft === 'registry:page') && !target) throw new MorphError('registry-item', `${at}: a ${ft} file needs a "target".`);
    return { path: safeRelativePath(path, `${at} path`), content, type: ft, ...(target ? { target: safeRelativePath(target, `${at} target`) } : {}) };
  });
  const notes: string[] = [];
  if (isRecord(raw['cssVars'])) notes.push(`${name}: "cssVars" (theme variables) was not applied; add them to your CSS yourself.`);
  if (raw['css'] !== undefined) notes.push(`${name}: "css" (extra CSS rules) was not applied; add it to your CSS yourself.`);
  if (raw['tailwind'] !== undefined) notes.push(`${name}: "tailwind" is deprecated in the registry format (Tailwind v4 uses cssVars.theme) and was ignored.`);
  if (raw['envVars'] !== undefined) notes.push(`${name}: "envVars" were not written; morph writes no .env file.`);
  if (raw['font'] !== undefined) notes.push(`${name}: the font was not installed.`);
  return {
    name,
    type,
    ...(title !== undefined ? { title: printable(title, MAX_TEXT) } : {}),
    ...(description !== undefined ? { description: printable(description, MAX_TEXT) } : {}),
    dependencies,
    devDependencies,
    registryDependencies,
    files,
    ...(docs !== undefined ? { docs: printable(docs, MAX_DOCS) } : {}),
    notes,
  };
}
