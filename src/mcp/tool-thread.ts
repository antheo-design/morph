import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';
import { THREAD_FULL } from '../batch.js';
import { onAbort } from '../utils/abort.js';
import { cleanup } from '../utils/cleanup.js';
import { MorphError, errorMessage } from '../utils/errors.js';
import type { JsonObject, ToolName, ToolOutput } from './common.js';
import type { ToolMessage, ToolReply } from './tool-worker.js';

/** How long the thread is kept with no call running: the next call then finds the libraries it reads parsed. */
const IDLE_MS = 5 * 60_000;
/** How long a cancelled call may take to stop before a thread that runs nothing else is ended under it. */
const CANCEL_GRACE_MS = 10_000;
/**
 * After how many such times in a row without a sign of life the thread is ended whatever else it runs: silent for that
 * long (a minute), it is in code that does not end, and every other call in it waits behind that code for good. The
 * longest silence measured in a call that does end was 10 s, one step of a component that takes 53 s to convert.
 */
const SILENT_GRACES = 6;
/** How long a thread told to close may take to close what its calls opened. */
const CLOSE_GRACE_MS = 10_000;

export interface ToolThreadOptions {
  root: string;
  /** where each line the thread prints goes */
  log: (line: string) => void;
  idleMs?: number;
  /** once the thread holds more than this after a call, in MB, the next call gets a new thread */
  fullMb?: number;
  cancelGraceMs?: number;
  /** the thread's program, for tests */
  entry?: URL;
}

interface Call {
  signal: AbortSignal;
  resolve: (output: ToolOutput) => void;
  reject: (reason: unknown) => void;
}

interface Thread {
  worker: Worker;
  calls: Map<number, Call>;
  /** how many messages have come from it */
  heard: number;
  /** why it ended, for the calls that ended with it; null when it was told to close */
  fault: MorphError | null;
  /** settles once the thread has ended, however it did */
  gone: Promise<void>;
  /** asks it to stop its calls and close what they opened, and waits for it to end */
  close: () => Promise<void>;
}

/**
 * Runs the server's tools in a worker thread. Compiling is synchronous most of its way, so in the server's own thread a
 * message (a ping, a cancel) would wait until the component is done. What a compile keeps for the next one (parsed
 * libraries, formatted files) makes a later call faster and holds hundreds of MB: the thread ends, and gives them back,
 * once no call has come for a while or when it holds a lot. Calls run side by side in the one thread.
 */
export class ToolThread {
  private thread: Thread | null = null;
  private idle: NodeJS.Timeout | undefined;
  private nextId = 1;
  /** how many threads were started, for tests */
  started = 0;

  constructor(private readonly options: ToolThreadOptions) {}

  /** Whether a thread is alive, for tests. */
  get alive(): boolean {
    return this.thread !== null;
  }

  /** One call. Once the signal aborts, the call is stopped where it is; it rejects when what it opened is closed. */
  async run(tool: ToolName, args: JsonObject, signal: AbortSignal): Promise<ToolOutput> {
    signal.throwIfAborted();
    const thread = (this.thread ??= this.open());
    clearTimeout(this.idle);
    thread.worker.ref();
    const id = this.nextId++;
    let watch: NodeJS.Timeout | undefined;
    let release = (): void => undefined;
    try {
      return await new Promise<ToolOutput>((resolve, reject) => {
        thread.calls.set(id, { signal, resolve, reject });
        thread.worker.postMessage({ id, tool, args } satisfies ToolMessage);
        release = onAbort(signal, () => (watch = this.stop(thread, id)));
      });
    } finally {
      clearInterval(watch);
      release();
    }
  }

  /**
   * Tells a cancelled call to stop, and tells it again each time its grace has passed. It then goes with its thread, once
   * that costs no other call (all are cancelled) or once the others are lost anyway (the thread is stuck, see
   * SILENT_GRACES). The caller clears the timer when the call has ended.
   */
  private stop(thread: Thread, id: number): NodeJS.Timeout {
    let heard = 0;
    let silent = 0;
    const tell = (): void => {
      heard = thread.heard;
      thread.worker.postMessage({ cancel: id } satisfies ToolMessage);
    };
    tell();
    return setInterval(() => {
      silent = thread.heard === heard ? silent + 1 : 0;
      const alone = [...thread.calls.values()].every((call) => call.signal.aborted);
      if (!alone && silent < SILENT_GRACES) return tell();
      thread.fault ??= new MorphError('tool-stopped', 'This call shared a thread with one that was cancelled and did not stop. Nothing had moved in that thread for a while, so it was ended, and this call with it. Call again.');
      // (the next call must not be given to a thread on its way out)
      if (this.thread === thread) this.thread = null;
      void thread.worker.terminate();
    }, this.options.cancelGraceMs ?? CANCEL_GRACE_MS);
  }

  /** Stops every call and ends the thread. */
  async close(): Promise<void> {
    if (this.thread) await this.end(this.thread);
  }

  private open(): Thread {
    this.started++;
    const worker = new Worker(this.options.entry ?? new URL('./tool-worker.js', import.meta.url), { workerData: { root: this.options.root, fullMb: this.options.fullMb ?? THREAD_FULL }, stdout: true, stderr: true });
    for (const input of [worker.stdout, worker.stderr]) createInterface({ input }).on('line', this.options.log);
    const calls = new Map<number, Call>();
    const gone = new Promise<void>((done) => {
      worker.once('exit', () => {
        if (this.thread === thread) this.thread = null;
        const error = thread.fault ?? new MorphError('tool-stopped', 'The server stopped before this call ended.');
        for (const call of calls.values()) call.reject(call.signal.aborted ? call.signal.reason : error);
        calls.clear();
        done();
        void thread.close();
      });
    });
    worker.on('error', (error: unknown) => {
      const full = error instanceof Error && 'code' in error && error.code === 'ERR_WORKER_OUT_OF_MEMORY';
      thread.fault = full ? new MorphError('tool-memory', 'This call took more memory than there is, so it was stopped.') : new MorphError('tool-crash', `This call failed: ${errorMessage(error)}`);
    });
    worker.on('message', (reply: ToolReply) => {
      thread.heard++;
      if ('notice' in reply) {
        // (a call posted meanwhile keeps the thread: it is measured again after that one)
        if (reply.notice === 'full' && !calls.size && this.thread === thread) void this.end(thread);
        return;
      }
      const call = calls.get(reply.id);
      calls.delete(reply.id);
      if ('output' in reply) call?.resolve(reply.output);
      else call?.reject(reply.error.code === null ? new Error(reply.error.message) : new MorphError(reply.error.code, reply.error.message));
      if (!calls.size) this.rest(thread);
    });
    // an interrupted server (Ctrl+C) closes what its calls opened: a thread gets no signal of its own
    const close = cleanup.add('mcp tools', async () => {
      worker.ref();
      worker.postMessage({ close: true } satisfies ToolMessage);
      const timer = setTimeout(() => void worker.terminate(), CLOSE_GRACE_MS);
      await gone;
      clearTimeout(timer);
    });
    const thread: Thread = { worker, calls, heard: 0, fault: null, gone, close };
    return thread;
  }

  /** No call is running: the thread keeps nothing waiting for it, and ends after a while. */
  private rest(thread: Thread): void {
    thread.worker.unref();
    if (this.thread === thread) this.idle = setTimeout(() => void this.end(thread), this.options.idleMs ?? IDLE_MS).unref();
  }

  private async end(thread: Thread): Promise<void> {
    clearTimeout(this.idle);
    if (this.thread === thread) this.thread = null;
    await thread.close();
  }
}
