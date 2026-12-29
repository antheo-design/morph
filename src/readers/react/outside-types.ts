import * as t from '@babel/types';
import { parseSource } from '../../analyzer/parse.js';
import type { TypeNames } from './types.js';

type Declared = ReturnType<TypeNames>;

/**
 * The types a file can see: its own, and those it imports by a relative path or `@/` alias from another file of the
 * conversion. A type from a package is not looked up; a reader takes nothing from outside the files it is given.
 */
export function outsideTypes(program: t.Program, file: string, files: ReadonlyMap<string, string>): TypeNames {
  const read = new Map<string, Map<string, Declared>>();
  const declaredIn = (body: t.Program, from: string): Map<string, Declared> => {
    const known = read.get(from);
    if (known) return known;
    const types = new Map<string, Declared>();
    read.set(from, types);
    for (const s of body.body) {
      const d = t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s;
      if (t.isTSInterfaceDeclaration(d) || t.isTSTypeAliasDeclaration(d)) types.set(d.id.name, d);
    }
    for (const s of body.body) {
      if (!(t.isImportDeclaration(s) || t.isExportNamedDeclaration(s)) || !s.source) continue;
      const target = fileFor(s.source.value, from, files);
      if (target === null) continue;
      let theirs: Map<string, Declared> | null = null;
      for (const x of s.specifiers) {
        const [name, local] = t.isImportSpecifier(x) ? [nameOf(x.imported), x.local.name] : t.isExportSpecifier(x) ? [x.local.name, nameOf(x.exported)] : [null, ''];
        if (name === null || types.has(local)) continue;
        theirs ??= typesOfFile(target);
        const found = theirs.get(name);
        if (found) types.set(local, found);
      }
    }
    return types;
  };
  const typesOfFile = (path: string): Map<string, Declared> => {
    const known = read.get(path);
    if (known) return known;
    try {
      return declaredIn(parseSource(files.get(path) ?? '', path).program, path);
    } catch {
      // a file that does not parse says nothing here; whoever reads it reports that
      return new Map();
    }
  };
  const own = declaredIn(program, file);
  return (name) => own.get(name);
}

const nameOf = (n: t.Identifier | t.StringLiteral): string => (t.isIdentifier(n) ? n.name : n.value);

/** The file an import stands for among the files given: by its path, or for an `@/` alias by the end of one. */
function fileFor(source: string, from: string, files: ReadonlyMap<string, string>): string | null {
  const ways = ['', '.ts', '.tsx', '.d.ts', '.jsx', '.js', '/index.ts', '/index.tsx'];
  const plain = source.replace(/\.(js|jsx)$/, '');
  if (source.startsWith('.')) {
    const parts = from.replaceAll('\\', '/').split('/').slice(0, -1);
    for (const p of plain.split('/')) {
      if (p === '..') parts.pop();
      else if (p !== '.') parts.push(p);
    }
    const base = parts.join('/');
    for (const path of files.keys()) if (ways.some((w) => path.replaceAll('\\', '/') === base + w)) return path;
    return null;
  }
  if (!/^[@~]\//.test(source)) return null;
  const tail = plain.slice(1);
  for (const path of files.keys()) if (ways.some((w) => path.replaceAll('\\', '/').endsWith(tail + w))) return path;
  return null;
}
