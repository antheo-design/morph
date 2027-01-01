/**
 * @antheo/morph in the browser: compiles sources handed over as strings, with no disk and no network. The sources sit
 * in an in-memory file system (browser/vfs.ts) that the build's node:fs and node:path shims read, so the compiler
 * runs unchanged: the same graph, emitters, Prettier and the real Vue and Svelte compilers.
 *
 * What differs from Node, and is said in the result:
 * - Angular output is emitted but not compiled (the Angular compiler needs @angular typings from node_modules):
 *   it carries `validated: false` and an info diagnostic saying so.
 * - TypeScript's checker (the type oracle) is not bundled: types the source does not write down come out as the
 *   emitters' written fallbacks, as when the oracle has no answer.
 * - React Native output is not type checked and has no web views, for the same reason. Tailwind is the one Morph carries; a
 *   configuration file or a plugin is code, so it is not run, and the result says so.
 *
 * - extract-UI (the CLI's `--extract-ui`, option `extractUi`) needs TypeScript's checker for the type of every prop it
 *   lifts. The checker is a second script the worker loads on demand (browser/shims/ts-slice.ts); without it the file
 *   converts as it does without the option, with a `ui-extract-skipped` note.
 *
 * The rest is the compiler's own: a component may be written in Vue, Svelte or Angular too (src/any), Proof compares each
 * result with the source it was given (src/proof), and a component is opened from and saved to a .morph file (src/morph-file).
 *
 * Nothing here executes the sources: compiling only parses them and prints new code.
 */
import type { AnalyzeResult, Diagnostic, ProjectOptions, Status, Target, TargetResult } from './types.js';
import { convertAny, frameworkOf, proveConversion, proveMorph, type AnyTarget, type Compared } from './any/index.js';
import { makeProject } from './analyzer/deps.js';
import { buildAnalysis } from './analyzer/manifest.js';
import { buildGraph, convertGraph } from './pipeline.js';
import { setFiles, VFS_ROOT } from './browser/vfs.js';
import { extractUi, type ExtractedUi } from './ir/extract-ui.js';
import type { FormSource } from './form/types.js';
import { compileUnpacked } from './morph-file/convert.js';
import { openMorph, reactOf, saveMorph } from './morph-file/index.js';
import { MorphError, errorMessage } from './utils/errors.js';

export type { Diagnostic, Status, Target, TargetResult } from './types.js';
export type { AnyTarget, Compared, ComparedPart } from './any/index.js';
export { VFS_ROOT } from './browser/vfs.js';

/** A failure before any target ran (the entry does not parse, a file is missing), safe to show as it is. */
export interface ConvertFailure {
  code: string;
  message: string;
  /** the file and 1-based line, when the message names one */
  file?: string;
  line?: number;
}

/** One target's result, with what Proof says of it: null when it was not asked for, or nothing was written to compare. */
export interface ConvertedTarget extends Omit<TargetResult, 'target'> {
  target: AnyTarget;
  proof: Compared | null;
}

export interface Converted {
  file: string;
  /** what the source is written in */
  framework: FormSource;
  status: Status;
  /** what the source is made of; React alone is analysed */
  analysis: AnalyzeResult | null;
  targets: ConvertedTarget[];
}

export type ConvertOutcome = { ok: true; result: Converted; ms: number } | { ok: false; error: ConvertFailure; ms: number };

/** A .morph file as the React files it holds, by path; `notes` say what a page cannot show. */
export type OpenOutcome = { ok: true; files: Record<string, string>; entry: string; savedBy: string; notes: string[] } | { ok: false; error: ConvertFailure };

/** The text of a .morph file, or every reason the component cannot be kept exactly. */
export type SaveOutcome = { ok: true; text: string; notes: Diagnostic[] } | { ok: false; refused: Diagnostic[] };

function statusOf(diagnostics: Diagnostic[]): Status {
  if (diagnostics.some((d) => d.severity === 'error')) return 'unsupported';
  if (diagnostics.some((d) => d.severity === 'warning')) return 'partial';
  return 'clean';
}

function worst(statuses: Status[]): Status {
  if (statuses.includes('unsupported')) return 'unsupported';
  if (statuses.includes('partial')) return 'partial';
  return 'clean';
}

