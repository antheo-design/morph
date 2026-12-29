import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { phoneReadsColour } from '../colours.js';

/** The values a prop takes: kinds of value, and the exact words when the type lists them. */
export interface PropKind {
  kinds: ReadonlySet<'boolean' | 'string' | 'number' | 'function' | 'array' | 'object' | 'colour' | 'style' | 'node' | 'any'>;
  words: ReadonlySet<string | number | boolean>;
}

const ANY: PropKind = { kinds: new Set(['any']), words: new Set() };

interface TypeFile {
  path: string;
  declared: Map<string, ts.TypeNode | ts.InterfaceDeclaration>;
  /** component → the type of its props: `declare const Circle: (props: CircleProps) => …` */
  components: Map<string, ts.TypeNode>;
  /** name → the file it is imported from, or passed on from, and its name there */
  imported: Map<string, { path: string; name: string }>;
  /** files whose names are all passed on: `export * from './shapes'` */
  passedOn: string[];
}

/** Props of a Switch stand 15 types deep. The end is for a type that names itself. */
const DEEPEST = 60;

const files = new Map<string, TypeFile | null>();

/** The declarations a relative import means: a file, or the index of a folder. */
function declarations(from: string, name: string): string {
  const base = resolve(dirname(from), name);
  return existsSync(`${base}.d.ts`) ? `${base}.d.ts` : join(base, 'index.d.ts');
}

function open(path: string): TypeFile | null {
  let file = files.get(path);
  if (file !== undefined) return file;
  file = existsSync(path) ? { path, declared: new Map(), components: new Map(), imported: new Map(), passedOn: [] } : null;
  files.set(path, file);
  if (!file) return null;
  for (const statement of ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, false).statements) {
    if (ts.isTypeAliasDeclaration(statement)) file.declared.set(statement.name.text, statement.type);
    else if (ts.isInterfaceDeclaration(statement)) file.declared.set(statement.name.text, statement);
    else if (ts.isVariableStatement(statement)) {
      for (const { name, type } of statement.declarationList.declarations) {
        const props = type && ts.isFunctionTypeNode(type) ? type.parameters[0]?.type : undefined;
        if (props && ts.isIdentifier(name)) file.components.set(name.text, props);
      }
    } else if ((ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text.startsWith('.')) {
      const from = declarations(path, statement.moduleSpecifier.text);
      const names = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : statement.exportClause;
      if (!names && ts.isExportDeclaration(statement)) file.passedOn.push(from);
      if (names && (ts.isNamedImports(names) || ts.isNamedExports(names))) for (const n of names.elements) file.imported.set(n.name.text, { path: from, name: (n.propertyName ?? n.name).text });
    }
  }
  return file;
}

/** What `pick` finds under a name in a file, or in the files it takes the name from. */
function through<T>(file: TypeFile, name: string, pick: (file: TypeFile, name: string) => T | undefined, seen = new Set<TypeFile>()): { node: T; file: TypeFile } | null {
  if (seen.has(file)) return null;
  seen.add(file);
  const node = pick(file, name);
  if (node) return { node, file };
  const from = file.imported.get(name);
  for (const next of from ? [from] : file.passedOn.map((path) => ({ path, name }))) {
    const other = open(next.path);
    const found = other ? through(other, next.name, pick, seen) : null;
    if (found) return found;
  }
  return null;
}

/** A named type, wherever it is declared; null for a type of another package or of TypeScript itself. */
const lookUp = (file: TypeFile, name: string): { node: ts.TypeNode | ts.InterfaceDeclaration; file: TypeFile } | null => through(file, name, (f, n) => f.declared.get(n));

const nameOf = (node: ts.TypeReferenceNode): string => (ts.isIdentifier(node.typeName) ? node.typeName.text : `${(node.typeName.left as ts.Identifier).text}.${node.typeName.right.text}`);
/** Types that change what is required or allowed and not what a prop holds. */
const WRAPPERS = new Set(['Readonly', 'Partial', 'Required', 'Omit', 'Pick', 'NonNullable', '$ReadOnly', 'SkiaProps', 'SkiaDefaultProps', 'PropsWithChildren']);

