/**
 * The worker thread `batch` compiles in (see batch.ts): one file per message, the result posted back. A thread can be
 * terminated in the middle of synchronous code, so a file that never finishes costs its time limit, not the run.
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { CompileOptions, CompileResult } from './types.js';
import { compileFile } from './pipeline.js';
import { MorphError, errorMessage } from './utils/errors.js';
import { holdsMoreThan } from './utils/held-memory.js';

export interface CompileRequest {
  id: number;
  file: string;
  options: Omit<CompileOptions, 'signal'>;
}

/** The answer for one file, and whether the thread now holds more than it may, so the next file needs a new one. */
export type CompileReply = { id: number; full: boolean } & ({ result: CompileResult } | { error: { code: string | null; message: string } });

const { fullMb } = workerData as { fullMb: number };

async function answer({ id, file, options }: CompileRequest): Promise<void> {
  let outcome: { result: CompileResult } | { error: { code: string | null; message: string } };
  try {
    outcome = { result: await compileFile(file, options) };
  } catch (error) {
    outcome = { error: { code: error instanceof MorphError ? error.code : null, message: errorMessage(error) } };
  }
  parentPort?.postMessage({ id, full: await holdsMoreThan(fullMb), ...outcome } satisfies CompileReply);
}

parentPort?.on('message', (request: CompileRequest) => void answer(request));
