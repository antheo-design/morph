import * as t from '@babel/types';
import type { Diagnostic } from '../../types.js';
import { resolveLocal, type Project } from '../../analyzer/deps.js';
import { parseSource } from '../../analyzer/parse.js';
import { topLevel, type SourceFile } from './react-libs.js';

interface Statement {
  declares: string[];
  reads: Set<string>;
  start: number;
  end: number;
}

interface FileFacts {
  statements: Statement[];
  /** exported name → the local name it exports */
  exports: Map<string, string>;
  /** local name → where it is imported from (the resolved file and the name there; '*' for a namespace) */
  imports: Map<string, { file: string; name: string }>;
  /** `export * from`, `export { a as b } from`: names this file passes on from another */
  reexports: { file: string; from: string | '*'; as: string | '*' }[];
}

function factsOf(program: t.Program, file: string, project: Project): FileFacts {
  const tops = topLevel(program);
  const statements: Statement[] = program.body.map((stmt, i) => ({ declares: tops[i]?.declares ?? [], reads: tops[i]?.reads ?? new Set(), start: stmt.loc?.start.line ?? 0, end: stmt.loc?.end.line ?? 0 }));
  const exports = new Map<string, string>();
  const imports = new Map<string, { file: string; name: string }>();
  const reexports: FileFacts['reexports'] = [];
  const nameOf = (n: t.Identifier | t.StringLiteral): string => (t.isIdentifier(n) ? n.name : n.value);
  for (const stmt of program.body) {
    if (t.isImportDeclaration(stmt)) {
      const from = resolveLocal(file, stmt.source.value, project);
      if (!from || stmt.importKind === 'type') continue;
      for (const s of stmt.specifiers) {
        if (t.isImportSpecifier(s) && s.importKind === 'type') continue;
        imports.set(s.local.name, { file: from, name: t.isImportSpecifier(s) ? nameOf(s.imported) : t.isImportDefaultSpecifier(s) ? 'default' : '*' });
      }
    } else if (t.isExportAllDeclaration(stmt)) {
      const from = resolveLocal(file, stmt.source.value, project);
      if (from) reexports.push({ file: from, from: '*', as: '*' });
    } else if (t.isExportNamedDeclaration(stmt)) {
      const from = stmt.source ? resolveLocal(file, stmt.source.value, project) : null;
      for (const s of stmt.specifiers) {
        if (!t.isExportSpecifier(s)) continue;
        if (stmt.source) {
          if (from) reexports.push({ file: from, from: s.local.name, as: nameOf(s.exported) });
        } else exports.set(nameOf(s.exported), s.local.name);
      }
      if (stmt.declaration) for (const name of Object.keys(t.getOuterBindingIdentifiers(stmt.declaration))) exports.set(name, name);
    } else if (t.isExportDefaultDeclaration(stmt)) {
      const d = stmt.declaration;
      const local = (t.isFunctionDeclaration(d) || t.isClassDeclaration(d)) && d.id ? d.id.name : t.isIdentifier(d) ? d.name : null;
      exports.set('default', local ?? '\0default');
    }
  }
  return { statements, exports, imports, reexports };
}

/**
 * An error found in a component (or any declaration) of an imported file that nothing the converted file uses reaches,
 * through what it renders, calls or reads (shadcn's `pagination.tsx` imports only `buttonVariants` from `button.tsx`,
 * whose `Button` renders a Radix Slot): that declaration is not converted as it should be, but the converted file does
 * not need it, so it does not refuse the conversion. The error becomes a warning that says so. An error with no line
 * (not attributable to one declaration), in the entry file, or in a file read whole (a namespace or side-effect import)
 * stays an error.
 */
export function sparesUnusedComponents(diagnostics: Diagnostic[], sources: SourceFile[], entry: string, project: Project, fileOf: (diagnosticFile: string) => string | null): void {
  const errors = diagnostics.filter((d) => d.severity === 'error' && d.line !== undefined && d.file);
  if (!errors.length) return;
  const facts = new Map<string, FileFacts>();
  for (const src of sources) {
    if (!src.isCode) continue;
    try {
      facts.set(src.file, factsOf(parseSource(src.code, src.file).program, src.file, project));
    } catch {
      continue;
    }
  }
  /** per file: the statements reached (by index), or 'all' */
  const reached = new Map<string, Set<number> | 'all'>();
  const work: { file: string; name: string | '*' }[] = [{ file: entry, name: '*' }];
  const reach = (file: string, index: number): void => {
    const set = reached.get(file);
    if (set === 'all') return;
    const own = set ?? new Set<number>();
    reached.set(file, own);
    if (own.has(index)) return;
    own.add(index);
    const f = facts.get(file);
    const stmt = f?.statements[index];
    if (!f || !stmt) return;
    for (const name of stmt.reads) {
      // a name this file declares, or one it imports
      f.statements.forEach((s, i) => s.declares.includes(name) && reach(file, i));
      const imp = f.imports.get(name);
      if (imp) work.push({ file: imp.file, name: imp.name });
    }
  };
  const seen = new Set<string>();
  while (work.length) {
    const next = work.pop();
    if (!next) break;
    const key = `${next.file}#${next.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const f = facts.get(next.file);
    if (!f) continue;
    if (next.name === '*') {
      // read whole: every statement, and everything it passes on
      if (reached.get(next.file) !== 'all') {
        f.statements.forEach((_, i) => reach(next.file, i));
        reached.set(next.file, 'all');
      }
      for (const re of f.reexports) work.push({ file: re.file, name: re.from });
      continue;
    }
    const local = f.exports.get(next.name);
    if (local) f.statements.forEach((s, i) => (s.declares.includes(local) || (local === '\0default' && s.declares.length === 0 && s.reads.size > 0)) && reach(next.file, i));
    for (const re of f.reexports) {
      if (re.as === next.name) work.push({ file: re.file, name: re.from });
      else if (re.as === '*' && next.name !== 'default') work.push({ file: re.file, name: next.name });
    }
  }
  for (const d of errors) {
    const file = d.file ? fileOf(d.file) : null;
    if (!file || file === entry) continue;
    const r = reached.get(file);
    if (r === 'all') continue;
    const f = facts.get(file);
    const index = f?.statements.findIndex((s) => d.line !== undefined && s.start <= d.line && d.line <= s.end) ?? -1;
    const stmt = f?.statements[index];
    if (!stmt || !stmt.declares.length || r?.has(index)) continue;
    d.severity = 'warning';
    d.message += ` ${stmt.declares.join(', ')} ${stmt.declares.length === 1 ? 'is' : 'are'} not converted, and the converted file does not use ${stmt.declares.length === 1 ? 'it' : 'them'}.`;
  }
}