function kindOf(node: ts.TypeNode, file: TypeFile, depth = 0): PropKind {
  const one = (kind: 'boolean' | 'string' | 'number' | 'function' | 'array' | 'object' | 'colour' | 'style' | 'node'): PropKind => ({ kinds: new Set([kind]), words: new Set() });
  if (depth > DEEPEST) return ANY;
  switch (node.kind) {
    case ts.SyntaxKind.BooleanKeyword: return one('boolean');
    case ts.SyntaxKind.StringKeyword: return one('string');
    case ts.SyntaxKind.NumberKeyword: return one('number');
    case ts.SyntaxKind.FunctionType: return one('function');
    case ts.SyntaxKind.ArrayType:
    case ts.SyntaxKind.TupleType: return one('array');
    case ts.SyntaxKind.TypeLiteral: return one('object');
    case ts.SyntaxKind.NeverKeyword:
    case ts.SyntaxKind.UndefinedKeyword: return { kinds: new Set(), words: new Set() };
  }
  if (ts.isParenthesizedTypeNode(node)) return kindOf(node.type, file, depth + 1);
  if (ts.isUnionTypeNode(node)) {
    const parts = node.types.map((t) => kindOf(t, file, depth + 1));
    return { kinds: new Set(parts.flatMap((p) => [...p.kinds])), words: new Set(parts.flatMap((p) => [...p.words])) };
  }
  if (ts.isLiteralTypeNode(node)) {
    const { literal } = node;
    if (literal.kind === ts.SyntaxKind.NullKeyword) return { kinds: new Set(), words: new Set() };
    if (literal.kind === ts.SyntaxKind.TrueKeyword || literal.kind === ts.SyntaxKind.FalseKeyword) return { kinds: new Set(), words: new Set([literal.kind === ts.SyntaxKind.TrueKeyword]) };
    if (ts.isStringLiteral(literal)) return { kinds: new Set(), words: new Set([literal.text]) };
    const number = Number(ts.isPrefixUnaryExpression(literal) ? `-${(literal.operand as ts.NumericLiteral).text}` : (literal as ts.NumericLiteral).text);
    return Number.isNaN(number) ? ANY : { kinds: new Set(), words: new Set([number]) };
  }
  // `AccessibilityValue["min"]`
  if (ts.isIndexedAccessTypeNode(node) && ts.isLiteralTypeNode(node.indexType) && ts.isStringLiteral(node.indexType.literal)) {
    const members = new Map<string, PropKind>();
    collect(node.objectType, file, members, depth + 1);
    return members.get(node.indexType.literal.text) ?? ANY;
  }
  if (!ts.isTypeReferenceNode(node)) return ANY;
  const name = nameOf(node);
  if (/^(?:ColorValue|ProcessedColorValue|____ColorValue_Internal)$/.test(name)) return one('colour');
  if (/StyleProp$/.test(name)) return one('style');
  if (name === 'React.ReactNode' || name === 'React.JSX.Element' || name === 'React.Node') return one('node');
  if (/^(?:ReadonlyArray|Array)$/.test(name)) return one('array');
  const first = node.typeArguments?.[0];
  if (WRAPPERS.has(name) && first) return kindOf(first, file, depth + 1);
  const found = lookUp(file, name);
  if (!found) return ANY;
  return ts.isInterfaceDeclaration(found.node) ? one('object') : kindOf(found.node, found.file, depth + 1);
}

/** Every prop a props type names, through the types it is put together from. */
function collect(node: ts.TypeNode | ts.InterfaceDeclaration, file: TypeFile, out: Map<string, PropKind>, depth = 0): void {
  if (depth > DEEPEST) return;
  if (ts.isInterfaceDeclaration(node) || ts.isTypeLiteralNode(node)) {
    // what it extends first, so its own say wins
    if (ts.isInterfaceDeclaration(node)) {
      for (const type of node.heritageClauses?.flatMap((c) => c.types) ?? []) {
        const of = type.typeArguments?.[0];
        if (ts.isIdentifier(type.expression) && WRAPPERS.has(type.expression.text) && of) collect(of, file, out, depth + 1);
        else if (ts.isIdentifier(type.expression)) named(type.expression.text, file, out, depth);
      }
    }
    for (const member of node.members) {
      if (!ts.isPropertySignature(member) || !member.type || !(ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) continue;
      const kind = kindOf(member.type, file);
      // `children?: never` of one part does not undo another part's children
      if (kind.kinds.size || kind.words.size) out.set(member.name.text, kind);
    }
    return;
  }
  if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) node.types.forEach((t) => collect(t, file, out, depth + 1));
  else if (ts.isParenthesizedTypeNode(node)) collect(node.type, file, out, depth + 1);
  else if (ts.isTypeReferenceNode(node)) {
    const name = nameOf(node);
    const first = node.typeArguments?.[0];
    if (WRAPPERS.has(name) && first) collect(first, file, out, depth + 1);
    else named(name, file, out, depth);
  }
}

