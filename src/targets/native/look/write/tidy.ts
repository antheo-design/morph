import * as t from '@babel/types';
import { bare } from '../../elements/file.js';
import type { NativeContext } from '../../plan.js';
import { keyOf } from '../read/place.js';

/**
 * Takes out what only held classes and has no use left once they are styles: a constant with a class string, a name taken
 * out of a table, a column of class strings in a table, a recipe of `cva` or `tv`. Whatever else could be read by someone stays as it is.
 */
export function tidy({ ast: { program } }: NativeContext): void {
  const recipes = recipesOf(program);
  // one thing gone can leave another without use
  while (tidied(program, recipes)) continue;
}

/** The names a file has for `cva` and `tv`, which do nothing but put a function for class strings together. */
function recipesOf(program: t.Program): ReadonlySet<string> {
  return new Set(program.body.flatMap((s) => (t.isImportDeclaration(s) && /^(?:class-variance-authority|cva|tailwind-variants)$/.test(s.source.value) ? s.specifiers.filter((x) => t.isImportSpecifier(x) && /^(?:cva|tv)$/.test(t.isIdentifier(x.imported) ? x.imported.name : x.imported.value)).map((x) => x.local.name) : [])));
}

function tidied(program: t.Program, recipes: ReadonlySet<string>): boolean {
  const uses = usesOf(program);
  const isUnused = (name: string): boolean => !uses.names.has(name);
  let changed = false;
  const visit = (node: t.Node): void => {
    for (const key of ['body', 'consequent'] as const) {
      const list: unknown = Reflect.get(node, key);
      if (Array.isArray(list)) Reflect.set(node, key, list.filter((s: t.Statement) => !isGone(s)));
    }
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c);
    }
  };
  /** A constant nobody reads, or one whose pattern takes out names nobody reads. */
  const isGone = (statement: t.Node): boolean => {
    if (!t.isVariableDeclaration(statement)) return false;
    statement.declarations = statement.declarations.filter(({ id, init }) => {
      if (!init) return true;
      if (t.isIdentifier(id)) {
        if (!isUnused(id.name) || !(isClasses(init) || (t.isCallExpression(init) && t.isIdentifier(init.callee) && recipes.has(init.callee.name)))) return true;
        changed = true;
        return false;
      }
      if (!t.isObjectPattern(id) || id.properties.some((p) => t.isRestElement(p)) || !isTableRead(init, uses.tables)) return true;
      const kept = id.properties.filter((p) => !(t.isObjectProperty(p) && t.isIdentifier(p.value) && isUnused(p.value.name)));
      if (kept.length === id.properties.length) return true;
      changed = true;
      id.properties = kept;
      return kept.length > 0;
    });
    return !statement.declarations.length;
  };
  visit(program);
  for (const [name, table] of uses.tables) if (dropColumns(name, table, uses)) changed = true;
  return changed;
}

interface Uses {
  /** names that are read anywhere, or exported */
  names: Set<string>;
  /** constants of the module that hold a table of tables: `{ info: { box: '…', icon: Info } }` */
  tables: Map<string, t.ObjectExpression>;
  /** the ways each table is read: names taken out of a row, `null` when a row goes somewhere nobody can follow */
  read: Map<string, Set<string> | null>;
}

function usesOf(program: t.Program): Uses {
  const uses: Uses = { names: new Set(), tables: new Map(), read: new Map() };
  const exported = new Set<string>();
  for (const statement of program.body) {
    if (t.isExportNamedDeclaration(statement)) {
      for (const s of statement.specifiers) if (t.isExportSpecifier(s)) exported.add(s.local.name);
      if (statement.declaration) for (const name of Object.keys(t.getBindingIdentifiers(statement.declaration))) exported.add(name);
    }
    if (!t.isVariableDeclaration(statement)) continue;
    for (const { id, init } of statement.declarations) {
      const table = init ? bare(init) : null;
      if (t.isIdentifier(id) && !id.typeAnnotation && t.isObjectExpression(table) && table.properties.length && table.properties.every((p) => t.isObjectProperty(p) && t.isObjectExpression(p.value))) uses.tables.set(id.name, table);
    }
  }
  for (const name of exported) {
    uses.names.add(name);
    uses.tables.delete(name);
  }
  const visit = (node: t.Node, parents: readonly t.Node[]): void => {
    const [parent, above] = parents;
    // the keys of a table's type stay what they are, whatever its rows hold
    if (t.isTSTypeQuery(node)) {
      if (t.isIdentifier(node.exprName)) uses.names.add(node.exprName.name);
      return;
    }
    if (t.isIdentifier(node) && parent && t.isReferenced(node, parent, above)) {
      uses.names.add(node.name);
      if (uses.tables.has(node.name)) readRow(node, parents, uses);
    }
    if (t.isJSXIdentifier(node)) uses.names.add(node.name);
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child: unknown = Reflect.get(node, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) visit(c, [node, ...parents]);
    }
  };
  visit(program, []);
  return uses;
}

/** `styles[variant].icon` and `const { icon } = styles[variant]` read a column; anything else may read all of them. */
function readRow(name: t.Identifier, parents: readonly t.Node[], { read }: Uses): void {
  const known = read.get(name.name);
  if (known === null) return;
  const [row, next] = parents;
  const isRow = (t.isMemberExpression(row) || t.isOptionalMemberExpression(row)) && row.object === name;
  const taken = isRow && (t.isMemberExpression(next) || t.isOptionalMemberExpression(next)) && next.object === row && !next.computed && t.isIdentifier(next.property) ? [next.property.name] : isRow && t.isVariableDeclarator(next) && t.isObjectPattern(next.id) ? namesTaken(next.id) : null;
  read.set(name.name, taken ? new Set([...(known ?? []), ...taken]) : null);
}

function namesTaken(pattern: t.ObjectPattern): string[] | null {
  const names = pattern.properties.map((p) => (t.isObjectProperty(p) ? keyOf(p) : null));
  return names.every((n) => n !== null) ? names : null;
}

const isTableRead = (init: t.Expression, tables: ReadonlyMap<string, unknown>): boolean => {
  const node = bare(init);
  return t.isMemberExpression(node) && t.isIdentifier(node.object) && tables.has(node.object.name);
};

function dropColumns(name: string, table: t.ObjectExpression, { read }: Uses): boolean {
  const taken = read.get(name);
  if (!taken) return false;
  let changed = false;
  for (const row of table.properties) {
    if (!t.isObjectProperty(row) || !t.isObjectExpression(row.value)) continue;
    const kept = row.value.properties.filter((p) => !t.isObjectProperty(p) || taken.has(keyOf(p) ?? '') || !t.isExpression(p.value) || !isClasses(p.value));
    if (kept.length === row.value.properties.length) continue;
    row.value.properties = kept;
    changed = true;
  }
  return changed;
}

/** A value that is nothing but text: a string, a list or a table of strings. */
function isClasses(value: t.Expression): boolean {
  const node = bare(value);
  if (t.isStringLiteral(node)) return true;
  if (t.isTemplateLiteral(node)) return !node.expressions.length;
  if (t.isArrayExpression(node)) return node.elements.every((e) => t.isExpression(e) && isClasses(e));
  return t.isObjectExpression(node) && node.properties.every((p) => t.isObjectProperty(p) && t.isExpression(p.value) && isClasses(p.value));
}
