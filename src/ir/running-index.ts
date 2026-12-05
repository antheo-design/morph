import * as t from '@babel/types';
import type { NodePath } from '@babel/traverse';

/**
 * A running index across nested loops (`let index = -1;` then `index += 1; const i = index;` first thing in each inner
 * row): React renders the rows in order, so each row reads its position in the flattened list. That position is a
 * pure function of the data: the rows of the earlier outer items plus the row's own position. Written that way
 * (`const index = -1 + 1 + indexStarts[gi]! + ri`, with `indexStarts` the sums of the earlier items' row counts
 * computed where `index` was declared), each row computes it on its own, as a template renders rows. Rewrites the
 * component's source before lowering; anything but that exact shape is left alone (and reported by lowering).
 */
export function precomputeRunningIndex(fnPath: NodePath<t.Function>): void {
  const body = fnPath.node.body;
  if (!t.isBlockStatement(body)) return;
  let changed = false;
  for (const stmt of [...body.body]) {
    if (!t.isVariableDeclaration(stmt, { kind: 'let' }) || stmt.declarations.length !== 1) continue;
    const d = stmt.declarations[0];
    // where it starts: a number, or a value made of names and numbers that stays put while the component renders
    const init = d?.init ?? null;
    if (!d || !t.isIdentifier(d.id) || !init || !plainValue(init)) continue;
    const binding = fnPath.scope.getBinding(d.id.name);
    const declared = binding?.path;
    const initPath = declared?.isVariableDeclarator() ? declared.get('init') : null;
    if (!initPath || !initPath.isExpression() || !readsOnlyBefore(initPath, fnPath, stmt)) continue;
    const write = binding?.constantViolations.length === 1 ? binding.constantViolations[0] : undefined;
    if (!binding || !write || !isIncrement(write.node)) continue;
    // the increment is the first statement of a `.map()` row: `index += 1;`, or `const i = ++n;` (`n++` reads the
    // value before)
    const declarator = write.parentPath?.isVariableDeclarator() && write.parentPath.node.init === write.node && t.isIdentifier(write.parentPath.node.id) ? write.parentPath.node : null;
    const statement = declarator ? write.parentPath?.parentPath : write.parentPath;
    const block = statement?.parentPath;
    const row = block?.parentPath;
    if (!statement || !(statement.isExpressionStatement() || (declarator && statement.isVariableDeclaration() && statement.node.declarations.length === 1)) || !block?.isBlockStatement() || block.node.body[0] !== statement.node) continue;
    const before = t.isUpdateExpression(write.node) && !write.node.prefix;
    if (!row || !(row.isArrowFunctionExpression() || row.isFunctionExpression())) continue;
    const innerCall = row.parentPath;
    if (!innerCall?.isCallExpression() || innerCall.node.arguments[0] !== row.node || !isMapCall(innerCall.node)) continue;
    // every read is inside that row, after the increment
    if (!binding.referencePaths.every((r) => r.node === write.node || r.parentPath?.node === write.node || (r.findParent((p) => p === row) && (r.node.start ?? 0) > (statement.node.end ?? 0)))) continue;
    const innerCallee = innerCall.get('callee');
    if (!innerCallee.isMemberExpression()) continue;
    const inner = innerCallee.node;
    // the row's own position, and the outer row's when the loop is nested in another `.map()`
    const outerRow = innerCall.getFunctionParent();
    if (!outerRow) continue;
    let offset: t.Expression | null = null;
    let starts: t.VariableDeclaration | null = null;
    if (outerRow !== fnPath) {
      const outerCall = outerRow.parentPath;
      if (!(outerRow.isArrowFunctionExpression() || outerRow.isFunctionExpression()) || !outerCall?.isCallExpression() || outerCall.node.arguments[0] !== outerRow.node || !isMapCall(outerCall.node)) continue;
      if (outerCall.getFunctionParent() !== fnPath) continue;
      const item = outerRow.node.params[0];
      if (!t.isIdentifier(item)) continue;
      const outerCallee = outerCall.get('callee');
      if (!outerCallee.isMemberExpression()) continue;
      const outerIterable = outerCallee.node.object;
      // the outer list is there where the counter was declared
      if (!readsOnlyBefore(outerCallee.get('object'), fnPath, stmt)) continue;
      // the inner list is read from the outer item only (`g.rows`)
      if (!readsOnly(innerCallee.get('object'), outerRow, item.name)) continue;
      const outerIndex = indexParam(outerRow.node, fnPath, 'groupIndex');
      const name = fresh(fnPath, `${d.id.name}Starts`);
      const each = t.identifier('each');
      const at = Object.assign(t.identifier('at'), { typeAnnotation: t.tsTypeAnnotation(t.tsNumberKeyword()) });
      const sum = Object.assign(t.identifier('sum'), { typeAnnotation: t.tsTypeAnnotation(t.tsNumberKeyword()) });
      const rowsOf = renameIn(inner.object, item.name, each);
      // indexStarts[k]: how many inner rows the outer items before k render
      const init = t.callExpression(t.memberExpression(t.cloneNode(outerIterable, true), t.identifier('map')), [
        t.arrowFunctionExpression(
          [Object.assign(t.identifier('_'), { typeAnnotation: t.tsTypeAnnotation(t.tsUnknownKeyword()) }), at],
          t.callExpression(t.memberExpression(t.callExpression(t.memberExpression(t.cloneNode(outerIterable, true), t.identifier('slice')), [t.numericLiteral(0), t.identifier('at')]), t.identifier('reduce')), [
            t.arrowFunctionExpression([sum, each], t.binaryExpression('+', t.identifier('sum'), t.memberExpression(rowsOf, t.identifier('length')))),
            t.numericLiteral(0),
          ]),
        ),
      ]);
      starts = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(name), init)]);
      offset = t.tsNonNullExpression(t.memberExpression(t.identifier(name), t.identifier(outerIndex), true));
    }
    const rowIndex = indexParam(row.node, fnPath, 'rowIndex');
    const parts: t.Expression[] = [...(offset ? [offset] : []), t.identifier(rowIndex)];
    const value = numberValue(init);
    const first: t.Expression = value !== null ? t.numericLiteral(value + 1) : t.binaryExpression('+', t.parenthesizedExpression(t.cloneNode(init, true)), t.numericLiteral(1));
    const position = parts.reduce<t.Expression>((a, b) => t.binaryExpression('+', a, b), first);
    const counter = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(d.id.name), position)]);
    if (declarator && t.isIdentifier(declarator.id)) {
      const value = before ? t.binaryExpression('-', t.identifier(d.id.name), t.numericLiteral(1)) : t.identifier(d.id.name);
      statement.replaceWithMultiple([counter, t.variableDeclaration('const', [t.variableDeclarator(t.cloneNode(declarator.id), value)])]);
    } else statement.replaceWith(counter);
    const at = body.body.indexOf(stmt);
    body.body.splice(at, 1, ...(starts ? [starts] : []));
    changed = true;
  }
  if (changed) fnPath.scope.crawl();
}

