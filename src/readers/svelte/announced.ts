import * as t from '@babel/types';
import { LIST_CHANGES } from '../../form/live/changes.js';
import { isCall, isMember, memberKey } from '../../form/live/tree.js';
import { unwrap } from '../../form/scope.js';
import type { Report } from './report.js';

const CHANGES = new Set([...LIST_CHANGES, 'add', 'set', 'delete', 'clear']);

/** Where a piece of code stands, which is the same for every copy of it. */
export const placeOf = (node: t.Node): number => node.loc?.start.index ?? -1;

/**
 * Svelte 4 does not see a method change a list, so code says it afterwards: `list.push(x); list = list`. The two are one
 * change of the state, which the form has where the method is called. This finds the methods whose change is said later in
 * the same run of the code, and takes out what says it. An `await` or a way out in between ends the run: until then the
 * page shows the old list, or it does so for good.
 */
export function announcedChanges(roots: Iterable<t.Node>, report: Report): Set<number> {
  const found = new Set<number>();
  for (const root of roots) {
    t.traverseFast(root, (n) => {
      if (t.isFunction(n) && t.isBlockStatement(n.body)) inList(n.body.body, new Map(), found, report);
    });
  }
  return found;
}

/** `said`: the names given a value later in this run, each with what to do when a change before it needs it. */
function inList(list: t.Statement[], after: ReadonlyMap<string, () => void>, found: Set<number>, report: Report): void {
  let said = new Map(after);
  const idle = new Set<t.Statement>();
  for (const s of [...list].reverse()) {
    if (endsRun(s)) said = new Map();
    inside(s, said, found, report);
    const name = t.isExpressionStatement(s) ? givenName(unwrap(s.expression)) : null;
    if (name) said.set(name.name, name.only ? () => void idle.add(s) : () => undefined);
  }
  if (!idle.size) return;
  for (const s of idle) report.leftOut(s);
  list.splice(0, list.length, ...list.filter((s) => !idle.has(s)));
}

/** The changes made in one statement, and in the blocks under it, but not in functions, which run at another time. */
function inside(node: t.Node, said: ReadonlyMap<string, () => void>, found: Set<number>, report: Report): void {
  if (t.isFunction(node)) return;
  if (t.isBlockStatement(node)) return inList(node.body, said, found, report);
  if (isCall(node)) {
    const callee = unwrap(node.callee as t.Expression);
    const root = isMember(callee) && CHANGES.has(memberKey(callee) ?? '') ? rootName(callee.object) : null;
    const use = root === null ? undefined : said.get(root);
    if (use) {
      found.add(placeOf(node));
      use();
    }
  }
  for (const key of t.VISITOR_KEYS[node.type] ?? []) {
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
    for (const c of Array.isArray(child) ? child : [child]) if (c) inside(c, said, found, report);
  }
}

/** `list = …`, `list[0] = …`, `count++`: what Svelte 4 takes for news of the variable. `only`: it does nothing else. */
function givenName(e: t.Expression): { name: string; only: boolean } | null {
  const target = t.isAssignmentExpression(e) ? e.left : t.isUpdateExpression(e) ? e.argument : null;
  const name = target && rootName(target);
  return name ? { name, only: t.isAssignmentExpression(e, { operator: '=' }) && t.isIdentifier(e.left) && t.isIdentifier(unwrap(e.right), { name }) } : null;
}

function rootName(node: t.Node): string | null {
  let n = unwrap(node);
  while (isMember(n)) n = unwrap(n.object);
  return t.isIdentifier(n) ? n.name : null;
}

function endsRun(node: t.Node): boolean {
  if (t.isFunction(node)) return false;
  if (t.isAwaitExpression(node) || t.isReturnStatement(node) || t.isThrowStatement(node) || t.isBreakStatement(node) || t.isContinueStatement(node) || t.isYieldExpression(node)) return true;
  return (t.VISITOR_KEYS[node.type] ?? []).some((key) => {
    const child = (node as unknown as Record<string, t.Node | (t.Node | null)[] | null | undefined>)[key];
    return (Array.isArray(child) ? child : [child]).some((c) => c && endsRun(c));
  });
}
