/** One thing due at a time. */
interface Task {
  id: number;
  at: number;
  /** repeats every so many milliseconds */
  every: number | null;
  run: () => void;
  /** touches no React state (a step of an animation), so React need not be told */
  quiet: boolean;
}

/** Milliseconds between two frames of a 60 Hz screen, as timers count them. */
export const FRAME = 16;

/** 1 January 2026, 09:00 UTC: every render starts at the same moment, so what it shows does not change by the day. */
const START = Date.UTC(2026, 0, 1, 9);

/**
 * The time a rendered component lives in. It stands still until a test moves it, so a timer, an animation or a debounce
 * is read exactly when it matters and nothing waits for real.
 */
export class Clock {
  /** milliseconds since the render began */
  elapsed = 0;
  private readonly tasks = new Map<number, Task>();
  private last = 0;

  /** The wall clock of the phone. */
  now(): number {
    return START + this.elapsed;
  }

  after(ms: number, run: () => void, options: { every?: boolean; quiet?: boolean } = {}): number {
    const wait = Number.isFinite(ms) && ms > 0 ? ms : 0;
    const id = ++this.last;
    this.tasks.set(id, { id, at: this.elapsed + wait, every: options.every ? Math.max(1, wait) : null, run, quiet: options.quiet ?? false });
    return id;
  }

  /** On the next frame, counted from the start so every caller of one frame is due together. */
  frame(run: (time: number) => void, quiet = false): number {
    const next = (Math.floor(this.elapsed / FRAME) + 1) * FRAME;
    return this.after(next - this.elapsed, () => run(this.elapsed), { quiet });
  }

  cancel(id: unknown): void {
    if (typeof id === 'number') this.tasks.delete(id);
  }

  /** How many timers wait. */
  get pending(): number {
    return this.tasks.size;
  }

  /**
   * Moves time on, stopping at every moment something is due: `at` is given the work of that moment, in the order it
   * was asked for, and whether React has to hear of it.
   */
  async advance(ms: number, at: (work: () => void, quiet: boolean) => Promise<void> | void): Promise<void> {
    const end = this.elapsed + ms;
    for (;;) {
      let due: Task | null = null;
      for (const task of this.tasks.values()) if (task.at <= end && (!due || task.at < due.at)) due = task;
      if (!due) break;
      this.elapsed = Math.max(this.elapsed, due.at);
      const moment = this.elapsed;
      const now = [...this.tasks.values()].filter((t) => t.at <= moment).sort((a, b) => a.at - b.at || a.id - b.id);
      const work = (): void => {
        for (const task of now) {
          if (!this.tasks.has(task.id)) continue; // cancelled by one before it
          if (task.every === null) this.tasks.delete(task.id);
          else task.at = moment + task.every;
          task.run();
        }
      };
      await at(work, now.every((t) => t.quiet));
    }
    this.elapsed = end;
  }
}
