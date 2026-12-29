import { checkForm } from '../form/check.js';
import type { FormUnit } from '../form/types.js';
import { TARGETS, type Target } from '../types.js';
import { MorphError } from '../utils/errors.js';
import type { SavedAnswers, TypeAnswer } from './answers.js';
import { count, dictionary, lines, list, maybe, objectAt, oneOf, optional, record, some, word, type Codec } from './codec.js';
import { damaged, hashOf, printJson, readJson, type Json, type JsonObject } from './json.js';
import { RANGE } from './packages.js';
import { isSafePath, SafePaths } from './paths.js';
import { unitCodec } from './unit.js';

/**
 * The version of the format this Morph writes. It goes up when an older reader could misread a file, which is also when a
 * field is added: a reader refuses fields it does not know, since what it leaves out could matter.
 */
export const FORMAT_VERSION = 1;

/** The most files one component is made of, as the compiler has it (pipeline.ts). */
const MOST_FILES = 400;

/** A component and everything a conversion of it needs, as a .morph file holds it. Paths are relative to its own folder. */
export interface MorphFile {
  /** the file of the component */
  entry: string;
  /** the version of Morph that saved it */
  savedBy: string;
  /** the code files as forms, each after the ones it imports */
  units: FormUnit[];
  /** style sheets and JSON data the code imports */
  others: { path: string; kind: 'style' | 'data'; text: string }[];
  /** fonts and images that the code or a style sheet names */
  assets: { path: string; bytes: Uint8Array }[];
  project: {
    /** import aliases as in a tsconfig, `@/*` to `src/*` */
    paths: Map<string, string>;
    /** the `lib` of its tsconfig; null when it has none */
    lib: string[] | null;
  };
  /** npm packages the code imports, with the versions the project asks for */
  packages: Map<string, string>;
  answers: SavedAnswers;
}

const target = oneOf(...(TARGETS as [Target, ...Target[]]));

/** Any JSON: what an answer is depends on the question, and answers.ts reads it by that. */
const any: Codec<Json> = { write: (v) => v, read: (json) => json ?? null };

/** The first time a piece is written is the usual case and goes without saying. */
const nth: Codec<number> = { write: (v) => (v === 1 ? undefined : v), read: (json, path) => (json === undefined ? 1 : count.read(json, path)) };
const plainWord: Codec<string> = { write: (v) => v || undefined, read: (json, path) => (json === undefined ? '' : word.read(json, path)) };

const typeAnswer = record<TypeAnswer>({ in: plainWord, of: word, nth, ask: word, is: any, for: optional(list(target)) });

const classRules = record<NonNullable<SavedAnswers['tailwind']>['rules'][number]>({ classes: word, notes: some(word), css: lines });
const tailwind = record<NonNullable<SavedAnswers['tailwind']>>({ uses: oneOf('yes', 'maybe', 'no'), rules: some(classRules) });

const answers = record<SavedAnswers>({
  reactTypes: maybe(count),
  types: dictionary(list(typeAnswer)),
  sharedSheets: { write: (v) => (v.size ? [...v].sort() : undefined), read: (json, path) => new Set(json === undefined ? [] : list(word).read(json, path)) },
  compiledSheets: { write: (v) => (v.size ? dictionary(lines).write(new Map([...v].sort(([a], [b]) => (a < b ? -1 : 1)))) : undefined), read: (json, path) => (json === undefined ? new Map() : dictionary(lines).read(json, path)) },
  tailwind: maybe(tailwind),
});

const project = record<MorphFile['project']>({ paths: dictionary(word), lib: maybe(list(word)) });

const bytes: Codec<Uint8Array> = {
  write: (v) => Buffer.from(v).toString('base64'),
  read(json, path) {
    const text = word.read(json, path);
    const read = Buffer.from(text, 'base64');
    if (read.toString('base64') !== text) throw damaged(`${path} is not base64.`);
    return new Uint8Array(read);
  },
};
const asset = record<MorphFile['assets'][number]>({ path: word, bytes });
const other = record<MorphFile['others'][number]>({ path: word, kind: oneOf('style', 'data'), text: lines });

/** What is said about where the file comes from is shown to people, so it is held to what it can be. */
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}(?:[-+][\w.+-]{1,60})?$/;
const PACKAGE = /^(?:@[\w.~-]{1,100}\/)?[\w.~-]{1,214}$/;

const FIELDS = ['morph', 'savedBy', 'entry', 'project', 'packages', 'files', 'assets', 'answers', 'hash'];

/** A part with a hash of itself, so that a file changed by hand or by accident says which part it was. */
function sealed(part: JsonObject): JsonObject {
  return { ...part, hash: hashOf(part) };
}

