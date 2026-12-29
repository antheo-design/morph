import type { PropKind } from '../prop-kinds.js';

type Kind = PropKind['kinds'] extends ReadonlySet<infer K> ? K : never;
const KINDS = new Set<string>(['boolean', 'string', 'number', 'function', 'array', 'object', 'colour', 'style', 'node', 'any']);

/** `kind('number string')` for a prop that takes either; a word that is no kind is one exact value: `kind("miter round")`. */
export function kind(spec: string): PropKind {
  const parts = spec.split(' ');
  return { kinds: new Set(parts.filter((p) => KINDS.has(p)) as Kind[]), words: new Set(parts.filter((p) => !KINDS.has(p))) };
}

/** A prop table written by hand, for the packages whose types cannot be read prop by prop. */
export const table = (specs: Readonly<Record<string, string>>): Map<string, PropKind> => new Map(Object.entries(specs).map(([name, spec]) => [name, kind(spec)]));