function named(name: string, file: TypeFile, out: Map<string, PropKind>, depth: number): void {
  const found = lookUp(file, name);
  if (found) collect(found.node, found.file, out, depth + 1);
}

const tables = new Map<string, Map<string, PropKind>>();

/**
 * The props a React Native component takes, read from React Native's own types (`types_generated`), so the render check
 * asks for what the installed version asks for: `propTable(kit, 'Libraries/Text/TextProps.d.ts', 'TextProps')`.
 */
export function propTable(root: string, file: string, type: string): Map<string, PropKind> {
  const path = join(root, 'node_modules', 'react-native', 'types_generated', file);
  const id = `${path} ${type}`;
  let table = tables.get(id);
  if (!table) {
    table = new Map();
    const source = open(resolve(path));
    if (!source) throw new Error(`${path} is not there: the render check reads the props of React Native 0.80 and later from its types.`);
    named(type, source, table, 0);
    if (!table.size) throw new Error(`${path} declares no props under ${type}.`);
    tables.set(id, table);
  }
  return table;
}

/** The props of a component another package declares: `componentTable(root, '@shopify/react-native-skia/…/index.d.ts', 'Circle')`. Null when it declares none by that name. */
export function componentTable(root: string, file: string, component: string): Map<string, PropKind> | null {
  const path = resolve(join(root, 'node_modules', file));
  const id = `${path} <${component}>`;
  const known = tables.get(id);
  if (known) return known;
  const source = open(path);
  const found = source ? through(source, component, (f, n) => f.components.get(n)) : null;
  if (!found) return null;
  const table = new Map<string, PropKind>();
  collect(found.node, found.file, table);
  tables.set(id, table);
  return table;
}

/** Whether the installed React Native has an export of a name, by its own types. */
export function reactNativeExports(root: string, name: string): boolean {
  const index = open(resolve(join(root, 'node_modules', 'react-native', 'types_generated', 'index.d.ts')));
  return index === null || index.imported.has(name) || index.declared.has(name) || index.components.has(name);
}

const shown = (value: unknown): string => (typeof value === 'string' ? `'${value.slice(0, 60)}'` : typeof value === 'function' ? 'a function' : Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'an object' : String(value));

/** Why a value is none a prop takes (`'yes' where it takes true or false`), or null when it is one. */
export function kindProblem(kind: PropKind, value: unknown): string | null {
  const { kinds, words } = kind;
  if (value === undefined || value === null || kinds.has('any') || kinds.has('style') || kinds.has('node')) return null;
  if (words.has(value as string)) return null;
  if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
  const of = typeof value;
  if ((of === 'boolean' || of === 'string' || of === 'number' || of === 'function') && kinds.has(of)) return null;
  if (kinds.has('colour') && ((of === 'string' && phoneReadsColour(value as string)) || of === 'object' || of === 'number')) return null;
  if (Array.isArray(value) ? kinds.has('array') : of === 'object' && kinds.has('object')) return null;
  const names = { boolean: 'true or false', string: 'text', number: 'a number', function: 'a function', array: 'a list', object: 'an object', colour: 'a colour React Native reads', style: 'a style', node: 'an element', any: 'anything' };
  const takes = [...[...kinds].map((k) => names[k]), ...[...words].slice(0, 6).map((w) => `'${String(w)}'`)];
  return `${shown(value)} where it takes ${takes.join(' or ') || 'nothing'}`;
}
