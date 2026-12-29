import * as t from '@babel/types';
import type { At } from '../../form/types.js';

/** Changes to a text by offsets of the text as it was. What stands between them is not touched. */
export class Edits {
  private readonly changes: { start: number; end: number; text: string; order: number }[] = [];
  private readonly lines: number[] = [0];

  constructor(readonly code: string) {
    for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) this.lines.push(i + 1);
  }

  offset(at: Pick<At, 'line' | 'column'>): number {
    return (this.lines[at.line - 1] ?? 0) + at.column;
  }
  /** Two insertions at one place stand in the order they were made. */
  insert(at: number, text: string): void {
    this.replace(at, at, text);
  }
  /** Puts text around a part. What is put around a part inside it later stays inside. */
  around(node: { start?: number | null; end?: number | null }, before: string, after: string): void {
    this.insert(node.start as number, before);
    this.changes.push({ start: node.end as number, end: node.end as number, text: after, order: -this.changes.length - 1 });
  }
  replace(start: number, end: number, text: string): void {
    this.changes.push({ start, end, text, order: this.changes.length });
  }
  toString(): string {
    let out = '';
    let at = 0;
    // what closes at a place stands before what opens there, the last opened closed first
    for (const change of [...this.changes].sort((a, b) => a.start - b.start || a.order - b.order)) {
      out += this.code.slice(at, change.start) + change.text;
      at = change.end;
    }
    return out + this.code.slice(at);
  }
}

/** The declaration a form's place points at (`open = ref(false)`), with the statement it is in. */
export function declarationAt(root: t.Node, start: number): { of: t.VariableDeclarator; statement: t.VariableDeclaration } | null {
  let found: { of: t.VariableDeclarator; statement: t.VariableDeclaration } | null = null;
  t.traverseFast(root, (node) => {
    if (!t.isVariableDeclaration(node)) return;
    const of = node.declarations.find((d) => d.start === start) ?? (node.start === start ? node.declarations[0] : undefined);
    if (of) found ??= { of, statement: node };
  });
  return found;
}

/** The outermost function inside a range: the component itself in `memo(forwardRef((props, ref) => …))`. */
export function functionIn(root: t.Node, start: number, end: number): t.Function | null {
  let found: t.Function | null = null;
  t.traverseFast(root, (node) => {
    if (!t.isFunction(node) || (node.start as number) < start || (node.end as number) > end) return;
    if (!found || (node.start as number) < (found.start as number)) found = node;
  });
  return found;
}

/** An expression without what TypeScript wrote around it. */
export function plainExpression(node: t.Expression | null | undefined): t.Expression | null {
  let at = node ?? null;
  while (at && (t.isTSAsExpression(at) || t.isTSSatisfiesExpression(at) || t.isTSNonNullExpression(at) || t.isTSTypeAssertion(at) || t.isParenthesizedExpression(at))) at = at.expression;
  return at;
}

/**
 * What a call calls, as the module exports it: `R.useState(…)` and `useState(…)` are both `useState` of React. `files`:
 * where the imports may stand, since a component's two script blocks share them.
 */
export function calledFrom(call: t.Expression | null, files: t.File | readonly t.File[], from: string): string | null {
  if (!t.isCallExpression(call)) return null;
  const { callee } = call;
  for (const statement of [files].flat().flatMap((file) => file.program.body)) {
    if (!t.isImportDeclaration(statement) || statement.source.value !== from) continue;
    for (const s of statement.specifiers) {
      if (t.isIdentifier(callee, { name: s.local.name }) && t.isImportSpecifier(s)) return t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.object, { name: s.local.name }) && !t.isImportSpecifier(s) && t.isIdentifier(callee.property)) return callee.property.name;
    }
  }
  return null;
}