function numberValue(e: t.Node | null | undefined): number | null {
  if (t.isNumericLiteral(e)) return e.value;
  if (t.isUnaryExpression(e, { operator: '-' }) && t.isNumericLiteral(e.argument)) return -e.argument.value;
  return null;
}

/** Names, numbers and arithmetic on them (`lead - 1`, `props.start`): nothing that calls or writes. */
function plainValue(e: t.Node): boolean {
  if (t.isNumericLiteral(e) || t.isIdentifier(e)) return true;
  if (t.isUnaryExpression(e) && (e.operator === '-' || e.operator === '+')) return plainValue(e.argument);
  if (t.isBinaryExpression(e) && /^[-+*/%]$/.test(e.operator)) return plainValue(e.left) && plainValue(e.right);
  if (t.isMemberExpression(e) && !e.computed) return plainValue(e.object);
  if (t.isParenthesizedExpression(e)) return plainValue(e.expression);
  return false;
}

/** `n += 1`, `n++`, `++n` */
function isIncrement(n: t.Node): boolean {
  if (t.isUpdateExpression(n)) return n.operator === '++';
  return t.isAssignmentExpression(n, { operator: '+=' }) && t.isNumericLiteral(n.right, { value: 1 });
}

function isMapCall(call: t.CallExpression): boolean {
  return t.isMemberExpression(call.callee) && !call.callee.computed && t.isIdentifier(call.callee.property, { name: 'map' });
}

/** A name nothing in the component declares. */
function fresh(fnPath: NodePath<t.Function>, base: string): string {
  let name = base;
  for (let i = 2; fnPath.scope.hasBinding(name) || hasInner(fnPath, name); i++) name = `${base}${i}`;
  return name;
}

function hasInner(fnPath: NodePath<t.Function>, name: string): boolean {
  let found = false;
  fnPath.traverse({
    Scope(p) {
      if (p.scope.hasOwnBinding(name)) found = true;
    },
  });
  return found;
}

/** The index parameter of a `.map()` row, added when the row does not take one. */
function indexParam(row: t.ArrowFunctionExpression | t.FunctionExpression, fnPath: NodePath<t.Function>, base: string): string {
  const second = row.params[1];
  if (t.isIdentifier(second)) return second.name;
  const name = fresh(fnPath, base);
  if (!row.params[0]) row.params.push(t.identifier('_item'));
  row.params[1] = t.identifier(name);
  return name;
}

/** Every name the expression reads is bound before `before` (or outside the component). */
function readsOnlyBefore(expr: NodePath, fnPath: NodePath<t.Function>, before: t.Statement): boolean {
  let ok = true;
  const check = (p: NodePath<t.Identifier>): void => {
    if (!p.isReferencedIdentifier()) return;
    const b = p.scope.getBinding(p.node.name);
    if (b && b.scope === fnPath.scope && (b.path.node.start ?? 0) > (before.start ?? 0)) ok = false;
  };
  if (expr.isIdentifier()) check(expr);
  expr.traverse({ Identifier: check });
  return ok;
}

/** The expression reads, of the outer row's names, only its item. */
function readsOnly(expr: NodePath, outerRow: NodePath, item: string): boolean {
  let ok = true;
  const check = (p: NodePath<t.Identifier>): void => {
    if (!p.isReferencedIdentifier()) return;
    const b = p.scope.getBinding(p.node.name);
    if (b && b.scope === outerRow.scope && p.node.name !== item) ok = false;
  };
  if (expr.isIdentifier()) check(expr);
  expr.traverse({ Identifier: check });
  return ok;
}

/** A copy of an expression with one free name replaced. */
function renameIn(e: t.Expression, from: string, to: t.Identifier): t.Expression {
  const copy = t.cloneNode(e, true);
  const visit = (n: t.Node, parent: t.Node | null): t.Node => {
    if (t.isIdentifier(n) && n.name === from && !(parent && t.isMemberExpression(parent) && parent.property === n && !parent.computed)) return t.cloneNode(to);
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const v: unknown = Reflect.get(n, key);
      if (Array.isArray(v)) v.forEach((c, i) => t.isNode(c) && (v[i] = visit(c, n)));
      else if (t.isNode(v)) Reflect.set(n, key, visit(v, n));
    }
    return n;
  };
  const out = visit(copy, null);
  return t.isExpression(out) ? out : copy;
}
