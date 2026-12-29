import * as t from '@babel/types';
import { resolveLocal, type Project } from './deps.js';
import { parseSource } from './parse.js';

/**
 * Files that are only asked for their types: `import type { Post } from '@/lib/db'`. TypeScript takes such an import out,
 * so nothing in that file runs in the app: not its database, not the other components of its library. What the types need
 * of it is all that is converted.
 */

interface Source {
  file: string;
  code: string;
  deps: string[];
  css: boolean;
  data?: boolean;
}

/** What a file asks another one for: `value` when some of it runs, and the names it takes types of, `*` for all. */
interface Edge {
  to: string;
  value: boolean;
  names: string[];
}

const nameOf = (node: t.Identifier | t.StringLiteral): string => (t.isIdentifier(node) ? node.name : node.value);
const isTypeNode = (node: t.Node): boolean =>
  t.isTSType(node) || t.isTSTypeAnnotation(node) || t.isTSTypeParameterInstantiation(node) || t.isTSTypeParameterDeclaration(node) || t.isTSInterfaceDeclaration(node) || t.isTSTypeAliasDeclaration(node) || t.isTSExpressionWithTypeArguments(node);

/** The names in some code, those of types left out unless `all` is asked for. */
function namesIn(root: t.Node, all: boolean, into = new Set<string>()): Set<string> {
  if (!all && isTypeNode(root)) return into;
  if (t.isIdentifier(root) || t.isJSXIdentifier(root)) into.add(root.name);
  for (const key of t.VISITOR_KEYS[root.type] ?? []) {
    const child: unknown = Reflect.get(root, key);
    for (const one of Array.isArray(child) ? child : [child]) if (t.isNode(one)) namesIn(one, all, into);
  }
  return into;
}

/** The files some statements ask for, each once for every place that does. */
function edgesOf(file: string, body: readonly t.Statement[], project: Project, wanted?: ReadonlySet<string>): Edge[] {
  const values = new Set<string>();
  for (const statement of body) if (!t.isImportDeclaration(statement)) namesIn(statement, false, values);
  const edges: Edge[] = [];
  const add = (source: string, value: boolean, names: string[]): void => {
    const to = resolveLocal(file, source, project);
    if (to) edges.push({ to, value, names });
  };
  for (const statement of body) {
    if (t.isImportDeclaration(statement)) {
      const { specifiers, importKind, source } = statement;
      const types = specifiers.filter((one) => importKind === 'type' || (t.isImportSpecifier(one) && one.importKind === 'type') || !values.has(one.local.name));
      const names = types.map((one) => (t.isImportSpecifier(one) ? nameOf(one.imported) : t.isImportDefaultSpecifier(one) ? 'default' : '*'));
      add(source.value, !specifiers.length || types.length < specifiers.length, names);
    } else if (t.isExportNamedDeclaration(statement) && statement.source) {
      const { specifiers, exportKind, source } = statement;
      const runs = (one: (typeof specifiers)[number]): boolean => exportKind !== 'type' && !(t.isExportSpecifier(one) && one.exportKind === 'type');
      // in a file that is only asked for types, a value it passes on is asked for by its type as well
      add(source.value, !wanted && (specifiers.some(runs) || !specifiers.length), specifiers.filter((one) => wanted || !runs(one)).map((one) => (t.isExportSpecifier(one) ? nameOf(one.local) : '*')));
    } else if (t.isExportAllDeclaration(statement)) add(statement.source.value, !wanted && statement.exportKind !== 'type', []);
    t.traverseFast(statement, (n) => {
      if (t.isCallExpression(n) && t.isImport(n.callee) && t.isStringLiteral(n.arguments[0])) add(n.arguments[0].value, true, []);
      if (t.isTSImportType(n) && t.isStringLiteral(n.argument)) add(n.argument.value, false, [firstOf(n.qualifier)]);
    });
  }
  return edges;
}

const firstOf = (name: t.TSEntityName | null | undefined): string => (!name ? '*' : t.isIdentifier(name) ? name.name : t.isTSQualifiedName(name) ? firstOf(name.left) : '*');

/** The names a statement declares, and those it exports. */
function declaredBy(statement: t.Statement): { own: string[]; exported: string[] } {
  if (t.isExportDefaultDeclaration(statement)) {
    const { declaration } = statement;
    const id = 'id' in declaration && t.isIdentifier(declaration.id) ? [declaration.id.name] : [];
    return { own: id, exported: ['default'] };
  }
  const declaration = t.isExportNamedDeclaration(statement) ? statement.declaration : statement;
  if (!declaration || t.isExportNamedDeclaration(declaration)) return { own: [], exported: [] };
  const isNamed = t.isTSInterfaceDeclaration(declaration) || t.isTSTypeAliasDeclaration(declaration) || t.isTSEnumDeclaration(declaration) || t.isTSDeclareFunction(declaration) || (t.isTSModuleDeclaration(declaration) && t.isIdentifier(declaration.id));
  const own = isNamed ? ('id' in declaration && t.isIdentifier(declaration.id) ? [declaration.id.name] : []) : t.isVariableDeclaration(declaration) || t.isFunctionDeclaration(declaration) || t.isClassDeclaration(declaration) ? Object.keys(t.getBindingIdentifiers(declaration, false, true)) : [];
  return { own, exported: t.isExportNamedDeclaration(statement) ? own : [] };
}

