import { posix } from 'node:path';
import ts from 'typescript';
import { bare, calleeName, eachNode, functionOf } from './bindings.js';
import type { NativeFinding } from './finding.js';
import { hookFindings } from './hooks.js';
import { ASSET, metroFile } from './metro.js';
import { lineOf, type NativeProgram } from './program.js';
import { table } from './table.js';
import { callsOf, givenIn } from './uses.js';
import { isWorklet } from './worklets.js';

/** TypeScript's codes for one name declared twice in a scope. Metro's Babel step refuses such a file. */
const TWICE = new Set([2300, 2323, 2393, 2440, 2451, 2528]);
/** Its codes for a value name nothing declares (2584 and 258x suggest a library to add, 18004 is a shorthand property). */
const UNDECLARED = new Set([2304, 2552, 2580, 2581, 2582, 2583, 2584, 2591, 2592, 2593, 18004]);
/** A React import that is missing: `React.useState` where only the types know the name. */
const UMD_GLOBAL = 2686;
/** A name read before the line that gives it a value: variables, classes, enums. */
const TOO_EARLY = new Set([2448, 2449, 2450]);
/** A name its package or file does not export. */
const NOT_EXPORTED = new Set([2305, 2459, 2460, 2614, 2724]);
/** Unused imports: one name, or a whole import. */
const UNUSED = new Set([6133, 6192, 6196]);

/** Every code this check answers for; the type check leaves them out. */
export const SCOPE_CODES: ReadonlySet<number> = new Set([...TWICE, ...UNDECLARED, UMD_GLOBAL, ...TOO_EARLY, ...UNUSED, 6198, 6199, 6205]);

/**
 * Hooks and methods that call a function they are given at once, while the component renders, and which argument it is.
 * A reducer runs inside useReducer too: not on the first render, but on every one after a dispatch.
 */
const RUN_AT_ONCE = table<readonly number[]>({
  useMemo: [0], useState: [0], useReducer: [0, 2], useSyncExternalStore: [1, 2], useOptimistic: [1], useAnimatedStyle: [0], useDerivedValue: [0], useAnimatedProps: [0],
  map: [0], flatMap: [0], filter: [0], forEach: [0], reduce: [0], reduceRight: [0], some: [0], every: [0], find: [0], findIndex: [0], findLast: [0], findLastIndex: [0], sort: [0], toSorted: [0], from: [1],
});

/** The innermost token at an offset of a file. */
export function nodeAt(source: ts.SourceFile, position: number): ts.Node {
  let at: ts.Node = source;
  for (;;) {
    const next: ts.Node | undefined = ts.forEachChild(at, (child) => (child.getStart(source) <= position && position < child.end ? child : undefined));
    if (!next) return at;
    at = next;
  }
}

/** Whether a node stands where only a type can: its name is erased before the code runs. */
export function inType(node: ts.Node): boolean {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (ts.isTypeNode(at) && !(ts.isExpressionWithTypeArguments(at) && ts.isHeritageClause(at.parent) && at.parent.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(at.parent.parent))) return true;
    if (ts.isTypeAliasDeclaration(at) || ts.isInterfaceDeclaration(at) || ts.isTypeParameterDeclaration(at)) return true;
    if (ts.isImportDeclaration(at) || ts.isExportDeclaration(at)) return at.kind === ts.SyntaxKind.ImportDeclaration ? !!at.importClause?.isTypeOnly : (at as ts.ExportDeclaration).isTypeOnly;
    if (ts.isImportSpecifier(at) && at.isTypeOnly) return true;
    if (ts.isStatement(at) || ts.isFunctionLike(at)) return false;
  }
  return false;
}

/** Whether a call runs, before it is over, the function that is its argument. */
function runsAtOnce(call: ts.CallExpression, isIt: (argument: ts.Expression) => boolean): boolean {
  return (RUN_AT_ONCE[calleeName(call) ?? ''] ?? []).some((i) => !!call.arguments[i] && isIt(call.arguments[i]));
}