function dedupe(list: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return list.filter((d) => {
    const key = `${d.code}|${d.severity}|${d.file ?? ''}|${d.line ?? ''}|${d.target ?? ''}|${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Babel's "(12:4)" and Svelte's "12:4" positions, read back out of a failure message. */
function failureOf(error: unknown): ConvertFailure {
  return failureFrom(error instanceof MorphError ? error.code : 'internal-error', errorMessage(error));
}

function failureFrom(code: string, text: string): ConvertFailure {
  const message = text.replaceAll(`${VFS_ROOT}/`, '');
  const at = message.match(/^([\w./@-]+\.[a-z]+): .*?\((\d+):(\d+)\)/) ?? message.match(/^([\w./@-]+\.[a-z]+):(\d+):(\d+): /);
  return at ? { code, message, file: at[1], line: Number(at[2]) } : { code, message };
}

/** The options of a conversion; none set is the plain conversion. */
export interface ConvertOptions {
  /** slice the entry's component from its app first, as the CLI's `--extract-ui` does (src/ir/extract-ui.ts) */
  extractUi?: boolean;
  /** compare each result with the source, as the CLI's `convert` does; not with extract-UI, which changes the component on purpose */
  prove?: boolean;
  /** the .morph file the sources were opened from and still are: it holds answers of its project that they do not */
  morph?: string;
}

const PROJECT: ProjectOptions = { root: VFS_ROOT, aliases: { '@/': `${VFS_ROOT}/src/` } };

/** What the browser build cannot check of a target, said with its result. */
function notChecked(target: AnyTarget, status: Status): Diagnostic[] {
  if (target === 'angular') return [{ code: 'not-validated-in-browser', severity: 'info', message: 'The Angular compiler does not run in the browser, so this output was not compiled here. The CLI checks it with strict template type-checking.', target }];
  if (target === 'react-native' && status === 'unsupported') return [{ code: 'no-web-view', severity: 'info', message: 'What has no native form can run in a web view inside the app. The CLI writes that; it needs a type checker, which is not in the browser build.', target }];
  return [];
}

/** The slice, or the note saying why there is none: whatever the checker or the slice could not do leaves the file as it was. */
function sliceOf(entry: string, rel: string, nodes: Parameters<typeof extractUi>[1], project: Parameters<typeof extractUi>[2]): ExtractedUi | null {
  try {
    return extractUi(entry, nodes, project);
  } catch (error) {
    const message = `--extract-ui did not slice this file: ${errorMessage(error)}. It converts as it does without the option.`;
    return { component: '', lifted: [], contract: null, diagnostics: [{ code: 'ui-extract-skipped', severity: 'info', message, file: rel }] };
  }
}

/**
 * Compiles `entry` (a path relative to the virtual root, as `src/button.tsx`) and the local files it imports from
 * `files` to each target. `@/` imports resolve to `src/`, as in a Next.js project.
 */
export async function convertSource(files: Record<string, string>, entry: string, targets: readonly AnyTarget[], options: ConvertOptions = {}): Promise<ConvertOutcome> {
  const started = performance.now();
  const ms = (): number => Math.round(performance.now() - started);
  try {
    setFiles(files);
    const path = entry.replace(/^\/+/, '');
    const framework = frameworkOf(path, files[path] ?? '') ?? 'react';
    const made = options.morph !== undefined ? await fromMorph(options.morph, asTargets(targets)) : framework === 'react' ? await fromReact(path, asTargets(targets), options) : await fromAny(path, framework, targets);
    if ('code' in made) return { ok: false, error: made, ms: ms() };
    return { ok: true, result: { ...made, status: worst(made.targets.map((r) => r.status)) }, ms: ms() };
  } catch (error) {
    return { ok: false, error: failureOf(error), ms: ms() };
  } finally {
    setFiles({});
  }
}

type Made = Omit<Converted, 'status'>;

const asTargets = (targets: readonly AnyTarget[]): Target[] => targets.filter((t): t is Target => t !== 'react');

async function fromReact(entry: string, targets: readonly Target[], options: ConvertOptions): Promise<Made | ConvertFailure> {
  const file = `${VFS_ROOT}/${entry}`;
  // a web view's props are read by TypeScript's checker, which is not here: what has no native form is an error with its line
  const project = { ...makeProject(file, PROJECT), nativeOnly: true };
  const { nodes, diagnostics: graphDiagnostics } = buildGraph(file, project);
  // the entry itself could not be read or parsed: a failure at its line, as compileFile refuses it, not an output
  // that claims to have passed a compiler with no files in it
  if (!nodes.some((n) => n.file === file)) {
    const reason = graphDiagnostics.find((d) => d.severity === 'error');
    return { ...failureFrom(reason?.code ?? 'parse-error', reason?.message ?? `${entry} could not be read.`), ...(reason?.line ? { file: reason.file ?? entry, line: reason.line } : {}) };
  }
  const analysis: AnalyzeResult = buildAnalysis(file, nodes, project, graphDiagnostics);
  // extract-UI (opt-in): the entry's component sliced from its app before any target is lowered, as compileFile does
  const extracted = options.extractUi ? sliceOf(file, entry, nodes, project) : null;
  const results: TargetResult[] = [];
  for (const target of targets) {
    // the Angular compiler is not in the browser build: its output is emitted unchecked, and says so
    const { result, still } = await convertGraph(file, target, nodes, project, { validate: target !== 'angular' });
    result.diagnostics = dedupe([...(extracted?.diagnostics ?? []).map((d) => ({ ...d, target })), ...still(graphDiagnostics).map((d) => ({ ...d, target })), ...result.diagnostics, ...notChecked(target, result.status)]);
    if (extracted?.contract) result.files.push(extracted.contract);
    result.status = statusOf(result.diagnostics);
    results.push(result);
  }
  const proofs = options.prove && !options.extractUi ? await proveConversion(file, results, PROJECT) : [];
  return { file: entry, framework: 'react', analysis, targets: results.map((r, i) => ({ ...r, proof: proofs[i] ?? null })) };
}

/** A Vue, Svelte or Angular component, by way of React (src/any); each result is held against the source it was given. */
async function fromAny(entry: string, framework: FormSource, targets: readonly AnyTarget[]): Promise<Made> {
  const results: ConvertedTarget[] = [];
  for (const target of targets) {
    if (target === framework) continue;
    const { targets: made } = await convertAny(`${VFS_ROOT}/${entry}`, { ...PROJECT, targets: [target], validate: target !== 'angular', typecheck: false, webViews: false });
    for (const r of made) results.push({ ...r, diagnostics: dedupe([...r.diagnostics, ...notChecked(target, r.status)]) });
  }
  return { file: entry, framework, analysis: null, targets: results };
}

/** An opened .morph file, with the answers it carries. Lines are those of the React the page shows, which is written from it. */
async function fromMorph(text: string, targets: Target[]): Promise<Made> {
  const morph = openMorph(text);
  const results: TargetResult[] = [];
  let analysis: AnalyzeResult | null = null;
  for (const target of targets) {
    const { result } = await compileUnpacked(morph, [target], { validate: target !== 'angular', typecheck: false, webViews: false });
    analysis ??= result.analysis;
    results.push(...result.targets.map((r) => ({ ...r, diagnostics: dedupe([...r.diagnostics, ...notChecked(target, r.status)]) })));
  }
  const proofs = await proveMorph(morph, results);
  return { file: morph.entry, framework: 'react', analysis, targets: results.map((r, i) => ({ ...r, proof: proofs[i] ?? null })) };
}

/** Opens a .morph file. Nothing in it is run: it holds code as data, and what comes back is that code as text. */
export async function openSource(text: string): Promise<OpenOutcome> {
  try {
    const morph = openMorph(text);
    const { react, refused } = await reactOf(morph);
    const [first] = refused;
    if (first) return { ok: false, error: { code: first.code, message: first.message, file: first.at.file, line: first.at.line } };
    const files = Object.fromEntries([...react, ...morph.others.map((o) => [o.path, o.text] as const)]);
    const notes = morph.assets.length ? [`${morph.assets.map((a) => a.path).join(', ')} ${morph.assets.length > 1 ? 'are' : 'is'} in the file too, and not shown here.`] : [];
    return { ok: true, files, entry: morph.entry, savedBy: morph.savedBy, notes };
  } catch (error) {
    return { ok: false, error: failureOf(error) };
  }
}

/** Saves a React component and the files it imports as one .morph file, or says why it cannot be kept exactly. */
export async function saveSource(files: Record<string, string>, entry: string): Promise<SaveOutcome> {
  try {
    setFiles(files);
    const { text, refused, notes } = await saveMorph(`${VFS_ROOT}/${entry.replace(/^\/+/, '')}`, PROJECT, { webViews: false });
    return text === null ? { ok: false, refused } : { ok: true, text, notes };
  } catch (error) {
    const { code, message, file, line } = failureOf(error);
    return { ok: false, refused: [{ code, severity: 'error', message, ...(file ? { file } : {}), ...(line ? { line } : {}) }] };
  } finally {
    setFiles({});
  }
}
