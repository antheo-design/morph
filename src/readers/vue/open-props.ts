import * as t from '@babel/types';
import { asNeutral } from '../../form/calls.js';
import { unwrap } from '../../form/scope.js';
import type { FormAttr, FormComponent, FormEvent, FormNode } from '../../form/types.js';
import { walkComponent } from '../../form/walk.js';
import type { Report } from './report.js';

/**
 * Props whose type is in a package (`defineProps<DialogContentProps & { class?: string }>()`). Vue reads the package and
 * declares each of them; here their names are not known. What a caller gives is then of three kinds: props named in the
 * files, props only the package names, and attributes, which Vue lets fall to the root. The form gathers the last two as
 * one. That is exact where the component hands both to the same element, which is what a wrapper around a part of a
 * library does, and it is reported where it does not.
 *
 * While a component is read, the props only the package names are one of these names, always as a spread.
 */
export const OPEN = { props: '$openProps', given: '$openGiven', events: '$openEvents' } as const;

/** Starts the key of a member that is a spread of names nobody here knows. */
export const OPEN_KEY = '...';

/** A type of a package among the ones that say what a component takes or sends. */
export interface OpenType {
  /** `DialogContentProps from reka-ui` */
  what: string;
  node: t.Node;
}

export interface OpenTypes {
  props: OpenType[];
  events: OpenType[];
  /** props of such a type that the component reads by name */
  read: Set<string>;
}

const NAMES: ReadonlySet<string> = new Set(Object.values(OPEN));

export const isOpen = (node: t.Node): boolean => t.isIdentifier(node) && NAMES.has(node.name);

interface Tag {
  node: FormNode;
  attrs: FormAttr[];
  /** what counts the attributes before it */
  counted: { name: string; after?: number }[];
  name: string;
}

function tagOf(node: FormNode): Tag | null {
  if (node.kind === 'element') return { node, attrs: node.attrs, counted: [...node.events, ...(node.motion?.props ?? [])], name: node.tag };
  if (node.kind === 'component') return { node, attrs: node.props, counted: [...node.events, ...(node.motion?.props ?? []), ...node.slots], name: node.name };
  return null;
}

/** `...x`, also as `...$merge(x)`: x. */
function spreadName(a: FormAttr): string | null {
  if (a.name !== '...' || a.value === true) return null;
  const value = unwrap(asNeutral(a.value, 'merge')?.[0] ?? a.value);
  return t.isIdentifier(value) ? value.name : null;
}

/** What stands at the root of a view: one tag, or one in each branch. */
function rootsOf(view: FormNode): FormNode[] {
  if (view.kind !== 'when') return [view];
  return view.branches.flatMap((b) => (b.children.length === 1 ? rootsOf(b.children[0]!) : b.children));
}

/**
 * Puts what only the package names together with the attributes that fall to the root, and reports what is not exact
 * about that. Takes every name of `OPEN` out of the form.
 */
