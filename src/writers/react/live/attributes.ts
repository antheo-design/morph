import * as t from '@babel/types';
import { asNeutral, neutral } from '../../../form/calls.js';
import { propLocal } from '../../../form/names.js';
import { copy, freeNames } from '../../../form/rename.js';
import type { FormAttr, FormComponent, FormEvent, FormNode, FormProp, FormUnit } from '../../../form/types.js';
import { walkComponent } from '../../../form/walk.js';
import { isSvgTag } from '../../../readers/react/attributes.js';
import { reactEvent } from '../react-names.js';
import { fieldType } from './events.js';
import type { Helpers } from './helpers.js';
import { makeWay } from './names.js';
import type { Asked } from './remedy.js';

export type Root = Extract<FormNode, { kind: 'element' | 'component' }>;

/**
 * In Vue what a caller gives beyond the declared props lands on the root element by itself. In React the component says so: it
 * gathers the rest and spreads it there, joins class names and styles, and runs the caller's handler after its own.
 */
export function fallthrough(c: FormComponent, unit: FormUnit, asked: Asked): void {
  if (!c.fallthrough) return;
  const roots = rootsOf(c.view);
  if (!roots?.length) return;
  const rest = c.rest ?? asked.names.fresh('rest');
  const tags = new Set(roots.map(tagOf));
  const [tag = null] = tags;
  c.rest = rest;
  c.attributesOf = tags.size === 1 ? tag : '';
  c.names.set(rest, 'rest');
  // each is typed as what the element has under that name (props.ts leaves such a prop to the element's own type)
  const give = (name: string): string => {
    const known = c.props.find((p) => p.name === name);
    const type = (): t.TSType => t.tsIndexedAccessType(attributesType(c.attributesOf!, unit), t.tsLiteralType(t.stringLiteral(name)));
    if (!known && !makeWay(propLocal(name), c, unit, asked.names)) {
      asked.refuse('react-name-taken', `React hands ${c.name} what its caller gives as ${name}, and the file exports something else under that name.`, c.at);
    }
    if (!known) c.props.push({ name, type: type(), optional: true, fallback: null, markup: false, at: c.at });
    c.names.set(propLocal(name), 'prop');
    return propLocal(name);
  };
  const declared = new Set(c.props.map((p) => p.name));
  // what one root has of its own is taken out of the rest, so every root has to be given it by name
  const class_ = !declared.has('className') && roots.some((r) => own(r, 'class'));
  const style = !declared.has('style') && roots.some((r) => own(r, 'style'));
  // a declared event is the component's own to send, and does not fall through
  const heard = new Map(roots.flatMap((r) => r.events.map((e) => [propOf(r, e), e] as const)).filter(([prop]) => prop !== null && !declared.has(prop)));
  for (const root of roots) {
    if (class_) join(root, 'class', give('className'));
    if (style) join(root, 'style', give('style'));
    for (const [prop, { name, capture, at }] of heard) root.events.push({ name, handler: t.identifier(give(prop!)), capture, passive: false, first: [], at });
    attrsOf(root).push({ name: '...', value: t.identifier(rest), at: c.at });
  }
}

export const attrsOf = (root: Root): FormAttr[] => (root.kind === 'element' ? root.attrs : root.props);
/** The attribute or prop of a root that React calls `className` or `style`. */
const own = (root: Root, name: 'class' | 'style'): FormAttr | undefined => attrsOf(root).find((a) => a.name === (name === 'class' && root.kind === 'component' ? 'className' : name));
const propOf = (root: Root, e: FormEvent): string | null => (root.kind === 'element' ? reactEvent(e.name, root.tag, fieldType(root), e.capture) : e.name);

/** What the component gives itself, with what the caller gives on top. */
function join(root: Root, name: 'class' | 'style', prop: string): void {
  const mine = own(root, name);
  const given = t.identifier(prop);
  if (!mine) attrsOf(root).push({ name: name === 'class' && root.kind === 'component' ? 'className' : name, value: given, at: root.at });
  else if (name === 'style' && mine.value !== true && t.isObjectExpression(mine.value)) mine.value = t.objectExpression([...mine.value.properties, t.spreadElement(given)]);
  else mine.value = neutral(name, ...(asNeutral(valueOf(mine), name) ?? [valueOf(mine)]), given);
}

const valueOf = (a: FormAttr): t.Expression => (a.value === true ? t.stringLiteral('') : a.value);

/** The one element or component each way of the view shows. Null where one of them shows several, or something else. */
function rootsOf(view: FormNode): Root[] | null {
  if (view.kind === 'element' || view.kind === 'component') return [view];
  const single = (nodes: readonly FormNode[]): Root[] | null => (nodes.length === 0 ? [] : nodes.length === 1 ? rootsOf(nodes[0]!) : null);
  if (view.kind === 'group' || view.kind === 'keyed' || view.kind === 'presence') return single(view.children);
  if (view.kind !== 'when') return null;
  const all = view.branches.map((b) => single(b.children));
  // one way with several nodes takes nothing, the others still do
  return all.flatMap((r) => r ?? []);
}

/**
 * A component that puts what it is given beyond its props somewhere itself (`v-bind="$attrs"`): on what that is, for the type of
 * its props to say.
 */