/**
 * Where a read happens before the end of a declaration, as the scope that has both runs from top to bottom: the read
 * itself, or the call higher up of the function it stands in. Null when it happens later, or nobody can say.
 */
function happensBefore(program: NativeProgram, read: ts.Node, scope: ts.Node, declared: number, passed = new Set<ts.Node>()): ts.Node | null {
  const within = ts.findAncestor(read.parent, (at) => at === scope || ts.isFunctionLike(at));
  if (!within) return null;
  if (within === scope) return read.pos < declared ? read : null;
  if (passed.has(within)) return null;
  passed.add(within);
  // a worklet reads the names around it when it is made, however much later it runs
  const made = isWorklet(program, within as ts.SignatureDeclaration) ? happensBefore(program, within, scope, declared, passed) : null;
  if (made) return made;
  const first = (calls: readonly ts.CallExpression[]): ts.Node | null => {
    for (const call of calls) {
      const at = happensBefore(program, call, scope, declared, passed);
      if (at) return at;
    }
    return null;
  };
  let outer: ts.Node = within;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  const call = outer.parent;
  if (ts.isCallExpression(call)) return call.expression === outer || runsAtOnce(call, (a) => a === outer) ? first([call]) : null;
  return first([...callsOf(program, within), ...givenIn(program, within).filter((c) => runsAtOnce(c, (a) => functionOf(program, a) === within))]);
}

interface EarlyRead {
  /** where to say it: the read, when it stands above the declaration, else the call that comes too early */
  at: ts.Node;
  /** what goes on, after the variable's name */
  happens: string;
}

/**
 * Variables read before their declaration from inside a function that has run by then: a callback that runs at once
 * (`useAnimatedStyle(() => on)` above `const [on] = useState()`), or a function called higher up. TypeScript takes every
 * function for one that runs later and lets it pass.
 */
function readTooEarly(program: NativeProgram, source: ts.SourceFile): Map<string, EarlyRead> {
  const early = new Map<string, EarlyRead>();
  // the checker is asked of a name that may be one of those alone
  const declared = new Set<string>();
  eachNode(source, (node) => {
    if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isClassLike(node)) && node.name && ts.isIdentifier(node.name)) declared.add(node.name.text);
  });
  eachNode(source, (node) => {
    if (!ts.isIdentifier(node) || !declared.has(node.text) || early.has(node.text) || isMemberName(node) || inType(node)) return;
    const symbol = ts.isShorthandPropertyAssignment(node.parent) ? program.checker.getShorthandAssignmentValueSymbol(node.parent) : program.checker.getSymbolAtLocation(node);
    const declaration = symbol?.valueDeclaration;
    if (!declaration || !(symbol.flags & (ts.SymbolFlags.BlockScopedVariable | ts.SymbolFlags.Class)) || declaration.getSourceFile() !== source) return;
    let root: ts.Node = declaration;
    while (ts.isBindingElement(root) || ts.isObjectBindingPattern(root) || ts.isArrayBindingPattern(root)) root = root.parent;
    if (node === ts.getNameOfDeclaration(declaration)) return;
    const scope = ts.isVariableDeclaration(root) ? root.parent.parent.parent : root.parent;
    // read by the scope itself, TypeScript has said it; from outside the scope it is another variable
    const around = ts.findAncestor(node, (at) => at === scope || ts.isFunctionLike(at));
    if (!around || around === scope || !ts.findAncestor(node, (at) => at === scope)) return;
    const at = happensBefore(program, node, scope, root.end);
    if (!at) return;
    const callee = ts.isCallExpression(at) ? bare(at.expression) : null;
    const worklet = ts.isFunctionLike(at) && !(ts.isCallExpression(at.parent) && runsAtOnce(at.parent, (a) => a === at));
    early.set(node.text, node.pos < root.end ? { at: node, happens: `is read before the line that declares it, by ${worklet ? 'a worklet, which reads the names around it when it is made' : 'a callback that runs at once'}` } : { at, happens: `is read by ${callee && ts.isIdentifier(callee) ? `${callee.text}()` : 'a function'} called here, before the line that declares it` });
  });
  return early;
}

