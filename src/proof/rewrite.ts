import type * as t from '@babel/types';
import type { FormNode } from '../form/types.js';

/**
 * A copy of a form or a part of one in which some code is written another way. `by` gives what stands in for a node, or
 * null to look inside it. Whatever nothing was changed in is shared with the original, which stays as it is.
 */
export function rewritten<T extends object>(root: T, by: (node: t.Node) => t.Node | null): T {
  const go = (x: unknown): unknown => {
    if (typeof x !== 'object' || x === null || x instanceof Map || x instanceof Set) return x;
    if (Array.isArray(x)) {
      const out = x.map(go);
      return out.every((v, i) => v === x[i]) ? x : out;
    }
    const put = typeof (x as t.Node).type === 'string' ? by(x as t.Node) : null;
    if (put) return put;
    let copy: Record<string, unknown> | null = null;
    for (const [key, v] of Object.entries(x)) {
      if (key === 'loc' || key === 'at' || typeof v !== 'object' || v === null) continue;
      // babel keeps brackets and raw text in `extra`; markup that code holds rides there too (names.ts)
      const w = key === 'extra' ? markupIn(v as { markup?: FormNode[] }, go) : go(v);
      if (w !== v) (copy ??= { ...x })[key] = w;
    }
    return copy ?? x;
  };
  return go(root) as T;
}

function markupIn(extra: { markup?: FormNode[] }, go: (x: unknown) => unknown): object {
  const markup = extra.markup && go(extra.markup);
  return markup === extra.markup ? extra : { ...extra, markup };
}
