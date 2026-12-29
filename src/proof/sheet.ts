import type * as t from '@babel/types';
import type { At } from '../form/types.js';
import type { Obligation } from '../form/proof-types.js';
import { placeOf } from './forms.js';
import { type Kit, Unfollowed, whyOpen } from './kit.js';
import { isValueRule, type RuleName } from './rules.js';

export type Place = t.Node | At | null | undefined;

/** What came of looking at one thing that must hold. */
export type Found =
  | { ok: true }
  | { ok: false; sure: boolean; reason: string; react?: Place; output?: Place };

export const OK: Found = { ok: true };
export const differs = (reason: string, react?: Place, output?: Place): Found => ({ ok: false, sure: true, reason, react, output });
export const open = (reason: string, react?: Place, output?: Place): Found => ({ ok: false, sure: false, reason, react, output });

export interface Entry {
  id: string;
  about: Obligation['about'];
  what: string;
  react?: Place;
  output?: Place;
  /** both sides are the same code, so rules that only rewrite expressions were not needed */
  asWritten?: boolean;
}

/** Something a framework does that the checker does not follow yet: a difference in a row it touches is only a doubt. */
export interface Doubt {
  touches(id: string, about: Obligation['about']): boolean;
  because: string;
}

const WORST = { proved: 0, open: 1, differs: 2 } as const;

/** Collects the obligations of one component. */
export class Sheet {
  private readonly rows = new Map<string, Obligation>();
  /** what the proof takes for granted here, one sentence each */
  readonly outside = new Set<string>();

  constructor(
    readonly kit: Kit,
    readonly component: string,
    /** where the component is on each side, for things that have no place of their own */
    private readonly whole: { react: At | null; output: At | null },
    private readonly doubts: readonly Doubt[] = [],
  ) {}

  /**
   * Looks at one thing and writes down what came of it. Something looked at twice under the same id (once for each case
   * of a condition around it) holds only when it held each time.
   */
  check(entry: Entry, look: () => Found): boolean {
    const { value: found, rules } = this.kit.watch((): Found => {
      try {
        const came = look();
        const doubt = !came.ok && came.sure ? this.doubts.find((d) => d.touches(entry.id, entry.about)) : undefined;
        return doubt && !came.ok ? { ...came, sure: false, reason: `${came.reason} ${doubt.because}` } : came;
      } catch (e) {
        if (e instanceof Unfollowed) return open(`${whyOpen(e)}.`);
        throw e;
      }
    });
    const verdict = found.ok ? 'proved' : found.sure ? 'differs' : 'open';
    const place = (own: Place, whole: At | null): At | null => (!own ? whole : 'line' in own ? own : placeOf(own as t.Node, whole));
    const by: RuleName[] = found.ok ? rules.filter((r) => !(entry.asWritten && isValueRule(r))) : [];
    const row: Obligation = {
      id: `${this.component}/${entry.id}`,
      about: entry.about,
      what: entry.what,
      verdict,
      by,
      reason: found.ok ? null : found.reason,
      react: place((!found.ok && found.react) || entry.react, this.whole.react),
      output: place((!found.ok && found.output) || entry.output, this.whole.output),
    };
    this.put(row);
    return found.ok;
  }

  /** An empty sheet of the same component, for looking at something that may be taken back. */
  aside(): Sheet {
    return new Sheet(this.kit, this.component, this.whole, this.doubts);
  }

  /** Takes over what was written on a sheet put aside. */
  take(other: Sheet): void {
    for (const row of other.rows.values()) this.put(row);
    for (const s of other.outside) this.outside.add(s);
  }

  get holds(): boolean {
    return this.worst === 'proved';
  }

  /** The worst of what was found so far. */
  get worst(): Obligation['verdict'] {
    return [...this.rows.values()].reduce<Obligation['verdict']>((w, o) => (WORST[o.verdict] > WORST[w] ? o.verdict : w), 'proved');
  }

  private put(row: Obligation): void {
    const before = this.rows.get(row.id);
    if (!before || WORST[row.verdict] > WORST[before.verdict]) this.rows.set(row.id, row);
    else if (row.verdict === 'proved' && before.verdict === 'proved') before.by = [...new Set([...before.by, ...row.by])];
  }

  has(id: string): boolean {
    return this.rows.has(`${this.component}/${id}`);
  }
  row(id: string): Obligation | undefined {
    return this.rows.get(`${this.component}/${id}`);
  }
  obligations(): Obligation[] {
    return [...this.rows.values()];
  }
}
