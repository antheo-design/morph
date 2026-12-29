import type { DirectiveNode } from '@vue/compiler-dom';
import * as t from '@babel/types';
import { copy } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { inScope, NO_SCOPE } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import { walkNode } from '../../form/walk.js';
import type { Around, Owner } from './view.js';

/**
 * `v-once` shows what its markup was the first time, `v-memo` what it was when one of its values last changed. Where
 * everything the markup reads is among those values, it is ordinary markup. Otherwise each value it reads is kept: from
 * the start, in a cell of its own that nobody writes, or until one of the values of `v-memo` changes. In a list each row
 * would need a keeper of its own, which the form has no place for.
 */
export function keepFirst(nodes: FormNode[], follows: t.Expression | null, around: Around, at: DirectiveNode, o: Owner): FormNode[] {
  const followed = t.isArrayExpression(follows) ? follows.elements.filter((e): e is t.Expression => t.isExpression(e)) : [];
  const keys = new Set(followed.map((e) => codeKey(e)));
  const rows = new Set([...around.shapes.keys()]);
  const reads: { name: string; replace: (n: t.Node) => void }[] = [];
  const handlers = new WeakSet<t.Node>();
  for (const node of nodes) {
    walkNode(
      node,
      {
        node(n) {
          // a handler runs later, on the values of that moment, also in markup that stands still
          if (n.kind === 'element' || n.kind === 'component') n.events.forEach((e) => handlers.add(e.handler));
        },
        enter(n, place) {
          if (handlers.has(n) || keys.has(codeKey(n))) return false;
          if (t.isIdentifier(n) && place.role === 'read' && place.key !== 'property' && !inScope(place.scope, n.name) && (rows.has(n.name) || o.changes(n.name))) {
            reads.push({ name: n.name, replace: (to) => place.replace(to) });
          }
          return undefined;
        },
      },
      NO_SCOPE,
    );
  }
  if (!reads.length) return nodes;
  const names = new Set(reads.map((r) => r.name));
  if (follows) o.report.took(follows);
  if (around.inList || (follows && !t.isArrayExpression(follows))) {
    o.report.loseAll('vue-still-markup', `This markup reads ${[...names].join(', ')} but is told not to follow ${names.size > 1 ? 'them' : 'it'}, so it can show an old value; the form has no way to say when for each row of a list.`, at);
    return nodes;
  }
  const first = new Map([...names].map((name): [string, string] => [name, o.fresh(`${followed.length ? 'kept' : 'first'}${name.charAt(0).toUpperCase()}${name.slice(1)}`)]));
  for (const [name, kept] of first) {
    if (followed.length) o.step({ kind: 'derived', name: kept, value: t.identifier(name), memo: true, type: null, deps: followed.map((e) => copy(e)), at: o.report.at(at) });
    else o.step({ kind: 'cell', name: kept, init: t.identifier(name), lazy: true, type: null, at: o.report.at(at) });
  }
  const still = nodes.map((n) => copy(n));
  const kept = new WeakSet<t.Node>();
  for (const node of still) {
    walkNode(node, {
      node(n) {
        if (n.kind === 'element' || n.kind === 'component') n.events.forEach((e) => kept.add(e.handler));
      },
      enter: (n) => (kept.has(n) ? false : undefined),
      name(n, place) {
        const to = inScope(place.scope, n.name) ? undefined : first.get(n.name);
        if (!to) return;
        if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
        place.replace(t.identifier(to));
      },
    });
  }
  return still;
}
