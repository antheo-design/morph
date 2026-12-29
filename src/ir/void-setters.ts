import * as t from '@babel/types';
import type { FunctionIR, ModuleIR } from './model.js';

/**
 * A hook's `const toggle = () => setOpen(!open)` gives nothing back, as a setter gives nothing. Written with an assignment
 * it would give the new value (`() => (open.value = !open.value)`), which a caller of the hook can see. So the call becomes
 * a statement: `() => { open.value = !open.value; }`. In a component nobody outside sees what its functions give.
 */
export function dropSetterResults(mod: ModuleIR): void {
  for (const hook of mod.hooks) {
    for (const item of hook.items) if (item.kind === 'function') settle(item.node, hook);
    if (hook.returns) t.traverseFast(hook.returns, (n) => void (t.isFunction(n) && settle(n, hook)));
  }
}

function settle(node: t.Function, fn: FunctionIR): void {
  if (!t.isArrowFunctionExpression(node) || !t.isCallExpression(node.body) || !t.isIdentifier(node.body.callee)) return;
  const kind = fn.bindings.get(fn.refs.get(node.body.callee) ?? '')?.kind;
  if (kind !== 'setter' && kind !== 'dispatch') return;
  node.body = t.blockStatement([t.expressionStatement(node.body)]);
  node.expression = false;
}
