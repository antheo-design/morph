import { statSync, watch, type FSWatcher } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileStamp } from '../utils/freshness.js';

/**
 * Tells when one of some files has changed, once for what happens together. The folders are watched, not the files,
 * because many editors save by putting a new file in the old one's place; and what the system tells is only a hint, so a
 * file counts as changed when it is another one than it was. Where the system tells nothing (a network drive, a full table
 * of watchers), a look every second does.
 */
export class FileWatch {
  private readonly folders = new Map<string, FSWatcher | null>();
  private files = new Map<string, string | null>();
  private readonly look: NodeJS.Timeout;
  private soon: NodeJS.Timeout | null = null;
  private readonly empty = new Set<string>();

  constructor(
    private readonly changed: (files: string[]) => void,
    /** how long it waits for more after the first sign, ms: an editor that saves all writes several files */
    private readonly wait = 15,
    every = 1000,
  ) {
    this.look = setInterval(() => this.check(), every);
    this.look.unref();
  }

  /** Watches these files from now on, and no others. */
  set(files: readonly string[]): void {
    const before = this.files;
    this.files = new Map(files.map((file) => resolve(file)).map((file) => [file, before.has(file) ? (before.get(file) ?? null) : fileStamp(file)]));
    const wanted = new Set([...this.files.keys()].map((file) => dirname(file)));
    for (const [folder, watcher] of this.folders) {
      if (wanted.has(folder)) continue;
      watcher?.close();
      this.folders.delete(folder);
    }
    for (const folder of wanted) if (!this.folders.has(folder)) this.folders.set(folder, this.open(folder));
  }

  close(): void {
    clearInterval(this.look);
    if (this.soon) clearTimeout(this.soon);
    for (const watcher of this.folders.values()) watcher?.close();
    this.folders.clear();
    this.files.clear();
  }

  private open(folder: string): FSWatcher | null {
    try {
      const watcher = watch(folder, () => {
        this.soon ??= setTimeout(() => {
          this.soon = null;
          this.check();
        }, this.wait);
      });
      watcher.on('error', () => watcher.close()); // the folder is gone, say: the look every second goes on
      return watcher;
    } catch {
      return null;
    }
  }

  private check(): void {
    const changed: string[] = [];
    let halfway = false;
    for (const [file, before] of this.files) {
      const now = fileStamp(file);
      if (now === before) {
        this.empty.delete(file);
        continue;
      }
      // many programs empty a file and then write it: what is empty is looked at once more before it is believed
      if (!this.empty.has(file) && isEmpty(file)) {
        this.empty.add(file);
        halfway = true;
        continue;
      }
      this.empty.delete(file);
      this.files.set(file, now);
      changed.push(file);
    }
    if (halfway) this.soon ??= setTimeout(() => ((this.soon = null), this.check()), 80);
    if (changed.length) this.changed(changed);
  }
}

function isEmpty(file: string): boolean {
  try {
    return statSync(file).size === 0;
  } catch {
    return true; // gone for the moment in which another file takes its place
  }
}
