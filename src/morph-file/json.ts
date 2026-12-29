import { createHash } from 'node:crypto';
import { MorphError } from '../utils/errors.js';
import { depthOfJson } from '../utils/json-depth.js';

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** The largest .morph file that is read. A component with its styles and a font or two is far below it. */
export const MAX_FILE_BYTES = 8 * 2 ** 20;
/** The form of a file has five or six levels; more than this was not written by us. */
const MAX_DEPTH = 24;
const WIDTH = 110;

/** Text as a .morph file keeps it, so that a checkout with Windows line ends gives the same file. */
export const unixLines = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

export function damaged(what: string): MorphError {
  return new MorphError('morph-file-damaged', `This is not a sound .morph file. ${what}`);
}

/**
 * JSON for people: what fits on a line stays on one, and code is a list with a line for each of its own. Keys keep the
 * order they are given in, so the same value is the same text.
 */
export function printJson(value: Json): string {
  return `${print(value, '')}\n`;
}

function print(value: Json, indent: string): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const list = Array.isArray(value);
  const flat = inline(value);
  if (flat.length + indent.length <= WIDTH && !(list && isCode(value)) && !hasCode(value)) return flat;
  const deeper = `${indent}  `;
  const parts = list ? value.map((v) => print(v, deeper)) : Object.entries(value).map(([key, v]) => `${JSON.stringify(key)}: ${print(v, deeper)}`);
  return `${list ? '[' : '{'}\n${parts.map((p) => deeper + p).join(',\n')}\n${indent}${list ? ']' : '}'}`;
}

function inline(value: Json): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  const entries = Object.entries(value);
  return entries.length ? `{ ${entries.map(([key, v]) => `${JSON.stringify(key)}: ${inline(v)}`).join(', ')} }` : '{}';
}

/** Lines of code: one after the first is indented, or closes what an earlier one opened. */
const isCode = (list: Json[]): boolean => list.length > 1 && list.slice(1).some((v) => typeof v === 'string' && /^(?:\s|[)\]}]|<\/)/.test(v));
const hasCode = (value: Json): boolean => value !== null && typeof value === 'object' && (Array.isArray(value) ? isCode(value) || value.some(hasCode) : Object.values(value).some(hasCode));

/**
 * Reads JSON from a stranger: its size and depth are looked at before anything is made of it, and a key that would reach
 * into how JavaScript objects work is refused.
 */
export function readJson(text: string): Json {
  if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) throw new MorphError('morph-file-too-large', `This .morph file is larger than ${MAX_FILE_BYTES / 2 ** 20} MB, which is the most that is read.`);
  const depth = depthOfJson(text);
  if (depth > MAX_DEPTH) throw damaged(`Its data is nested more than ${MAX_DEPTH} levels deep.`);
  let value: Json;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, '')) as Json;
  } catch (error) {
    throw damaged(`It is cut off or was changed: ${error instanceof Error ? error.message : String(error)}.`);
  }
  refuseKeys(value);
  return value;
}

function refuseKeys(value: Json): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) return value.forEach(refuseKeys);
  for (const key of Object.keys(value)) {
    if (key === '__proto__') throw damaged('It has a key called __proto__, which no .morph file has.');
    refuseKeys(value[key]!);
  }
}

/** The hash of a value: of its JSON without white space, keys in the order they are in. How the file is laid out does not count. */
export function hashOf(value: Json): string {
  return `sha256-${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}
