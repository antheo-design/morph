import * as t from '@babel/types';
import type { ComponentIR, PropDecl, TNode } from './model.js';
import { isBlankText } from './walk.js';
import { isNodeType } from './lower.js';

/**
 * Render props: a prop that is a function returning markup (`actions?: (picked: Row[]) => ReactNode`, `children:
 * (close: () => void) => ReactNode`). The component calls it where the markup goes (`{actions(chosen)}`); a caller
 * passes a function of those values (`actions={(picked) => <Bar rows={picked} />}`). Vue writes it as a scoped slot
 * (the parameters become slot props named as the prop's type names them), Svelte as a snippet with parameters.
 */

/** One parameter of a render prop, as the prop's type declares it. */
export interface RenderParam {
  name: string;
  type: t.TSType | null;
  optional: boolean;
}

/** The parameters of a render prop's type, or null when the type is not a function returning markup. */
export function renderSignature(type: t.TSType | null | undefined): RenderParam[] | null {
  if (!type) return null;
  if (t.isTSParenthesizedType(type)) return renderSignature(type.typeAnnotation);
  if (t.isTSUnionType(type)) {
    const rest = type.types.filter((m) => !t.isTSUndefinedKeyword(m) && !t.isTSNullKeyword(m));
    return rest.length === 1 ? renderSignature(rest[0]) : null;
  }
  if (!t.isTSFunctionType(type) || !isNodeType(type.typeAnnotation?.typeAnnotation)) return null;
  const params: RenderParam[] = [];
  for (const [i, p] of type.parameters.entries()) {
    if (t.isIdentifier(p)) params.push({ name: p.name, type: t.isTSTypeAnnotation(p.typeAnnotation) ? p.typeAnnotation.typeAnnotation : null, optional: !!p.optional });
    else if (t.isRestElement(p)) return null;
    else params.push({ name: `arg${i}`, type: null, optional: false });
  }
  return params;
}

/** A component's render prop by its public key, with its parameters, or null. */
export function renderProp(comp: ComponentIR, key: string): { prop: PropDecl | null; params: RenderParam[] } | null {
  const prop = comp.props.find((p) => p.key === key) ?? null;
  const params = renderSignature(prop?.type ?? comp.declared.get(key)?.type ?? null);
  return params ? { prop, params } : null;
}

/** The slot a render prop fills in Vue: `children` is the default slot. */
export function slotName(key: string): string {
  return key === 'children' ? 'default' : key;
}

/** The error for markup passed to a prop the receiving component never renders as markup. */
export function droppedSlotMessage(tag: string, key: string): string {
  return `"${key}" on <${tag}> passes markup, but <${tag}> never renders "${key}" where markup goes (it reads it as a value: passes it on, or its props type is not visible), so the markup would be lost: not converted.`;
}

/**
 * Whether a component renders the markup a caller passes for a prop: a slot of it somewhere in its markup (its own
 * template or a render helper's). A prop it only reads as a value (passed on to a child, an unresolved props type)
 * would drop markup passed as a slot or snippet.
 */
export function rendersSlot(comp: ComponentIR, key: string): boolean {
  const prop = comp.props.find((p) => p.key === key);
  const local = prop?.local ?? key;
  let found = false;
  const walk = (n: TNode): void => {
    if (found) return;
    if (n.type === 'slot' && (n.prop === local || n.name === slotName(key))) {
      found = true;
      return;
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? [...n.fallback] : 'children' in n ? [...n.children] : [];
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') kids.push(...a.children);
    kids.forEach(walk);
  };
  walk(comp.template);
  for (const f of comp.fragments) walk(f.template);
  return found;
}

/**
 * The one element of an element a component passes to a render prop as it is (MarkupArg), which takes the attributes
 * a caller's part gives it (Vue and Svelte spread them first on it, React's `render={root}` merges them into it): its
 * markup when that is one element of the page (not a component, a portal or a Slot), else null (the value renders,
 * and takes nothing).
 */
export function markupArgElement(n: TNode): Extract<TNode, { type: 'element' }> | null {
  if (n.type === 'fragment') {
    const content = n.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    return content.length === 1 && content[0] ? markupArgElement(content[0]) : null;
  }
  if (n.type !== 'element' || n.component || n.portal || n.asChild) return null;
  return n;
}
