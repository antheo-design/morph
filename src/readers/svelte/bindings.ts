import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { memberSetter } from '../../form/live/meaning.js';
import { only, parts, present } from '../../form/live/shapes.js';
import { called, id, isFunc, isMember, isStill, memberKey, standsAt } from '../../form/live/tree.js';
import { replaces } from '../../form/live/uses.js';
import { writeCell } from '../../form/names.js';
import { allNames, copy } from '../../form/rename.js';
import { codeKey } from '../../form/same.js';
import { unwrap } from '../../form/scope.js';
import type { Written } from './element.js';
import { bindProp, publicName } from './names.js';
import { isTag, type Code, type Fragment, type SvelteNode, type Tag } from './nodes.js';
import { textOf } from './scan.js';

/** `bind:x={…}`: read as a value, and written with another one. */
interface Bound {
  value: t.Expression;
  /** `next` is code of the form already */
  write(next: t.Expression): t.Expression;
  /** the name for the event of a listener, which nothing in the code uses */
  event: string;
  /** what is written goes through a function of the author, so another value may be there afterwards */
  through: boolean;
}

function boundTo(d: AST.BindDirective, w: Written): Bound | null {
  const { view, around } = w;
  const { report } = view;
  const code = view.o.template.expression(d.expression as unknown as Code);
  const event = view.local('event', around, allNames(code));
  const target = unwrap(code);
  const pair = functions(target);
  if (pair) {
    // `bind:value={() => value, (v) => (value = v)}`
    const [get, set] = pair;
    report.took(target, get, t.isBlockStatement(get.body) ? get.body : null, t.isBlockStatement(get.body) ? get.body.body[0] : null);
    const setter = view.rewrite(copy(set), around, true);
    return { value: view.rewrite(called(get), around), write: (next) => t.callExpression(copy(setter), [next]), event, through: true };
  }
  if (!t.isIdentifier(target) && !isMember(target)) {
    report.loseAll('svelte-bind-target', `bind:${d.name} needs a name or a member it can write.`, d as SvelteNode);
    return null;
  }
  const how = { world: 'template', locals: around.locals } as const;
  const place = view.meaning(target, around);
  if (place?.is === 'plain') {
    report.loseAll('svelte-bind-target', `What bind:${d.name} writes here is no state, so Svelte shows nothing new for it.`, d as SvelteNode);
    return null;
  }
  const probe = view.code.assign(copy(code), id('undefined'), how);
  if (!probe) {
    report.loseAll('svelte-bind-target', `What bind:${d.name} writes here has no write in the form.`, d as SvelteNode);
    return null;
  }
  return { value: view.rewrite(copy(code), around), write: (next) => view.code.assign(copy(code), next, how) ?? probe, event, through: place?.is === 'place' && place.cell.write.by === 'member' };
}

/** The two functions of a binding that is written with them. */
function functions(node: t.Expression): [t.ArrowFunctionExpression | t.FunctionExpression, t.Expression] | null {
  if (!t.isSequenceExpression(node) || node.expressions.length !== 2) return null;
  const get = unwrap(node.expressions[0]!);
  return isFunc(get) && !get.params.length ? [get, node.expressions[1]!] : null;
}

