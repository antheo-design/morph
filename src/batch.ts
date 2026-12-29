import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { Worker, type ResourceLimits } from 'node:worker_threads';
import type { BatchEntry, BatchOptions, BatchReport, CompileOptions, CompileResult, Diagnostic, Status, StatusCounts, Target, TargetResult } from './types.js';
import { TARGETS } from './types.js';
import type { CompileReply, CompileRequest } from './batch-worker.js';
import { findProjectRoot } from './analyzer/deps.js';
import { bytesOf, toPosix, writeInside } from './utils/fs-safe.js';
import { errorMessage, MorphError } from './utils/errors.js';
import { worst } from './pipeline.js';
import { runRepair, type AssistOptions } from './ai/repair.js';
import { angularLeftOutReason, missingAngularPackages } from './targets/angular/available.js';

/** The longest one file may take to compile in a batch before it is stopped and reported (`compile-timeout`). */
export const FILE_TIMEOUT = 180_000;

/** The most memory the compiler thread's heap may take, in MB, before the file it is on is tried in a new thread. */
const THREAD_HEAP = 1200;
/** Once the thread holds more than this after a file, in MB and with the waste collected, the next file gets a new thread. */
export const THREAD_FULL = 900;

/** Thrown for a file that ran out of the memory a thread is given. */
class OutOfMemory extends Error {}

/**
 * Compiles one file at a time in a worker thread. A compile is synchronous most of its way, so a promise timer could
 * never stop one that does not finish: a thread can be terminated anywhere. The thread is kept from file to file (its
 * caches stay warm) and replaced after one was stopped or crashed, or once it holds a lot of memory: what a compile keeps
 * for the next (parsed libraries, formatted files, what the target compilers cache themselves) only grows.
 */
export class CompileThread {
  private worker: Worker | null = null;
  private nextId = 1;
  /** how many threads were started, for tests */
  started = 0;

  constructor(
    private readonly heapMb = THREAD_HEAP,
    private readonly fullMb = THREAD_FULL,
  ) {}

  async compile(file: string, options: Omit<CompileOptions, 'signal'>, timeoutMs: number, signal?: AbortSignal): Promise<CompileResult> {
    try {
      return await this.attempt(file, options, timeoutMs, signal, { maxOldGenerationSizeMb: this.heapMb });
    } catch (error) {
      if (!(error instanceof OutOfMemory)) throw error;
      // the limit is there for what builds up from file to file: this one gets a thread of its own, with the memory Node
      // gives any program, before it is called too large
      try {
        return await this.attempt(file, options, timeoutMs, signal);
      } catch (again) {
        if (again instanceof OutOfMemory) throw new MorphError('compile-crash', 'Compiling this file took more memory than there is, so it was stopped.');
        throw again;
      } finally {
        await this.close();
      }
    }
  }

  private attempt(file: string, options: Omit<CompileOptions, 'signal'>, timeoutMs: number, signal?: AbortSignal, resourceLimits?: ResourceLimits): Promise<CompileResult> {
    signal?.throwIfAborted();
    if (!this.worker) this.started++;
    const worker = (this.worker ??= new Worker(new URL('./batch-worker.js', import.meta.url), { workerData: { fullMb: this.fullMb }, ...(resourceLimits ? { resourceLimits } : {}) }));
    const id = this.nextId++;
    return new Promise<CompileResult>((resolvePromise, reject) => {
      const settle = (): void => {
        clearTimeout(timer);
        worker.off('message', onMessage);
        worker.off('error', onError);
        worker.off('exit', onExit);
        signal?.removeEventListener('abort', onAbort);
      };
      const discard = (): void => {
        if (this.worker === worker) this.worker = null;
        void worker.terminate();
      };
      const drop = (error: Error): void => {
        settle();
        discard();
        reject(error);
      };
      const onMessage = (reply: CompileReply): void => {
        if (reply.id !== id) return;
        settle();
        if (reply.full) discard();
        if ('result' in reply) resolvePromise(reply.result);
        else reject(new MorphError(reply.error.code ?? 'compile-crash', reply.error.message));
      };
      const onError = (error: unknown): void => drop(error instanceof Error && 'code' in error && error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? new OutOfMemory() : new MorphError('compile-crash', `The compiler thread failed on this file: ${errorMessage(error)}`));
      const onExit = (code: number): void => drop(new MorphError('compile-crash', `The compiler thread stopped on this file (exit code ${code}).`));
      const onAbort = (): void => drop(signal?.reason instanceof MorphError ? signal.reason : new MorphError('batch-stopped', 'The batch was stopped.'));
      const timer = setTimeout(() => drop(new MorphError('compile-timeout', `Compiling this file took longer than ${Math.round(timeoutMs / 1000)}s, so it was stopped.`)), timeoutMs);
      worker.on('message', onMessage);
      worker.on('error', onError);
      worker.on('exit', onExit);
      signal?.addEventListener('abort', onAbort, { once: true });
      worker.postMessage({ id, file, options } satisfies CompileRequest);
    });
  }

  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    await worker?.terminate();
  }
}

