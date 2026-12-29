import { createHash } from 'node:crypto';

/** What an entry takes besides its value: its key (a sha256 in hex) and the map's own bookkeeping, in bytes. */
const ENTRY = 200;

/**
 * Results kept for the life of the process, within a limit in bytes: past it, the ones used longest ago go first. (A
 * limit in entries says nothing about memory, a file may be 200 bytes or 200 KB; and dropping everything at the limit
 * throws away the shared files every next entry needs.) Keys are digests, so what a result was made from is not kept.
 */
export class BoundedCache<V> {
  /** oldest use first: a Map keeps the order its keys were set in */
  private readonly entries = new Map<string, { value: V; bytes: number }>();
  private held = 0;

  constructor(
    private readonly limit: number,
    /** the bytes a value takes */
    private readonly weigh: (value: V) => number,
  ) {}

  /** The bytes held now. */
  get bytes(): number {
    return this.held;
  }

  /** The entry's value, boxed (a value may itself be null or undefined); undefined when there is none. */
  get(key: string): { value: V } | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(key: string, value: V): void {
    this.drop(key);
    const bytes = ENTRY + this.weigh(value);
    // one value larger than the whole limit would push out everything else and then itself
    if (bytes > this.limit) return;
    this.entries.set(key, { value, bytes });
    this.held += bytes;
    for (const oldest of this.entries.keys()) {
      if (this.held <= this.limit) break;
      this.drop(oldest);
    }
  }

  private drop(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.held -= entry.bytes;
  }
}

/** The bytes a string takes in memory at most: two a character. */
export const textBytes = (text: string): number => text.length * 2;

/** A key for what a result was made from. Each part is preceded by its length, so no two lists of parts read the same. */
export function contentKey(...parts: string[]): string {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(`${part.length}:`).update(part);
  return hash.digest('hex');
}
