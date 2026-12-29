/**
 * The thread the server's tools run in (see tool-thread.ts): one call per message, its answer posted back. Its stdout
 * and stderr go to the server's log, never to the protocol's stdout.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { cleanup } from '../utils/cleanup.js';
import { MorphError, errorMessage } from '../utils/errors.js';
import { holdsMoreThan } from '../utils/held-memory.js';
import { runTool } from './tools.js';
import type { JsonObject, ToolName, ToolOutput } from './common.js';

export type ToolMessage = { id: number; tool: ToolName; args: JsonObject } | { cancel: number } | { close: true };

/** The answer to one call. */
export type ToolAnswer = { id: number } & ({ output: ToolOutput } | { error: { code: string | null; message: string } });
/**
 * What the thread says of itself: that it heard a cancel (so its event loop turns, and no call is stuck in synchronous
 * code), or that it holds more memory than it may while no call runs.
 */
export type ToolNotice = { notice: 'heard' | 'full' };
export type ToolReply = ToolAnswer | ToolNotice;

const { root, fullMb } = workerData as { root: string; fullMb: number };
const running = new Map<number, { stop: AbortController; ended: Promise<void> }>();

const cancelled = (): MorphError => new MorphError('cancelled', 'The call was cancelled.');

async function call(id: number, tool: ToolName, args: JsonObject, signal: AbortSignal): Promise<void> {
  let answer: { output: ToolOutput } | { error: { code: string | null; message: string } };
  try {
    answer = { output: await runTool(tool, root, args, signal) };
  } catch (error) {
    answer = { error: { code: error instanceof MorphError ? error.code : null, message: errorMessage(error) } };
  }
  running.delete(id);
  parentPort?.postMessage({ id, ...answer } satisfies ToolReply);
  if (!running.size && (await holdsMoreThan(fullMb))) parentPort?.postMessage({ notice: 'full' } satisfies ToolReply);
}

/** Stops every call, waits until each has closed what it opened, and ends the thread. */
async function close(): Promise<void> {
  const calls = [...running.values()];
  for (const { stop } of calls) stop.abort(cancelled());
  await Promise.all(calls.map(({ ended }) => ended));
  // what could not be closed is tried once more, at once, as the thread exits (utils/cleanup)
  await cleanup.runAll().catch(() => undefined);
  process.exit(0);
}

parentPort?.on('message', (message: ToolMessage) => {
  if ('close' in message) void close();
  else if ('cancel' in message) {
    running.get(message.cancel)?.stop.abort(cancelled());
    parentPort?.postMessage({ notice: 'heard' } satisfies ToolReply);
  } else {
    const stop = new AbortController();
    running.set(message.id, { stop, ended: call(message.id, message.tool, message.args, stop.signal) });
  }
});
