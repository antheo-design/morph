import * as t from '@babel/types';
import { basename, dirname, relative } from 'node:path';
import { resolveLocal, type Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { toPosix } from '../utils/fs-safe.js';
import { changed, type Change } from './changes.js';

const isHookName = (name: string): boolean => /^use[A-Z]/.test(name);
export const nameOf = (node: t.Identifier | t.StringLiteral): string => (t.isIdentifier(node) ? node.name : node.value);

/** What a file imports from a package, by the names it has here. */
export function importsFrom(program: t.Program, source: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const s of program.body) {
    if (!t.isImportDeclaration(s) || s.source.value !== source) continue;
    for (const one of s.specifiers) names.set(one.local.name, t.isImportSpecifier(one) ? nameOf(one.imported) : 'default');
  }
  return names;
}

/** Names for what a step writes into a file: `of` is what a package exports, imported when the file does not yet. */
export function importedNames(code: string, program: t.Program): { of: (wanted: string, from: string, isType?: boolean, alsoFrom?: string, as?: string) => string; fresh: (base: string) => string; change: () => Change } {
  const taken = new Set(code.match(/[\w$]+/g));
  const made = new Map<string, { local: string; text: string }>();
  const fresh = (base: string): string => {
    let name = base;
    for (let n = 2; taken.has(name); n++) name = `${base}${n}`;
    taken.add(name);
    return name;
  };
  return {
    fresh,
    of(wanted, from, isType = false, alsoFrom = from, as = wanted) {
      for (const source of [from, alsoFrom]) for (const [local, one] of importsFrom(program, source)) if (one === wanted) return local;
      const key = `${from} ${wanted}`;
      const local = made.get(key)?.local ?? fresh(as);
      made.set(key, { local, text: `import { ${isType ? 'type ' : ''}${local === wanted ? wanted : `${wanted} as ${local}`} } from '${from}'; ` });
      return local;
    },
    change: () => ({ start: 0, end: 0, text: [...made.values()].map((one) => one.text).join('') }),
  };
}

/** How a file names another one of the project. */
export const pathBetween = (from: string, to: string): string => toPosix(relative(dirname(from), to)).replace(/\.\w+$/, '').replace(/^(?!\.)/, './');

/** Where a name that is imported from a file is declared, through the files that only pass it on; null when that is not a file of the project. */
export function declaredIn(file: string, name: string, programOf: (file: string) => t.Program | null, project: Project, seen = new Set<string>()): { file: string; name: string } | null {
  const program = seen.has(file) ? null : programOf(file);
  if (!program) return null;
  seen.add(file);
  const further = (source: string, wanted: string): { file: string; name: string } | null => {
    const next = resolveLocal(file, source, project);
    return next ? declaredIn(next, wanted, programOf, project, seen) : null;
  };
  for (const s of program.body) {
    if (!t.isExportNamedDeclaration(s) || s.declaration) continue;
    const said = s.specifiers.find((one) => t.isExportSpecifier(one) && nameOf(one.exported) === name) as t.ExportSpecifier | undefined;
    if (!said) continue;
    if (s.source) return further(s.source.value, said.local.name);
    for (const i of program.body) {
      const from = t.isImportDeclaration(i) ? i.specifiers.find((one) => one.local.name === said.local.name) : undefined;
      if (from && t.isImportDeclaration(i)) return t.isImportNamespaceSpecifier(from) ? null : further(i.source.value, t.isImportSpecifier(from) ? nameOf(from.imported) : 'default');
    }
    return { file, name: said.local.name };
  }
  if (program.body.some((s) => t.isExportNamedDeclaration(s) && s.declaration && name in t.getBindingIdentifiers(s.declaration, false, true))) return { file, name };
  const main = name === 'default' ? program.body.find((s) => t.isExportDefaultDeclaration(s))?.declaration : undefined;
  if (t.isIdentifier(main)) return { file, name: main.name };
  if ((t.isFunctionDeclaration(main) || t.isClassDeclaration(main)) && main.id) return { file, name: main.id.name };
  for (const s of program.body) {
    const found = t.isExportAllDeclaration(s) && name !== 'default' ? further(s.source.value, name) : null;
    if (found) return found;
  }
  return null;
}

/**
 * Hooks that are the default of their file, by the names they have: a hook of a project is known by its file and its name.
 *
 *     export default function useCart() { … }      export function useCart() { … }
 *     import useBasket from './useCart'           import { useCart as useBasket } from './useCart'
 *     export { default } from './useCart'         export { useCart } from './useCart'
 */
