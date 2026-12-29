import * as t from '@babel/types';
import { existsSync } from 'node:fs';
import { posix, relative, resolve } from 'node:path';
import { isAliased, type Project } from '../analyzer/deps.js';
import { parseSource } from '../analyzer/parse.js';
import type { GraphNode } from '../pipeline.js';
import { toPosix } from '../utils/fs-safe.js';
import { changed, type Change } from './changes.js';
import { nameOf } from './exports.js';
import { WRITTEN, type WrittenPackage } from './packages.js';

/**
 * Packages that are a few lines of React over what a page has: `react-textarea-autosize` is a `<textarea>` that grows,
 * `js-cookie` reads `document.cookie`. Written out as a file of the project (packages.ts) they are converted as any
 * component of it is: its classes, its state and what it asks of the browser get the form they have on a phone.
 */

/** Where the written packages stand in the project, and so in the output. */
const FOLDER = 'packages';


/** The files of a conversion with these packages among them; null when none of them is asked for. */
export function writtenOut(nodes: readonly GraphNode[], project: Project, packages: ReadonlyMap<string, WrittenPackage> = WRITTEN): { nodes: GraphNode[]; project: Project } | null {
  const added = new Map<string, GraphNode>();
  const rewritten = new Map(project.rewritten);
  const taken = new Set(nodes.map((node) => node.rel));
  const files = new Map<WrittenPackage, string>();
  /** what is asked for of the packages that are written out in parts */
  const wanted = new Map<WrittenPackage, Set<string>>();
  /** The file a package is written to, under a name nothing of the project has. */
  const fileOf = (name: string, written: WrittenPackage): string => {
    let file = files.get(written);
    if (file) return file;
    const base = `${FOLDER}/${name.replace(/^@/, '').replaceAll('/', '-')}`;
    let rel = `${base}.${written.ending}`;
    for (let n = 2; taken.has(rel) || existsSync(resolve(project.root, rel)); n++) rel = `${base}-${n}.${written.ending}`;
    file = resolve(project.root, rel);
    files.set(written, file);
    rewritten.set(file, written.code);
    added.set(file, { file, rel, code: written.code, deps: [], css: false });
    return file;
  };
  const out = nodes.map((node): GraphNode => {
    if (node.css || node.data || ![...packages.keys()].some((name) => node.code.includes(name))) return node;
    const deps = new Set(node.deps);
    const changes: Change[] = [];
    const pathOf = (from: string, written: WrittenPackage): string => {
      const file = fileOf(from, written);
      deps.add(file);
      return posix.relative(posix.dirname(node.rel), toPosix(relative(project.root, file)).replace(/\.\w+$/, '')).replace(/^(?!\.)/, './');
    };
    const ast = parseSource(node.code, node.file);
    for (const statement of ast.program.body) {
      // `declare module 'styled-components' { interface DefaultTheme { … } }` adds to the types of the written file
      if (t.isTSModuleDeclaration(statement) && t.isStringLiteral(statement.id) && !isAliased(statement.id.value, project)) {
        const added = packages.get(statement.id.value);
        // (what a file adds to a package that is written in parts, as React's names of elements, is for the package itself)
        if (added && !added.inParts) changes.push({ start: statement.id.start ?? 0, end: statement.id.end ?? 0, text: `'${pathOf(statement.id.value, added)}'` });
        continue;
      }
      const from = t.isImportDeclaration(statement) || (t.isExportNamedDeclaration(statement) && statement.source) ? statement.source?.value : undefined;
      const written = from === undefined || isAliased(from, project) ? undefined : packages.get(from);
      if (from === undefined || !written || (!t.isImportDeclaration(statement) && !t.isExportNamedDeclaration(statement))) continue;
      const asked = wanted.get(written) ?? new Set<string>();
      wanted.set(written, asked);
      const here = (name: string): boolean => {
        const has = name === '*' ? written.whole : written.names.has(name);
        if (has) asked.add(name);
        return has;
      };
      const text = apart(statement, here, () => pathOf(from, written), written.neutral);
      if (text !== null) changes.push({ start: statement.start ?? 0, end: statement.end ?? 0, text });
      const members = t.isImportDeclaration(statement) && !written.whole ? membersAsked(ast, statement, written) : [];
      if (!members.length) continue;
      // (a file may have the name for something of its own: `const useTransition = React.useTransition || …`)
      const taken = namesBeside(ast, members);
      const locals = new Map(t.isImportDeclaration(statement) ? statement.specifiers.flatMap((s): [string, string][] => (t.isImportSpecifier(s) ? [[nameOf(s.imported), s.local.name]] : [])) : []);
      const brought: string[] = [];
      for (const m of members) {
        const { name } = m.property as t.Identifier;
        asked.add(name);
        let local = locals.get(name);
        if (local === undefined) {
          local = name;
          for (let n = 2; taken.has(local); n++) local = `${name}${n}`;
          taken.add(local);
          locals.set(name, local);
          brought.push(local === name ? name : `${name} as ${local}`);
        }
        changes.push({ start: m.start ?? 0, end: m.end ?? 0, text: local });
      }
      if (brought.length) changes.push({ start: statement.end ?? 0, end: statement.end ?? 0, text: ` import { ${brought.join(', ')} } from '${pathOf(from, written)}';` });
    }
    if (!changes.length) return node;
    const code = changed(node.code, changes);
    rewritten.set(node.file, code);
    return { ...node, code, deps: [...deps] };
  });
  for (const [written, file] of files) {
    if (!written.inParts) continue;
    const code = partsOf(written.code, wanted.get(written) ?? new Set());
    rewritten.set(file, code);
    added.set(file, { ...added.get(file)!, code });
  }
  // dependencies stand before what asks for them
  return added.size || out.some((node, i) => node !== nodes[i]) ? { nodes: [...added.values(), ...out], project: { ...project, rewritten } } : null;
}

