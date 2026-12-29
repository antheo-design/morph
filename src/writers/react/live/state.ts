import type * as t from '@babel/types';

/**
 * What is known of the values some code sees, at one place in it.
 *
 * In React a function sees the values of its render. In Vue, Svelte and Angular it sees the values of now. The two differ
 * after a write that came before in the same go, and in code that runs when its render is over: after an `await`, in a timer,
 * a promise, a listener. `pending` is what was written and not yet rendered, `later` is true once time has passed. Where ways
 * meet, whatever holds on one of them is kept, so a read that is called fresh is fresh on all.
 */
export interface State {
  pending: ReadonlyMap<string, Pending>;
  later: boolean;
}

/**
 * Writes not rendered yet: the calls in the same function that made them, or null when some other function did. `sure`: on
 * every way here. `waited`: time has passed since, so someone else may have written after them.
 */
export interface Pending {
  by: ReadonlySet<t.CallExpression> | null;
  sure: boolean;
  waited: boolean;
}

export const FRESH: State = { pending: new Map(), later: false };
export const LATER: State = { pending: new Map(), later: true };

/** The state after somebody else wrote these. */
export function written(s: State, cells: Iterable<string>): State {
  const pending = new Map(s.pending);
  for (const cell of cells) pending.set(cell, UNKNOWN);
  return pending.size === s.pending.size && [...pending].every(([k, v]) => s.pending.get(k)?.by === v.by) ? s : { ...s, pending };
}

/** Written by another function, perhaps. */
const UNKNOWN: Pending = { by: null, sure: false, waited: false };

export const waited = (s: State): State => ({ later: true, pending: new Map([...s.pending].map(([cell, p]) => [cell, { ...p, waited: true }])) });

export const elsewhere = (cells: Iterable<string>): State => written(FRESH, cells);

/** A state as another function sees it: the writes were not its own. */
export const outside = (s: State): State => ({ ...s, pending: new Map([...s.pending].map(([cell]) => [cell, UNKNOWN])) });

/** Where two ways meet: what holds on either. */
export function join(a: State, b: State): State {
  if (a === b) return a;
  const pending = new Map<string, Pending>();
  for (const cell of new Set([...a.pending.keys(), ...b.pending.keys()])) {
    const [x, y] = [a.pending.get(cell), b.pending.get(cell)];
    pending.set(cell, x && y ? { by: x.by && y.by && new Set([...x.by, ...y.by]), sure: x.sure && y.sure, waited: x.waited || y.waited } : { ...(x ?? y)!, sure: false });
  }
  return { pending, later: a.later || b.later };
}

/** As `join`, for any number of ways; null is one that does not get here. */
export function meet(states: readonly (State | null)[]): State | null {
  return states.reduce<State | null>((all, s) => (all && s ? join(all, s) : (all ?? s)), null);
}

export function same(a: State, b: State): boolean {
  if (a === b) return true;
  if (a.later !== b.later || a.pending.size !== b.pending.size) return false;
  return [...a.pending].every(([cell, x]) => {
    const y = b.pending.get(cell);
    return y !== undefined && x.sure === y.sure && x.waited === y.waited && (x.by === null ? y.by === null : y.by !== null && x.by.size === y.by.size && [...x.by].every((w) => y.by!.has(w)));
  });
}
