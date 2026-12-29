import * as t from '@babel/types';
import type { ComponentIR, ElementNode, TNode } from '../../ir/model.js';
import { isBlankText } from '../../ir/walk.js';

/**
 * An Angular component renders inside its host element (`<ui-label style="display: contents">`), where React's component
 * leaves only its own elements. `display: contents` takes the host out of the box tree, so layout, inheritance and
 * descendant selectors (`group-hover:`, `has-*`, `.a .b`) are as in React; selectors that count or cross element
 * positions are not, because the host sits between a parent and the component's root element:
 *
 * - a parent's class that styles its children (`space-x-*`, `space-y-*`, `divide-*`, `*:`, `[&>…]`: Tailwind's
 *   `.space-x-2 > :not(:last-child)`) lands on the host, which has no box, not on the component's root;
 * - a structural variant on the component's root (`first:`, `last:`, `only:`, `odd:`, `even:`, `nth-*`): the root is
 *   the only child of its host, so it is always first, last and only;
 * - `peer` on the component's root, or a `peer-*` variant on it (`.peer:disabled ~ .peer-disabled\:opacity-50`): the
 *   root and the element before or after the host are not siblings.
 *
 * Each place a component of this conversion is rendered with such a class in that position is a located warning.
 */

/** A class string's tokens, from a static attribute or every string in its expression (`cn('a', on && 'b')`). */
function classTokens(el: ElementNode): { tokens: string[]; line: number | null } {
  const tokens: string[] = [];
  let line: number | null = null;
  for (const a of el.attrs) {
    if ((a.kind !== 'static' && a.kind !== 'expr') || (a.name !== 'className' && a.name !== 'class')) continue;
    if (a.kind === 'static') tokens.push(...a.value.split(/\s+/));
    else {
      line ??= a.expr.loc?.start.line ?? null;
      t.traverseFast(a.expr, (n) => {
        if (t.isStringLiteral(n)) tokens.push(...n.value.split(/\s+/));
        else if (t.isTemplateElement(n)) tokens.push(...(n.value.cooked ?? n.value.raw).split(/\s+/));
      });
    }
  }
  return { tokens: tokens.filter(Boolean), line };
}

