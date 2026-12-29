import { statSync } from 'node:fs';

/**
 * How a long-lived process (the MCP server, a batch, an editor's session) keeps what it cached about the disk honest.
 * A cached answer is trusted for the length of one compile and checked again in the next: a package can be upgraded, a
 * tsconfig edited or a file added between two conversions, never usefully in the middle of one.
 */
let compile = 0;

/** A conversion begins (its files are about to be read): whatever is cached about the disk is checked again on use. */
export function startCompile(): void {
  compile++;
}

/** The conversion a cached answer belongs to. */
export function currentCompile(): number {
  return compile;
}

/** Answers that last one conversion: asked again, on use, in the next. */
export class CompileCache<V> {
  private readonly answers = new Map<string, V>();
  private compile = -1;

  get(key: string, ask: () => V): V {
    if (this.compile !== compile) {
      this.answers.clear();
      this.compile = compile;
    }
    const hit = this.answers.get(key);
    if (hit !== undefined || this.answers.has(key)) return hit as V;
    const answer = ask();
    this.answers.set(key, answer);
    return answer;
  }
}

/**
 * What says a file is still the one that was read: its times, size and identity; `absent` when there is no such file.
 * The change time is part of it because package managers set the modification time (Yarn gives every file of every
 * version the same one). Null when the file system keeps no times (the browser build), so nothing can be trusted.
 */
export function fileStamp(file: string): string | null {
  try {
    const st = statSync(file, { throwIfNoEntry: false });
    if (!st) return 'absent';
    return typeof st.mtimeMs === 'number' ? `${st.mtimeMs}|${st.ctimeMs}|${st.size}|${st.ino}` : null;
  } catch {
    // a file system that throws for a missing entry (the browser build's), or a path that cannot be read
    return 'absent';
  }
}