/** `name` of `user.name` and of `<img name="…">`: a word of something else, whatever is declared by it. */
const isMemberName = (node: ts.Identifier): boolean => (ts.isPropertyAccessExpression(node.parent) || ts.isJsxAttribute(node.parent) || ts.isPropertyAssignment(node.parent)) && node.parent.name === node;

/** The files the output imports from itself, held to the way Metro looks for them; TypeScript finds more than it does. */
function missingFiles(program: NativeProgram, path: string, source: ts.SourceFile): { at: ts.StringLiteralLike; message: string }[] {
  const out: { at: ts.StringLiteralLike; message: string }[] = [];
  const has = (file: string): boolean => program.files.has(file);
  const look = (at: ts.Node | undefined): void => {
    if (!at || !ts.isStringLiteralLike(at) || !/^\.{1,2}(?:\/|$)/.test(at.text) || ASSET.test(at.text) || at.text.endsWith('.css')) return;
    const from = at.text;
    const base = posix.join(posix.dirname(path), from);
    const without = (['ios', 'android'] as const).filter((platform) => !metroFile(base, platform, has));
    if (!without.length) return;
    // `./size.js` is size.ts to TypeScript, which swaps the endings; Metro looks for the name as it is written
    const plain = from.replace(/\.[cm]?jsx?$/, '');
    const meant = plain === from ? null : metroFile(posix.join(posix.dirname(path), plain), null, has);
    if (without.length === 1) out.push({ at, message: `${from} is imported and is part of the output only for ${without[0] === 'ios' ? 'Android' : 'iOS'}, so the app does not bundle for ${without[0] === 'ios' ? 'iOS' : 'Android'}. Emit the file for both.` });
    else if (meant) out.push({ at, message: `${from} is imported and the output has ${meant}: Metro looks for the name as it is written, so the app does not bundle. Write ${plain}.` });
    else out.push({ at, message: `${from} is imported and is not part of the output, so the app does not bundle. Emit the file or drop the import.` });
  };
  eachNode(source, (node) => {
    if (ts.isImportDeclaration(node)) {
      if (keptImport(node)) look(node.moduleSpecifier);
    } else if (ts.isExportDeclaration(node)) {
      if (!node.isTypeOnly) look(node.moduleSpecifier);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) look(node.arguments[0]);
  });
  return out;
}

/**
 * The names of one emitted file: declared once, declared at all, declared before they are read, imported from
 * somewhere that has them, and hooks called where React allows them. TypeScript decides the first four, against a
 * phone's globals; `reported` holds the undeclared names the phone check already explained.
 */
