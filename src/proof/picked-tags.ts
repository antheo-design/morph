import * as t from '@babel/types';
import { copy } from '../form/rename.js';
import type { FormAttr, FormComponent, FormEvent, FormNode, FormUnit } from '../form/types.js';
import { walkNode } from '../form/walk.js';
import { attributeName, domEvent, isEventProp } from '../readers/react/attributes.js';
import { bare } from './forms.js';

type ComponentNode = Extract<FormNode, { kind: 'component' }>;

/**
 * `const Comp = asChild ? Slot : 'button'` and `<Comp … />` draw one of two tags. Vue can say the same, and the two are
 * compared as they are. Svelte and Angular have to write each case out, so for them React's side is written that way too:
 * a condition with the one tag in it, and otherwise the other. That is what React does, so nothing is assumed.
 */
export function withPickedTags(react: readonly FormUnit[], output: readonly FormUnit[]): readonly FormUnit[] {
  if (output[0]?.source !== 'svelte' && output[0]?.source !== 'angular') return react;
  return react.map((u) => ({ ...u, components: u.components.map(opened) }));
}

function opened(c: FormComponent): FormComponent {
  const choice = (n: FormNode): t.ConditionalExpression | null => {
    if (n.kind !== 'component' || n.motion || n.ref || n.slots.some((s) => s.name !== 'children' || s.args.length)) return null;
    const step = c.steps.find((s) => s.kind === 'derived' && s.name === n.name);
    const picked = n.picks && !t.isIdentifier(bare(n.picks), { name: n.name }) ? bare(n.picks) : step?.kind === 'derived' ? bare(step.value) : null;
    return t.isConditionalExpression(picked) && [picked.consequent, picked.alternate].every((x) => tagOf(x) !== null) ? picked : null;
  };
  let found = false;
  walkNode(c.view, { node: (n) => void (choice(n) && (found = true)) });
  if (!found) return c;
  const list = (nodes: FormNode[]): FormNode[] => nodes.map(go);
  const go = (n: FormNode): FormNode => {
    const picked = choice(n);
    if (picked) {
      const node = n as ComponentNode;
      const as = (x: t.Expression): FormNode => drawn(copy(node), tagOf(x)!, list);
      return { kind: 'when', branches: [{ test: copy(picked.test), children: [as(picked.consequent)] }, { test: null, children: [as(picked.alternate)] }], at: n.at };
    }
    if (n.kind === 'component') return { ...n, slots: n.slots.map((s) => ({ ...s, children: list(s.children) })) };
    if (n.kind === 'when') return { ...n, branches: n.branches.map((b) => ({ ...b, children: list(b.children) })) };
    return 'children' in n ? { ...n, children: list(n.children) } : n;
  };
  return { ...c, view: go(c.view) };
}

/** `'button'` as the element, `Slot` or `Card.Title` as the component; null for what is only known when it runs. */
function tagOf(node: t.Expression): { element: string } | { component: string } | null {
  const x = bare(node);
  if (t.isStringLiteral(x)) return { element: x.value };
  if (t.isIdentifier(x) && /^[A-Z]/.test(x.name)) return { component: x.name };
  return t.isMemberExpression(x) && !x.computed && t.isIdentifier(x.object) && t.isIdentifier(x.property) ? { component: `${x.object.name}.${x.property.name}` } : null;
}

function drawn(node: ComponentNode, tag: { element: string } | { component: string }, list: (nodes: FormNode[]) => FormNode[]): FormNode {
  const children = list(node.slots.flatMap((s) => s.children));
  if ('component' in tag) return { ...node, name: tag.component, picks: null, slots: children.length ? [{ name: 'children', args: [], children }] : [] };
  const { element } = tag;
  const attrs = node.props.map((a): FormAttr => (a.name === '...' ? a : { ...a, name: attributeName(a.name, element) }));
  const typed = node.props.find((a) => a.name === 'type')?.value;
  const events = node.events.map((e): FormEvent => (isEventProp(e.name) ? { ...e, ...domEvent(e.name, element, typed) } : e));
  return { kind: 'element', tag: element, attrs, events, ref: null, motion: null, children, at: node.at };
}
