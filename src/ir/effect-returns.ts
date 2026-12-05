import * as t from '@babel/types';
import type { ModuleIR } from './model.js';
import type { TypeOracle } from './oracle.js';

/**
 * An effect written as an expression (`useEffect(() => subscribe(fn), [])`) returns that expression's value, and React
 * runs it on cleanup when it is a function. Lowering keeps it returned (ScriptItem `returnsExpression`); here React's
 * types decide: a value that is never a function (`() => doThing()` with `doThing(): void`) becomes a statement, so the
 * targets register no cleanup for it. Without an answer the return stays: every target registers a returned value
 * only when it is a function.
 */
export function settleEffectReturns(mod: ModuleIR, oracle: TypeOracle): void {
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      if (item.kind !== 'effect' || !item.returnsExpression) continue;
      // the last statement (a hook's live argument may be read into a const before it: ir/live-args)
      const at = item.body.body.length - 1;
      const ret = item.body.body[at];
      if (!t.isReturnStatement(ret) || !ret.argument) continue;
      if (oracle.functionKind(mod.file, ret.argument.loc) !== 'never') continue;
      item.body.body[at] = t.expressionStatement(ret.argument);
      item.returnsExpression = false;
    }
  }
}
