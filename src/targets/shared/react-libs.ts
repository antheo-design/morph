import * as t from '@babel/types';
import type { Diagnostic, WebTarget } from '../../types.js';
import type { ModuleIR } from '../../ir/model.js';
import { classifyImport, resolveLocal, type Project } from '../../analyzer/deps.js';
import { parseSource } from '../../analyzer/parse.js';

const TARGET_NAME: Record<WebTarget, string> = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };

/** One file of the conversion: its absolute path and source (stylesheets and JSON data have no code to read). */
export interface SourceFile {
  file: string;
  code: string;
  isCode: boolean;
}

/** The names each top-level statement of a program declares, and the names it reads (values, not types). */
export function topLevel(program: t.Program): { declares: string[]; reads: Set<string>; exported: string[] }[] {
  return program.body.map((stmt) => {
    const decl = t.isExportNamedDeclaration(stmt) || t.isExportDefaultDeclaration(stmt) ? stmt.declaration : stmt;
    const declares = decl && (t.isDeclaration(decl) || t.isVariableDeclaration(decl)) ? Object.keys(t.getOuterBindingIdentifiers(decl)) : [];
    const exported = t.isExportDefaultDeclaration(stmt) ? ['default', ...declares] : t.isExportNamedDeclaration(stmt) ? [...declares, ...stmt.specifiers.flatMap((s) => (t.isExportSpecifier(s) ? [s.local.name] : []))] : [];
    const reads = new Set<string>();
    const visit = (n: t.Node): void => {
      if (n.type.startsWith('TS')) return;
      if (t.isIdentifier(n) || t.isJSXIdentifier(n)) reads.add(n.name);
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'typeArguments' || key === 'superTypeParameters') continue;
        const value: unknown = Reflect.get(n, key);
        for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) visit(child);
      }
    };
    if (!t.isImportDeclaration(stmt)) visit(stmt);
    return { declares, reads, exported };
  });
}

/**
 * The bindings a React-only library gives a file (`import { Slot } from 'radix-ui'`) have no form in the target: each
 * is replaced by a placeholder of the same name that compiles and renders nothing (`undefined` members, or a function
 * returning `undefined` where the file calls it), so the output never names something undeclared. The file says why
 * with a `react-library` diagnostic. It is an error for the file being converted, and for a file it imports only when
 * it uses what reads the library: importing a plain value (`buttonVariants`, a `cva` object) from a file whose
 * component renders a Radix `Slot` converts that value as it is (a warning names what was left out).
 */
export function stubReactLibraries(modules: Map<string, ModuleIR>, sources: SourceFile[], entry: string, project: Project, target: WebTarget, diagnostics: Diagnostic[]): void {
  // what each file takes from every other file of the conversion, by exported name ('*': everything)
  const takenFrom = new Map<string, Set<string>>();
  const take = (file: string, name: string): void => {
    const set = takenFrom.get(file) ?? new Set<string>();
    set.add(name);
    takenFrom.set(file, set);
  };
  const programs = new Map<string, t.Program>();
  for (const src of sources) {
    if (!src.isCode) continue;
    let program: t.Program;
    try {
      program = parseSource(src.code, src.file).program;
    } catch {
      continue;
    }
    programs.set(src.file, program);
    for (const stmt of program.body) {
      const source = t.isImportDeclaration(stmt) || t.isExportAllDeclaration(stmt) || (t.isExportNamedDeclaration(stmt) && stmt.source) ? stmt.source?.value : undefined;
      const resolved = source ? resolveLocal(src.file, source, project) : null;
      if (!resolved) continue;
      if (t.isImportDeclaration(stmt)) {
        if (stmt.importKind === 'type') continue;
        for (const s of stmt.specifiers) {
          if (t.isImportSpecifier(s)) {
            if (s.importKind !== 'type') take(resolved, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value);
          } else take(resolved, t.isImportDefaultSpecifier(s) ? 'default' : '*');
        }
        if (!stmt.specifiers.length) take(resolved, '*');
      } else if (t.isExportAllDeclaration(stmt)) take(resolved, '*');
      else if (t.isExportNamedDeclaration(stmt)) for (const s of stmt.specifiers) take(resolved, t.isExportSpecifier(s) ? s.local.name : '*');
    }
  }
  for (const [file, mod] of modules) {
    const libs = mod.imports.filter((d) => d.importKind !== 'type' && !resolveLocal(file, d.source.value, project) && classifyImport(d.source.value) === 'react-lib');
    if (!libs.length) continue;
    const locals = new Set(libs.flatMap((d) => d.specifiers.filter((s) => !(t.isImportSpecifier(s) && s.importKind === 'type')).map((s) => s.local.name)));
    const program = programs.get(file);
    // the top-level declarations that read a library binding, directly or through another such declaration
    const tainted = new Set<string>(locals);
    const statements = program ? topLevel(program) : [];
    for (let changed = true; changed; ) {
      changed = false;
      for (const s of statements) {
        if (!s.declares.some((n) => !tainted.has(n)) || ![...s.reads].some((n) => tainted.has(n))) continue;
        for (const n of s.declares) tainted.add(n);
        changed = true;
      }
    }
    const taken = takenFrom.get(file) ?? new Set<string>();
    const exportedTainted = statements.flatMap((s) => s.exported.filter((n) => tainted.has(n) || (n === 'default' && s.declares.some((d) => tainted.has(d)))));
    const used = file === entry || !program || taken.has('*') || exportedTainted.some((n) => taken.has(n));
    const leftOut = [...new Set(statements.flatMap((s) => s.declares.filter((n) => tainted.has(n) && !locals.has(n))))];
    for (const decl of libs) {
      const rel = decl.source.value;
      const message = used
        ? `${rel} is a React-only library with no automatic ${TARGET_NAME[target]} counterpart.`
        : `${rel} is a React-only library with no automatic ${TARGET_NAME[target]} counterpart: ${leftOut.join(', ') || 'what reads it'} ${leftOut.length === 1 ? 'is' : 'are'} not converted (the converted file does not use ${leftOut.length === 1 ? 'it' : 'them'}).`;
      diagnostics.push({ code: 'react-library', severity: used ? 'error' : 'warning', message, file, target, ...(decl.loc ? { line: decl.loc.start.line } : {}) });
    }
    // the names stay declared: a placeholder per binding, so the file compiles and renders nothing there
    const called = new Set<string>();
    if (program) {
      t.traverseFast(program, (n) => {
        if ((t.isCallExpression(n) || t.isNewExpression(n)) && t.isIdentifier(n.callee) && locals.has(n.callee.name)) called.add(n.callee.name);
      });
    }
    mod.imports = mod.imports.filter((d) => !libs.includes(d));
    const stubs = [...locals].map((name) => {
      const id = t.identifier(name);
      let value: t.Expression;
      if (called.has(name)) {
        const rest = t.restElement(t.identifier('_args'));
        rest.typeAnnotation = t.tsTypeAnnotation(t.tsArrayType(t.tsUnknownKeyword()));
        value = t.arrowFunctionExpression([rest], t.identifier('undefined'));
      } else {
        id.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUndefinedKeyword()])));
        value = t.objectExpression([]);
      }
      const stmt = t.variableDeclaration('const', [t.variableDeclarator(id, value)]);
      t.addComment(stmt, 'leading', ` antheo-morph: not converted: ${name} comes from a React-only library (see the react-library diagnostic) `, false);
      return stmt;
    });
    mod.moduleBody.unshift(...stubs);
  }
}
