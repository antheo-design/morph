import * as t from '@babel/types';
import { asNeutral } from '../../form/calls.js';
import { codeKey } from '../../form/same.js';
import { inScope, type Scope } from '../../form/scope.js';
import type { FormNode, FormStep } from '../../form/types.js';
import { walkCode, walkNode, type CodeVisitor } from '../../form/walk.js';
import type { Report } from './report.js';
import type { Table } from '../../form/live/table.js';
import { isFunc, isMember, memberKey } from '../../form/live/tree.js';

/**
 * The form keeps an element in a box, and nothing in it is told when another one comes there; Vue does tell. So an
 * element that is followed has to be state, which its owner settles by how the code uses it (setup.ts, elsewhere.ts).
 * This looks at the finished form for what that could not see: an element that came under another name, one whose owner
 * has to keep it in a box because a component stands in it.
 */
export function checkBoxes(form: { steps: FormStep[]; view?: FormNode; returns?: t.Expression | null }, table: Table, report: Report): void {
  if (!table.boxes.size) return;
  const later = new WeakSet<t.Node>();
  const visitor: CodeVisitor = {
    node(n) {
      // a listener runs later, and a ref is given its box
      if (n.kind !== 'element' && n.kind !== 'component') return;
      n.events.forEach((e) => later.add(e.handler));
      if (n.ref) later.add(n.ref);
      for (const a of n.kind === 'element' ? n.attrs : n.props) if (a.value !== true && isFunc(a.value)) later.add(a.value);
    },
    enter(n, { parent, scope }) {
      if (later.has(n) || asNeutral(n, 'initial')) return false;
      // what a function does is followed when it runs at once, as the one given to `map` does
      if (t.isFunction(n) && parent && !t.isCallExpression(parent) && !t.isOptionalCallExpression(parent)) return false;
      if (!isMember(n) || memberKey(n) !== 'current' || !table.boxes.has(codeKey(n.object)) || isInner(n.object, scope)) return undefined;
      report.loseAll('vue-element-followed', `The view, a computed or a watcher follows ${codeKey(n.object)} here, and the form keeps that in a box, which shows nothing new when Vue puts something else in it.`, n);
      return false;
    },
  };
  for (const s of form.steps) for (const code of followedIn(s)) walkCode(code, visitor);
  if (form.returns) walkCode(form.returns, visitor);
  if (form.view) walkNode(form.view, visitor);
}

/** The code of a step whose value is asked for again when what it reads changes. */
function followedIn(s: FormStep): t.Node[] {
  switch (s.kind) {
    case 'derived':
      return s.deps === undefined ? [s.value] : s.deps === 'mount' ? [] : s.deps;
    case 'effect':
      return Array.isArray(s.deps) ? s.deps : s.deps === 'tracked' ? [s.body] : [];
    case 'provide':
      return [s.value];
    case 'hook':
      return s.call.arguments;
    default:
      return [];
  }
}

function isInner(node: t.Node, scope: Scope): boolean {
  let root = node;
  while (isMember(root)) root = root.object;
  return t.isIdentifier(root) && inScope(scope, root.name);
}
