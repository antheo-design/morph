import * as t from '@babel/types';
import type { ModuleIR, TNode } from './model.js';
import type { TypeOracle } from './oracle.js';

/**
 * A module table of elements read by a key computed at run time (`{ICONS[kind]}`, also through a component's function
 * that picks it, `iconOf(s.kind)`) is lowered as one branch per entry (`kind === 'trace'`, `kind === 'model'`…). A
 * table may hold more entries than the key's type allows (`Record<SpanKind | 'trace', ReactNode>` read with a
 * `SpanKind`): such a branch can never be taken, and a strict type check refuses its comparison ("This comparison
 * appears to be unintentional because the types 'SpanKind' and '"trace"' have no overlap"). The branches whose literal
 * the key's type (where React wrote the key) cannot hold are left out here; a key whose type is not a union of
 * literals keeps every branch.
 */
const PICKS = new WeakMap<object, t.Expression>();

/** The `if` node picks a table entry by `key` (as written in the source, with its location). */
export function markPickedKey(node: object, key: t.Expression): void {
  PICKS.set(node, key);
}

export function prunePickedKeys(mod: ModuleIR, oracle: TypeOracle): void {
  const visit = (n: TNode): void => {
    switch (n.type) {
      case 'if': {
        for (const b of n.branches) b.children.forEach(visit);
        const key = PICKS.get(n);
        if (!key?.loc) return;
        const allowed = oracle.literalValues(mod.file, key.loc);
        if (!allowed) return;
        const kept = n.branches.filter((b) => {
          const lit = t.isBinaryExpression(b.test) ? b.test.right : null;
          return !(t.isStringLiteral(lit) || t.isNumericLiteral(lit)) || allowed.has(lit.value);
        });
        if (kept.length && kept.length < n.branches.length) n.branches = kept;
        return;
      }
      case 'element':
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
        n.children.forEach(visit);
        return;
      case 'slot':
        n.fallback.forEach(visit);
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach(visit);
        return;
      default:
        return;
    }
  };
  for (const c of mod.components) {
    visit(c.template);
    for (const f of c.fragments) visit(f.template);
  }
}
