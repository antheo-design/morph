import * as t from '@babel/types';
import { childAt, isNodeValue } from '../ir/walk.js';

/** Every child of a node that is a node, with the field it is in and its place in a list. */
export function childrenOf(node: t.Node): { node: t.Node; key: string; index: number }[] {
  return (t.VISITOR_KEYS[node.type] ?? []).flatMap((key) => {
    const value = childAt(node, key);
    if (Array.isArray(value)) return value.flatMap((v: unknown, index) => (isNodeValue(v) ? [{ node: v, key, index }] : []));
    return isNodeValue(value) ? [{ node: value, key, index: 0 }] : [];
  });
}

export interface Above {
  node: t.Node;
  /** where the one below stands in it */
  key: string;
  index: number;
}

/** Goes through a tree with what is above each node, the nearest last. A visit that gives `false` does not go in. */
export function walk(root: t.Node, visit: (node: t.Node, above: readonly Above[]) => boolean | void, above: readonly Above[] = []): void {
  if (visit(root, above) === false) return;
  for (const { node, key, index } of childrenOf(root)) walk(node, visit, [...above, { node: root, key, index }]);
}

/** The names a declared pattern declares: `{ a, b: [c = 1], ...rest }`. */
export function declaredIn(pattern: t.Node | null | undefined): t.Identifier[] {
  if (!pattern) return [];
  switch (pattern.type) {
    case 'Identifier':
      return [pattern];
    case 'ObjectPattern':
      return pattern.properties.flatMap((p) => declaredIn(p.type === 'RestElement' ? p.argument : p.value));
    case 'ArrayPattern':
      return pattern.elements.flatMap((e) => declaredIn(e));
    case 'AssignmentPattern':
      return declaredIn(pattern.left);
    case 'RestElement':
      return declaredIn(pattern.argument);
    default:
      return [];
  }
}

/** The names a node declares for what is inside it (a function, a block, a loop, a catch) or, for a statement, beside it. */
export function declaredBy(node: t.Node): t.Identifier[] {
  if (t.isFunction(node)) return [...node.params.flatMap((p) => declaredIn(p)), ...(t.isFunctionExpression(node) && node.id ? [node.id] : [])];
  if (t.isBlockStatement(node) || t.isProgram(node)) return node.body.flatMap(statementNames);
  if (t.isForStatement(node)) return node.init ? statementNames(node.init) : [];
  if (t.isForOfStatement(node) || t.isForInStatement(node)) return statementNames(node.left);
  if (t.isCatchClause(node)) return declaredIn(node.param);
  if (t.isSwitchStatement(node)) return node.cases.flatMap((c) => c.consequent.flatMap(statementNames));
  return [];
}

export function statementNames(statement: t.Node): t.Identifier[] {
  if (t.isVariableDeclaration(statement)) return statement.declarations.flatMap((d) => declaredIn(d.id));
  if ((t.isFunctionDeclaration(statement) || t.isClassDeclaration(statement)) && statement.id) return [statement.id];
  if (t.isImportDeclaration(statement)) return statement.specifiers.map((s) => s.local);
  if ((t.isExportNamedDeclaration(statement) || t.isExportDefaultDeclaration(statement)) && statement.declaration) return statementNames(statement.declaration);
  return [];
}

/** Whether an identifier is a name of its own there, not a key (`x.name`, `{ name: 1 }`), a label or an attribute. */
export function isName(node: t.Node, above: Above | undefined): boolean {
  if (t.isJSXIdentifier(node)) return Boolean(above && ((/^JSX(Opening|Closing)Element$/.test(above.node.type) && above.key === 'name') || (t.isJSXMemberExpression(above.node) && above.key === 'object'))) && (/^[A-Z$_]/.test(node.name) || t.isJSXMemberExpression(above!.node));
  if (!t.isIdentifier(node) || !above) return t.isIdentifier(node);
  const { node: parent, key } = above;
  if ((t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) && key === 'property') return parent.computed;
  if ((t.isObjectProperty(parent) || t.isObjectMethod(parent) || t.isClassMethod(parent) || t.isClassProperty(parent)) && key === 'key') return parent.computed || (t.isObjectProperty(parent) && parent.shorthand);
  if (t.isLabeledStatement(parent) || t.isBreakStatement(parent) || t.isContinueStatement(parent)) return false;
  return !/^TS(?!As|NonNull|Satisfies|TypeAssertion|Instantiation)/.test(parent.type);
}

/** The names a piece of code reads or sets that it does not declare itself, with every place. */
export function freeNames(root: t.Node | readonly t.Node[]): Map<string, t.Node[]> {
  const found = new Map<string, t.Node[]>();
  const go = (node: t.Node, above: Above | undefined, inside: ReadonlySet<string>): void => {
    const own = declaredBy(node);
    const now = own.length ? new Set([...inside, ...own.map((n) => n.name)]) : inside;
    if ((t.isIdentifier(node) || t.isJSXIdentifier(node)) && isName(node, above) && !inside.has(node.name)) found.set(node.name, [...(found.get(node.name) ?? []), node]);
    for (const c of childrenOf(node)) if (!(t.isObjectProperty(node) && node.shorthand && c.key === 'key')) go(c.node, { node, key: c.key, index: c.index }, now);
  };
  const roots = Array.isArray(root) ? (root as readonly t.Node[]) : [root as t.Node];
  const beside = new Set(roots.flatMap(statementNames).map((n) => n.name));
  for (const r of roots) go(r, undefined, beside);
  return found;
}

/** What wraps an expression and changes nothing of its value: parentheses and types. */
export function bareOf(node: t.Node): t.Node {
  let n = node;
  while (t.isTSAsExpression(n) || t.isTSNonNullExpression(n) || t.isTSSatisfiesExpression(n) || t.isTypeCastExpression(n) || t.isParenthesizedExpression(n) || t.isTSTypeAssertion(n)) n = n.expression;
  return n;
}

const AT_ONCE: ReadonlySet<string> = new Set('map flatMap filter forEach some every find findIndex findLast findLastIndex reduce reduceRight sort toSorted from useMemo useState useReducer'.split(' '));

/** When a function that stands there runs: null at once, where it is written; otherwise a word for the moment. */
export function runsLater(above: Above | undefined): string | null {
  if (!above) return 'later';
  const { node: parent, key, index } = above;
  if (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) {
    if (key === 'callee') return null;
    const { callee } = parent;
    const name = t.isIdentifier(callee) ? callee.name : (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && t.isIdentifier(callee.property) ? callee.property.name : '?';
    return AT_ONCE.has(name) ? null : `${name}#${index}`;
  }
  if (t.isJSXExpressionContainer(parent)) return 'attribute';
  if (t.isObjectProperty(parent) && t.isIdentifier(parent.key)) return `.${parent.key.name}`;
  return 'later';
}
