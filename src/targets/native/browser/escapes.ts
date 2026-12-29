import type { Binding, NodePath, Scope } from '@babel/traverse';
import * as t from '@babel/types';

const ESCAPE = /^(?:Escape|Esc)$/;

/** `e.key === 'Escape'`, or `!==` where `not`: whether a condition asks that of the event. */
function asksEscape(test: t.Node, event: string, not: boolean): boolean {
  if (!t.isBinaryExpression(test) || !(not ? /^!==?$/ : /^===?$/).test(test.operator)) return false;
  const [key, value] = t.isMemberExpression(test.left) ? [test.left, test.right] : [test.right, test.left];
  if (!t.isMemberExpression(key) || !t.isIdentifier(key.object, { name: event }) || !t.isIdentifier(key.property)) return false;
  return /^(?:key|code)$/.test(key.property.name) ? t.isStringLiteral(value) && ESCAPE.test(value.value) : /^(?:keyCode|which)$/.test(key.property.name) && t.isNumericLiteral(value, { value: 27 });
}

const operands = (test: t.Expression, operator: '&&' | '||'): t.Expression[] => (t.isLogicalExpression(test, { operator }) ? [...operands(test.left, operator), ...operands(test.right, operator)] : [test]);

const leaves = (statement: t.Statement): boolean => t.isReturnStatement(statement) || (t.isBlockStatement(statement) && statement.body.some((one) => t.isReturnStatement(one)));

type Handler = NodePath<t.ArrowFunctionExpression | t.FunctionExpression | t.FunctionDeclaration>;

/** The function a listener is: written there, a constant of the component, or handed to a hook that gives it back. */
export function handlerOf(given: NodePath): Handler | null {
  if (given.isArrowFunctionExpression() || given.isFunctionExpression() || given.isFunctionDeclaration()) return given;
  if (given.isCallExpression() && /^(?:React\.)?use(?:Callback|EffectEvent)$/.test(given.get('callee').toString())) return handlerOf(given.get('arguments')[0] as NodePath);
  if (!given.isIdentifier()) return null;
  const binding = given.scope.getBinding(given.node.name);
  if (!binding?.constant) return null;
  if (binding.path.isFunctionDeclaration()) return binding.path;
  const init = binding.path.isVariableDeclarator() ? (binding.path.get('init') as NodePath) : null;
  return init && !init.isIdentifier() ? handlerOf(init) : null;
}

interface Place {
  into: t.BlockStatement;
  at: number;
  /** something else than the key was asked before */
  isSaid: boolean;
}

/** Where a key listener does what it does for Escape: `if (e.key === 'Escape') …`; null when it does not say so. */
function placesIn(handler: Handler): Place[] | null {
  const [event] = handler.node.params;
  if (!t.isIdentifier(event)) return null;
  const { body: does } = handler.node;
  // `(e) => e.key === 'Escape' && close()`
  if (t.isLogicalExpression(does, { operator: '&&' })) handler.node.body = t.blockStatement([t.ifStatement(does.left, t.blockStatement([t.expressionStatement(does.right)]))]);
  if (!t.isBlockStatement(handler.node.body)) return null;
  const { name } = event;
  const found: Place[] = [];
  const visit = (block: t.BlockStatement, already: boolean): void => {
    let isSaid = already;
    for (const [i, one] of block.body.entries()) {
      if (t.isExpressionStatement(one) && t.isLogicalExpression(one.expression, { operator: '&&' })) block.body[i] = t.ifStatement(one.expression.left, t.blockStatement([t.expressionStatement(one.expression.right)]));
      const asks = block.body[i];
      if (!t.isIfStatement(asks)) continue;
      const all = operands(asks.test, '&&');
      const none = operands(asks.test, '||');
      if (all.some((test) => asksEscape(test, name, false))) {
        if (!t.isBlockStatement(asks.consequent)) asks.consequent = t.blockStatement([asks.consequent]);
        found.push({ into: asks.consequent, at: 0, isSaid: isSaid || all.length > 1 });
      } else if (none.some((test) => asksEscape(test, name, true)) && leaves(asks.consequent)) found.push({ into: block, at: i + 1, isSaid: isSaid || none.length > 1 });
      else {
        if (t.isBlockStatement(asks.consequent)) visit(asks.consequent, true);
        if (t.isBlockStatement(asks.alternate)) visit(asks.alternate, isSaid);
        else if (t.isIfStatement(asks.alternate)) {
          const next = t.blockStatement([asks.alternate]);
          asks.alternate = next;
          visit(next, isSaid);
        }
        if (leaves(asks.consequent)) isSaid = true;
      }
    }
  };
  visit(handler.node.body, false);
  return found;
}