export function defaultHooksOut(nodes: readonly GraphNode[], project: Project): { nodes: GraphNode[]; project: Project } | null {
  const programs = new Map(nodes.filter((node) => !node.css && !node.data && /\bdefault\b|\bimport\s+use[A-Z]/.test(node.code)).map((node) => [node.file, parseSource(node.code, node.file).program]));
  const names = new Map<string, string>();
  for (const [file, program] of programs) {
    const name = defaultHook(program, file);
    if (name) names.set(file, name);
  }
  if (!names.size) return null;
  /** The hook that stands behind the default of the file a statement names. */
  const behind = (file: string, source: string): string | undefined => {
    const from = resolveLocal(file, source, project);
    return from ? names.get(from) : undefined;
  };
  for (let size = 0; size !== names.size; ) {
    size = names.size;
    for (const [file, program] of programs)
      for (const s of program.body) {
        if (!t.isExportNamedDeclaration(s) || !s.source || names.has(file) || !s.specifiers.some((one) => t.isExportSpecifier(one) && nameOf(one.exported) === 'default' && one.local.name === 'default')) continue;
        const name = behind(file, s.source.value);
        if (name) names.set(file, name);
      }
  }
  const rewritten = new Map(project.rewritten);
  const out = nodes.map((node) => {
    const program = programs.get(node.file);
    const own = program ? named(node, program, names.get(node.file), (source) => behind(node.file, source)) : [];
    if (!own.length) return node;
    const code = changed(node.code, own);
    rewritten.set(node.file, code);
    return { ...node, code };
  });
  return { nodes: out, project: { ...project, rewritten } };
}

/** The name of the hook a file has as its default; one without a name is called what its file is. */
function defaultHook(program: t.Program, file: string): string | null {
  for (const s of program.body) {
    if (t.isExportNamedDeclaration(s) && !s.source) {
      const said = s.specifiers.find((one) => t.isExportSpecifier(one) && nameOf(one.exported) === 'default') as t.ExportSpecifier | undefined;
      if (said && isHookName(said.local.name)) return said.local.name;
    }
    if (!t.isExportDefaultDeclaration(s)) continue;
    const { declaration } = s;
    if (t.isIdentifier(declaration)) return isHookName(declaration.name) ? declaration.name : null;
    if (t.isFunctionDeclaration(declaration) && declaration.id) return isHookName(declaration.id.name) ? declaration.id.name : null;
    if (t.isClassDeclaration(declaration) || t.isTSInterfaceDeclaration(declaration)) return null;
    const name = basename(file).replace(/\.\w+$/, '').replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
    return isHookName(name) ? name : null;
  }
  return null;
}

/** The changes that give a file's default hook, and those it takes from others, their names. */
function named(node: GraphNode, program: t.Program, own: string | undefined, behind: (source: string) => string | undefined): Change[] {
  const changes: Change[] = [];
  const spanOf = (n: t.Node): { start: number; end: number } => ({ start: n.start ?? 0, end: n.end ?? 0 });
  const textOf = (n: t.Node): string => node.code.slice(n.start ?? 0, n.end ?? 0);
  const isExported = (name: string): boolean => program.body.some((s) => t.isExportNamedDeclaration(s) && (s.declaration ? name in t.getBindingIdentifiers(s.declaration, false, true) : s.specifiers.some((one) => t.isExportSpecifier(one) && nameOf(one.exported) === name)));
  for (const s of program.body) {
    if (own && t.isExportDefaultDeclaration(s)) {
      const { declaration } = s;
      const isNamed = t.isFunctionDeclaration(declaration) && declaration.id;
      if (t.isIdentifier(declaration)) changes.push({ ...spanOf(s), text: isExported(own) ? '' : `export { ${own} };` });
      else changes.push({ start: s.start ?? 0, end: declaration.start ?? 0, text: isNamed ? 'export ' : `export const ${own} = ` });
      continue;
    }
    if (t.isExportNamedDeclaration(s) && s.specifiers.length) {
      const name = s.source ? behind(s.source.value) : undefined;
      const texts = s.specifiers.map((one) => {
        if (!t.isExportSpecifier(one)) return textOf(one);
        const local = one.local.name === 'default' && name ? name : one.local.name;
        const as = nameOf(one.exported) === 'default' && own ? own : nameOf(one.exported);
        // `export { useCart, useCart as default }` says the same name twice now
        const isTwice = as === own && nameOf(one.exported) === 'default' && isExported(own);
        return local === one.local.name && as === nameOf(one.exported) ? textOf(one) : isTwice ? '' : local === as ? local : `${local} as ${as}`;
      });
      if (texts.some((text, i) => text !== textOf(s.specifiers[i]!))) changes.push({ ...spanOf(s), text: texts.some(Boolean) ? `export { ${texts.filter(Boolean).join(', ')} }${s.source ? ` from ${textOf(s.source)}` : ''};` : '' });
      continue;
    }
    if (!t.isImportDeclaration(s) || s.importKind === 'type') continue;
    const name = behind(s.source.value);
    if (!name || !s.specifiers.some((one) => t.isImportDefaultSpecifier(one) || (t.isImportSpecifier(one) && nameOf(one.imported) === 'default'))) continue;
    if (s.specifiers.some((one) => t.isImportNamespaceSpecifier(one))) continue;
    const texts = s.specifiers.map((one) => (t.isImportDefaultSpecifier(one) || (t.isImportSpecifier(one) && nameOf(one.imported) === 'default') ? (one.local.name === name ? name : `${name} as ${one.local.name}`) : textOf(one)));
    changes.push({ ...spanOf(s), text: `import { ${texts.join(', ')} } from ${textOf(s.source)};` });
  }
  return changes;
}
