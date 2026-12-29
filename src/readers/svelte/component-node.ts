import type { AST } from 'svelte/compiler';
import * as t from '@babel/types';
import { together } from '../../form/live/listeners.js';
import { parts } from '../../form/live/shapes.js';
import { id, property } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import type { FormNode } from '../../form/types.js';
import { Written } from './element.js';
import { publicName } from './names.js';
import { isTag, type Code, type Fragment, type Part, type SvelteNode, type Tag as TagNode } from './nodes.js';
import { ask } from './own-motion.js';
import { textOf } from './scan.js';
import type { Around, Tag, View } from './view.js';
import { shownIn } from './whitespace.js';

type Slots = Extract<FormNode, { kind: 'component' }>['slots'];

/** A tag that is not an element: a component by its name, one picked by a value, or the component itself. */
export function componentNode(n: TagNode, around: Around, view: View): FormNode[] {
  const { site } = view.o;
  let tag: Tag;
  if (n.type === 'Component') tag = view.o.tag(n.name, around);
  else if (n.type === 'SvelteSelf') tag = { is: 'component', name: site.project.nameOf(site.file), file: site.file };
  else if (n.type === 'SvelteComponent') {
    const code = view.o.template.expression(n.expression as unknown as Code);
    const node = unwrap(code);
    const named = t.isIdentifier(node) ? view.o.tag(node.name, around) : null;
    if (named?.is === 'component') view.report.took(code);
    tag = named?.is === 'component' ? named : { is: 'value', name: t.isIdentifier(node) ? node.name : 'component', picks: view.rewrite(code, around) };
  } else {
    view.report.loseAll('svelte-tag', `<${n.name}> has no reading here.`, n);
    return [];
  }
  const child = tag.is === 'component' && tag.file ? site.project.child(tag.file) : null;
  // the elements at its top play an exit, and the block around the component waits for that
  if (child?.asks && around.leaving) ask(around.leaving, child.asks, n);
  else if (child?.asks?.skip) view.report.loseAll('svelte-motion-start', `<${tag.name}> starts where its animation ends and waits for the block around it to play its start, and there is no block here.`, n);
  const lets = n.attributes.filter((a): a is AST.LetDirective => a.type === 'LetDirective');
  const w = new Written(n, around, view, 'component', new Set(lets));
  const slots = [...w.slots, ...content(n, lets, around, view)];
  const at = view.at(n);
  const node: FormNode = { kind: 'component', name: tag.name, picks: tag.is === 'value' ? tag.picks : null, props: w.attrs, events: together(w.events, site.table.taken), ref: w.ref, slots, at };
  if (w.motion.props.length) view.report.loseAll('svelte-action-component', 'An action needs an element.', n);
  if (tag.is !== 'value' || !parts(view.shape(tag.picks, around)).some((p) => p.is === 'nothing')) return [node];
  // Svelte draws nothing for a component that is not there
  return [{ kind: 'when', branches: [{ test: copy(tag.picks), children: [node] }], at }];
}

/** What stands inside a component: its snippets by name, what says `slot="…"`, and everything else as its children. */
function content(n: TagNode, lets: AST.LetDirective[], around: Around, view: View): Slots {
  if (!('fragment' in n)) return [];
  const out: Slots = [];
  const { nodes } = n.fragment;
  const own: Around = { ...around, element: null, inBlock: true, leaving: null };
  const named = new Map<string, Part[]>();
  const rest: Part[] = [];
  for (const part of nodes) {
    const slot = isTag(part) ? part.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'slot') : undefined;
    const name = slot && textOf(slot);
    if (!slot || typeof name !== 'string' || !isTag(part)) {
      rest.push(part);
      continue;
    }
    // Svelte leaves the attribute on an element, where a style sheet can ask for it
    const kept = part.type === 'RegularElement';
    if (!kept) view.report.took(slot as SvelteNode);
    named.set(name, [...(named.get(name) ?? []), kept ? part : ({ ...part, attributes: part.attributes.filter((a) => a !== slot) } as Part)]);
  }
  const snippets = rest.filter((p): p is AST.SnippetBlock => p.type === 'SnippetBlock');
  const inner = view.declared(n.fragment, own);
  for (const s of snippets) out.push({ name: publicName(s.expression.name), ...view.function(s, inner) });
  const children: Fragment = { ...n.fragment, nodes: rest };
  if (shownIn(children, own).shown.length) {
    const given = scope(lets, own, view);
    out.push({ name: 'children', args: given.args, children: view.nodes(children, given.around) });
  } else view.report.took(...shownIn(children, own).dropped);
  for (const [name, parts] of named) {
    const [first] = parts;
    // `<div slot="row" let:item>` takes what the slot gives itself
    const theirs = parts.length === 1 && isTag(first!) ? first.attributes.filter((a): a is AST.LetDirective => a.type === 'LetDirective') : [];
    const given = scope([...lets, ...theirs], own, view);
    const shown = parts.map((p) => (isTag(p) ? ({ ...p, attributes: p.attributes.filter((a) => a.type !== 'LetDirective') } as Part) : p));
    const slot = name === 'default' ? 'children' : name;
    out.push({ name: slot, args: given.args, children: view.nodes({ ...n.fragment, nodes: shown }, given.around) });
  }
  return out;
}

/** `let:item let:index={i}`: the names a slot gives, which the form has as members of one object. */
function scope(lets: AST.LetDirective[], around: Around, view: View): { args: string[]; around: Around } {
  if (!lets.length) return { args: [], around };
  const name = view.local('scope', around);
  let inner = around;
  for (const l of lets) {
    view.report.took(l as SvelteNode);
    const pattern = l.expression ? view.o.template.pattern(l.expression as unknown as Code) : id(l.name);
    if (!t.isIdentifier(pattern)) {
      view.report.loseAll('svelte-let-pattern', 'What a slot gives is taken apart here; take it by its name and read the members where they are used.', l as SvelteNode);
      continue;
    }
    view.report.took(pattern);
    const locals = new Map(inner.locals);
    locals.set(pattern.name, { is: 'value', value: t.memberExpression(id(name), id(l.name)) });
    inner = { ...inner, locals };
  }
  return { args: [name], around: inner };
}

/** `<slot name="row" item={row}>…</slot>`: a place for what the parent puts there, with values it may use. */
export function slotNode(n: AST.SlotElement, around: Around, view: View): FormNode {
  const at = view.at(n);
  const name = n.attributes.find((a): a is AST.Attribute => a.type === 'Attribute' && a.name === 'name');
  if (name) view.report.took(name as SvelteNode);
  const slot = (name && textOf(name)) ?? 'default';
  const values: t.ObjectProperty[] = [];
  for (const a of n.attributes) {
    if (a === name) continue;
    if (a.type !== 'Attribute') {
      view.report.loseAll('svelte-slot-values', 'What this slot gives is spread from an object, so what a parent can take cannot be told.', a as SvelteNode);
      continue;
    }
    view.report.took(a as SvelteNode);
    values.push(property(a.name, a.value === true ? t.booleanLiteral(true) : new Written({ ...n, attributes: [] } as TagNode, around, view, 'component').valueOf(a.value)));
  }
  const gives = view.o.givesValues(slot);
  const prop = view.o.slot(slot, gives ? ['scope'] : [], n);
  return { kind: 'slot', name: prop, args: gives ? [t.objectExpression(values)] : [], fallback: view.nodes(n.fragment, { ...around, element: null }), at };
}
