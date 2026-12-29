import type { FormUnit } from '../form/types.js';

/** One object of a form replaced by others: none takes it out of the list it stands in. */
export interface Change {
  target: object;
  put: readonly object[];
}

/**
 * A copy of a form with one object in it changed. Only what leads to the object is copied, so the copy shares the rest
 * with the form it was made from, and that form stays as it is. Null when the object is not in the form.
 */
export function changed(unit: FormUnit, { target, put }: Change): FormUnit | null {
  let found = false;
  const go = (x: unknown): unknown => {
    if (typeof x !== 'object' || x === null) return x;
    if (x === target) {
      if (put.length !== 1) throw new Error('only something in a list can be taken out or become several');
      found = true;
      return put[0];
    }
    if (Array.isArray(x)) {
      let same = true;
      const out = x.flatMap((v: unknown) => {
        if (v === target) {
          found = true;
          same = false;
          return put;
        }
        const w = found ? v : go(v);
        same &&= w === v;
        return [w];
      });
      return same ? x : out;
    }
    if (x instanceof Map) return x;
    let copy: Record<string, unknown> | null = null;
    for (const [key, v] of Object.entries(x)) {
      // where a node stands says nothing about what it does, and babel links comments and brackets from there
      if (found || key === 'loc' || key === 'at' || key === 'extra' || typeof v !== 'object' || v === null) continue;
      const w = go(v);
      if (w !== v) (copy ??= { ...x })[key] = w;
    }
    return copy ?? x;
  };
  const out = go(unit) as FormUnit;
  return found ? out : null;
}
