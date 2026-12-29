import * as t from '@babel/types';
import { declaringScope, unwrap } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormStep } from '../../../form/types.js';
import { walkCode } from '../../../form/walk.js';
import type { Hooks } from './hooks.js';
import { capital } from './names.js';
import type { Asked } from './remedy.js';

/**
 * `const ns = useNamespace()`: elsewhere a function with such a name may be an ordinary one, called once like any other. React
 * goes by the name and wants the call at the top of the component, on every render. The first answer is the one to keep, unless
 * the function's own code shows that it gives the same each time.
 */
export function hookCalls(of: FormComponent | FormHook, hooks: Hooks, asked: Asked): void {
  of.steps = of.steps.flatMap((s): FormStep[] => {
    const once = s.kind === 'derived' ? s.deps === 'mount' : s.kind === 'cell' && s.lazy;
    const value = s.kind === 'derived' ? s.value : s.kind === 'cell' ? s.init : null;
    if (!once || !value || !('name' in s)) return [s];
    const call = unwrap(value);
    if (s.kind === 'derived' && isHookCall(call) && hooks.givesTheSame(call)) return [{ kind: 'hook', names: [s.name], pattern: t.identifier(s.name), call, at: s.at }];
    const above: FormStep[] = [];
    const left = walkCode(value, {
      enter(n, place) {
        if (t.isFunction(n)) return false;
        if (!isHookCall(n) || declaringScope(place.scope, n.callee.name)) return undefined;
        const name = asked.names.within(of, `new${capital(s.name)}`);
        of.names.set(name, 'hook');
        above.push({ kind: 'hook', names: [name], pattern: t.identifier(name), call: n, at: s.at });
        place.replace(t.identifier(name));
        return undefined;
      },
    });
    if (!above.length) return [s];
    if (s.kind === 'derived') return [...above, { ...s, value: left }];
    return [...above, ...(s.kind === 'cell' ? [{ ...s, init: left }] : [])];
  });
}

const isHookCall = (n: t.Node): n is t.CallExpression & { callee: t.Identifier } => t.isCallExpression(n) && t.isIdentifier(n.callee) && /^use[A-Z0-9]/.test(n.callee.name);
