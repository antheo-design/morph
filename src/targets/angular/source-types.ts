import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type * as t from '@babel/types';
import type { WebContext } from '../shared/module.js';

/**
 * TypeScript's type for an identifier of the React source, found by its position: the checker's view of a name React
 * left to inference (a loop row's item, a destructured field). A copy of an identifier (markup of a component written in
 * place of its use, say) has lost its offset but keeps its line and column, which locate it as well. Null when the
 * checker cannot say, or when the node is not an identifier of this file as written (a node the compiler made up or moved
 * in from another file).
 */
export function sourceTypes(ctx: WebContext, write: (type: t.TSType) => t.TSType): (id: t.Identifier) => t.TSType | null {
  let source: string | null = null;
  let lines: number[] | null = null;
  const own = resolve(ctx.sourceFile);
  return (id) => {
    if (!ctx.oracle) return null;
    try {
      source ??= ctx.project.rewritten?.get(ctx.sourceFile) ?? ctx.project.answers?.text(ctx.sourceFile) ?? readFileSync(ctx.sourceFile, 'utf8');
    } catch {
      return null;
    }
    let start = id.start;
    if (start == null) {
      const loc = id.loc;
      if (!loc || !loc.filename || resolve(loc.filename) !== own) return null;
      if (!lines) {
        lines = [0];
        for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) lines.push(i + 1);
      }
      const line = lines[loc.start.line - 1];
      if (line === undefined) return null;
      start = line + loc.start.column;
    }
    const after = source.charAt(start + id.name.length);
    if (source.slice(start, start + id.name.length) !== id.name || /[\w$]/.test(after)) return null;
    const type = ctx.oracle.typeAt(ctx.sourceFile, start);
    return type ? write(type) : null;
  };
}
