/** Calls `stop` with the signal's reason when it aborts, at once if it already has. The returned function stops listening. */
export function onAbort(signal: AbortSignal | undefined, stop: (reason: unknown) => void): () => void {
  if (!signal) return () => undefined;
  if (signal.aborted) {
    stop(signal.reason);
    return () => undefined;
  }
  const listener = (): void => stop(signal.reason);
  signal.addEventListener('abort', listener, { once: true });
  return () => signal.removeEventListener('abort', listener);
}

/**
 * A place where long work can be stopped: rejects with the signal's reason once it has aborted. A compile is synchronous
 * most of its way, and an abort asked for from outside (a message to this thread, a timer) is heard only when the event
 * loop turns, so it is given a turn here. Nothing waits when there is no signal.
 */
export async function checkpoint(signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return;
  // two turns: the first may come before the loop has looked for new messages, the second comes after
  await new Promise<void>((done) => setImmediate(() => setImmediate(done)));
  signal.throwIfAborted();
}

/** The promise's result, or a rejection with the signal's reason as soon as it aborts: for work that takes no signal itself. */
export async function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  let release = (): void => undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (release = onAbort(signal, reject)))]);
  } finally {
    release();
  }
}