export function restGoesTo(c: FormComponent): void {
  if (!c.rest) return;
  const known = c.attributesOf;
  // the rest itself, or what is left of it (`const { className, ...others } = attrs`)
  const names = new Set([c.rest]);
  for (const s of c.steps) if ((s.kind === 'derived' || s.kind === 'taken') && [...freeNames(s.value)].some((n) => names.has(n))) (s.kind === 'taken' ? s.names : [s.name]).forEach((n) => names.add(n));
  c.attributesOf ??= '';
  let found = false;
  walkComponent(c, {
    node(n) {
      if (found || (n.kind !== 'element' && n.kind !== 'component')) return;
      if (!attrsOf(n).some((a) => a.name === '...' && a.value !== true && [...freeNames(a.value)].some((x) => names.has(x)))) return;
      found = true;
      // a tag the source already said is only looked at for what moves it
      if (known === null || tagOf(n) === `${MOVED}${known}`) c.attributesOf = tagOf(n);
    },
  });
}

/** An element that Motion moves takes what Motion has for that tag. An SVG one has another type, which only names its class of element. */
const MOVED = 'motion.';
const isMoved = (root: Root): boolean => root.kind === 'element' && Boolean(root.motion) && !isSvgTag(root.tag);

/** The tag (`motion.div` for one that Motion moves), the name of a component, or '' for one that is picked while the page runs. */
const tagOf = (root: Root): string => (root.kind === 'element' ? `${isMoved(root) ? MOVED : ''}${root.tag}` : root.picks ? '' : root.name);

export function reactType(name: string, unit: FormUnit, ...args: t.TSType[]): t.TSTypeReference {
  if (!unit.imports.some((i) => i.from === 'react' && i.imported === name)) unit.imports.push({ from: 'react', imported: name, local: name, typeOnly: true });
  return t.tsTypeReference(t.identifier(name), args.length ? t.tsTypeParameterInstantiation(args) : undefined);
}

const MOTION = /^(framer-motion|motion|motion-v)(\/|$)/;

/** One of Motion's types for the props of an element, from the package the file has `motion` from. */
export function motionType(name: string, unit: FormUnit, tag: string): t.TSTypeReference {
  const from = unit.imports.find((i) => MOTION.test(i.from))?.from ?? 'framer-motion';
  if (!unit.imports.some((i) => i.from === from && i.imported === name)) unit.imports.push({ from, imported: name, local: name, typeOnly: true });
  return t.tsTypeReference(t.identifier(name), t.tsTypeParameterInstantiation([t.tsLiteralType(t.stringLiteral(tag))]));
}

const withoutRef = (type: t.TSType): t.TSType => t.tsTypeReference(t.identifier('Omit'), t.tsTypeParameterInstantiation([type, t.tsLiteralType(t.stringLiteral('ref'))]));

/** The type of what an element or a component can be given. */
export function attributesType(tag: string, unit: FormUnit): t.TSType {
  if (!tag) return reactType('HTMLAttributes', unit, t.tsTypeReference(t.identifier('HTMLElement')));
  if (tag.startsWith(MOVED)) return withoutRef(motionType('HTMLMotionProps', unit, tag.slice(MOVED.length)));
  if (/^[a-z]/.test(tag)) return reactType('ComponentPropsWithoutRef', unit, t.tsLiteralType(t.stringLiteral(tag)));
  const [root = '', ...rest] = tag.split('.');
  return reactType('ComponentProps', unit, t.tsTypeQuery(rest.reduce<t.TSEntityName>((left, right) => t.tsQualifiedName(left, t.identifier(right)), t.identifier(root))));
}

/** Whether a prop is one of the element's own attributes, taken out of the rest to be joined with the component's. */
export function isAttribute(p: FormProp): boolean {
  return t.isTSIndexedAccessType(p.type) && t.isTSTypeReference(p.type.objectType) && t.isTSLiteralType(p.type.indexType) && t.isStringLiteral(p.type.indexType.literal, { value: p.name });
}

/**
 * `$merge(attrs)`: the class, the style and the handlers written beside such a spread are joined with those in it, in the order
 * they stand: of two styles for one property the later one wins.
 */
export function merges(c: FormComponent, helpers: Helpers): void {
  walkComponent(c, {
    node(n) {
      if (n.kind !== 'element' && n.kind !== 'component') return;
      const attrs = n.kind === 'element' ? n.attrs : n.props;
      const at = attrs.findIndex((a) => a.name === '...' && a.value !== true && asNeutral(a.value, 'merge'));
      const spread = attrs[at];
      if (!spread) return;
      const [given] = asNeutral(spread.value as t.Expression, 'merge')!;
      const before: t.ObjectProperty[] = [];
      const after: t.ObjectProperty[] = [];
      const put = (late: boolean, name: string, value: t.Expression): void => void (late ? after : before).push(t.objectProperty(t.identifier(name), value, false, false));
      const joins = attrs.filter((a) => /^(class|className|style)$/.test(a.name));
      for (const a of joins) put(attrs.indexOf(a) > at, a.name === 'class' ? 'className' : a.name, valueOf(a));
      for (const e of n.events) {
        const name = n.kind === 'element' ? reactEvent(e.name, n.tag, fieldType(n), e.capture) : e.name;
        if (name) put(e.after !== undefined && e.after > at, name, e.handler);
      }
      n.events = [];
      const all = [...(before.length ? [t.objectExpression(before)] : []), copy(given!), ...(after.length ? [t.objectExpression(after)] : [])];
      spread.value = all.length > 1 ? helpers.call('mergeProps', ...all) : all[0]!;
      attrs.splice(0, attrs.length, ...attrs.filter((a) => !joins.includes(a)));
    },
  });
}
