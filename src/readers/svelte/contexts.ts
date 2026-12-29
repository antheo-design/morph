import * as t from '@babel/types';
import { namesOf, unwrap } from '../../form/scope.js';
import { copy } from '../../form/rename.js';
import { typeArgument } from '../../form/live/types.js';
import { id, keyOf } from '../../form/live/tree.js';
import { typeOf } from '../../form/live/values.js';
import { contextCall, type ContextCall } from './context-keys.js';
import { handedOut, meaningOfGives } from './hook-calls.js';
import type { Reading } from './setup.js';
import type { Site } from './site.js';

/** `setContext` and `getContext`: what a component hands to those inside it, and what it asks of those around it. */
export class Contexts {
  constructor(private readonly s: Site) {}

  /** Reads `setContext(key, value)`; false for any other call. */
  provide(call: t.CallExpression): boolean {
    const { s } = this;
    const found = this.look(call);
    if (found?.does !== 'provide') return false;
    if (!found.key || !t.isExpression(found.value)) return this.unknownKey(call), true;
    s.report.took(call, call.callee);
    s.report.leftOut(found.written);
    if (found.live) {
      const [getter] = call.arguments;
      s.report.leftOut(call.callee);
      s.report.took(getter, unwrap(getter!));
      s.steps.push({ kind: 'provide', context: found.key.name, value: s.code.rewrite(copy(found.value), { world: 'script' }), at: s.report.at(call) });
      return true;
    }
    const given = handedOut(found.value, s, 'context');
    if (given) s.steps.push({ kind: 'provide', context: found.key.name, value: given, at: s.report.at(call) });
    return true;
  }

  private look(call: t.CallExpression): ContextCall | null {
    return contextCall(call, this.s.file, this.s.files, this.s.names.api(call.callee));
  }

  private unknownKey(call: t.CallExpression): void {
    this.s.report.loseAll('svelte-context-key', 'The key of this context is worked out while the page runs, or comes from a file that is not here; the form has contexts by name.', call);
  }

  /** `const tabs = getContext('tabs')`; `followed`: `const tabs = $derived.by(Tabs.get())` */
  asked(call: t.CallExpression, d: t.VariableDeclarator, name: string | null, tookCall: () => void, followed = false): Reading | null {
    const { s } = this;
    const found = this.look(call);
    if (found?.does !== 'ask') return null;
    const lost = (): Reading => {
      for (const n of namesOf(d.id)) s.table.mean(n, { is: 'lost' });
      return { read: () => undefined };
    };
    const { key } = found;
    if (!key) return this.unknownKey(call), lost();
    if (found.live && !followed) {
      s.report.loseAll('svelte-context-getter', `What ${key.name} gives is a function here, and the form has the value it gives; take it with $derived.by(${key.name}.get()).`, call);
      return lost();
    }
    const gives = s.project.contextGives(key);
    const type = typeArgument(call) ?? typeOf(d.id);
    const form = s.table.claim(name ?? key.name.charAt(0).toLowerCase() + key.name.slice(1), 'context', type ? s.shapes.ofType({ type, file: s.file }) : undefined);
    const step = (): void => {
      tookCall();
      s.report.leftOut(found.written);
      s.steps.push({ kind: 'context', name: form, context: key.name, at: s.report.at(call) });
    };
    if (name) {
      s.table.mean(name, meaningOfGives(form, gives ?? { is: 'value' }, 'context'));
      return { read: step };
    }
    const pattern = d.id;
    const live = gives?.is === 'members' ? [...gives.members].filter(([, m]) => m.live).map(([k]) => k) : [];
    const keys = t.isObjectPattern(pattern) ? pattern.properties.map((p) => (t.isObjectProperty(p) ? keyOf(p) : null)) : [null];
    const stale = keys.find((k) => k === null || live.includes(k));
    if (stale !== undefined) {
      s.report.loseAll('svelte-context-taken', `${stale ?? 'Something'} is taken out of a context once, so it stays what it was then; read it from the object to follow it.`, d);
      return lost();
    }
    const names = namesOf(pattern).map((n) => {
      const claimed = s.table.claim(n, 'derived');
      s.table.mean(n, { is: 'plain', name: claimed });
      return claimed;
    });
    return {
      read: () => {
        step();
        s.report.leftOut(pattern);
        const taken = s.code.rewrite(copy(pattern) as t.ObjectPattern, { world: 'script' });
        s.steps.push({ kind: 'taken', pattern: taken, names, value: id(form), at: s.report.at(d) });
      },
    };
  }
}
