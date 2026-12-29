import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { id, isFunc, member } from '../../form/live/tree.js';
import { replaces } from '../../form/live/uses.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import { Written } from './element.js';
import type { Code, Part, SvelteNode, Tag } from './nodes.js';
import { TOP, type View } from './view.js';

type Target = 'window' | 'document' | 'body';

/** Values of the window and the document that a binding follows, with the events that tell of a change. */
const FOLLOWED: Record<string, { events: string[]; on: 'window' | 'document'; from?: string }> = {
  innerWidth: { events: ['resize'], on: 'window' },
  innerHeight: { events: ['resize'], on: 'window' },
  outerWidth: { events: ['resize'], on: 'window' },
  outerHeight: { events: ['resize'], on: 'window' },
  scrollX: { events: ['scroll'], on: 'window' },
  scrollY: { events: ['scroll'], on: 'window' },
  devicePixelRatio: { events: ['resize'], on: 'window' },
  online: { events: ['online', 'offline'], on: 'window', from: 'navigator.onLine' },
  visibilityState: { events: ['visibilitychange'], on: 'document' },
  activeElement: { events: ['focusin', 'focusout'], on: 'document' },
  fullscreenElement: { events: ['fullscreenchange'], on: 'document' },
};

/** Reads what stands beside the page itself. Gives the markup that goes into the head of the page, if any. */
export function outside(n: Part, view: View): FormNode[] {
  const { report } = view;
  switch (n.type) {
    case 'SvelteWindow':
      listensTo(n, 'window', view);
      return [];
    case 'SvelteDocument':
      listensTo(n, 'document', view);
      return [];
    case 'SvelteBody':
      listensTo(n, 'body', view);
      return [];
    case 'SvelteHead':
      return head(n, view);
    default:
      report.loseAll('svelte-tag', `This has no reading here.`, n);
      return [];
  }
}

const elementOf = (target: Target): t.Expression => (target === 'body' ? t.memberExpression(id('document'), id('body')) : id(target));

/** `<svelte:window onkeydown={…} bind:innerWidth={width} />`: listeners from when the component is there until it goes. */
function listensTo(n: Tag, target: Target, view: View): void {
  const { report, o } = view;
  report.took(n as SvelteNode);
  const bindings = n.attributes.filter((a): a is AST.BindDirective => a.type === 'BindDirective');
  const w = new Written(n, TOP, view, 'element', new Set(bindings));
  for (const a of [...w.attrs, ...(w.ref || w.motion.props.length ? [null] : [])]) if (a === null || a.name) report.loseAll('svelte-window-attribute', 'Only listeners and bindings are read on the window, the document and the body.', n as SvelteNode);
  for (const e of w.events) {
    const { site } = o;
    const [listener, event] = [site.fresh('listener'), site.fresh('event')];
    const handler = unwrap(e.handler);
    const kept = isFunc(handler) || (t.isIdentifier(handler) && site.table.kinds.get(handler.name) === 'function');
    const before = e.first.map((f): t.Statement => {
      if (f === 'self') return t.ifStatement(t.binaryExpression('!==', member(id(event), 'target'), elementOf(target)), t.returnStatement());
      return t.expressionStatement(t.callExpression(t.memberExpression(id(event), id(f === 'prevent' ? 'preventDefault' : 'stopPropagation')), []));
    });
    const once = e.first.includes('once');
    const first = before.filter((_, i) => e.first[i] !== 'once');
    // any other expression is looked at when the event comes, as Svelte does
    const calls = t.expressionStatement(kept ? t.callExpression(handler, [id(event)]) : t.optionalCallExpression(handler, [id(event)], true));
    const fn = kept && !first.length ? handler : t.arrowFunctionExpression([id(event)], t.blockStatement([...first, calls]));
    const options = [...(e.capture ? ['capture'] : []), ...(e.passive ? ['passive'] : []), ...(once ? ['once'] : [])];
    const given = options.length ? [t.objectExpression(options.map((x) => t.objectProperty(id(x), t.booleanLiteral(true))))] : [];
    const call = (name: string): t.CallExpression => t.callExpression(t.memberExpression(elementOf(target), id(name)), [t.stringLiteral(e.name), id(listener), ...copy(given)]);
    const body = t.blockStatement([
      t.variableDeclaration('const', [t.variableDeclarator(id(listener), fn)]),
      t.expressionStatement(call('addEventListener')),
      t.returnStatement(t.arrowFunctionExpression([], call('removeEventListener'))),
    ]);
    site.steps.push({ kind: 'effect', when: 'before-paint', deps: 'mount', body, at: e.at });
  }
  for (const b of bindings) follows(b, target, view);
}