export function settleOpen(c: FormComponent, open: OpenTypes, sent: Iterable<string>, report: Report): void {
  const at = new Map<string, Set<FormNode>>();
  const attributes = new Set<FormNode>(c.fallthrough ? rootsOf(c.view) : []);
  const tags: Tag[] = [];
  walkComponent(c, {
    node: (n) => {
      const tag = tagOf(n);
      if (tag) tags.push(tag);
    },
  });
  for (const { node, attrs } of tags) {
    for (const a of attrs) {
      const name = spreadName(a);
      if (name !== null && NAMES.has(name)) at.set(name, (at.get(name) ?? new Set()).add(node));
      if (name !== null && name === c.rest) attributes.add(node);
    }
  }
  const told = (list: OpenType[]): string => [...new Set(list.map((x) => x.what))].join(' and ');
  const say = (code: string, list: OpenType[], message: string): void => list.forEach((x) => report.lose(code, message, x.node));
  const same = (places: Set<FormNode>): boolean => places.size === attributes.size && [...places].every((n) => attributes.has(n));

  if (open.props.length) {
    const places = new Set([...(at.get(OPEN.props) ?? []), ...(at.get(OPEN.given) ?? [])]);
    const what = told(open.props);
    if (!places.size && open.read.size) {
      open.props.forEach((x) => report.trust('vue-props-unused', `${what} may have more props than ${[...open.read].join(', ')}, which are the ones used here. A caller is taken to give none of the others: Vue would drop it, and in the form it would reach the root.`, x.node));
    } else if (!same(places)) {
      say('vue-props-open', open.props, `The props include ${what}, which is not in the files here. Which of what a caller gives is a prop of that type and which an attribute cannot be told, and here the two do not go to the same element. Hand them on together (inheritAttrs: false and v-bind="{ ...forwarded, ...$attrs }"), or name the props.`);
    }
    for (const node of at.get(OPEN.props) ?? []) {
      report.trust('vue-open-switch', `The props of ${what} are handed on as Vue has them, where a switch nobody gave is false; in the form it is left out, which is taken to be the same to ${tagOf(node)!.name}.`, node.at);
    }
  }
  if (open.events.length) {
    const what = told(open.events);
    const own = [...sent].filter((name) => !c.props.some((p) => p.name === name && p.type));
    if (!same(at.get(OPEN.events) ?? new Set())) {
      say('vue-emits-open', open.events, `The events include ${what}, which is not in the files here, so which events the component sends cannot be told, and here they do not all go where its attributes go.`);
    } else if (own.length) say('vue-emits-open', open.events, `The events include ${what}, which is not in the files here, and ${own.join(', ')} is sent here by hand as well; name that event in the type.`);
  }
  for (const tag of tags) settleTag(tag, c, attributes, report);
  // anywhere else such an object is handed to code, which would miss what it does not know of
  let said = false;
  walkComponent(c, {
    name: (n) => {
      if (said || !NAMES.has(n.name)) return;
      said = true;
      say('vue-props-open', open.props.length ? open.props : open.events, `The props include ${told([...open.props, ...open.events])}, which is not in the files here, and all of them are given to code of the component, which may ask for any.`);
    },
  });
}

/** Takes the spreads of unknown names off a tag, and looks at what stands between them and the attributes that take them along. */
function settleTag({ attrs, counted, node }: Tag, c: FormComponent, attributes: ReadonlySet<FormNode>, report: Report): void {
  const isMark = (a: FormAttr): boolean => NAMES.has(spreadName(a) ?? '');
  if (!attrs.some(isMark)) return;
  const isRest = (a: FormAttr): boolean => c.rest !== null && spreadName(a) === c.rest;
  const own = attrs.findIndex(isRest);
  const goes = own < 0 ? attrs.length : own;
  if (attributes.has(node)) {
    const places = attrs.flatMap((a, i) => (isMark(a) ? [i] : []));
    const between = attrs.slice(Math.min(goes, ...places), Math.max(goes, ...places));
    for (const a of between) {
      if (isMark(a) || isRest(a) || isNamed(a.name, c)) continue;
      report.lose('vue-open-order', a.name === '...' ? 'Another object is spread between the props of a package and the attributes here, so which of them wins cannot be told.' : `Whether ${a.name} here or one a caller gives wins depends on whether the package declares it as a prop; write it before the v-bind.`, a.at);
    }
    const listener = counted.find((x): x is FormEvent => 'handler' in x && x.after !== undefined && x.after > Math.min(...places));
    if (listener) report.trust('vue-open-listeners', `${listener.name} is listened to here, and a caller may listen to it too. Both run; which of them runs first depends on whether the package declares it as an event, and is taken not to matter.`, listener.at);
  }
  for (let i = attrs.length - 1; i >= 0; i--) {
    if (!isMark(attrs[i]!)) continue;
    attrs.splice(i, 1);
    for (const x of counted) if (x.after !== undefined && x.after > i) x.after--;
  }
}

/** Whether an attribute is one no unknown prop can be: named by the component, joined with the other one, or never a prop. */
function isNamed(name: string, c: FormComponent): boolean {
  return name === 'class' || name === 'className' || name === 'style' || /^(?:aria|data)-/.test(name) || c.props.some((p) => p.name === name);
}
