import { Comparer, type Answer, type Ends } from '../../src/proof/compare.js';
import type { Closure } from '../../src/proof/closure.js';
import { Kit } from '../../src/proof/kit.js';
import { Scope, UnitScope } from '../../src/proof/scope.js';
import { declaredIn, Types } from '../../src/proof/types.js';
import type { State } from '../../src/proof/state.js';
import type { FormSource } from '../../src/form/types.js';
import { unit } from './forms.js';

export interface Told {
  verdict: 'same' | 'differs' | 'open';
  reason: string;
  rules: string[];
}

/** Compares the function `go` of a React component with the one of its converted form, called with the same arguments. */
export function pair(parts: string, react: string, output: string, source: FormSource = 'vue', ends: Ends = 'ignored'): Told {
  const kit = new Kit();
  const read = (s: FormSource, go: string) => {
    const u = unit(s, `${parts}\n  function go = ${go}`);
    return { u, scope: new Scope(new UnitScope(u), u.components[0]!) };
  };
  const [a, b] = [read('react', react), read(source, output)];
  const comparer = new Comparer(kit, declaredIn(a.scope, new Types(a.u), new Map()));
  const go = (s: Scope): Closure => {
    const f = comparer.runner.values.functionOf(s.functions().find((x) => x.own === 'go')!, s);
    if (f.t !== 'closure') throw new Error('`go` is no function');
    return f.closure;
  };
  const args = [0, 1].map((i) => kit.sym('arg', `0.${i}`));
  const { value: answer, rules } = kit.watch((): Answer => comparer.runs((st: State) => comparer.runner.call(go(a.scope), args, st), (st: State) => comparer.runner.call(go(b.scope), args, st), comparer.link(a.scope, b.scope), ends));
  return answer.same ? { verdict: 'same', reason: '', rules } : { verdict: answer.why.sure ? 'differs' : 'open', reason: answer.why.reason, rules };
}
