import * as t from '@babel/types';
import type { Site } from './site.js';
import { chainOf } from '../../form/live/uses.js';

/**
 * Names a file imports from code that is not here. Nothing shows whether one is a ref, and in Vue that decides what it
 * means: a template looks through a ref, and a change of one draws the page again.
 */

/** Where a name comes from when its code is not among the files; null for anything that is. */
export function foreignTo(name: string, s: Pick<Site, 'files' | 'file' | 'table'>): string | null {
  if (s.table.has(name)) return null;
  const found = s.files.find(s.file, name);
  return found?.in === 'package' ? found.from : found ? null : s.files.missing(s.file, name);
}

/** Reports `size.value` of such a name, which is how a ref is read, and says what a template takes the others to be. */
export function checkForeign(s: Site): void {
  for (const statement of s.files.statements(s.file)) {
    if (!t.isImportDeclaration(statement) || statement.importKind === 'type') continue;
    for (const { local } of statement.specifiers) {
      for (const use of s.uses.of(local.name)) {
        const from = foreignTo(local.name, s);
        if (from === null || s.vue(use.node) !== null) break;
        const { keys, whole, above } = chainOf(use);
        if (keys[0] === 'value') s.report.loseAll('vue-package-ref', `${local.name} comes from ${from}, whose code is not here, and .value is how a ref is read; the form cannot follow state that is kept there.`, whole);
        // what is called is a function, and a name with a capital a component or a constant
        else if (use.template && /^[a-z]/.test(local.name) && !(t.isCallExpression(above[0]) && above[0].callee === whole)) {
          s.report.trust('vue-package-value', `${local.name} comes from ${from}, whose code is not here; it is taken to be a value and no ref, which a template would look through.`, use.node);
        }
      }
    }
  }
}
