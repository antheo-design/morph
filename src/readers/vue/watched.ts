import * as t from '@babel/types';
import { copy, freeNames } from '../../form/rename.js';
import { inScope, unwrap } from '../../form/scope.js';
import type { FormStep } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { leads, shows } from '../../form/live/origins.js';
import type { Report } from './report.js';
import type { Changes, InPlace } from '../../form/live/shared.js';
import type { Table } from '../../form/live/table.js';
import { isMember, keyOf, memberKey } from '../../form/live/tree.js';

/** What one watcher compares with the values it saw last. */
export interface Watched {
  follows: Followed[];
  at: t.Node;
}

export interface Followed {
  value: t.Expression;
  /** a change inside the value counts too */
  deep: boolean;
  /** the callback looks at the value from before, where Vue gives another one than now */
  old: boolean;
}

/**
 * Whether a watcher of the form runs when the one of Vue does. Vue notices a change by the place that was written, the
 * form by a value being another one than before. `form.at.x = 1` writes `x` alone in Vue; in the form it gives `form` and
 * `form.at` new values too. So a watcher that looks at `form.at`, and not inside it, would run in the form only.
 */
export function checkWatched(w: Watched, changes: Changes, steps: FormStep[], table: Table, report: Report): void {
  for (const { value, deep, old } of w.follows) {
    if (changes.plain(value)) continue;
    const from = changes.origin(value);
    const kept = from.is === 'part' && !from.copied;
    if (kept && !table.isInElement(from.cell, from.hops) && ['prop', 'context', 'hook'].includes(table.kinds.get(from.cell) ?? '') && (!deep || old)) {
      report.trust('vue-watch-given', `${from.cell} belongs to someone else. Where they change it from inside, ${deep ? 'Vue gives this watcher the same object twice, and the form the old and the new one' : 'Vue does not run this watcher, and the form does'}; they are taken to give a new value instead.`, w.at);
    }
    const code = kept ? [value] : madeFrom(value, steps);
    for (const c of changes.made) {
      if (kept ? !shows(from, c.cell, c.object) : !code.some((x) => freeNames(x).has(c.cell))) continue;
      const inside = from.is === 'own' ? from.holds.some((h) => shows(h.part, c.cell, c.object)) : from.is === 'part' && shows(from, c.cell, c.object);
      if (deep && inside && old) report.lose('vue-watch-old', `This watcher looks at the value from before, and ${c.cell} is changed from inside, where Vue gives the same object twice; the form would give two.`, w.at);
      else if ((deep && inside) || (!kept && follows(code, c, changes))) {
        report.trust('vue-watch-same', `Something inside ${c.cell} is changed in place. Where it is given the value it has already, Vue does not run this watcher, and the form does.`, w.at);
      } else if (kept) report.lose('vue-watch-shallow', `Something inside ${c.cell} is changed in place, and this watcher does not look inside, so Vue does not run it then; the form would. Give the watcher deep: true, or write a new value.`, w.at);
      else report.lose('vue-watch-made', `This watches a value that is made anew each time, and ${c.cell} is changed in place${c.keys?.length ? ` at ${c.keys.join(' and ')}` : ''}, which may not be among what it reads; watch the parts by themselves.`, w.at);
    }
  }
}

/** The code a value is worked out by: its own, and that of the derived values in it. */
function madeFrom(value: t.Expression, steps: FormStep[]): t.Expression[] {
  const out = [value];
  const seen = new Set<string>();
  for (const x of out) {
    for (const name of freeNames(x)) {
      if (seen.has(name)) continue;
      seen.add(name);
      for (const s of steps) if ((s.kind === 'derived' && s.name === name) || (s.kind === 'taken' && s.names.includes(name))) out.push(s.value);
    }
  }
  return out;
}

/** Whether the code surely reads what a change writes, so that Vue works the value out again too. */
function follows(code: t.Expression[], c: InPlace, changes: Changes): boolean {
  const keys = new Set<string>();
  let spread = false;
  let walked = false;
  const isObject = (n: t.Node): boolean => {
    const o = t.isExpression(n) ? changes.origin(n) : null;
    return o?.is === 'part' && !o.copied && o.cell === c.cell && o.hops.length === c.object.length && leads(o.hops, c.object);
  };
  for (const x of code) {
    walkCode(copy(x), {
      enter(n, { parent, scope }) {
        // what a local name stands for is not known here, so its members count by their names
        if (isMember(n) && (inScope(scope, rootOf(n)) || isObject(unwrap(n.object)))) keys.add(memberKey(n) ?? '');
        if (t.isObjectPattern(n)) n.properties.forEach((p) => t.isObjectProperty(p) && keys.add(keyOf(p) ?? ''));
        if (t.isSpreadElement(n) && isObject(unwrap(n.argument))) spread = walked = true;
        // `list.map(…)` and `list.length` go by the whole list, `list[0]` by one place in it
        if (isMember(n) && !n.computed && isObject(unwrap(n.object))) walked = true;
        if (t.isForOfStatement(parent) && parent.right === n && isObject(n)) walked = true;
      },
    });
  }
  return c.keys?.length ? spread || c.keys.every((k) => keys.has(k)) : walked;
}

/** The name a chain of members starts at; empty when it starts at something else. */
function rootOf(node: t.Node): string {
  let n = unwrap(node);
  while (isMember(n)) n = unwrap(n.object);
  return t.isIdentifier(n) ? n.name : '';
}