/** The statements of a file that some of its names need, with what they import. */
function partsOf(code: string, names: ReadonlySet<string>): string {
  const { program } = parseSource(code, 'written.ts');
  const used = new Set(names);
  const kept = new Set<t.Statement>();
  const givenBy = (s: t.Statement): string[] => (t.isExportNamedDeclaration(s) && !s.declaration ? s.specifiers.map((one) => (t.isExportSpecifier(one) ? nameOf(one.exported) : '')) : t.isTSInterfaceDeclaration(s) ? [s.id.name] : t.isExportNamedDeclaration(s) && t.isTSInterfaceDeclaration(s.declaration) ? [s.declaration.id.name] : Object.keys(t.getBindingIdentifiers(s, false, true)));
  for (let size = -1; size !== kept.size; ) {
    size = kept.size;
    for (const s of program.body) {
      if (kept.has(s) || t.isImportDeclaration(s) || !givenBy(s).some((name) => used.has(name))) continue;
      kept.add(s);
      t.traverseFast(s, (n) => void (t.isIdentifier(n) && used.add(n.name)));
    }
  }
  const text = (n: t.Node): string => code.slice(n.leadingComments?.[0]?.start ?? n.start ?? 0, n.end ?? 0);
  const imports = program.body.flatMap((s) => {
    const own = t.isImportDeclaration(s) ? s.specifiers.filter((one) => used.has(one.local.name)) : [];
    return own.length ? [`import { ${own.map((one) => code.slice(one.start ?? 0, one.end ?? 0)).join(', ')} } from '${(s as t.ImportDeclaration).source.value}';`] : [];
  });
  return `${[...imports, ...program.body.filter((s) => kept.has(s)).map(text)].join('\n\n')}\n`;
}

/** `React.useTransition()`: what is asked of a whole package by name, where the written file has it. */
function membersAsked(ast: t.File, statement: t.ImportDeclaration, written: WrittenPackage): t.MemberExpression[] {
  const wholes = new Set(statement.specifiers.filter((s) => !t.isImportSpecifier(s)).map((s) => s.local.name));
  const out: t.MemberExpression[] = [];
  if (wholes.size)
    t.traverseFast(ast, (n) => {
      if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object) && wholes.has(n.object.name) && t.isIdentifier(n.property) && written.names.has(n.property.name)) out.push(n);
    });
  return out;
}

/** The names a file has for anything, apart from what these ask a package for. */
function namesBeside(ast: t.File, members: readonly t.MemberExpression[]): Set<string> {
  const asked = new Set<t.Node>(members.map((m) => m.property));
  const names = new Set<string>();
  t.traverseFast(ast, (n) => void ((t.isIdentifier(n) || t.isJSXIdentifier(n)) && !asked.has(n) && names.add(n.name)));
  return names;
}

/** An import or a re-export in two: what the written file has comes from there, the rest from the package as before. */
function apart(statement: t.ImportDeclaration | t.ExportNamedDeclaration, has: (wanted: string) => boolean, path: () => string, neutral?: string): string | null {
  const isImport = t.isImportDeclaration(statement);
  const parts = statement.specifiers.map((s) => {
    const wanted = t.isImportDefaultSpecifier(s) ? 'default' : t.isImportNamespaceSpecifier(s) || t.isExportNamespaceSpecifier(s) ? '*' : t.isImportSpecifier(s) ? nameOf(s.imported) : t.isExportSpecifier(s) ? s.local.name : 'default';
    const local = t.isExportSpecifier(s) || t.isExportNamespaceSpecifier(s) || t.isExportDefaultSpecifier(s) ? nameOf(s.exported) : s.local.name;
    const isType = (t.isImportSpecifier(s) && s.importKind === 'type') || (t.isExportSpecifier(s) && s.exportKind === 'type');
    return { wanted, local, isHere: has(wanted), text: wanted === '*' ? `* as ${local}` : `${isType ? 'type ' : ''}${wanted === local ? wanted : `${wanted} as ${local}`}` };
  });
  // a hook that is not written out is the package's own, as is the whole of it
  const isNeutral = (part: (typeof parts)[number]): boolean => !part.isHere && neutral !== undefined && !/^(?:use[A-Z]|\*$|default$)/.test(part.wanted);
  if (!parts.some((part) => part.isHere || isNeutral(part))) return null;
  const isType = (isImport ? statement.importKind : statement.exportKind) === 'type';
  const word = `${isImport ? 'import' : 'export'}${isType ? ' type' : ''}`;
  const write = (some: typeof parts, from: string): string[] => {
    const own = isImport ? some.find((part) => part.wanted === 'default')?.local : undefined;
    const named = some.filter((part) => part.wanted !== '*' && part.local !== own).map((part) => part.text);
    const asked = [...(own === undefined ? [] : [own]), ...(named.length ? [`{ ${named.join(', ')} }`] : [])];
    return [...(asked.length ? [`${word} ${asked.join(', ')} from '${from}';`] : []), ...some.filter((part) => part.wanted === '*').map((part) => `${word} ${part.text} from '${from}';`)];
  };
  const from = statement.source?.value ?? '';
  const there = (some: typeof parts, source: () => string): string[] => (some.length ? write(some, source()) : []);
  return [...there(parts.filter((part) => part.isHere), path), ...there(parts.filter(isNeutral), () => neutral ?? from), ...there(parts.filter((part) => !part.isHere && !isNeutral(part)), () => from)].join(' ');
}
