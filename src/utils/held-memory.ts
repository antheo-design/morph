/** This thread's heap in use, in bytes: what it holds, and what nothing refers to any more but is not collected yet. */
const heapInUse = (): number => process.memoryUsage().heapUsed;

/**
 * Whether this thread's own heap holds more than so many MB. The heap in use right after a compile says little: V8
 * collects as late as it can, so most of it is waste (1250 MB in use, 340 MB held, on a middling component). So past the
 * limit the waste is collected first, which takes a few tenths of a second, and what is left is what the thread holds.
 */
export async function holdsMoreThan(limitMb: number): Promise<boolean> {
  const limit = limitMb * 2 ** 20;
  if (heapInUse() <= limit) return false;
  await collect();
  return heapInUse() > limit;
}

/** One full collection of this thread's heap. V8's own `gc()` needs a flag that is set for the whole process; this does not. */
async function collect(): Promise<void> {
  try {
    const { Session } = await import('node:inspector');
    const session = new Session();
    session.connect();
    try {
      await new Promise<void>((done, fail) => session.post('HeapProfiler.collectGarbage', (error) => (error ? fail(error) : done())));
    } finally {
      session.disconnect();
    }
  } catch {
    // a Node built or run without the inspector: the heap in use then stands for what is held, which errs on the safe side
    return;
  }
}
