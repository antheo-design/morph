import * as t from '@babel/types';
import { keptBy } from './follow.js';
import type { NodeOf, Where } from './items.js';
import { Unfollowed } from './kit.js';
import type { Runner } from './run.js';
import type { Need } from './value.js';

/**
 * What has to be there for React to render at all.
 *
 * `const first = items[0].name` in a component fails when `items` is empty, and React then takes the whole component
 * off the page and reports the error. There is nothing left to compare the output with, so every other part of the
 * proof may take `items[0]` to be there. The report says so for each value this was needed for.
 *
 * Only what is read on every render counts: the steps outside a condition, and in a list what the key and the names of
 * each row are worked out from. A read inside a handler, an effect or a branch says nothing about the render. A read that
 * only happens under a condition (`on && sort.key`) counts where that condition holds.
 */
function whenever(runner: Runner, look: (needs: Need[]) => void): void {
  const needs: Need[] = [];
  try {
    look(needs);
  } catch (e) {
    // what cannot be followed asks for nothing; the part itself is reported where it is compared
    if (!(e instanceof Unfollowed)) throw e;
  }
  for (const { guard, object } of needs) {
    if (object.t === 'const') continue;
    if (guard === runner.kit.true) runner.kit.there.add(object);
    else runner.kit.thereWhen.push({ guard, object });
  }
}

/** Marks what the steps of a component or hook read from on every render. `where` is the place of its own view. */
export function neededToRender(runner: Runner, where: Where): void {
  const { values } = runner;
  for (const s of where.scope.steps) {
    if ((s.kind !== 'derived' && s.kind !== 'taken') || s.given) continue;
    // a list that leaves something out keeps an older value, worked out from what was there then
    if (s.kind === 'derived' && keptBy(s, where.scope).size) continue;
    whenever(runner, (needs) => {
      const value = values.value(s.value, where.env, where.st, needs);
      if (s.kind === 'taken') values.eachTaken(s.pattern, value, where.env, where.st, needs, () => {});
    });
  }
}

/** Marks what a list reads from for each of its rows. */
export function neededByRow(runner: Runner, node: NodeOf<'each'>, where: Where): void {
  const { values } = runner;
  const { key } = node;
  if (key) whenever(runner, (needs) => void values.value(key, where.env, where.st, needs));
  for (const l of node.locals ?? []) {
    for (const d of l.declarations) {
      const { init } = d;
      if (init) whenever(runner, (needs) => void values.eachTaken(d.id as t.Node, values.value(init, where.env, where.st, needs), where.env, where.st, needs, () => {}));
    }
  }
}
