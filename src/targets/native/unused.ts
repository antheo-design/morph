import * as t from '@babel/types';
import type { GraphNode } from '../../pipeline.js';
import type { EmittedFile } from '../../types.js';
import { parseSource } from '../../analyzer/parse.js';
import { libraryOf } from './libraries/table.js';

/** A statement of a module, the names it declares, and every name written in it. */
interface Piece {
  statement: t.Statement;
  names: ReadonlySet<string>;
  says: ReadonlySet<string>;
}

/** all of a module at once, so that nobody can tell what of it is used */
const ALL = 'import()';

interface Module {
  pieces: Piece[];
  /** by the name in the file, what an import calls it where it comes from; null for all of a module */
  imports: Map<string, string | null>;
  /** by the name others know, the name in the file */
  exports: Map<string, string>;
  /** by the name others know, what a module hands on calls it */
  handsOn: Map<string, string>;
}

/**
 * Tells of a line of a file whether it stands in something that nothing in the conversion uses: a helper that a shared
 * file has for other components. It is written with the rest, but what is lost in it is lost to nobody here. It goes
 * by names alone, so that it takes too much for used rather than too little.
 */
export function unusedLines(nodes: readonly GraphNode[]): (file: string, line: number) => boolean {
  const code = nodes.filter((node) => !node.css && !node.data);
  const entry = code.at(-1);
  if (!entry || code.length === 1) return () => false;
  const modules = new Map(code.map((node) => [node.file, read(node)]));
  const used = new Set<Piece>();
  const wanted = new Set<string>();
  let isAll = false;
  const work: Piece[] = [];
  const use = (piece: Piece): void => {
    if (used.has(piece)) return;
    used.add(piece);
    work.push(piece);
  };
  const want = (name: string): void => {
    if (wanted.has(name)) return;
    if (name === ALL) isAll = true;
    wanted.add(name);
    for (const { pieces, exports, handsOn, imports } of modules.values()) {
      const local = exports.get(name);
      if (local !== undefined) for (const piece of pieces) if (piece.names.has(local)) use(piece);
      const from = handsOn.get(name) ?? (local === undefined ? undefined : imports.get(local));
      if (from === null) isAll = true;
      else if (from !== undefined) want(from);
    }
  };
  for (const [file, module] of modules) {
    // what runs when the file is loaded, and all that whoever converts it asked for
    for (const piece of module.pieces) if (file === entry.file || !piece.names.size) use(piece);
    if (file === entry.file) for (const name of module.handsOn.values()) want(name);
  }
  const of = new Map([...modules.values()].flatMap((module) => module.pieces.map((piece) => [piece, module] as const)));
  for (let piece = work.pop(); piece && !isAll; piece = work.pop()) {
    const module = of.get(piece);
    if (!module) continue;
    if (piece.says.has(ALL)) isAll = true;
    for (const other of module.pieces) if ([...other.names].some((name) => piece.says.has(name))) use(other);
    for (const [name, from] of module.imports) {
      if (!piece.says.has(name)) continue;
      if (from === null) isAll = true;
      else want(from);
    }
  }
  if (isAll) return () => false;
  const left = new Map([...modules].map(([file, { pieces }]) => [file, pieces.filter((piece) => !used.has(piece))]));
  return (file, line) => (left.get(file) ?? []).some(({ statement: { loc } }) => !!loc && loc.start.line <= line && line <= loc.end.line);
}

/**
 * The same of the output, for what would throw where it runs: a line counts as unused only inside a function that nobody
 * calls. `const parser = new DOMParser()` runs when its file is loaded, whoever uses it.
 */
export function uncalledLines(files: readonly EmittedFile[], entry: string): (file: string, line: number) => boolean {
  const code = files.filter((f) => f.kind !== 'web' && /\.[jt]sx?$/.test(f.path));
  const last = code.filter((f) => sameFile(f.path, entry));
  if (last.length !== 1) return () => false;
  const nodes = [...code.filter((f) => f !== last[0]), ...last].map((f) => ({ file: f.path, rel: f.path, code: f.contents, deps: [], css: false }));
  let isUnused: ReturnType<typeof unusedLines>;
  try {
    isUnused = unusedLines(nodes);
  } catch {
    // a file that does not parse is told by its own check
    return () => false;
  }
  const later = new Map<string, t.Node[]>();
  const functionsOf = (file: string): t.Node[] => {
    let found = later.get(file);
    if (!found) later.set(file, (found = parseSource(nodes.find((n) => n.file === file)?.code ?? '', file).program.body.flatMap(functionsIn)));
    return found;
  };
  return (file, line) => isUnused(file, line) && functionsOf(file).some(({ loc }) => !!loc && loc.start.line <= line && line <= loc.end.line);
}

