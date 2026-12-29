import * as t from '@babel/types';
import type { FormUnit } from '../../../form/types.js';
import { walkUnit } from '../../../form/walk.js';
import { publicName, type Hooks } from './hooks.js';
import { called, capital } from './names.js';
import type { Asked } from './remedy.js';

/** The name React wants for a function that uses hooks. The same rule names it in its own file and in those that import it. */
export const hookName = (name: string): string => (/^use[A-Z0-9]/.test(name) || name === 'default' ? name : `use${capital(name)}`);

/** Elsewhere a function that sets up state can have any name (`provideGroup`). React's tools know a hook by its `use`. */
export function hookNames(unit: FormUnit, hooks: Hooks, asked: Asked): void {
  const rename = (from: string, at: FormUnit['hooks'][number]['at']): string => {
    const to = hookName(from);
    if (to === from) return from;
    // the files that import it go by the rule, so a number behind the name would lose them
    if (asked.names.fresh(to) !== to) asked.refuse('react-name-taken', `${from} uses hooks, so in React it is called ${to}, and something else here has that name.`, at);
    walkUnit(unit, called(from, to, true));
    return to;
  };
  const imports = new Map<string, FormUnit['hooks'][number]['at']>();
  for (const of of [...unit.hooks, ...unit.components]) {
    for (const s of of.steps) {
      const found = s.kind === 'hook' ? hooks.called(s.call) : null;
      if (s.kind === 'hook' && found && found !== 'unseen' && found.from !== null) imports.set((s.call.callee as t.Identifier).name, s.at);
    }
  }
  for (const [local, at] of imports) {
    const i = unit.imports.find((x) => x.local === local)!;
    i.imported = hookName(i.imported);
    i.local = rename(local, at);
  }
  for (const h of unit.hooks) {
    h.name = rename(h.name, h.at);
    if (h.exportedAs) h.exportedAs = hookName(h.exportedAs);
  }
  // `export { provideGroup } from './field'`
  for (const s of unit.module) {
    if (!t.isExportNamedDeclaration(s) || !s.source) continue;
    for (const x of s.specifiers) {
      if (!t.isExportSpecifier(x) || !hooks.exported(s.source.value, x.local.name, unit.file)) continue;
      x.exported = t.identifier(hookName(publicName(x)));
      x.local = t.identifier(hookName(x.local.name));
    }
  }
}
