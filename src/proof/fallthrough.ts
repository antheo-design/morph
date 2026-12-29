import * as t from '@babel/types';
import { asNeutral, neutral } from '../form/calls.js';
import { propLocal } from '../form/names.js';
import type { FormAttr, FormComponent, FormEvent, FormNode, FormProp, FormSource, FormUnit } from '../form/types.js';
import { copy, freshName } from '../form/rename.js';
import { walkComponent, walkNode } from '../form/walk.js';
import { renameOwn } from '../writers/react/live/names.js';
import { attributeName, domEvent, isEventProp } from '../readers/react/attributes.js';
import type { Doubt } from './sheet.js';

type Element = Extract<FormNode, { kind: 'element' }>;

/** A component with what its framework does by itself written down, and the names of the props that could not be. */
export interface Landed {
  of: FormComponent;
  written: string[];
  left: string[];
}

/**
 * Vue puts whatever a parent gives beyond the declared props on the root of the view, without a word in the file. React
 * has to say it (`{...rest}`). So that the two can meet, this writes down what Vue does: the same props, spread last on
 * the root, joined with the class, style and listeners that stand there.
 */
export function withFallthrough(vue: FormComponent, other: FormComponent): FormComponent {
  if (!vue.fallthrough || !other.rest) return vue;
  const name = vue.rest ?? free(vue);
  const spread = (at: FormNode['at']): FormAttr => ({ name: '...', value: neutral('merge', t.identifier(name)), at });
  const onRoot = (n: FormNode): FormNode => {
    switch (n.kind) {
      case 'element':
        return { ...n, attrs: [...n.attrs, spread(n.at)] };
      case 'component':
        return { ...n, props: [...n.props, spread(n.at)] };
      case 'when':
        return { ...n, branches: n.branches.map((b) => ({ ...b, children: one(b.children) })) };
      case 'group':
      case 'keyed':
        return { ...n, children: one(n.children) };
      default:
        return n;
    }
  };
  // several roots take nothing
  const one = (nodes: FormNode[]): FormNode[] => (nodes.length === 1 ? [onRoot(nodes[0]!)] : nodes);
  return { ...vue, rest: name, names: new Map([...vue.names, [name, 'rest']]), view: onRoot(vue.view) };
}

/**
 * A prop the other side takes by its name and this one does not declare lands on the root element here, which the file does
 * not say either. So the prop is added, and put where the framework puts it: a class is joined with the root's own, of two
 * styles for one property the given one wins, and a listener runs after the root's own.
 */
export function withNamedOnRoot(c: FormComponent, other: FormComponent, source: FormSource): Landed {
  const named = other.props.filter((p) => p.name !== 'children' && !c.props.some((q) => q.name === p.name));
  const all = (): Landed => ({ of: c, written: [], left: named.map((p) => p.name) });
  if (!c.fallthrough || !named.length) return { of: c, written: [], left: [] };
  const roots = elementsAt(c.view);
  // code that reads what is given beyond the props would find it there as well
  if (!roots || c.rest) return all();
  // something of the component's own that has the name of such a prop goes by another one here
  const clash = named.map((p) => propLocal(p.name)).filter((name) => c.names.has(name) && c.names.get(name) !== 'prop');
  if (clash.length) {
    const renamed: FormComponent = { ...copy({ ...c, names: undefined }), names: new Map(c.names) };
    for (const name of clash) renameOwn(renamed, name, freshName(name, namesIn(renamed)));
    return withNamedOnRoot(renamed, other, source);
  }
  const taken = namesIn(c);
  const written = named.filter((p) => canLand(p, roots, taken, source));
  if (!written.length) return all();
  const isRoot = new Set<FormNode>(roots);
  const put = (n: FormNode): FormNode => {
    if (n.kind === 'element' && isRoot.has(n)) return written.reduce(given, n);
    if (n.kind === 'when') return { ...n, branches: n.branches.map((b) => ({ ...b, children: b.children.map(put) })) };
    return n.kind === 'group' || n.kind === 'keyed' ? { ...n, children: n.children.map(put) } : n;
  };
  const of: FormComponent = {
    ...c,
    props: [...c.props, ...written.map((p) => ({ ...p, optional: true, at: c.at }))],
    names: new Map([...c.names, ...written.map((p) => [propLocal(p.name), 'prop'] as const)]),
    view: put(c.view),
  };
  return { of, written: written.map((p) => p.name), left: named.filter((p) => !written.includes(p)).map((p) => p.name) };
}

/** Whether what the framework does with this prop on every root can be written down. */
function canLand(p: FormProp, roots: readonly Element[], taken: ReadonlySet<string>, source: FormSource): boolean {
  // nothing on the root stands in for what a parent leaves out, but an empty class is as good as none
  const nothing = !p.fallback || (p.name === 'className' && t.isStringLiteral(p.fallback, { value: '' }));
  if (p.markup || !nothing || taken.has(propLocal(p.name))) return false;
  if (p.name === 'className' || p.name === 'style') return true;
  return roots.every((r) => {
    if (!isEventProp(p.name)) return p.name !== 'ref' && p.name !== 'key' && !r.attrs.some((a) => a.name === '...' || a.name === attributeName(p.name, r.tag));
    const event = eventOf(p.name, r);
    // React hears these passively and the others do not; and only Vue says in which order two listeners run
    return !event.passive && (source === 'vue' || !r.events.some((e) => e.name === event.name));
  });
}

const eventOf = (prop: string, r: Element): ReturnType<typeof domEvent> => domEvent(prop, r.tag, r.attrs.find((a) => a.name === 'type')?.value);