/** `bind:scrollY={y}`: the variable is given the value at the start, and again with each event that changes it. */
function follows(b: AST.BindDirective, target: Target, view: View): void {
  const { report, o } = view;
  const { site } = o;
  report.took(b as SvelteNode);
  const followed = Object.hasOwn(FOLLOWED, b.name) ? FOLLOWED[b.name]! : null;
  const code = o.template.expression(b.expression as unknown as Code);
  const name = unwrap(code);
  if (!followed || followed.on !== target || !t.isIdentifier(name)) return report.loseAll('svelte-window-binding', `The form has no counterpart for bind:${b.name} on the ${target}.`, b as SvelteNode);
  if (/^scroll/.test(b.name) && site.uses.of(name.name).some(replaces)) return report.loseAll('svelte-window-scroll', `${name.name} is also given values by the code here, and Svelte scrolls the page to them; call window.scrollTo for that.`, b as SvelteNode);
  const value = (): t.Expression => (followed.from ? t.memberExpression(id('navigator'), id('onLine')) : t.memberExpression(id(target), id(b.name)));
  const write = view.code.assign(code, value(), { world: 'template' });
  if (!write) return report.loseAll('svelte-bind-target', `What bind:${b.name} writes here has no write in the form.`, b as SvelteNode);
  const read = site.fresh('update');
  const call = (method: string, event: string): t.Statement => t.expressionStatement(t.callExpression(t.memberExpression(id(target), id(method)), [t.stringLiteral(event), id(read)]));
  const body = t.blockStatement([
    t.variableDeclaration('const', [t.variableDeclarator(id(read), t.arrowFunctionExpression([], t.blockStatement([t.expressionStatement(write)])))]),
    t.expressionStatement(t.callExpression(id(read), [])),
    ...followed.events.map((e) => call('addEventListener', e)),
    t.returnStatement(t.arrowFunctionExpression([], t.blockStatement(followed.events.map((e) => call('removeEventListener', e))))),
  ]);
  site.steps.push({ kind: 'effect', when: 'before-paint', deps: 'mount', body, at: view.at(b as SvelteNode) });
}

/** `<svelte:head>`: a title is set on the document, and anything else is markup that stands in its head. */
function head(n: AST.SvelteHead, view: View): FormNode[] {
  const { o } = view;
  view.report.took(n);
  const titles = n.fragment.nodes.filter((x): x is AST.TitleElement => x.type === 'TitleElement');
  for (const title of titles) {
    view.report.took(title);
    const w = new Written({ ...title, attributes: [] } as unknown as Tag, TOP, view, 'element');
    const value = w.valueOf(title.fragment.nodes as unknown as AST.Attribute['value']);
    view.report.took(...(title.fragment.nodes as SvelteNode[]));
    const body = t.blockStatement([t.expressionStatement(t.assignmentExpression('=', t.memberExpression(id('document'), id('title')), value))]);
    o.site.steps.push({ kind: 'effect', when: 'before-paint', deps: 'tracked', body, at: view.at(title) });
  }
  const rest = { ...n.fragment, nodes: n.fragment.nodes.filter((x) => !titles.includes(x as AST.TitleElement)) };
  const children = view.nodes(rest, TOP);
  return children.length ? [{ kind: 'portal', to: t.memberExpression(id('document'), id('head')), children, at: view.at(n) }] : [];
}