/**
 * What stands open while a key listener that is always there has something to close: `open` where all that Escape does is
 * `setOpen(false)`. Null when it does anything else, or what it closes is not known here.
 */
export function closedByEscape(given: NodePath): t.Identifier[] | null {
  const handler = handlerOf(given);
  const found = handler && placesIn(handler);
  if (!handler || !found?.length) return null;
  const open: t.Identifier[] = [];
  const closes = (statement: t.Statement, scope: Scope, depth = 0): boolean => {
    if (t.isReturnStatement(statement) && !statement.argument) return true;
    if (t.isBlockStatement(statement)) return statement.body.every((one) => closes(one, scope, depth));
    if (!t.isExpressionStatement(statement)) return false;
    const { expression: does } = statement;
    if (!t.isCallExpression(does) && !t.isOptionalCallExpression(does)) return false;
    const { callee, arguments: args } = does;
    // `e.stopPropagation()`, `input.current?.blur()`
    if (t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) return t.isIdentifier(callee.property) && /^(?:preventDefault|stop(?:Immediate)?Propagation|blur|focus)$/.test(callee.property.name);
    if (!t.isIdentifier(callee)) return false;
    const binding = scope.getBinding(callee.name);
    if (!binding) return false;
    const state = stateOf(binding);
    const [value] = args;
    if (!state) {
      const named = binding.path.isVariableDeclarator() || binding.path.isFunctionDeclaration() ? handlerOf(binding.path.isFunctionDeclaration() ? binding.path : (binding.path.get('init') as NodePath)) : null;
      if (!named || depth > 3 || args.length) return false;
      const { body } = named.node;
      return closes(t.isBlockStatement(body) ? body : t.expressionStatement(body), named.scope, depth + 1);
    }
    const nothing = args.length === 1 && (t.isNullLiteral(value) || t.isBooleanLiteral(value, { value: false }) || t.isIdentifier(value, { name: 'undefined' }));
    if (!nothing && !t.isStringLiteral(value, { value: '' })) return false;
    if (!open.some((one) => t.isNodesEquivalent(one, state))) open.push(t.cloneNode(state));
    return true;
  };
  return found.every(({ into, at }) => into.body.slice(at).every((one) => closes(one, handler.scope))) && open.length ? open : null;
}

/** The state a function sets: `open` for `setOpen` of `const [open, setOpen] = useState(false)`. */
function stateOf(binding: Binding): t.Identifier | null {
  const { path, identifier } = binding;
  if (!path.isVariableDeclarator()) return null;
  const { id, init } = path.node;
  if (!t.isArrayPattern(id) || id.elements[1] !== identifier || !t.isIdentifier(id.elements[0]) || !t.isCallExpression(init)) return null;
  const { callee } = init;
  return t.isIdentifier(callee, { name: 'useState' }) || (t.isMemberExpression(callee) && t.isIdentifier(callee.property, { name: 'useState' })) ? id.elements[0] : null;
}

/**
 * A key listener that is always there and says itself when Escape means something: `if (e.key === 'Escape' && open)`. There
 * the press is used up, and at all other times the back button goes back. False when the listener does not say it.
 */
export function useUpEscape(given: NodePath): boolean {
  const handler = handlerOf(given);
  const found = handler && placesIn(handler);
  const event = handler?.node.params[0];
  if (!found || !t.isIdentifier(event)) return false;
  const { name } = event;
  if (!found.length || !found.every(({ isSaid }) => isSaid)) return false;
  for (const { into, at } of [...found].sort((a, b) => b.at - a.at)) {
    const isThere = into.body.slice(at).some((one) => t.isExpressionStatement(one) && t.isCallExpression(one.expression) && t.isMemberExpression(one.expression.callee) && t.isIdentifier(one.expression.callee.property, { name: 'preventDefault' }));
    if (!isThere) into.body.splice(at, 0, t.expressionStatement(t.callExpression(t.memberExpression(t.identifier(name), t.identifier('preventDefault')), [])));
  }
  return true;
}
