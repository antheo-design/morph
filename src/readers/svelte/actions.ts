import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { id, keyOf, member } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { Written } from './element.js';
import type { Code, SvelteNode } from './nodes.js';
import { STANDS_FOR } from './own-helpers.js';

/**
 * `use:action={given}`. The actions Morph writes play the props of a Framer Motion element, so they are read as those. Any
 * other is code of the project that is run with the element: when it is there, again through `update` when what it is given
 * changes, and through `destroy` when it goes.
 */
export function action(a: AST.UseDirective, w: Written): void {
  const { view, around } = w;
  const { site, template } = view.o;
  const { report } = view;
  const own = site.project.ownName(site.file, a.name);
  if (own && /^motion(?:Action|Layout|Drag)$/.test(own.name)) {
    report.trust('svelte-own-file', `${a.name} comes from a file Morph writes: ${STANDS_FOR[own.file]}.`, a as SvelteNode);
    const written = a.expression ? unwrap(template.expression(a.expression as unknown as Code)) : null;
    if (!written) return;
    if (!t.isObjectExpression(written) || written.properties.some((p) => !t.isObjectProperty(p) || keyOf(p) === null)) {
      return report.loseAll('svelte-motion-props', `${a.name} is given something that is not written out here, so which animation it plays cannot be told.`, a as SvelteNode);
    }
    report.took(written);
    for (const p of written.properties as t.ObjectProperty[]) {
      report.took(p, p.key);
      w.own.prop(own.name, keyOf(p)!, p, a);
    }
    return;
  }
  const fn = a.name.split('.').reduce<t.Expression | null>((o, k) => (o ? member(o, k) : id(k)), null)!;
  const given = a.expression ? template.expression(a.expression as unknown as Code) : null;
  const follows = given !== null && view.code.isState(given);
  if (around.inBlock || around.inList || around.locals.size) {
    return report.loseAll('svelte-action-inside', `The action ${a.name} is on an element that comes and goes; the form runs such code from the component. Put the element in a component of its own, or use {@attach}.`, a as SvelteNode);
  }
  if (w.kind === 'component') return report.loseAll('svelte-action-component', 'An action needs an element.', a as SvelteNode);
  const at = view.at(a as SvelteNode);
  const element = w.element();
  if (!element) return;
  const node = member(id(element), 'current');
  const call = (): t.Expression => t.callExpression(view.rewrite(copy(fn), around), [copy(node), ...(given ? [view.rewrite(copy(given), around, false)] : [])]);
  const made = site.fresh('made');
  const destroy = t.arrowFunctionExpression([], t.optionalCallExpression(t.optionalMemberExpression(id(made), id('destroy'), false, true), [], true));
  if (!follows) {
    const body = t.blockStatement([t.variableDeclaration('const', [t.variableDeclarator(id(made), call())]), t.returnStatement(destroy)]);
    site.steps.push({ kind: 'effect', when: 'before-paint', deps: 'mount', body, at });
    return;
  }
  // what the action gave is kept, so that a change of what it is given reaches its `update`
  const box = site.table.claim(`${fn.type === 'Identifier' ? (fn as t.Identifier).name : 'action'}Made`, 'box');
  site.steps.push({ kind: 'box', name: box, init: t.nullLiteral(), type: null, at });
  const kept = (): t.MemberExpression => t.memberExpression(id(box), id('current'));
  const start = t.expressionStatement(t.assignmentExpression('=', kept(), call()));
  const stop = t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(t.optionalCallExpression(t.optionalMemberExpression(kept(), id('destroy'), false, true), [], true)), t.expressionStatement(t.assignmentExpression('=', kept(), t.nullLiteral()))]));
  const value = (): t.Expression => view.rewrite(copy(given), around);
  const update = t.expressionStatement(t.optionalCallExpression(t.optionalMemberExpression(kept(), id('update'), false, true), [value()], true));
  // the first run finds nothing made yet, because it comes before the action has started
  site.steps.push({ kind: 'effect', when: 'before-paint', deps: [value()], body: t.blockStatement([update]), at });
  site.steps.push({ kind: 'effect', when: 'before-paint', deps: 'mount', body: t.blockStatement([start, t.returnStatement(stop)]), at });
}

/** `in:`, `out:` and `transition:`. Those Morph writes say that the block around the element waits for its exit. */
export function played(a: AST.TransitionDirective, w: Written): void {
  const { view } = w;
  const { site } = view.o;
  const own = site.project.ownName(site.file, a.name);
  if (own?.file === 'motion-action' && own.name === (a.intro ? 'motionEnter' : 'motionExit') && !(a.intro && a.outro)) return w.own.plays(a);
  const what = a.intro && a.outro ? 'transition' : a.intro ? 'in' : 'out';
  view.report.loseAll('svelte-transition', `${what}:${a.name} plays a transition of Svelte when the element comes or goes, for which the form has no words; animate it with a library both sides have.`, a as SvelteNode);
}
