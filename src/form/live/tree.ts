import * as t from '@babel/types';
import { unwrap } from '../scope.js';

/** Small builders and questions about code that every part of the reader needs. */
export function id(name: string, at?: t.Node | null): t.Identifier {
  return standsAt(t.identifier(name), at);
}

/** Gives a node made while reading the place of the one it stands for, so messages about it point somewhere. */
export function standsAt<N extends t.Node>(node: N, at?: t.Node | null): N {
  if (at?.loc) {
    node.loc = at.loc;
    node.start = at.start;
    node.end = at.end;
  }
  return node;
}

/** A cast, a `!` or brackets around an expression: the nodes between it and `unwrap` of it, which say nothing when the code runs. */
export function wrappersOf(node: t.Node): t.Node[] {
  const out: t.Node[] = [];
  const bare = unwrap(node);
  for (let n = node; n !== bare; n = (n as t.TSAsExpression).expression) out.push(n);
  return out;
}

export const undefinedValue = (): t.Identifier => t.identifier('undefined');

export function isUndefined(node: t.Node | null | undefined): boolean {
  return t.isIdentifier(node, { name: 'undefined' }) || (t.isUnaryExpression(node, { operator: 'void' }) && t.isNumericLiteral(node.argument));
}

/** `a.b` or `a['b c']`. */
export function member(object: t.Expression, key: string | t.Expression, optional = false): t.Expression {
  const plain = typeof key === 'string' && t.isValidIdentifier(key, false);
  const property = typeof key === 'string' ? (plain ? t.identifier(key) : t.stringLiteral(key)) : key;
  return optional ? t.optionalMemberExpression(object, property, !plain, true) : t.memberExpression(object, property, !plain);
}

export function propertyName(key: string): t.Identifier | t.StringLiteral {
  return t.isValidIdentifier(key, false) ? t.identifier(key) : t.stringLiteral(key);
}

/** `{ key: value }`, short when both are the same name. */
export function property(key: string, value: t.Expression): t.ObjectProperty {
  const name = propertyName(key);
  return t.objectProperty(name, value, false, t.isIdentifier(name) && t.isIdentifier(value, { name: name.name }));
}

export function isMember(node: t.Node | null | undefined): node is t.MemberExpression | t.OptionalMemberExpression {
  return t.isMemberExpression(node) || t.isOptionalMemberExpression(node);
}

export function isCall(node: t.Node | null | undefined): node is t.CallExpression | t.OptionalCallExpression {
  return t.isCallExpression(node) || t.isOptionalCallExpression(node);
}

/** The name of a member that is fixed when the code is written: `a.b`, `a['b']`, `a[0]`. */
/** Stands for something whose declaration could not be read. The name is only for messages: nobody knows what it holds. */
export function unread(name: string, at: t.Node): t.Identifier {
  const out = id(/^[A-Za-z_$][\w$]*$/.test(name) ? name : 'unread', at);
  out.extra = { ...out.extra, unread: true };
  return out;
}
export const isUnread = (node: t.Node): boolean => node.extra?.unread === true;

export function memberKey(node: t.MemberExpression | t.OptionalMemberExpression): string | null {
  if (!node.computed) return t.isIdentifier(node.property) ? node.property.name : null;
  return literalKey(node.property);
}

/** The name of an object's own member, or null for a computed one. */
export function keyOf(node: t.ObjectProperty | t.ObjectMethod | t.ClassMethod | t.ClassProperty | t.TSPropertySignature | t.TSMethodSignature): string | null {
  if (!node.computed && t.isIdentifier(node.key)) return node.key.name;
  return literalKey(node.key);
}

function literalKey(node: t.Node): string | null {
  const n = unwrap(node);
  if (t.isStringLiteral(n)) return n.value;
  if (t.isNumericLiteral(n)) return String(n.value);
  if (t.isTemplateLiteral(n) && !n.expressions.length) return n.quasis[0]?.value.cooked ?? null;
  return null;
}

/** The members of an object written out, by name; null when a spread or a computed name hides some. */
export function membersOf(node: t.ObjectExpression): Map<string, t.ObjectProperty | t.ObjectMethod> | null {
  const out = new Map<string, t.ObjectProperty | t.ObjectMethod>();
  for (const p of node.properties) {
    const key = t.isSpreadElement(p) ? null : keyOf(p);
    if (key === null || t.isSpreadElement(p)) return null;
    out.set(key, p);
  }
  return out;
}

export type Func = t.ArrowFunctionExpression | t.FunctionExpression;

export function isFunc(node: t.Node | null | undefined): node is Func {
  return t.isArrowFunctionExpression(node) || t.isFunctionExpression(node);
}

/** The function a member holds, whichever way it is written: `{ f() {} }`, `{ f: () => {} }`. */
export function funcOf(node: t.ObjectProperty | t.ObjectMethod): Func | null {
  if (t.isObjectMethod(node)) {
    return standsAt(t.functionExpression(null, node.params as t.FunctionExpression['params'], node.body, node.generator, node.async), node);
  }
  const value = t.isExpression(node.value) ? unwrap(node.value) : null;
  return isFunc(value) ? value : null;
}

/** The one expression a function gives back, when that is all it does. */
export function resultOf(fn: Func): t.Expression | null {
  if (fn.async || fn.generator) return null;
  if (!t.isBlockStatement(fn.body)) return fn.body;
  const only = fn.body.body.length === 1 ? fn.body.body[0] : null;
  return t.isReturnStatement(only) ? (only.argument ?? undefinedValue()) : null;
}

/** What calling a function without arguments is worth, as one expression: its result, or the call written in place. */
export function called(fn: Func): t.Expression {
  return resultOf(fn) ?? standsAt(t.callExpression(fn, []), fn);
}

/** Whether evaluating an expression twice gives the same thing and does nothing else. */
export function isStill(node: t.Node): boolean {
  const n = unwrap(node);
  if (t.isIdentifier(n) || t.isLiteral(n) || t.isThisExpression(n)) return !t.isTemplateLiteral(n) || n.expressions.every(isStill);
  if (isMember(n)) return isStill(n.object) && (!n.computed || isStill(n.property));
  if (t.isBinaryExpression(n)) return isStill(n.left) && isStill(n.right);
  if (t.isUnaryExpression(n)) return n.operator !== 'delete' && isStill(n.argument);
  // `$latest(x)`: a read
  return t.isCallExpression(n) && t.isIdentifier(n.callee, { name: '$latest' });
}

export function statement(expression: t.Expression): t.ExpressionStatement {
  return standsAt(t.expressionStatement(expression), expression);
}

export function constant(name: string, value: t.Expression): t.VariableDeclaration {
  return t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), value)]);
}

/** The functions at the top of a file, by name. */
export function functionsOf(statements: t.Statement[]): [string, t.Function][] {
  return statements.flatMap((s): [string, t.Function][] => {
    const inner = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isFunctionDeclaration(inner) && inner.id) return [[inner.id.name, inner]];
    if (!t.isVariableDeclaration(inner)) return [];
    return inner.declarations.flatMap((d): [string, t.Function][] => {
      const fn = d.init && unwrap(d.init);
      return t.isIdentifier(d.id) && isFunc(fn) ? [[d.id.name, fn]] : [];
    });
  });
}