export function scopeFindings(program: NativeProgram, path: string, source: ts.SourceFile, reported: ReadonlySet<ts.Node>): NativeFinding[] {
  const out: NativeFinding[] = [];
  const seen = new Set<string>();
  const add = (id: string, code: 'rn-scope' | 'rn-missing-file' | 'rn-unused-import', line: number, message: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ check: 'scope', code, severity: code === 'rn-unused-import' ? 'info' : 'error', path, line, message });
  };
  const twice = new Map<string, number[]>();
  const early = readTooEarly(program, source);

  for (const d of program.program.getSemanticDiagnostics(source)) {
    if (d.start === undefined) continue;
    const node = nodeAt(source, d.start);
    const line = lineOf(node);
    const name = ts.isIdentifier(node) ? node.text : node.getText(source).slice(0, 60);
    if (TWICE.has(d.code)) {
      twice.set(name, [...(twice.get(name) ?? []), line]);
    } else if (UNDECLARED.has(d.code)) {
      if (reported.has(node) || inType(node) || ts.isTypeOfExpression(node.parent)) continue;
      const tag = ts.isJsxOpeningLikeElement(node.parent) || (ts.isPropertyAccessExpression(node.parent) && ts.isJsxOpeningLikeElement(node.parent.parent));
      add(`undeclared ${name}`, 'rn-scope', line, tag ? `<${name}> is used and never imported or declared, so rendering it throws. Import it.` : `${name} is used and never imported or declared, so reading it throws. Import or declare it.`);
    } else if (d.code === UMD_GLOBAL) {
      if (!inType(node)) add(`undeclared ${name}`, 'rn-scope', line, `${name} is used and never imported, so reading it throws. Import it from react.`);
    } else if (TOO_EARLY.has(d.code)) {
      early.delete(name);
      add(`early ${name}`, 'rn-scope', line, `${name} is read before the line that declares it, which throws. Move the declaration above this line.`);
    } else if (NOT_EXPORTED.has(d.code)) {
      const from = importedFrom(node);
      if (from && !inType(node) && isValueImport(node)) add(`export ${from} ${name}`, 'rn-scope', line, `${from} exports no ${name}, so the name is undefined when the code runs. Import a name it has.`);
    } else if (UNUSED.has(d.code)) {
      const statement = ts.findAncestor(node, ts.isImportDeclaration);
      if (!statement) continue;
      const from = ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : '';
      add(`unused ${from} ${d.code === 6192 ? '' : name}`, 'rn-unused-import', line, d.code === 6192 ? `Nothing from the import of ${from} is used.` : `${name} is imported from ${from} and never used.`);
    }
  }
  for (const [name, lines] of twice) {
    const unique = [...new Set(lines)].sort((a, b) => a - b);
    add(`twice ${name}`, 'rn-scope', unique[unique.length - 1] ?? 1, `${name} is declared twice in one scope (lines ${unique.join(' and ')}), so the app does not bundle. Rename one or remove it.`);
  }
  for (const [name, { at, happens }] of early) add(`early ${name}`, 'rn-scope', lineOf(at), `${name} ${happens}, which throws. Move the declaration above this line.`);
  for (const { at, message } of missingFiles(program, path, source)) add(`file ${at.text}`, 'rn-missing-file', lineOf(at), message);
  out.push(...hookFindings(program, path, source));
  return out;
}

function importedFrom(node: ts.Node): string | null {
  const statement = ts.findAncestor(node, (at): at is ts.ImportDeclaration | ts.ExportDeclaration => ts.isImportDeclaration(at) || ts.isExportDeclaration(at));
  return statement?.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : null;
}

const valuesOf = new WeakMap<ts.SourceFile, ReadonlySet<string>>();

/** Whether an imported name is read as a value somewhere. */
function readsValue(name: ts.Identifier): boolean {
  const source = name.getSourceFile();
  let read = valuesOf.get(source);
  if (!read) {
    const found = new Set<string>();
    for (const statement of source.statements) if (!ts.isImportDeclaration(statement)) eachNode(statement, (at) => void (ts.isIdentifier(at) && !found.has(at.text) && !inType(at) && found.add(at.text)));
    valuesOf.set(source, (read = found));
  }
  return read.has(name.text);
}

/** Whether the import of a name is still there when the code runs: Babel erases an import only types use. */
function isValueImport(node: ts.Node): boolean {
  if (ts.isImportSpecifier(node.parent)) return readsValue(node.parent.name);
  return !ts.isExportSpecifier(node.parent) || !node.parent.isTypeOnly;
}

/** The same for a whole import. One that names nothing is there for what the file does. */
function keptImport({ importClause: clause }: ts.ImportDeclaration): boolean {
  if (!clause) return true;
  if (clause.isTypeOnly) return false;
  const bindings = clause.namedBindings;
  const names = [clause.name, ...(!bindings ? [] : ts.isNamespaceImport(bindings) ? [bindings.name] : bindings.elements.filter((e) => !e.isTypeOnly).map((e) => e.name))];
  return names.some((name) => name && readsValue(name));
}
