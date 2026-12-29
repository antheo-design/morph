import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { FormUnit } from '../form/types.js';
import { filesOf, openMorph, reactOf, saveMorph, type MorphFile, type SavedMorph } from '../morph-file/index.js';
import { MorphError } from '../utils/errors.js';
import { resolveInside, writeInside } from '../utils/fs-safe.js';
import { diagnosticLine } from './format.js';
import { counted } from './words.js';

export const isMorphFile = (file: string): boolean => extname(file) === '.morph';

/** Reads a .morph file from the disk; what is wrong with it is said with its name. */
export function readMorph(file: string): MorphFile {
  try {
    return openMorph(readFileSync(resolve(file), 'utf8'));
  } catch (error) {
    if (error instanceof MorphError) throw new MorphError(error.code, `${file}: ${error.message}`);
    throw error;
  }
}

/** `save`: a component and the files it imports as one .morph file, beside it or at `out` (a file or a folder). */
export async function runSave(file: string, options: { out?: string } = {}): Promise<{ result: SavedMorph & { path: string | null }; lines: string[] }> {
  const usual = `${basename(file, extname(file))}.morph`;
  const path = placeOf(options.out, resolve(dirname(file), usual), usual);
  const saved = await saveMorph(file);
  const said = [...saved.refused, ...saved.notes].map((d) => `  ${diagnosticLine(d)}`);
  if (saved.text === null) return { result: { ...saved, path: null }, lines: [`${file} was not saved: a .morph file could not hold all of it exactly.`, ...said] };
  writeFileSync(path, saved.text);
  const { units, others, assets } = openMorph(saved.text);
  return { result: { ...saved, path }, lines: [`${file} saved as ${path}`, `  ${counted(units.length + others.length + assets.length, 'file')}, ${Math.ceil(Buffer.byteLength(saved.text) / 1024)} KB, opened again and found equal`, ...said] };
}

function placeOf(out: string | undefined, beside: string, usual: string): string {
  if (out === undefined) return beside;
  if (isMorphFile(out)) return resolve(out);
  if (existsSync(out) && statSync(out).isDirectory()) return join(resolve(out), usual);
  throw new Error(`--out for save is a file that ends in .morph or a folder that exists, not ${out}.`);
}

export interface Opened {
  entry: string;
  savedBy: string;
  files: { path: string; kind: 'code' | 'style' | 'data' | 'asset'; components: string[]; hooks: string[] }[];
  packages: Record<string, string>;
  /** the files that were written under `--out`, as a React project */
  written: string[];
}

/** `open`: says what is in a .morph file. With `out` it is also written there as an ordinary React project. */
export async function runOpen(file: string, options: { out?: string; overwrite?: boolean } = {}): Promise<{ result: Opened; lines: string[] }> {
  const morph = readMorph(file);
  const plain = (path: string, kind: Opened['files'][number]['kind']): Opened['files'][number] => ({ path, kind, components: [], hooks: [] });
  const code = (u: FormUnit): Opened['files'][number] => ({ path: u.file, kind: 'code', components: u.components.map((c) => c.name), hooks: u.hooks.map((h) => h.name) });
  const files = [...morph.units.map(code), ...morph.others.map((o) => plain(o.path, o.kind)), ...morph.assets.map((a) => plain(a.path, 'asset'))];
  const written = options.out === undefined ? [] : await unpacked(morph, resolve(options.out), options.overwrite ?? false);
  const result: Opened = { entry: morph.entry, savedBy: morph.savedBy, files, packages: Object.fromEntries(morph.packages), written };
  const needs = [...morph.packages].map(([name, version]) => `${name} ${version}`);
  return {
    result,
    lines: [
      `${file}: ${morph.entry}, saved by Morph ${morph.savedBy}`,
      ...files.map((f) => `  ${f.path}${f.kind === 'code' ? '' : ` (${f.kind})`}${f.components.length ? `: ${f.components.map((c) => `<${c}>`).join(', ')}` : ''}${f.hooks.length ? `${f.components.length ? ', ' : ': '}${f.hooks.join(', ')}` : ''}`),
      `  needs: ${needs.join(', ') || 'no packages'}`,
      ...(written.length ? [`written as React to ${resolve(options.out!)}`] : []),
    ],
  };
}

/** Writes nothing at all when one of the files is there already with something else in it. */
async function unpacked(morph: MorphFile, out: string, overwrite: boolean): Promise<string[]> {
  const { react, refused } = await reactOf(morph);
  const [first] = refused;
  if (first) throw new MorphError('morph-react', `${first.at.file}, line ${first.at.line}: ${first.message}`);
  const files = [...filesOf(morph, react)];
  const other = files.filter(([path, contents]) => {
    const there = resolveInside(out, path);
    return existsSync(there) && !readFileSync(there).equals(Buffer.from(contents));
  });
  if (other.length && !overwrite) throw new Error(`Nothing was written: ${other.map(([path]) => path).join(', ')} ${other.length === 1 ? 'is' : 'are'} in ${out} already, with other contents. Name another folder, or pass --overwrite.`);
  for (const [path, contents] of files) writeInside(out, path, contents);
  return files.map(([path]) => path);
}