/** `bind:value`, `bind:checked` and the others, as the attribute and the listener Svelte puts there. */
export function bound(d: AST.BindDirective, w: Written): void {
  const { view, el } = w;
  const { report } = view;
  if (w.kind === 'component') return ofComponent(d, w);
  const type = el.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'type');
  const kind = type ? textOf(type) : 'text';
  const field = el.name === 'input' ? 'input' : el.name;
  const lost = (code: string, message: string): void => report.loseAll(code, message, d as SvelteNode);
  switch (d.name) {
    case 'value': {
      if (field === 'select') return select(d, w);
      if (field !== 'input' && field !== 'textarea') return lost('svelte-bind-element', `bind:value does not work on a <${el.name}>.`);
      if (field === 'input' && kind === null) return lost('svelte-bind-type', 'The type of this field is worked out while the page runs, and bind:value gives a number for some types and a text for others.');
      const to = boundTo(d, w);
      if (!to) return;
      const text = targetOf(to.event, 'value');
      // an empty field of numbers has no number in it
      const next = kind === 'number' || kind === 'range' ? t.conditionalExpression(t.binaryExpression('===', text, t.stringLiteral('')), t.nullLiteral(), t.callExpression(id('Number'), [copy(text)])) : text;
      w.put('value', shown(to.value, w), d);
      return listen('input', to, next, d, w, to.through);
    }
    case 'checked': {
      if (field !== 'input' || kind !== 'checkbox') return lost('svelte-bind-element', 'bind:checked is for a checkbox; radio buttons share a value through bind:group.');
      const to = boundTo(d, w);
      if (!to) return;
      const yes = only(view.shape(to.value, w.around), 'boolean') ? to.value : t.unaryExpression('!', t.unaryExpression('!', to.value));
      w.put('checked', yes, d);
      return listen('change', to, targetOf(to.event, 'checked'), d, w);
    }
    case 'group':
      return group(d, w, kind);
    case 'files': {
      const to = boundTo(d, w);
      if (!to) return;
      const code = unwrap(view.o.template.expression(d.expression as unknown as Code));
      if (!t.isIdentifier(code) || view.o.site.uses.of(code.name).some(replaces)) return lost('svelte-bind-files', 'The files of this field are also set by code, which only the page itself can do; clear the field through its element.');
      return listen('change', to, targetOf(to.event, 'files'), d, w);
    }
    case 'open': {
      if (el.name !== 'details') return lost('svelte-bind-element', `bind:open does not work on a <${el.name}>.`);
      const to = boundTo(d, w);
      if (!to) return;
      w.put('open', to.value, d);
      return listen('toggle', to, targetOf(to.event, 'open'), d, w);
    }
    case 'clientWidth':
    case 'clientHeight':
    case 'offsetWidth':
    case 'offsetHeight':
      return measured(d, w);
    case 'innerHTML':
    case 'innerText':
    case 'textContent':
      return lost('svelte-bind-content', `bind:${d.name} lets a person edit the content of an element, and a component that draws it again would move their cursor; keep the text in a field.`);
    default:
      return lost('svelte-bind', `The form has no counterpart for bind:${d.name} on <${el.name}>.`);
  }
}

/** A value in a field: null and undefined show an empty one. */
function shown(value: t.Expression, w: Written): t.Expression {
  return only(w.view.shape(value, w.around), 'string', 'number') ? value : t.logicalExpression('??', value, t.stringLiteral(''));
}

function targetOf(event: string, property: string): t.MemberExpression {
  return t.memberExpression(t.memberExpression(id(event), id('target')), id(property));
}

/**
 * The listener a binding adds. `puts`: the field is given the value back that is there after the write, as Svelte does it for a
 * text, so a function that cleans what was typed is seen to do it.
 */
function listen(name: string, to: Bound, next: t.Expression, d: AST.BindDirective, w: Written, puts = false): void {
  let body = [t.expressionStatement(to.write(next))] as t.Statement[];
  if (puts) {
    const [typed, now] = ['typed', 'now'].map((n) => w.view.local(n, w.around, [to.event], allNames(next, to.value, to.write(id('undefined')))));
    const is = (name: string, value: t.Expression): t.Statement => t.variableDeclaration('const', [t.variableDeclarator(id(name), value)]);
    const put = t.assignmentExpression('=', targetOf(to.event, 'value'), shown(id(now!), w));
    body = [is(typed!, next), t.expressionStatement(to.write(id(typed!))), is(now!, copy(to.value)), t.ifStatement(t.binaryExpression('!==', id(now!), id(typed!)), t.blockStatement([t.expressionStatement(put)]))];
  }
  w.listenFirst({ name, handler: t.arrowFunctionExpression([id(to.event)], t.blockStatement(body)), capture: false, passive: false, first: [], ...w.after(), at: w.view.at(d as SvelteNode) });
}