/** The root with one more prop on it. */
function given(root: Element, p: FormProp): Element {
  const value = t.identifier(propLocal(p.name));
  const { at } = root;
  if (isEventProp(p.name)) {
    const { name, capture } = eventOf(p.name, root);
    const event: FormEvent = { name, handler: value, capture, passive: false, first: [], after: root.attrs.length, at };
    return { ...root, events: [...root.events, event] };
  }
  if (p.name !== 'className' && p.name !== 'style') return { ...root, attrs: [...root.attrs, { name: attributeName(p.name, root.tag), value, at }] };
  const name = p.name === 'style' ? 'style' : 'class';
  const own = root.attrs.filter((a) => a.name === name);
  const place = root.attrs.findIndex((a) => a.name === name);
  const parts = own.flatMap((a) => (a.value === true ? [] : (asNeutral(a.value, name) ?? [a.value])));
  const joined: FormAttr = { name, value: neutral(name, ...parts, value), at: own[0]?.at ?? at };
  const attrs = root.attrs.filter((a) => a.name !== name);
  attrs.splice(place < 0 ? attrs.length : root.attrs.slice(0, place).filter((a) => a.name !== name).length, 0, joined);
  // events say how many attributes stand before them
  const moved = root.attrs.length - attrs.length;
  return { ...root, attrs, events: moved ? root.events.map((e) => (e.after === undefined ? e : { ...e, after: Math.max(0, e.after - moved) })) : root.events };
}

/** The one element each way of the view shows, or null when a way shows a component: that has props of its own to take these. */
function elementsAt(view: FormNode): Element[] | null {
  if (view.kind === 'element') return [view];
  const single = (nodes: readonly FormNode[]): Element[] | null => (nodes.length === 1 ? elementsAt(nodes[0]!) : nodes.length ? null : []);
  if (view.kind === 'group' || view.kind === 'keyed') return single(view.children);
  if (view.kind !== 'when') return null;
  const ways = view.branches.map((b) => single(b.children));
  return ways.every((w) => w !== null) ? ways.flat() : null;
}

/** Every name the component declares or reads: a prop of that name would take the place of something. */
function namesIn(c: FormComponent): Set<string> {
  const names = new Set([...c.names.keys(), ...c.props.map((p) => propLocal(p.name))]);
  walkComponent(c, { name: (node) => void names.add(node.name) });
  return names;
}

/**
 * What a prop that lands on the root by itself does there, where that could not be written down (withNamedOnRoot), is no
 * proof of a difference. `says` is what a sentence calls the side it lands on.
 */
export function undeclaredOnRoot(left: readonly string[], says: string): Doubt[] {
  const lands = (name: string): string => (name === 'className' ? 'class' : name === 'htmlFor' ? 'for' : name.toLowerCase());
  const names = new Map(left.flatMap((p) => [[p, p], [lands(p), p], [lands(p).replace(/^on/, ''), p]]));
  const of = (id: string): string => (/^view\/.*\/([^/ ]+)[^/]*$/.exec(id)?.[1] ?? '').toLowerCase();
  // `change` is the `input` of a field, and React's focus events are the ones that bubble
  const same = (event: string): string => ({ input: 'change', focusin: 'focus', focusout: 'blur' })[event] ?? event;
  const lowered = new Map([...names].map(([k, v]) => [k.toLowerCase(), v]));
  return left.map((p) => ({
    touches: (id) => lowered.get(of(id)) === p || lowered.get(same(of(id))) === p,
    because: `${says} puts \`${p}\`, which it does not declare, on the root element by itself, and the checker does not follow that here.`,
  }));
}

/**
 * The output may take a prop by its name that React has among the rest of its props. The checker keeps the rest as one
 * thing and does not follow single names of it, so what then looks like another object is no proof of a difference.
 */
export function amongTheRest(react: FormComponent, output: FormComponent, says: { react: string; output: string }): Doubt[] {
  const named = react.rest ? output.props.filter((q) => q.name !== 'children' && !react.props.some((p) => p.name === q.name)).map((q) => q.name) : [];
  if (!named.length) return [];
  const touched = new Set(named.flatMap((n) => [n, attributeName(n, 'div'), isEventProp(n) ? domEvent(n, 'div', undefined).name : n]));
  return [
    {
      touches: (id) => /(^|\/)spread( \d+)?$|^props\/others$/.test(id) || touched.has(id.slice(id.lastIndexOf('/') + 1)),
      because: `${says.output} takes ${named.map((n) => `\`${n}\``).join(', ')} by name, which ${says.react} has among the other props, and the checker does not follow those one by one.`,
    },
  ];
}

/**
 * `asChild` draws the one element inside in the place of a component's own. Svelte has a snippet for that, `child`, which is
 * given what the element needs. The checker does not see yet that the two are the same thing.
 */
export function asChildSnippet(react: FormComponent, output: FormComponent, file: FormUnit): Doubt[] {
  if (file.source !== 'svelte') return [];
  let [asChild, child] = [react.props.some((p) => p.name === 'asChild'), output.props.some((p) => p.name === 'child')];
  walkNode(react.view, { node: (n) => void (n.kind === 'component' && n.props.some((a) => a.name === 'asChild') && (asChild = true)) });
  walkNode(output.view, { node: (n) => void (n.kind === 'component' && n.slots.some((s) => s.name === 'child') && (child = true)) });
  if (!asChild || !child) return [];
  return [{ touches: (id) => /(^|[./])(child|asChild)([./]|$)|\/parts$/.test(id), because: "What React says with `asChild`, Svelte says with a `child` snippet, and the checker does not compare the two." }];
}

/** A name nothing in the component has. */
function free(c: FormComponent): string {
  let name = 'attrs';
  while (c.names.has(name) || c.props.some((p) => p.name === name)) name += '_';
  return name;
}