/**
 * A corpus: the sub-folders of a batch's input to compile, read from a JSON file that lists them (`["buttons", "ui"]`),
 * as `include` takes them. The file is the caller's: morph knows no project's folders.
 */
export function readFolderList(file: string): string[] {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(resolve(file), 'utf8'));
  } catch (error) {
    throw new MorphError('bad-corpus', `The corpus file ${file} could not be read as JSON: ${errorMessage(error)}`);
  }
  if (!Array.isArray(value) || !value.length || !value.every((v): v is string => typeof v === 'string' && v.trim() !== '')) {
    throw new MorphError('bad-corpus', `The corpus file ${file} must hold a non-empty JSON array of folder names, relative to the batch's input folder.`);
  }
  return value.map((v) => v.trim());
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      walk(full, out);
    } else if (name.endsWith('.tsx') && !/\.(test|spec|stories)\.tsx$/.test(name)) out.push(full);
  }
}

/** The .tsx files under `input`, limited to `include` sub-folders when given. */
export function collectFiles(input: string, include?: string[], exclude?: string[]): string[] {
  const root = resolve(input);
  const dirs = include?.length ? include.map((d) => join(root, d)) : [root];
  const files: string[] = [];
  for (const dir of dirs) {
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new MorphError('not-found', `No such folder: ${toPosix(relative(process.cwd(), dir))}`);
    walk(dir, files);
  }
  const skip = (exclude ?? []).map((e) => toPosix(join(root, e)) + '/');
  return files.filter((f) => !skip.some((s) => toPosix(f).startsWith(s)));
}

/** `bridged` is counted only in a run with bridge mode on: without it the totals are what they always were. */
function emptyCounts(bridge = false, assisted = false): StatusCounts {
  const counts: StatusCounts = bridge ? { clean: 0, partial: 0, unsupported: 0, bridged: 0 } : { clean: 0, partial: 0, unsupported: 0 };
  // assisted mode (X6): `assisted` is counted only in a run with it on
  if (assisted) counts.assisted = 0;
  return counts;
}

function count(counts: StatusCounts, status: Status): void {
  if (status === 'bridged') counts.bridged = (counts.bridged ?? 0) + 1;
  // assisted mode (X6): counted on its own, never as clean or partial
  else if (status === 'assisted') counts.assisted = (counts.assisted ?? 0) + 1;
  else counts[status]++;
}

/**
 * The targets a batch runs. Targets the caller named are run as named: a missing install is then that target's error,
 * with what to install. With none named, every target is run, except Angular when its optional packages are not
 * installed: counting every file as `unsupported` there would say morph refused the components, when it never tried.
 * The target left out is returned with the reason, and the report carries it.
 */
export function batchTargets(named: readonly Target[] | undefined, missingAngular: readonly string[]): { targets: Target[]; skipped: { target: Target; reason: string }[] } {
  if (named) return { targets: [...named], skipped: [] };
  if (!missingAngular.length) return { targets: [...TARGETS], skipped: [] };
  return { targets: TARGETS.filter((t) => t !== 'angular'), skipped: [{ target: 'angular', reason: angularLeftOutReason(missingAngular) }] };
}

/**
 * Compiles every component file under a folder to every target, optionally writing the output, and reports an honest
 * scorecard: per file and target, clean / partial / unsupported, whether the real compilers accepted the output, and
 * the most common causes. `onResult` is given each file's result as it comes, with the output the report leaves out.
 */
