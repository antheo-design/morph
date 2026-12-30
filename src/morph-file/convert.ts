import { join, relative } from 'node:path';
import { makeProject } from '../analyzer/deps.js';
import type { Unread } from '../form/types.js';
import { compileFile } from '../pipeline.js';
import { TARGETS, type CompileOptions, type CompileResult, type Diagnostic, type Target, type TargetResult } from '../types.js';
import { makeTempDir } from '../utils/cleanup.js';
import { MorphError } from '../utils/errors.js';
import { toPosix } from '../utils/fs-safe.js';
import { amongFiles, writeReact } from '../writers/react/index.js';
import { SavedProject } from './answers.js';
import type { MorphFile } from './file.js';
import { damaged } from './json.js';
import { linesOf } from './lines.js';
import { unpackInto } from './unpack.js';

/** What a conversion from a .morph file can be told. The rest of CompileOptions is about a project, and there is none. */
export type ConvertOptions = Pick<CompileOptions, 'validate' | 'typecheck' | 'webViews' | 'signal'>;

/** The code of a .morph file as ordinary React, by path, and what cannot be written as that. */
export async function reactOf(morph: MorphFile): Promise<{ react: Map<string, string>; refused: Unread[] }> {
  const react = new Map<string, string>();
  const refused: Unread[] = [];
  const imported = amongFiles(morph.units);
  for (const unit of morph.units) {
    const written = await writeReact(unit, { imported }).catch((error: unknown) => {
      // each part of the file parses, and together they are no code (an `await` where none can stand)
      if (error instanceof SyntaxError) throw damaged(`The code of ${unit.file} does not fit together (${error.message.split('\n')[0]}).`);
      throw error;
    });
    if (written.code === null) refused.push(...written.refused);
    else react.set(unit.file, written.code);
  }
  return { react, refused };
}

export interface Unpacked {
  result: CompileResult;
  react: Map<string, string>;
  /** questions the file has no answer for */
  unanswered: string[];
}

/** Converts in a folder of its own, where the React written from the file stands and nothing of the project it came from. */
export async function compileUnpacked(morph: MorphFile, targets: Target[], options: ConvertOptions = {}): Promise<Unpacked> {
  const { react, refused } = await reactOf(morph);
  const [first] = refused;
  if (first) throw new MorphError('morph-react', `${first.at.file}, line ${first.at.line}: ${first.message} The .morph file was saved by Morph ${morph.savedBy}.`);
  const { dir: root, dispose } = makeTempDir();
  try {
    unpackInto(root, morph, react);
    const codes = new Map([...react].map(([path, code]) => [join(root, path), code]));
    const saved = new SavedProject(makeProject(join(root, morph.entry), { root }), { codes, pathOf: (file) => toPosix(relative(root, file)) }, morph.answers);
    const result = await compileFile(join(root, morph.entry), { ...options, root, targets }, saved);
    return { result, react, unanswered: saved.unanswered };
  } finally {
    await dispose();
  }
}

/**
 * Converts an opened .morph file to the targets, as `compileFile` does a file of a project: same code, same gates. Lines in
 * what is said are those of the source the file was saved from.
 */
export async function compileMorph(morph: MorphFile, options: ConvertOptions & { targets?: Target[] } = {}): Promise<CompileResult> {
  const { targets = [...TARGETS], ...rest } = options;
  const { result, react, unanswered } = await compileUnpacked(morph, targets, rest);
  const lines = linesOf(morph.units, react);
  const back = (d: Diagnostic): Diagnostic => {
    if (d.line === undefined || !d.file || !react.has(d.file)) return d;
    const { line, ...without } = d;
    const own = lines(d.file, line);
    return own === undefined ? without : { ...without, line: own };
  };
  const [missing] = unanswered;
  const stale: Diagnostic[] = missing === undefined ? [] : [{ code: 'morph-file-answers', severity: 'warning', message: `This .morph file was saved by Morph ${morph.savedBy}, which did not keep everything this version asks about the project (${unanswered.length} questions, the first on ${missing}). Types and style rules can be weaker than in a conversion of the source. Save it again from the source.`, file: morph.entry }];
  return {
    ...result,
    analysis: { ...result.analysis, diagnostics: result.analysis.diagnostics.map(back) },
    targets: result.targets.map((t) => ({ ...t, status: stale.length && t.status === 'clean' ? 'partial' : t.status, diagnostics: [...stale.map((d) => ({ ...d, target: t.target })), ...t.diagnostics.map(back)] })),
  };
}

/** Converts an opened .morph file to one target, with nothing but the file. */
export async function convertMorph(morph: MorphFile, target: Target, options: ConvertOptions = {}): Promise<TargetResult> {
  const { targets } = await compileMorph(morph, { ...options, targets: [target] });
  return targets[0]!;
}