function select(d: AST.BindDirective, w: Written): void {
  const { view, around, el } = w;
  const to = boundTo(d, w);
  if (!to) return;
  const shape = view.shape(to.value, around);
  if (parts(shape).some((p) => p.is === 'nothing')) {
    return view.report.loseAll('svelte-select-empty', 'The value bound here can be missing. Svelte then gives it the first option as soon as the page shows, which the form does not do; start it with the value of an option.', d as SvelteNode);
  }
  if (!('fragment' in el) || !stringOptions(el.fragment, w)) {
    return view.report.loseAll('svelte-select-value', 'An option of this select has a value that may not be a text. Svelte gives the variable the value itself, and the page only its text; use texts, or look the value up by its text.', d as SvelteNode);
  }
  w.put('value', to.value, d);
  if (!el.attributes.some((a) => a.type === 'Attribute' && a.name === 'multiple')) return listen('change', to, targetOf(to.event, 'value'), d, w);
  const option = id('option');
  const chosen = t.callExpression(t.memberExpression(id('Array'), id('from')), [targetOf(to.event, 'selectedOptions'), t.arrowFunctionExpression([option], t.memberExpression(id('option'), id('value')))]);
  listen('change', to, chosen, d, w);
}

/** Whether every option below has a text for its value. An option in a list is asked by the kind of what the list holds. */
function stringOptions(fragment: Fragment, w: Written): boolean {
  const { view } = w;
  const visit = (inner: Fragment, around: Written['around']): boolean =>
    inner.nodes.every((n) => {
      if (n.type === 'EachBlock') return visit(n.body, view.row(n, around));
      if (n.type === 'IfBlock') return visit(n.consequent, around) && (!n.alternate || visit(n.alternate, around));
      if (!isTag(n) || !('fragment' in n)) return true;
      if (n.name !== 'option') return n.type === 'RegularElement' && visit(n.fragment, around);
      const value = n.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'value');
      if (!value) return n.attributes.every((a) => a.type !== 'SpreadAttribute');
      if (textOf(value) !== null) return true;
      const part = Array.isArray(value.value) ? (value.value.length === 1 ? value.value[0] : null) : value.value;
      if (!part || part === true || part.type !== 'ExpressionTag') return true;
      return only(view.shape(view.value(part.expression, around), around), 'string');
    });
  return visit(fragment, w.around);
}

/** `bind:group`: radio buttons that share one value, or checkboxes that share a list. */
function group(d: AST.BindDirective, w: Written, kind: string | null): void {
  const { view, around, el } = w;
  const { report } = view;
  const lost = (code: string, message: string): void => report.loseAll(code, message, d as SvelteNode);
  const own = el.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'value');
  if (!own || (kind !== 'radio' && kind !== 'checkbox')) return lost('svelte-bind-group', 'bind:group is for radio buttons and checkboxes that have a value.');
  const to = boundTo(d, w);
  if (!to) return;
  const value = w.valueOf(own.value);
  if (kind === 'radio') {
    w.put('checked', t.binaryExpression('===', to.value, value), d);
    return listen('change', to, copy(value), d, w);
  }
  if (!only(present(view.shape(to.value, around)), 'list') || parts(view.shape(to.value, around)).some((p) => p.is === 'nothing')) return lost('svelte-group-list', 'Checkboxes that share a value need a list to start with.');
  const has = (item: t.Expression): t.Expression => t.callExpression(t.memberExpression(copy(to.value), id('includes')), [item]);
  w.put('checked', has(value), d);
  // Svelte makes the list anew from all boxes of the group, in the order they stand on the page
  const all = boxesOf(d, w);
  if (!all) return lost('svelte-group-order', 'The list gets its values in the order the checkboxes stand on the page, and these are in more than one place; put them in one list.');
  const item = view.local(all.item, around, allNames(value, to.value));
  const its = all.value(id(item));
  const on = targetOf(to.event, 'checked');
  const kept = t.conditionalExpression(t.binaryExpression('===', its, copy(value)), on, has(copy(its)));
  const chosen = t.callExpression(t.memberExpression(all.list, id('filter')), [t.arrowFunctionExpression([id(item)], kept)]);
  const same = t.isIdentifier(its);
  listen('change', to, same ? chosen : t.callExpression(t.memberExpression(chosen, id('map')), [t.arrowFunctionExpression([id(item)], copy(its))]), d, w);
}

