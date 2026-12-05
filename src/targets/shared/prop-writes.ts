import * as t from '@babel/types';
import type { ComponentIR } from '../../ir/model.js';

/**
 * The props a component assigns to (`if (typeof tooltip === 'string') tooltip = { children: tooltip }`), with the line
 * of the first write. React re-runs that code on every render, so the write normalises each new value the parent
 * passes; neither a Vue prop (read-only) nor a Svelte prop (written once, then replaced by the parent's next value)
 * keeps that.
 */
export function propWrites(comp: ComponentIR): { name: string; line: number | undefined }[] {
  const found = new Map<string, number | undefined>();
  const isProp = (n: t.Node): string | null => {
    const name = t.isIdentifier(n) ? comp.refs.get(n) : undefined;
    return name && comp.bindings.get(name)?.kind === 'prop' ? name : null;
  };
  const seen = new Set<unknown>();
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) return value.forEach(visit);
    if (!t.isNode(value)) return Object.values(value).forEach(visit);
    t.traverseFast(value, (n) => {
      const target = t.isAssignmentExpression(n) ? n.left : t.isUpdateExpression(n) ? n.argument : null;
      const name = target ? isProp(target) : null;
      if (name && !found.has(name)) found.set(name, n.loc?.start.line);
    });
  };
  visit([comp.items, comp.template, comp.fragments]);
  return [...found].map(([name, line]) => ({ name, line }));
}
