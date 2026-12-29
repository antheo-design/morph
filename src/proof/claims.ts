import * as t from '@babel/types';
import type { FormComponent } from '../form/types.js';
import { eachViewCode, isUse, walk } from './forms.js';
import type { Claim } from './handed.js';
import { quote } from './say.js';
import { OK, open, type Sheet } from './sheet.js';

/** One component's part in the claims: what it asks of others, and what it does itself. */
export interface Party {
  sheet: Sheet;
  claims: readonly Claim[];
  /** functions of its parent it calls one after the other in one go, as `first second` */
  together: ReadonlySet<string>;
}

/**
 * Settles what a component took for granted about the ones it hands functions to: that none of them calls a function
 * that writes some state and then, before React renders again, one that reads it. Every turn of the other component was
 * run for its own proof, so what it calls in one go is known.
 */
export function settleClaims(parties: ReadonlyMap<object, Party>): void {
  for (const { sheet, claims } of parties.values()) {
    for (const c of claims) {
      if (c.ofHook) {
        ofHook(c, sheet, parties);
        continue;
      }
      const child = parties.get(c.child);
      const pairs = child?.together;
      const both = c.first === c.second ? `${quote(c.first)} twice` : `${quote(c.first)} and then ${quote(c.second)}`;
      const row = { id: `${c.id}/in one go`, about: 'events', what: `${c.what} does not call ${both} before React renders again` } as const;
      const state = quote(c.name.slice(c.name.indexOf(':') + 1));
      if (pairs?.has(`${c.first} ${c.second}`)) {
        sheet.check(row, () => open(`${c.what} calls ${both} in one go. The first changes ${state}; the second still has the old value in React and finds the new one in the output.`));
      } else if (child && [c.first, c.second].every((n) => onlyCalls(c.child as FormComponent, n))) sheet.check(row, () => OK);
      else if (c.first === c.second) sheet.outside.add(`${c.what} calls ${quote(c.first)} at most once before React renders again.`);
      else sheet.check(row, () => open(`${c.what} hands ${quote(c.first)} or ${quote(c.second)} on. If something calls both in one go, the second still has the old ${state} in React and finds the new one in the output.`));
    }
  }
}

/** The functions of a hook are called by the components that use it. Those at hand are asked, and the rest is taken for granted. */
function ofHook(c: Claim, sheet: Sheet, parties: ReadonlyMap<object, Party>): void {
  const name = c.first.split(' of ')[0]!;
  const plain = (n: string): string => (/ hook \d+\.?(.+)$/.exec(n) ? `${quote(/ hook \d+\.?(.+)$/.exec(n)![1]!)} of ${quote(name)}` : `what ${quote(name)} gives`);
  const both = c.first === c.second ? `${plain(c.first)} twice` : `${plain(c.first)} and then ${plain(c.second)}`;
  if ([...parties.values()].some((p) => p.together.has(`${c.first} ${c.second}`))) {
    const state = quote(c.name.slice(c.name.indexOf(':') + 1));
    sheet.check({ id: `${c.id}/in one go`, about: 'hooks', what: `nobody calls ${both} before React renders again` }, () =>
      open(`a component calls ${both} in one go. The first changes ${state}; the second still has the old value in React and finds the new one in the output.`),
    );
  } else sheet.outside.add(`Nobody calls ${both} before React renders again.`);
}

/** Whether all a component does with a function it is given is to call it, so that its own turns show every call. */
function onlyCalls(of: FormComponent, name: string): boolean {
  const root = name.split('.')[0]!;
  let only = true;
  const look = (code: t.Node, handles = false): void =>
    walk(code, (n, parent) => {
      if (t.isIdentifier(n, { name: root }) && isUse(n, parent)) only &&= parent ? isCall(n, parent, root !== name) : handles;
      // the props nobody named go on as a whole; on an element they are handlers
      if (of.rest && !of.props.some((p) => p.name === root) && t.isIdentifier(n, { name: of.rest }) && isUse(n, parent)) only &&= !parent && handles;
      return only;
    });
  for (const s of of.steps) {
    if (s.kind === 'effect') look(s.body);
    else if (s.kind === 'function') look(s.node);
    else if (s.kind === 'derived' || s.kind === 'taken' || s.kind === 'provide') look(s.value);
    else if (s.kind === 'hook') look(s.call);
    else if (s.kind === 'expose') look(s.members);
    else if (s.kind === 'run') s.statements.forEach((x) => look(x));
  }
  eachViewCode([of.view], (code, use) => look(code, use.node.kind === 'element' && (use.kind === 'event' || (use.kind === 'attr' && use.name === '...'))));
  return only;
}

/** Whether a use of a name is a call of it, or only asks whether it is there. */
function isCall(n: t.Identifier, parent: t.Node, member: boolean): boolean {
  if (t.isCallExpression(parent) || t.isOptionalCallExpression(parent)) return parent.callee === n;
  if (t.isMemberExpression(parent) || t.isOptionalMemberExpression(parent)) return member && parent.object === n;
  if (t.isLogicalExpression(parent)) return parent.left === n && parent.operator === '&&';
  if (t.isConditionalExpression(parent) || t.isIfStatement(parent)) return parent.test === n;
  return t.isUnaryExpression(parent, { operator: '!' });
}