const sameFile = (a: string, b: string): boolean => a.replace(/\.[^./]+$/, '') === b.replace(/\.[^./]+$/, '');

/** What makes a component of a function, and calls it no earlier than it is shown. */
const isWrapper = (callee: t.Node): boolean => {
  const name = t.isMemberExpression(callee) ? callee.property : callee;
  return t.isIdentifier(name) && /^(?:memo|forwardRef)$/.test(name.name);
};

/** The functions a statement of a file makes and does not call. */
function functionsIn(node: t.Node | null | undefined): t.Node[] {
  if (!node) return [];
  if (t.isExportNamedDeclaration(node) || t.isExportDefaultDeclaration(node)) return functionsIn(node.declaration);
  if (t.isFunction(node)) return [node];
  if (t.isVariableDeclaration(node)) return node.declarations.flatMap((d) => functionsIn(d.init));
  if (t.isTSAsExpression(node) || t.isTSSatisfiesExpression(node) || t.isParenthesizedExpression(node)) return functionsIn(node.expression);
  if (t.isObjectExpression(node)) return node.properties.flatMap((p) => functionsIn(t.isObjectProperty(p) ? p.value : p));
  if (t.isArrayExpression(node)) return node.elements.flatMap(functionsIn);
  if (t.isClass(node)) return node.body.body.flatMap(functionsIn);
  if (t.isCallExpression(node) && isWrapper(node.callee)) return node.arguments.flatMap(functionsIn);
  return [];
}

const nameOf = (node: t.Identifier | t.StringLiteral): string => (t.isIdentifier(node) ? node.name : node.value);

function read(node: GraphNode): Module {
  const module: Module = { pieces: [], imports: new Map(), exports: new Map(), handsOn: new Map() };
  for (const statement of parseSource(node.code, node.file).program.body) {
    if (t.isImportDeclaration(statement)) {
      // `import * as React`: all of a package is no part of the conversion
      const isPackage = libraryOf(statement.source.value) !== null;
      for (const one of statement.specifiers) if (!isPackage) module.imports.set(one.local.name, t.isImportSpecifier(one) ? nameOf(one.imported) : t.isImportDefaultSpecifier(one) ? 'default' : null);
      continue;
    }
    if (t.isExportAllDeclaration(statement)) continue;
    if (t.isExportNamedDeclaration(statement) && !statement.declaration) {
      for (const one of statement.specifiers) {
        // `export * as icons from`: all of it, under one name
        const from = t.isExportSpecifier(one) ? nameOf(one.local) : ALL;
        (statement.source ? module.handsOn : module.exports).set(nameOf(one.exported), from);
      }
      continue;
    }
    const isExported = t.isExportNamedDeclaration(statement);
    const isDefault = t.isExportDefaultDeclaration(statement);
    const names = new Set(isDefault ? ['default'] : Object.keys(t.getBindingIdentifiers(statement, false, true)));
    if (isDefault && (t.isFunctionDeclaration(statement.declaration) || t.isClassDeclaration(statement.declaration)) && statement.declaration.id) names.add(statement.declaration.id.name);
    for (const name of names) if (isExported || isDefault) module.exports.set(isDefault ? 'default' : name, name);
    if (isDefault) module.exports.set('default', 'default');
    module.pieces.push({ statement, names, says: namesIn(statement) });
  }
  return module;
}

/**
 * The names a statement says. Those of types are none of them: a component that is given a `DiscAudio` runs nothing of the
 * file that makes one, and whoever makes it is told what is lost there.
 */
function namesIn(statement: t.Statement): Set<string> {
  const says = new Set<string>();
  t.traverseFast(statement, (node) => {
    if (t.isTSType(node) || t.isTSTypeAnnotation(node) || t.isTSInterfaceDeclaration(node) || t.isTSTypeAliasDeclaration(node)) return t.traverseFast.skip;
    if (t.isIdentifier(node) || t.isJSXIdentifier(node)) says.add(node.name);
    if (t.isImport(node) || t.isImportExpression(node) || t.isIdentifier(node, { name: 'require' })) says.add(ALL);
    return undefined;
  });
  return says;
}