/** A class's variants and its utility (`md:hover:space-x-2` gives `md`, `hover` and `space-x-2`), brackets kept whole. */
function parts(token: string): { variants: string[]; utility: string } {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of token) {
    if (c === '[') depth++;
    if (c === ']') depth--;
    if (c === ':' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  return { variants: out, utility: cur.replace(/^!/, '') };
}

/**
 * A class on a parent that styles its children by the child combinator, or null. (`space-x-*`, `space-y-*` and
 * `divide-*` are not: the emitter gives such a parent's child hosts a box, `display: block` or `inline-block`, so the
 * margin or border lands as in React; see AngularTemplate.hostSpacing, info `angular-host-spacing`.)
 */
function childStyling(token: string): string | null {
  const { variants } = parts(token);
  if (variants.some((v) => v === '*' || (v.startsWith('[') && /[>+~]/.test(v)))) return token;
  return null;
}

const STRUCTURAL = /^(first|last|only|odd|even|first-of-type|last-of-type|only-of-type|nth-.+|nth-last-.+)$/;

/** A class on a component's root element that depends on its position among its siblings, or null. */
function positional(token: string): string | null {
  const { variants, utility } = parts(token);
  if (utility === 'peer' || utility.startsWith('peer/')) return token;
  if (variants.some((v) => STRUCTURAL.test(v) || v.startsWith('peer-') || v.startsWith('peer/'))) return token;
  if (variants.some((v) => v.startsWith('[') && /[+~]|:(first|last|only|nth)-/.test(v))) return token;
  return null;
}

/** The elements a component renders at its top: through fragments, conditions, keys and lists. */
function rootElements(node: TNode): ElementNode[] {
  switch (node.type) {
    case 'element':
      return [node];
    case 'fragment':
    case 'keyed':
    case 'presence':
    case 'for':
      return node.children.flatMap(rootElements);
    case 'if':
      return node.branches.flatMap((b) => b.children.flatMap(rootElements));
    default:
      return [];
  }
}

// (M5: `ownElement`, a child that is its root element on Angular (a host form): no gap of its own, but its root's classes
// are what it shows to its siblings)
export function hostBoundaryGaps(comp: ComponentIR, hosted: (tag: string) => ComponentIR | null, ownElement?: (tag: string) => ComponentIR | null): { message: string; line: number | null }[] {
  const out: { message: string; line: number | null }[] = [];
  const seen = new Set<string>();
  const say = (message: string, line: number | null): void => {
    if (seen.has(message)) return;
    seen.add(message);
    out.push({ message, line });
  };
  // the class tokens an element shows to its siblings: its own, or a hosted component's root elements'
  const shown = (n: TNode): string[] => {
    if (n.type !== 'element') return rootElements(n).flatMap(shown);
    const child = n.component ? (hosted(n.tag) ?? ownElement?.(n.tag) ?? null) : null;
    if (!child) return classTokens(n).tokens;
    return rootElements(child.template).flatMap((r) => (r.component ? [] : classTokens(r).tokens));
  };
  const isPeer = (tokens: string[]): boolean => tokens.some((x) => parts(x).utility === 'peer' || parts(x).utility.startsWith('peer/'));
  const peerTarget = (tokens: string[]): boolean => tokens.some((x) => parts(x).variants.some((v) => v.startsWith('peer-') || v.startsWith('peer/')));
  const visit = (n: TNode, parent: ElementNode | null, siblings: TNode[], inLoop: boolean): void => {
    if (n.type === 'element') {
      const child = n.component ? hosted(n.tag) : null;
      if (child) {
        const own = classTokens(n);
        const at = own.line ?? comp.line ?? null;
        if (parent) {
          const p = classTokens(parent);
          const styling = p.tokens.map(childStyling).find((x) => x !== null);
          if (styling) say(`<${parent.tag}> styles its children with "${styling}", and one of them is <${n.tag}>: in Angular the child is ${n.tag}'s host element (display: contents, no box of its own), not ${n.tag}'s root element, so the style does not reach it as it does in React.`, p.line ?? at);
        }
        const others = siblings.filter((s) => s !== n && !(s.type === 'text' && isBlankText(s.value)));
        // (inside a condition or a fragment of the list, every other element of the list may be either side)
        const at0 = siblings.indexOf(n);
        const before = (at0 >= 0 ? siblings.slice(0, at0) : siblings).flatMap(shown);
        const after = (at0 >= 0 ? siblings.slice(at0 + 1) : siblings).flatMap(shown);
        for (const root of rootElements(child.template)) {
          if (root.component) continue;
          const tokens = classTokens(root).tokens;
          const structural = tokens.find((x) => parts(x).variants.some((v) => STRUCTURAL.test(v)));
          if (structural && (others.length || inLoop)) say(`${n.tag}'s root element carries "${structural}", which depends on its place among its siblings; in Angular it is the only child of ${n.tag}'s host element, so it always matches as the first, last and only child.`, at);
          const peer = (isPeer(tokens) && peerTarget(after)) || (peerTarget(tokens) && isPeer(before)) ? tokens.find((x) => positional(x) !== null) : undefined;
          if (peer) say(`${n.tag}'s root element carries "${peer}", which pairs it with a sibling of <${n.tag}> (Tailwind's peer, the ~ combinator); in Angular the root is inside ${n.tag}'s host element, not a sibling of that element, so the style does not apply as it does in React.`, at);
        }
      }
      // markup passed to a child component is laid out inside that child: its parent is not this element
      const next = n.component ? null : n;
      for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach((c) => visit(c, null, a.children, false));
      n.children.forEach((c) => visit(c, next, n.children, false));
      return;
    }
    if (n.type === 'if') n.branches.forEach((b) => b.children.forEach((c) => visit(c, parent, siblings, inLoop)));
    else if (n.type === 'for') n.children.forEach((c) => visit(c, parent, siblings, true));
    else if (n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') n.children.forEach((c) => visit(c, parent, siblings, inLoop));
    else if (n.type === 'slot') n.fallback.forEach((c) => visit(c, parent, siblings, inLoop));
  };
  visit(comp.template, null, [comp.template], false);
  return out;
}
