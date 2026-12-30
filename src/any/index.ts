import { join } from 'node:path';
import type { FormSource } from '../form/types.js';
import { compileFile } from '../pipeline.js';
import { typecheckReact } from '../typecheck/react.js';
import type { CompileOptions, Diagnostic, Status, Target, TargetResult } from '../types.js';
import { checkpoint } from '../utils/abort.js';
import { makeTempDir } from '../utils/cleanup.js';
import { errorMessage, MorphError } from '../utils/errors.js';
import { bytesOf, toPosix, writeInside } from '../utils/fs-safe.js';
import { validateReact } from '../validate.js';
import { compared, toDiagnostics, type Compared } from './proof.js';
import { asReact, type AsReact } from './react.js';
import { sourceOf, type Source } from './source.js';

export type { Compared, ComparedPart } from './proof.js';
export { frameworkOf } from './source.js';
export { proveConversion, proveFiles, proveMorph, type ProveOptions, type ProveResult } from './conversion.js';

/** Every framework a component can be converted to. */
export type AnyTarget = Target | 'react';

const USUAL: readonly AnyTarget[] = ['react', 'vue', 'svelte'];

export interface AnyOptions extends Pick<CompileOptions, 'root' | 'aliases' | 'validate' | 'typecheck' | 'webViews' | 'signal'> {
  /** default: React, Vue and Svelte, without the framework the file is written in */
  targets?: readonly AnyTarget[];
}

export interface AnyResult {
  /** the component's file, from the project's root */
  file: string;
  framework: FormSource;
  status: Status;
  targets: AnyTargetResult[];
}

export interface AnyTargetResult extends Omit<TargetResult, 'target'> {
  target: AnyTarget;
  /** the written files against the original ones; null when nothing was written or nothing reads that framework yet */
  proof: Compared | null;
}

/**
 * Converts a component of any framework Morph reads to any it writes: Vue to Svelte, Vue to React, Vue to React Native.
 *
 * The files are read into the neutral form, which is written as plain React. The compiler takes that to the other targets as it
 * takes any React file. Each result is proved against the original files, not against the React in between, so a mistake of
 * either step shows.
 */
export async function convertAny(file: string, options: AnyOptions): Promise<AnyResult> {
  const source = sourceOf(file, options);
  const targets = options.targets ?? USUAL.filter((t) => t !== source.framework);
  if (source.framework === 'react') throw new MorphError('already-react', `${source.entry} is React already: compile() converts it.`);
  const react = await asReact(source);
  await checkpoint(options.signal);
  const results = react.files.length ? await written(source, react, targets, options) : targets.map((target) => nothing(target, react.diagnostics));
  return { file: source.entry, framework: source.framework, status: worst(results.map((r) => r.status)), targets: results };
}

/** The status the findings make. Refusals and differences count the same whichever step found them. */
function statusOf(diagnostics: readonly Diagnostic[]): Status {
  return diagnostics.some((d) => d.severity === 'error') ? 'unsupported' : diagnostics.some((d) => d.severity === 'warning') ? 'partial' : 'clean';
}
const worst = (all: readonly Status[]): Status => (all.includes('unsupported') ? 'unsupported' : all.includes('partial') ? 'partial' : 'clean');

const nothing = (target: AnyTarget, diagnostics: Diagnostic[]): AnyTargetResult => ({ target, status: 'unsupported', files: [], diagnostics, validated: false, proof: null });

async function written(source: Source, react: AsReact, targets: readonly AnyTarget[], options: AnyOptions): Promise<AnyTargetResult[]> {
  const others = targets.filter((t): t is Target => t !== 'react');
  // on a phone the element Angular puts around a component is a plain box, which is another React file than the page's
  const isApart = source.framework === 'angular' && others.includes('react-native');
  const onPage = isApart ? others.filter((t) => t !== 'react-native') : others;
  const compiled = [
    ...(onPage.length ? await throughReact(source, react, onPage, options) : []),
    ...(isApart ? await throughReact(source, await asReact(source, { boxes: true }), ['react-native'], options) : []),
  ];
  return targets.map((target) => {
    const result = compiled.find((r) => r.target === target);
    return finished(react, target, result ?? checkedReact(react, source, options));
  });
}

/** React is written here and not by the compiler, so what the compiler does with its other results is done here: read, then type checked. */
function checkedReact({ files }: AsReact, { project }: Source, { validate = true, typecheck = true }: AnyOptions): Pick<TargetResult, 'files' | 'diagnostics' | 'validated'> {
  if (!validate) return { files, diagnostics: [], validated: false };
  const unreadable = validateReact(files);
  if (unreadable.length || !typecheck) return { files, diagnostics: unreadable, validated: !unreadable.length };
  const diagnostics = typecheckReact(files, project).map((p): Diagnostic => ({ code: 'type-error', severity: 'warning', message: `${p.path}${p.line ? `: line ${p.line}` : ''}: ${p.message.split('\n')[0]}`, file: p.path }));
  return { files, diagnostics, validated: true };
}

function finished(react: AsReact, target: AnyTarget, result: Pick<TargetResult, 'files' | 'diagnostics' | 'validated' | 'fidelity'>): AnyTargetResult {
  // the compiler speaks of the React in between, which the person never sees unless it is what they asked for: its file is
  // theirs, its lines are not
  const own = result.diagnostics.map(({ line, ...d }) => {
    const original = d.file === undefined || target === 'react' ? undefined : react.from.get(d.file);
    return original === undefined ? { ...d, ...(line === undefined ? {} : { line }) } : { ...d, file: original };
  });
  const refused = own.some((d) => d.severity === 'error');
  const proof = refused ? null : compared(react.units, target, result.files);
  const diagnostics = [...react.diagnostics, ...own, ...(proof ? toDiagnostics(proof) : [])];
  return { target, status: statusOf(diagnostics), files: refused ? [] : result.files, diagnostics, validated: result.validated, ...(result.fidelity ? { fidelity: result.fidelity } : {}), proof };
}

/** The compiler reads files, so the React files stand in a folder of their own while it runs. */
async function throughReact(source: Source, react: AsReact, targets: Target[], options: AnyOptions): Promise<TargetResult[]> {
  const { dir, dispose } = makeTempDir();
  try {
    for (const f of react.files) writeInside(dir, f.path, bytesOf(f));
    const { root, aliases, exact } = source.project;
    const here = Object.fromEntries(Object.entries({ ...aliases, ...exact }).map(([alias, to]) => [alias, to.startsWith(root) ? dir + to.slice(root.length) : to]));
    const { validate, typecheck, webViews, signal } = options;
    const { targets: results } = await compileFile(join(dir, react.entry), { root: dir, aliases: here, targets, validate, typecheck, webViews, signal });
    return results;
  } catch (error) {
    // a message never names our folder
    throw error instanceof Error ? Object.assign(error, { message: errorMessage(error).replaceAll(`${dir}\\`, '').replaceAll(`${toPosix(dir)}/`, '') }) : error;
  } finally {
    await dispose();
  }
}
