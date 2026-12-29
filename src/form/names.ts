import * as t from '@babel/types';
import type { FormNode } from './types.js';

/** The neutral calls the form uses for state and markup (see types.ts). `$` keeps them clear of names a reader finds in code. */
export const WRITE = '$write';
export const LATEST = '$latest';
export const MARKUP = '$markup';

export function writeCell(cell: string, value: t.Expression): t.CallExpression {
  return t.callExpression(t.identifier(WRITE), [t.identifier(cell), value]);
}

export function latestOf(cell: string): t.CallExpression {
  return t.callExpression(t.identifier(LATEST), [t.identifier(cell)]);
}

/** Markup as a value inside code. The nodes ride in `extra`, which Babel keeps on clones and never visits by itself. */
export function markupValue(nodes: FormNode[]): t.CallExpression {
  const call = t.callExpression(t.identifier(MARKUP), []);
  call.extra = { markup: nodes };
  return call;
}

/**
 * What code calls a prop. That is its public name, unless JavaScript has no such name: `aria-label` is read as `ariaLabel` and
 * `class` as `classProp`. Every reader follows this one rule, so code that reads the prop is the same code.
 */
export function propLocal(name: string): string {
  if (t.isValidIdentifier(name)) return name;
  const joined = name.replace(/[^A-Za-z0-9_$]+(.)?/g, (_, next: string | undefined) => next?.toUpperCase() ?? '');
  return t.isValidIdentifier(joined) ? joined : `${joined}Prop`;
}

/** The cell and value of a `$write(cell, value)`, or null when the node is anything else. */
export function asWrite(node: t.Node | null | undefined): { cell: string; value: t.Expression } | null {
  if (!t.isCallExpression(node) || !t.isIdentifier(node.callee, { name: WRITE })) return null;
  const [cell, value] = node.arguments;
  return t.isIdentifier(cell) && t.isExpression(value) ? { cell: cell.name, value } : null;
}

/** The cell of a `$latest(cell)`, or null. */
export function asLatest(node: t.Node | null | undefined): string | null {
  if (!t.isCallExpression(node) || !t.isIdentifier(node.callee, { name: LATEST })) return null;
  const cell = node.arguments[0];
  return t.isIdentifier(cell) ? cell.name : null;
}

/** The nodes of a `$markup(…)`, or null. */
export function asMarkup(node: t.Node | null | undefined): FormNode[] | null {
  if (!t.isCallExpression(node) || !t.isIdentifier(node.callee, { name: MARKUP })) return null;
  const nodes = node.extra?.markup;
  return Array.isArray(nodes) ? (nodes as FormNode[]) : null;
}
