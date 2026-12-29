import * as t from '@babel/types';

/**
 * Which names a piece of code declares, and where. The form's code is loose Babel nodes with no Program above them, and it
 * is rewritten all the time, so Babel's own scopes (built once, from a Program) do not fit; these are worked out on the way
 * down by walk.ts.
 */
export interface Scope {
  readonly names: ReadonlySet<string>;
  readonly parent: Scope | null;
}

export const NO_SCOPE: Scope = { names: new Set(), parent: null };

export function scopeOf(names: Iterable<string>, parent: Scope | null = null): Scope {
  return { names: new Set(names), parent };
}

/** Whether a name is declared at this point. */
export function inScope(scope: Scope | null, name: string): boolean {
  for (let s = scope; s; s = s.parent) if (s.names.has(name)) return true;
  return false;
}

/** The scope a name is declared in, from the point of view of an inner one. */
export function declaringScope(scope: Scope | null, name: string): Scope | null {
  for (let s = scope; s; s = s.parent) if (s.names.has(name)) return s;
  return null;
}

/** The names a pattern declares, in the order it is written: `{ a, b: [c] = [], ...rest }` gives a, c, rest. */
export function namesOf(pattern: t.Node | null | undefined): string[] {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name];
    case 'ObjectPattern':
      return pattern.properties.flatMap((p) => namesOf(t.isRestElement(p) ? p.argument : p.value));
    case 'ArrayPattern':
      return pattern.elements.flatMap((e) => namesOf(e));
    case 'AssignmentPattern':
      return namesOf(pattern.left);
    case 'RestElement':
      return namesOf(pattern.argument);
    case 'TSParameterProperty':
      return namesOf(pattern.parameter);
    default:
      return [];
  }
}

/** What a statement declares for the block it stands in; `var` is the function's, not the block's (see hoistedIn). */
export function declaredBy(statement: t.Node): string[] {
  switch (statement.type) {
    case 'VariableDeclaration':
      return statement.kind === 'var' ? [] : statement.declarations.flatMap((d) => namesOf(d.id));
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'TSEnumDeclaration':
      return statement.id ? [statement.id.name] : [];
    case 'TSModuleDeclaration':
      return t.isIdentifier(statement.id) ? [statement.id.name] : [];
    case 'ImportDeclaration':
      return statement.specifiers.map((s) => s.local.name);
    case 'TSImportEqualsDeclaration':
      return [statement.id.name];
    case 'ExportNamedDeclaration':
    case 'ExportDefaultDeclaration':
      return statement.declaration ? declaredBy(statement.declaration) : [];
    default:
      return [];
  }
}

export function declaredIn(statements: readonly t.Node[]): string[] {
  return statements.flatMap(declaredBy);
}

/** The `var` names of a function or file, found in every block of it but not in functions inside. */
export function hoistedIn(node: t.Node): string[] {
  const names: string[] = [];
  const visit = (n: t.Node): void => {
    if (t.isFunction(n) || t.isClass(n)) return;
    if (t.isVariableDeclaration(n) && n.kind === 'var') names.push(...n.declarations.flatMap((d) => namesOf(d.id)));
    for (const child of childrenOf(n)) visit(child);
  };
  for (const child of childrenOf(node)) visit(child);
  return names;
}

/** Direct child nodes, by Babel's own list of keys. Types are children too. */
export function childrenOf(node: t.Node): t.Node[] {
  const out: t.Node[] = [];
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) out.push(...(value.filter(Boolean) as t.Node[]));
    else if (value) out.push(value as t.Node);
  }
  return out;
}

const TYPE_ONLY = new Set([
  ...(t.FLIPPED_ALIAS_KEYS.TSType ?? []),
  'TSTypeAnnotation',
  'TSTypeParameterInstantiation',
  'TSTypeParameterDeclaration',
  'TSTypeParameter',
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSDeclareFunction',
  'TSDeclareMethod',
  'TSIndexSignature',
  'TSClassImplements',
  'TSInterfaceHeritage',
  'TSNamespaceExportDeclaration',
]);

/** Whether a node is a type: it is gone when the code runs. */
export function isTypeOnly(node: t.Node): boolean {
  // `export type { Size }` and the `type Size` in `export { type Size, size }`
  if ((t.isExportNamedDeclaration(node) && !node.declaration) || t.isExportSpecifier(node)) return node.exportKind === 'type';
  return TYPE_ONLY.has(node.type) || ((t.isVariableDeclaration(node) || t.isClassDeclaration(node) || t.isTSEnumDeclaration(node) || t.isTSModuleDeclaration(node)) && node.declare === true);
}

/** `x as T`, `x satisfies T`, `x!`, `<T>x`, `f<T>`, `(x)`: the value inside. */
export function unwrap(node: t.Expression): t.Expression;
export function unwrap(node: t.Node): t.Node;
export function unwrap(node: t.Node): t.Node {
  let n = node;
  while (
    t.isTSAsExpression(n) ||
    t.isTSSatisfiesExpression(n) ||
    t.isTSNonNullExpression(n) ||
    t.isTSTypeAssertion(n) ||
    t.isTSInstantiationExpression(n) ||
    t.isParenthesizedExpression(n)
  ) {
    n = n.expression;
  }
  return n;
}

/**
 * Whether a JSX name is a value read from code (`<Card>`, `<motion.div>`, `<Icon>`) and not a tag. By JSX's rule a name in
 * lower case is a tag, so a value renamed to one (`icon: Icon` read back as `icon`) carries a mark (markJsxValue).
 */
export function isJsxValue(name: t.JSXIdentifier): boolean {
  return name.extra?.value === true || !/^[a-z]|-/.test(name.name);
}

export function markJsxValue(name: t.JSXIdentifier): void {
  name.extra = { ...name.extra, value: true };
}