export async function runBatch(
  input: string,
  options: BatchOptions & { assist?: AssistOptions } = {},
  onProgress?: (done: number, total: number, file: string) => void,
  onResult?: (file: string, result: CompileResult) => void,
): Promise<BatchReport> {
  const files = collectFiles(input, options.include, options.exclude);
  const { targets, skipped } = batchTargets(options.targets, options.targets ? [] : missingAngularPackages());
  const root = resolve(options.root ?? findProjectRoot(files[0] ?? join(resolve(input), 'x.tsx')));
  const entries: BatchEntry[] = [];
  const byTarget = Object.fromEntries(TARGETS.map((t) => [t, emptyCounts(options.bridge, options.assist !== undefined)])) as Record<Target, StatusCounts>;
  const allTargets = emptyCounts(options.bridge, options.assist !== undefined);
  const validationFailures = Object.fromEntries(TARGETS.map((t) => [t, 0])) as Record<Target, number>;
  const causes = new Map<string, { code: string; severity: Diagnostic['severity']; count: number; files: Set<string>; example: string }>();
  let done = 0;
  const { signal, fileTimeoutMs, assist, ...compileOptions } = options;
  const thread = new CompileThread();
  try {
    for (const file of files) {
      signal?.throwIfAborted();
      const rel = toPosix(relative(root, file));
      onProgress?.(done, files.length, rel);
      const entryTargets = {} as BatchEntry['targets'];
      let diagnostics: Diagnostic[] = [];
      try {
        const result = await thread.compile(file, { ...compileOptions, root, targets }, fileTimeoutMs ?? FILE_TIMEOUT, signal);
        const settled: TargetResult[] = [];
        for (let tr of result.targets) {
          // assisted mode (X6, opt-in): a refused web target is written by the model only if it passes every gate
          if (assist && tr.status === 'unsupported' && tr.target !== 'react-native') {
            const r = await runRepair(file, { ...assist, target: tr.target, root, ...(compileOptions.aliases ? { aliases: compileOptions.aliases } : {}), ...(compileOptions.typecheck === false ? { typecheck: false } : {}), ...(compileOptions.fonts ? { fonts: compileOptions.fonts } : {}), ...(signal ? { signal } : {}) });
            if (r.accepted) tr = r.result;
          }
          settled.push(tr);
          entryTargets[tr.target] = { status: tr.status, validated: tr.validated, diagnostics: tr.diagnostics.length, ...(tr.fidelity ? { fidelity: tr.fidelity.score } : {}) };
          diagnostics.push(...tr.diagnostics);
          // a file whose output the target's compiler rejected; a file refused before that step is not compiled at all
          // (validated: false) and is counted under its own error, not here
          if (tr.target === 'react-native' ? options.validate !== false && !tr.validated && tr.files.length > 0 : tr.diagnostics.some((d) => d.code === 'validation-failed')) validationFailures[tr.target]++;
          if (options.outDir) for (const f of tr.files) writeInside(join(resolve(options.outDir), tr.target), f.path, bytesOf(f));
        }
        onResult?.(rel, { ...result, targets: settled });
      } catch (error) {
        // a stopped batch ends here; anything else is this file's failure, reported
        signal?.throwIfAborted();
        const d: Diagnostic = { code: error instanceof MorphError ? error.code : 'compile-crash', severity: 'error', message: errorMessage(error), file: rel };
        diagnostics = [d];
        for (const t of targets) entryTargets[t] = { status: 'unsupported', validated: false, diagnostics: 1 };
      }
      const statuses = targets.map((t) => entryTargets[t]?.status ?? 'unsupported');
      // the worst target's status (unsupported, bridged, assisted, partial, clean), as a compile's file status is
      const entry: BatchEntry = { file: rel, status: worst(statuses), targets: entryTargets, diagnostics };
      entries.push(entry);
      for (const t of targets) count(byTarget[t], entryTargets[t]?.status ?? 'unsupported');
      count(allTargets, entry.status);
      for (const d of diagnostics) {
        if (d.severity === 'info') continue;
        const key = `${d.severity}:${d.code}`;
        const c = causes.get(key) ?? { code: d.code, severity: d.severity, count: 0, files: new Set<string>(), example: d.message };
        c.count++;
        c.files.add(rel);
        causes.set(key, c);
      }
      done++;
    }
  } finally {
    await thread.close();
  }
  onProgress?.(done, files.length, '');
  const topCauses = [...causes.values()]
    .sort((a, b) => b.files.size - a.files.size || b.count - a.count)
    .slice(0, 30)
    .map((c) => ({ code: c.code, severity: c.severity, count: c.count, files: c.files.size, example: c.example }));
  return {
    generatedAt: new Date().toISOString(),
    root: '.',
    dirs: options.include ?? [toPosix(relative(root, resolve(input)))],
    totals: { files: files.length, byTarget, allTargets, validationFailures },
    topCauses,
    entries,
    ...(skipped.length ? { skippedTargets: skipped } : {}),
  };
}


/** A batch report small enough to keep in git: totals, top causes, and per file its statuses and diagnostic codes. */
export interface BatchSummary extends Omit<BatchReport, 'entries'> {
  entries: (Omit<BatchEntry, 'diagnostics'> & { codes: Partial<Record<Target | 'all', string[]>> })[];
}

export function summarizeReport(report: BatchReport): BatchSummary {
  const entries = report.entries.map(({ diagnostics, ...entry }) => {
    const codes: Partial<Record<Target | 'all', string[]>> = {};
    for (const d of diagnostics) {
      if (d.severity === 'info') continue;
      // diagnostics of the analysis (no target) apply to every target
      const list = (codes[d.target ?? 'all'] ??= []);
      if (!list.includes(d.code)) list.push(d.code);
    }
    return { ...entry, codes };
  });
  return { ...report, entries };
}
