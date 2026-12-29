import type * as t from '@babel/types';
import { childrenOf } from './scope.js';
import type { At } from './types.js';

/** Where a Babel node stands in its file. A node made while reading has no place of its own: it stands where its parts do. */
export function atOf(node: t.Node, file: string): At {
  const first = located(node, 'first');
  const last = located(node, 'last') ?? first;
  if (!first?.loc || !last?.loc) return { file, line: 1, column: 0, endLine: 1, endColumn: 0 };
  return { file, line: first.loc.start.line, column: first.loc.start.column, endLine: last.loc.end.line, endColumn: last.loc.end.column };
}

function located(node: t.Node, which: 'first' | 'last'): t.Node | null {
  if (node.loc) return node;
  const children = childrenOf(node);
  for (const child of which === 'first' ? children : children.reverse()) {
    const found = located(child, which);
    if (found) return found;
  }
  return null;
}

/** `file:line:column`, as an editor opens it (columns count from 1 there). */
export function placeText(at: At): string {
  return `${at.file}:${at.line}:${at.column + 1}`;
}

/** Whether a place is inside another one. */
export function within(inner: At, outer: At): boolean {
  if (inner.file !== outer.file) return false;
  const after = inner.line > outer.line || (inner.line === outer.line && inner.column >= outer.column);
  const before = inner.endLine < outer.endLine || (inner.endLine === outer.endLine && inner.endColumn <= outer.endColumn);
  return after && before;
}
