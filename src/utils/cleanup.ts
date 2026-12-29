import { mkdtempSync, rmSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The prefix of every temporary folder morph creates. */
const TEMP_PREFIX = 'antheo-morph-';
/** A temporary folder: the prefix and the six characters `mkdtemp` adds (the font cache, `antheo-morph-fonts`, is none). */
const TEMP_NAME = new RegExp(`^${TEMP_PREFIX}[A-Za-z0-9]{6}$`);
/** A temporary folder this old belongs to no run that is still going: the longest one takes minutes. */
const LEFT_BEHIND_MS = 24 * 60 * 60 * 1000;

interface Task {
  name: string;
  /** the normal, awaited cleanup */
  run: () => Promise<void> | void;
  /** a synchronous last resort for process exit (kill a process, remove a folder) */
  sync?: () => void;
}

/**
 * Every browser, server and temporary folder morph opens registers here. Each is closed by the `finally` of the code
 * that opened it; if the process is interrupted (SIGINT, SIGTERM) or exits first, the registry closes whatever is left.
 */
class CleanupRegistry {
  private readonly tasks = new Map<number, Task>();
  private nextId = 1;
  private listening = false;
  private readonly onSignal = (signal: NodeJS.Signals): void => {
    void this.runAll().finally(() => {
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  };
  private readonly onExit = (): void => {
    this.runAllSync();
  };

  /**
   * Registers a cleanup; the returned function runs it now and unregisters it once it succeeded. Calls made while it
   * runs share that run. A cleanup that fails stays registered and rethrows: the next call, or process exit (with the
   * synchronous fallback), tries it again, so a folder that could not be removed is never silently forgotten.
   */
  add(name: string, run: () => Promise<void> | void, sync?: () => void): () => Promise<void> {
    const id = this.nextId++;
    this.tasks.set(id, sync ? { name, run, sync } : { name, run });
    this.listen();
    let running: Promise<void> | null = null;
    const attempt = async (): Promise<void> => {
      const task = this.tasks.get(id);
      if (!task) return;
      try {
        await task.run();
        this.tasks.delete(id);
      } finally {
        this.unlistenIfIdle();
      }
    };
    return () => {
      running ??= attempt().finally(() => {
        running = null;
      });
      return running;
    };
  }

  get size(): number {
    return this.tasks.size;
  }

  /** Runs every registered cleanup, newest first; failures are collected and rethrown together. */
  async runAll(): Promise<void> {
    const entries = [...this.tasks.entries()].reverse();
    const failures: string[] = [];
    for (const [id, task] of entries) {
      // a task leaves the registry only once it has run: if the process exits meanwhile, its sync fallback still runs
      try {
        await task.run();
        this.tasks.delete(id);
      } catch (error) {
        this.tasks.delete(id);
        failures.push(`${task.name}: ${error instanceof Error ? error.message : String(error)}`);
        try {
          task.sync?.();
        } catch (syncError) {
          failures.push(`${task.name} (sync): ${syncError instanceof Error ? syncError.message : String(syncError)}`);
        }
      }
    }
    this.unlistenIfIdle();
    if (failures.length) throw new Error(`Cleanup failed: ${failures.join('; ')}`);
  }

  /** Synchronous fallbacks only, for process exit, where nothing can be awaited. */
  runAllSync(): void {
    const entries = [...this.tasks.values()].reverse();
    this.tasks.clear();
    for (const task of entries) {
      try {
        task.sync?.();
      } catch {
        // exiting: there is nobody left to report to, and the next task must still run
        continue;
      }
    }
    this.unlistenIfIdle();
  }

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    process.once('SIGINT', this.onSignal);
    process.once('SIGTERM', this.onSignal);
    process.once('exit', this.onExit);
  }

  private unlistenIfIdle(): void {
    if (!this.listening || this.tasks.size > 0) return;
    this.listening = false;
    process.removeListener('SIGINT', this.onSignal);
    process.removeListener('SIGTERM', this.onSignal);
    process.removeListener('exit', this.onExit);
  }
}

/** The one registry for the whole process. */
export const cleanup = new CleanupRegistry();

/** Removes the temporary folders of runs that were killed outright, which runs no cleanup. One it cannot remove is left. */
export async function sweepTempDirs(parent = tmpdir()): Promise<void> {
  const names = await readdir(parent).catch((): string[] => []);
  for (const name of names) {
    if (!TEMP_NAME.test(name)) continue;
    const dir = join(parent, name);
    const found = await stat(dir).catch(() => null);
    if (found?.isDirectory() && Date.now() - found.mtimeMs > LEFT_BEHIND_MS) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

let swept = false;

/** Creates `<tmp>/antheo-morph-*`, registered for removal; the returned function removes it. */
export function makeTempDir(): { dir: string; dispose: () => Promise<void> } {
  if (!swept) {
    swept = true;
    void sweepTempDirs();
  }
  const dir = mkdtempSync(join(tmpdir(), TEMP_PREFIX));
  const remove = (): void => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  const dispose = cleanup.add(`temp ${dir}`, remove, remove);
  return { dir, dispose };
}
