/**
 * The worker thread `batch` compiles in (see batch.ts): one file per message, the result posted back. A thread can be
 * terminated in the middle of synchronous code, so a file that never finishes costs its time limit, not the run.
 */
import { parentPort } from 'node:worker_threads';
import type { CompileOptions, CompileResult } from './types.js';
import { compileFile } from './pipeline.js';
import { MorphError, errorMessage } from './utils/errors.js';

export interface CompileRequest {
  id: number;
  file: string;
  options: Omit<CompileOptions, 'signal'>;
}

export type CompileReply = { id: number; result: CompileResult } | { id: number; error: { code: string | null; message: string } };

parentPort?.on('message', (request: CompileRequest) => {
  void compileFile(request.file, request.options).then(
    (result) => parentPort?.postMessage({ id: request.id, result } satisfies CompileReply),
    (error: unknown) => parentPort?.postMessage({ id: request.id, error: { code: error instanceof MorphError ? error.code : null, message: errorMessage(error) } } satisfies CompileReply),
  );
});