/** The values of a group of checkboxes as they stand on the page: one list the boxes are drawn from, or boxes one by one. */
function boxesOf(d: AST.BindDirective, w: Written): { list: t.Expression; item: string; value(item: t.Expression): t.Expression } | null {
  const { view } = w;
  const key = codeKey(view.o.template.expression(d.expression as unknown as Code));
  const boxes: { el: Tag; each: AST.EachBlock[] }[] = [];
  const visit = (fragment: Fragment, each: AST.EachBlock[]): void => {
    for (const n of fragment.nodes) {
      if (isTag(n) && n.attributes.some((a) => a.type === 'BindDirective' && a.name === 'group' && codeKey(view.o.template.expression(a.expression as unknown as Code)) === key)) boxes.push({ el: n, each });
      if (n.type === 'EachBlock') visit(n.body, [...each, n]);
      else if (n.type === 'IfBlock') [n.consequent, n.alternate].forEach((f) => f && visit(f, [...each, n as unknown as AST.EachBlock]));
      else if ('fragment' in n && n.fragment) visit(n.fragment, each);
    }
  };
  visit(view.o.fragment, []);
  const valueOf = (el: Tag): AST.Attribute | undefined => el.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'value');
  if (boxes.every((b) => !b.each.length)) {
    const texts = boxes.map((b) => (valueOf(b.el) ? textOf(valueOf(b.el)!) : null));
    return texts.every((x) => x !== null) ? { list: t.arrayExpression(texts.map((x) => t.stringLiteral(x!))), item: 'one', value: (item) => item } : null;
  }
  const [box] = boxes;
  const [each] = box?.each ?? [];
  if (boxes.length !== 1 || box!.each.length !== 1 || each!.type !== 'EachBlock' || !each!.context) return null;
  const pattern = view.o.template.pattern(each!.context as unknown as Code);
  const written = valueOf(box!.el)?.value;
  const part = Array.isArray(written) ? written[0] : written;
  if (!t.isIdentifier(pattern) || !part || part === true || part.type !== 'ExpressionTag') return null;
  const code = view.o.template.expression(part.expression as unknown as Code);
  const { name } = pattern;
  // the value by the item alone: `{option}` or `{option.id}`
  const keys: string[] = [];
  let at: t.Node = unwrap(code);
  for (; isMember(at); at = unwrap(at.object)) {
    const k = memberKey(at);
    if (k === null) return null;
    keys.unshift(k);
  }
  if (!t.isIdentifier(at, { name })) return null;
  const list = view.value(each!.expression, view.top);
  return { list, item: name, value: (item) => keys.reduce<t.Expression>((o, k) => t.memberExpression(o, id(k)), item) };
}

/** `bind:clientWidth={width}`: Svelte watches the size of the element from when it is there until it goes. */
function measured(d: AST.BindDirective, w: Written): void {
  const { view, around, el } = w;
  const { site } = view.o;
  if (around.inBlock || around.inList) return view.report.loseAll('svelte-bind-size', `bind:${d.name} is on an element that comes and goes; put the element in a component of its own.`, d as SvelteNode);
  const to = boundTo(d, w);
  if (!to) return;
  const at = view.at(d as SvelteNode);
  const element = w.element();
  if (!element) return;
  const node = site.fresh('node');
  const size = (): t.Expression => t.memberExpression(id(node), id(d.name));
  const observer = site.fresh('observer');
  const measure = (): t.Statement => t.expressionStatement(to.write(size()));
  site.steps.push({
    kind: 'effect',
    when: 'before-paint',
    deps: 'mount',
    body: t.blockStatement([
      t.variableDeclaration('const', [t.variableDeclarator(id(node), t.memberExpression(id(element), id('current')))]),
      t.ifStatement(t.unaryExpression('!', id(node)), t.returnStatement()),
      measure(),
      t.variableDeclaration('const', [t.variableDeclarator(id(observer), t.newExpression(id('ResizeObserver'), [t.arrowFunctionExpression([], t.blockStatement([measure()]))]))]),
      t.expressionStatement(t.callExpression(t.memberExpression(id(observer), id('observe')), [id(node)])),
      t.returnStatement(t.arrowFunctionExpression([], t.callExpression(t.memberExpression(id(observer), id('disconnect')), []))),
    ]),
    at,
  });
  void el;
}