/** The statements of a file that some of its exports need, and the parts of its lists of names that stay. */
function needed(body: readonly t.Statement[], wanted: ReadonlySet<string>, isAll: boolean): t.Statement[] {
  const takes = (name: string): boolean => isAll || wanted.has(name);
  const kept = new Set<t.Statement>();
  const lists = new Map<t.Statement, t.Statement>();
  const names = new Set<string>();
  const keep = (statement: t.Statement): void => {
    if (kept.has(statement)) return;
    kept.add(statement);
    namesIn(statement, true, names);
  };
  for (const statement of body) {
    if (t.isExportAllDeclaration(statement) || (t.isTSModuleDeclaration(statement) && (statement.kind === 'global' || t.isStringLiteral(statement.id)))) keep(statement);
    else if (t.isExportNamedDeclaration(statement) && !statement.declaration) {
      const specifiers = statement.specifiers.filter((one) => takes(nameOf(one.exported)));
      if (!specifiers.length) continue;
      kept.add(statement);
      lists.set(statement, { ...statement, specifiers });
      if (!statement.source) for (const one of specifiers) if (t.isExportSpecifier(one)) names.add(one.local.name);
    } else if (declaredBy(statement).exported.some(takes)) keep(statement);
  }
  for (let size = -1; size !== names.size; ) {
    size = names.size;
    for (const statement of body) if (!t.isImportDeclaration(statement) && declaredBy(statement).own.some((name) => names.has(name))) keep(statement);
  }
  for (const statement of body) {
    if (!t.isImportDeclaration(statement)) continue;
    const specifiers = statement.specifiers.filter((one) => names.has(one.local.name));
    if (!specifiers.length) continue;
    kept.add(statement);
    lists.set(statement, { ...statement, specifiers });
  }
  return body.flatMap((statement) => (kept.has(statement) ? [lists.get(statement) ?? statement] : []));
}

const specifiersOf = (statement: t.Statement): readonly t.Node[] => (t.isImportDeclaration(statement) || t.isExportNamedDeclaration(statement) ? statement.specifiers : []);

/** The code with everything but some statements blank, so that each stays on its line and in its column. */
function blanked(code: string, body: readonly t.Statement[], kept: readonly t.Statement[]): string {
  const stays = new Uint8Array(code.length);
  const mark = (node: { start?: number | null; end?: number | null }, value: 0 | 1): void => void stays.fill(value, node.start ?? 0, node.end ?? 0);
  for (const statement of kept) {
    for (const comment of statement.leadingComments ?? []) mark(comment, 1);
    mark(statement, 1);
  }
  for (const statement of body) {
    const now = kept.find((one) => one.start === statement.start);
    const [all, some] = [specifiersOf(statement), now ? specifiersOf(now) : []];
    if (all.length === some.length) continue;
    const left = new Set<t.Node>(some);
    for (const [at, one] of all.entries()) {
      if (left.has(one)) continue;
      mark(one, 0);
      // `type` before a name, and the comma after it
      const next = all[at + 1];
      const end = code.slice(one.end ?? 0, next?.start ?? statement.end ?? 0).indexOf(',');
      if (end !== -1) mark({ start: one.end ?? 0, end: (one.end ?? 0) + end + 1 }, 0);
    }
  }
  let out = '';
  for (let i = 0; i < code.length; i++) out += stays[i] || code[i] === '\n' || code[i] === '\r' ? code[i] : ' ';
  return kept.some((one) => t.isExportDeclaration(one) || t.isImportDeclaration(one)) ? out : `${out.trimEnd()}\nexport {};\n`;
}

/** The files of a conversion with those that are only asked for types cut down to these; null when there are none. */
export function typesApart<Node extends Source>(entry: string, nodes: readonly Node[], project: Project): { nodes: Node[]; project: Project } | null {
  const byFile = new Map(nodes.map((node) => [node.file, node]));
  const bodies = new Map<string, readonly t.Statement[]>();
  const bodyOf = ({ file, code, css, data }: Node): readonly t.Statement[] => {
    let body = bodies.get(file);
    if (!body) bodies.set(file, (body = css || data ? [] : parseSource(code, file).program.body));
    return body;
  };
  const running = new Set<string>();
  const wanted = new Set<string>();
  const whole = new Set<string>();
  const follow = (edges: readonly Edge[]): void => {
    for (const { to, value, names } of edges) {
      for (const name of names) if (name === '*') whole.add(to); else wanted.add(name);
      if (value || byFile.get(to)?.css || byFile.get(to)?.data) run(to);
    }
  };
  const run = (file: string): void => {
    const node = byFile.get(file);
    if (!node || running.has(file)) return;
    running.add(file);
    follow(edgesOf(file, bodyOf(node), project));
  };
  run(entry);
  const others = nodes.filter((node) => !running.has(node.file));
  if (!others.length) return null;
  let kept = new Map<string, t.Statement[]>();
  // what the types of one file need of another may be more of it, or a value it makes
  for (let size = -1; size !== running.size + wanted.size + whole.size; ) {
    size = running.size + wanted.size + whole.size;
    kept = new Map();
    const reach = [...running].flatMap((file) => byFile.get(file)?.deps ?? []);
    for (let file = reach.pop(); file !== undefined; file = reach.pop()) {
      const node = byFile.get(file);
      if (!node || running.has(file) || kept.has(file)) continue;
      const own = needed(bodyOf(node), wanted, whole.has(file));
      kept.set(file, own);
      const edges = edgesOf(file, own, project, wanted);
      follow(edges);
      reach.push(...edges.map((edge) => edge.to));
    }
  }
  const rewritten = new Map(project.rewritten);
  const left = nodes.flatMap((node): Node[] => {
    if (running.has(node.file)) return [node];
    const own = kept.get(node.file);
    if (!own) return [];
    const code = blanked(node.code, bodyOf(node), own);
    rewritten.set(node.file, code);
    return [{ ...node, code, deps: node.deps.filter((dep) => edgesOf(node.file, own, project, wanted).some((edge) => edge.to === dep)) }];
  });
  return { nodes: left, project: { ...project, rewritten } };
}