function unsealed(part: Json, name: (part: JsonObject) => string): JsonObject {
  const { hash, ...rest } = objectAt(part, 'A part', part !== null && typeof part === 'object' ? Object.keys(part) : []);
  if (hash !== hashOf(rest)) throw damaged(`${name(rest)} was changed after it was saved: its content and its hash do not match.`);
  return rest;
}

export function printMorph(file: MorphFile): string {
  const files = [
    ...file.others.map((o) => other.write(o) as JsonObject),
    ...file.units.map((u) => ({ path: u.file, kind: 'code', ...(unitCodec(u.file).write(u) as JsonObject) })),
  ];
  return printJson(
    sealed({
      morph: FORMAT_VERSION,
      savedBy: file.savedBy,
      entry: file.entry,
      project: project.write(file.project)!,
      packages: dictionary(word).write(file.packages)!,
      files: files.map(sealed),
      ...(file.assets.length ? { assets: file.assets.map((a) => asset.write(a)!) } : {}),
      answers: answers.write(file.answers)!,
    }),
  );
}

/**
 * Reads a .morph file. Nothing in it is run, and all of it is looked at before anything is given back: a file that is cut
 * off, was changed, comes from a newer Morph or names files outside its own folder is refused with a message to show.
 */
export function openMorph(text: string): MorphFile {
  const json = readJson(text);
  if (json === null || typeof json !== 'object' || Array.isArray(json) || !('morph' in json)) throw damaged('It does not say which version of the format it is in.');
  const { morph } = json;
  if (typeof morph !== 'number' || !Number.isInteger(morph) || morph < 1) throw damaged('The version of its format is not a number this format has.');
  if (morph > FORMAT_VERSION) {
    throw new MorphError('morph-file-newer', `This .morph file is in version ${morph} of the format, and this Morph reads up to version ${FORMAT_VERSION}. Update Morph to open it.`);
  }
  // the version is looked at first, since a newer file may hold what looks like damage here
  const whole = objectAt(json, '', FIELDS);
  const parts = Array.isArray(whole.files) ? whole.files : [];
  if (!parts.length || parts.length > MOST_FILES) throw damaged(`It should hold 1 to ${MOST_FILES} files.`);
  const opened = parts.map((p) => unsealed(p, (rest) => (typeof rest.path === 'string' ? rest.path.slice(0, 120) : 'One of its files')));
  unsealed(whole, () => 'It');

  const paths = new SafePaths();
  const units: FormUnit[] = [];
  const others: MorphFile['others'] = [];
  opened.forEach((part, i) => {
    const path = word.read(part.path, `files[${i}].path`);
    if (part.kind !== 'code') {
      const beside = other.read(part, path);
      paths.take(path, beside.kind);
      return void others.push(beside);
    }
    paths.take(path, 'code');
    const { path: _path, kind: _kind, ...unit } = part;
    const form = unitCodec(path).read(unit, path);
    const [problem] = checkForm(form);
    if (problem) throw damaged(`${path}: ${problem}`);
    units.push(form);
  });
  const assets = some(asset).read(whole.assets, 'assets');
  for (const a of assets) paths.take(a.path, 'asset');
  const entry = word.read(whole.entry, 'entry');
  if (!units.some((u) => u.file === entry)) throw damaged(`Its component should be in ${JSON.stringify(entry.slice(0, 120))}, which it does not hold.`);
  const about = project.read(whole.project, 'project');
  for (const [alias, to] of about.paths) if (!isAlias(alias, to)) throw damaged(`The alias ${JSON.stringify(alias.slice(0, 60))} leads out of its folder.`);
  for (const lib of about.lib ?? []) if (!/^[a-z0-9.]{1,40}$/i.test(lib)) throw damaged(`${JSON.stringify(lib.slice(0, 60))} is no library of TypeScript.`);
  const savedBy = word.read(whole.savedBy, 'savedBy');
  if (!VERSION.test(savedBy)) throw damaged(`${JSON.stringify(savedBy.slice(0, 60))} is no version of Morph.`);
  const packages = dictionary(word).read(whole.packages, 'packages');
  for (const [name, range] of packages) if (!PACKAGE.test(name) || !RANGE.test(range)) throw damaged(`${JSON.stringify(name.slice(0, 120))} at ${JSON.stringify(range.slice(0, 60))} is no npm package with a version.`);
  return { entry, savedBy, units, others, assets, project: about, packages, answers: answers.read(whole.answers, 'answers') };
}

/** `@/*` to `src/*` or to `*`, and `@/lib/utils` to one file. */
function isAlias(alias: string, to: string): boolean {
  const inside = (path: string): boolean => path === '' || isSafePath(path);
  return alias.length > 0 && alias.length <= 200 && !alias.startsWith('.') && !alias.startsWith('/') && (alias.endsWith('*') ? to.endsWith('*') && inside(to.slice(0, -1).replace(/\/$/, '')) : !/\*/.test(alias + to) && inside(to));
}