/** `bind:open={open}` on a component: the prop, and the function the component tells of a new value. */
function ofComponent(d: AST.BindDirective, w: Written): void {
  const { view, el } = w;
  const { project, file } = view.o.site;
  const child = project.component(file, el.name);
  const facts = child ? project.child(child)?.props.get(d.name) : undefined;
  if (facts?.element) return w.fill(elementRef(d, w));
  const to = boundTo(d, w);
  if (!to) return;
  if (!child) view.report.trust('svelte-bind-package', `bind:${d.name} on a component whose file is not here: the component is taken to tell of a new value through ${bindProp(d.name)}.`, d as SvelteNode);
  const value = view.local('value', w.around, allNames(to.value));
  w.put(publicName(d.name), to.value, d);
  w.events.push({ name: facts?.tells ?? bindProp(d.name), handler: t.arrowFunctionExpression([id(value)], to.write(id(value))), capture: false, passive: false, first: [], ...w.after(), at: view.at(d as SvelteNode) });
}

/** What `bind:this` puts the element in: a ref, or a function that keeps it. */
export function elementRef(d: AST.BindDirective, w: Written): t.Expression | null {
  const { view, around } = w;
  const code = view.o.template.expression(d.expression as unknown as Code);
  const target = unwrap(code);
  const lost = (code2: string, message: string): null => (view.report.loseAll(code2, message, d as SvelteNode), null);
  const node = view.local('node', around, allNames(code));
  const pair = functions(target);
  if (pair) {
    view.report.took(target);
    view.report.leftOut(pair[0]);
    return view.rewrite(copy(pair[1]), around, true);
  }
  // `bind:this={ref.current}`: the ref itself is what a function was handed
  if (isMember(target) && memberKey(target) === 'current') {
    const holder = view.meaning(target.object, around);
    if (holder?.is === 'plain' || (holder?.is === 'place' && holder.cell.kind !== 'cell')) {
      view.report.took(code, target, target.property);
      return view.rewrite(copy(target.object as t.Expression), around);
    }
  }
  const m = view.meaning(target, around);
  if (m?.is !== 'place') return lost('svelte-bind-this', 'What bind:this fills here is no variable of the component.');
  const { cell, path } = m;
  view.code.tookChain(code);
  if (!path.length) {
    if (cell.kind === 'element' || cell.kind === 'box') return standsAt(id(cell.name), target);
    if (cell.kind === 'cell' && cell.write.by === 'cell') return t.arrowFunctionExpression([id(node)], writeCell(cell.name, id(node)));
  }
  const { write } = cell;
  if (write.by === 'member' && path.length === write.at.length && write.at.every((k, i) => k === path[i])) return t.arrowFunctionExpression([id(node)], t.callExpression(memberSetter(cell.name, write), [id(node)]));
  if (cell.kind === 'box' && path.every((k) => typeof k === 'string' || isStill(k))) {
    // `bind:this={rows[i]}`: each row puts its element in its place, and nothing there when it goes
    const place = view.rewrite(copy(target), around) as t.MemberExpression;
    return t.arrowFunctionExpression([id(node)], t.blockStatement([t.expressionStatement(t.assignmentExpression('=', place, id(node)))]));
  }
  return lost('svelte-bind-this', cell.kind === 'cell' ? 'The elements are kept in state here, so each one that comes draws everything again; keep them in a plain list, which shows nothing by itself.' : `${cell.name} belongs to someone else, and nothing here says how it is given an element.`);
}
