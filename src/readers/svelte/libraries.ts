import * as t from '@babel/types';
import { chainOf } from '../../form/live/uses.js';
import { unwrap } from '../../form/scope.js';
import type { Files } from './files.js';
import { isSveltePackage } from './names.js';
import type { Site } from './site.js';

/**
 * Code of packages that is called while a component is set up. Nothing in a call shows whether it keeps state there, and
 * its code is not among the files. What is written for Svelte mostly does (`new Debounced(() => query)`, `createQuery(…)`),
 * so it is not read. Any other function is taken to be an ordinary one, and the form says that it was.
 */

const FOR_SVELTE = /(?:^|[@/-])svelte(?:[-/]|$)/;
const WITHOUT_THE_WORD = new Set(['runed', 'bits-ui', 'melt', 'mode-watcher', 'paneforge', 'formsnap', 'layerchart', '$app/state']);
/** Functions of these packages that only work out a value. */
const PLAIN: Record<string, ReadonlySet<string>> = { 'svelte-toolbelt': new Set(['mergeProps']), 'bits-ui': new Set(['mergeProps']) };

interface Outsider {
  from: string;
  /** whether what it does belongs to the component that calls it */
  sets: boolean;
}

/** What a name of a file brings from a package: the import itself, or a constant made with one (`const Tabs = new Context('tabs')`). */
export function outsider(name: string, file: string, files: Files, depth = 0): Outsider | null {
  const found = files.find(file, name);
  if (found?.in === 'package') {
    const { from, imported } = found;
    if (isSveltePackage(from) || from === 'svelte/store') return null;
    return { from, sets: (FOR_SVELTE.test(from) || WITHOUT_THE_WORD.has(from) || /^use[A-Z]/.test(imported)) && !PLAIN[from]?.has(imported) };
  }
  if (found?.in !== 'files' || !('declared' in found) || !t.isVariableDeclarator(found.declared.node)) return null;
  const init = found.declared.node.init ? unwrap(found.declared.node.init) : null;
  if (!t.isNewExpression(init) && !t.isCallExpression(init)) return null;
  const maker = t.isIdentifier(init.callee) && depth < 4 ? outsider(init.callee.name, found.declared.file, files, depth + 1) : null;
  return maker?.sets ? maker : null;
}

/** Reports what the script and the template of a component ask of such code, and of classes that are still classes. */
export function checkOutsiders(s: Site): void {
  const { report, files, file, uses, table } = s;
  for (const name of topNames(files.statements(file))) {
    if (table.has(name)) continue;
    const why = s.project.whyStateful(file, name);
    const from = why === null ? outsider(name, file, files) : null;
    if (why === null && !from) continue;
    for (const use of uses.of(name)) {
      const { keys, whole, above } = chainOf(use);
      const [up] = above;
      const called = (t.isCallExpression(up) || t.isOptionalCallExpression(up) || t.isNewExpression(up)) && up.callee === whole;
      const at = called ? up : whole;
      if (report.isLost(at)) continue;
      const what = [name, ...keys.map((k) => k ?? '…')].join('.');
      if (why !== null) {
        // `new Counter()` is reported where it is read
        if (keys.length || !called) report.loseAll('svelte-class', why, at);
      } else if (from!.from === '$app/state' || (keys[0] === 'current' && !called)) {
        report.loseAll('svelte-package-state', `${what} is state that ${from!.from} keeps, whose code is not here; the form cannot follow it.`, at);
      } else if (called && !use.later) {
        const inValue = use.template || use.tracked !== null;
        if (from!.sets && !inValue) report.loseAll('svelte-package-state', `${what} comes from ${from!.from}, whose code is not here, and what it sets up in the component cannot be told.`, at);
        else report.trust('svelte-package-call', `${what} comes from ${from!.from}, whose code is not here; it is taken as an ordinary function that sets nothing up in the component.`, at);
      }
    }
  }
}

/** The names the top of a file declares or imports, of values. */
function topNames(statements: readonly t.Statement[]): Set<string> {
  const names = new Set<string>();
  for (const s of statements) {
    if (t.isImportDeclaration(s)) {
      if (s.importKind !== 'type') for (const { local } of s.specifiers) names.add(local.name);
      continue;
    }
    const inner = t.isExportNamedDeclaration(s) && s.declaration ? s.declaration : s;
    if (t.isClassDeclaration(inner) && inner.id) names.add(inner.id.name);
    if (t.isVariableDeclaration(inner)) for (const d of inner.declarations) if (t.isIdentifier(d.id)) names.add(d.id.name);
  }
  return names;
}
