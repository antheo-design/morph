import * as t from '@babel/types';
import { hookOf } from './hook-parts.js';
import { isComponent, type Owner } from './project.js';
import { reachOf, touchesOf } from './reach.js';
import type { Renewing } from './renewed.js';
import { quote } from './say.js';
import type { Scope } from './scope.js';
import { OK, open } from './sheet.js';

/**
 * A hook that writes state and then calls a function it was given shows two different things meanwhile. In React the caller
 * still has what the last render gave it; elsewhere the value it got from the hook is live and already the new one:
 *
 *     const [open, setOpen] = useControlled({ onChange: (next) => log(open, next) });
 *
 * Only code the caller hands to the hook, or hands to others who may call it in the same go, can look at that moment. So
 * each caller at hand is asked whether such code reads what the hook gave.
 */
export function settleLooks(parties: ReadonlyMap<Owner, Renewing>): void {
  for (const [hook, { bench, sheet }] of parties) {
    if (isComponent(hook) || !bench.kit.taken.notLookedAt.size) continue;
    sheet.outside.add(`The functions given to ${quote(hook.name)} do not read what it gives back while it calls them.`);
    const name = bench.project.canonicalName(hook);
    for (const party of parties.values()) {
      const { a, b } = party.bench.link;
      for (const { scope } of [a, b]) {
        const place = (at: t.Node): object => (scope === a.scope ? { react: at } : { output: at });
        for (const { at, looksAt } of callsOf(scope, name, party)) {
          party.sheet.check({ id: `hooks/${hook.name}/meanwhile`, about: 'hooks', what: `nothing reads what ${quote(hook.name)} gives while that hook calls it`, ...place(at) }, () =>
            looksAt === null ? OK : open(`in ${scope.file.says} code that can run while ${quote(hook.name)} calls out reads ${quote(looksAt)}. React still shows it the value of the last render, the other side the new one.`),
          );
        }
      }
    }
  }
}

/** Every call of the hook, with a name it gave that is read by code which can run while the hook does. */
function callsOf(scope: Scope, hook: string, { bench }: Renewing): { at: t.Node; looksAt: string | null }[] {
  return scope.steps.flatMap((s) => {
    if (s.kind !== 'hook' || hookOf(s.call.callee, scope.file, bench.project) !== hook) return [];
    const reads = new Set([...touchesOf(s.call.arguments, scope).given, ...reachOf(scope).outside.given]);
    return [{ at: s.call, looksAt: s.names.map((n) => scope.common(n)).find((n) => reads.has(`hook:${n}`)) ?? null }];
  });
}
