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
 * Nothing here executes the sources: compiling only parses them and prints new code.
 */
import type { AnalyzeResult, CompileResult, Diagnostic, Status, Target, TargetResult } from './types.js';
import { makeProject } from './analyzer/deps.js';
import { buildAnalysis } from './analyzer/manifest.js';
import { buildGraph, convertGraph } from './pipeline.js';
import { setFiles, VFS_ROOT } from './browser/vfs.js';
import { extractUi, type ExtractedUi } from './ir/extract-ui.js';
import { MorphError, errorMessage } from './utils/errors.js';

export type { CompileResult, Diagnostic, Status, Target, TargetResult } from './types.js';
export { VFS_ROOT } from './browser/vfs.js';

/** A failure before any target ran (the entry does not parse, a file is missing), safe to show as it is. */
export interface ConvertFailure {
  code: string;
  message: string;
  /** the file and 1-based line, when the message names one */
  file?: string;
  line?: number;
}

export type ConvertOutcome = { ok: true; result: CompileResult; ms: number } | { ok: false; error: ConvertFailure; ms: number };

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
  const at = message.match(/^([\w./@-]+\.[a-z]+): .*?\((\d+):(\d+)\)/);
  return at ? { code, message, file: at[1], line: Number(at[2]) } : { code, message };
}

/** The options of a conversion; none set is the plain conversion. */
export interface ConvertOptions {
  /** slice the entry's component from its app first, as the CLI's `--extract-ui` does (src/ir/extract-ui.ts) */
  extractUi?: boolean;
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
export async function convertSource(files: Record<string, string>, entry: string, targets: readonly Target[], options: ConvertOptions = {}): Promise<ConvertOutcome> {
  const started = performance.now();
  const ms = (): number => Math.round(performance.now() - started);
  try {
    setFiles(files);
    const file = `${VFS_ROOT}/${entry.replace(/^\/+/, '')}`;
    // a web view's props are read by TypeScript's checker, which is not here: what has no native form is an error with its line
    const project = { ...makeProject(file, { root: VFS_ROOT, aliases: { '@/': `${VFS_ROOT}/src/` } }), nativeOnly: true };
    const { nodes, diagnostics: graphDiagnostics } = buildGraph(file, project);
    // the entry itself could not be read or parsed: a failure at its line, as compileFile refuses it, not an output
    // that claims to have passed a compiler with no files in it
    if (!nodes.some((n) => n.file === file)) {
      const reason = graphDiagnostics.find((d) => d.severity === 'error');
      return { ok: false, error: failureFrom(reason?.code ?? 'parse-error', reason?.message ?? `${entry} could not be read.`), ms: ms() };
    }
    const analysis: AnalyzeResult = buildAnalysis(file, nodes, project, graphDiagnostics);
    // extract-UI (opt-in): the entry's component sliced from its app before any target is lowered, as compileFile does
    const extracted = options.extractUi ? sliceOf(file, entry.replace(/^\/+/, ''), nodes, project) : null;
    const results: TargetResult[] = [];
    for (const target of targets) {
      // the Angular compiler is not in the browser build: its output is emitted unchecked, and says so
      const validate = target !== 'angular';
      const { result, still } = await convertGraph(file, target, nodes, project, { validate });
      const notes: Diagnostic[] = [];
      if (!validate) notes.push({ code: 'not-validated-in-browser', severity: 'info', message: 'The Angular compiler does not run in the browser, so this output was not compiled here. The CLI checks it with strict template type-checking.', target });
      if (target === 'react-native' && result.status === 'unsupported') notes.push({ code: 'no-web-view', severity: 'info', message: 'What has no native form can run in a web view inside the app. The CLI writes that; it needs a type checker, which is not in the browser build.', target });
      result.diagnostics = dedupe([...(extracted?.diagnostics ?? []).map((d) => ({ ...d, target })), ...still(graphDiagnostics).map((d) => ({ ...d, target })), ...result.diagnostics, ...notes]);
      if (extracted?.contract) result.files.push(extracted.contract);
      result.status = statusOf(result.diagnostics);
      results.push(result);
    }
    const result: CompileResult = { file: entry, status: worst(results.map((r) => r.status)), analysis, targets: results };
    return { ok: true, result, ms: ms() };
  } catch (error) {
    return { ok: false, error: failureOf(error), ms: ms() };
  } finally {
    setFiles({});
  }
}
