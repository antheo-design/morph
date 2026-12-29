import * as t from '@babel/types';
import { readsLiveMember } from '../../ir/hook-reads.js';
import type { AttrNode, ComponentIR, ElementNode, FunctionIR, HandleMember, ModuleIR, ScriptItem, TNode } from '../../ir/model.js';
import { resolveLocal } from '../../analyzer/deps.js';
import { unwrap } from '../../ir/lower.js';
import { SVG_TAGS } from './markup.js';
import type { WebContext } from './module.js';

/**
 * What a parent's ref reaches, the same in every target:
 *
 * - a ref forwarded to one of the component's elements (`forwardRef` with `ref={ref}`, React 19's `ref` prop, or a
 *   handle that is an element of its own, `() => inputRef.current!`): Vue exposes `el` (the element) with `focus` and
 *   `blur`, so `childRef.value?.focus()` and `childRef.value?.el` both work; Svelte binds it to a `ref = $bindable()`
 *   prop (`bind:ref` in the parent); Angular makes it a public query, `el()?.nativeElement`;
 * - a handle (`useImperativeHandle`): Vue's `defineExpose`, Svelte's exported functions, Angular's public members. A
 *   handle that is not an object literal and reads reactive values is computed, and each member reads the current one.
 */

const NAMED: Record<string, string> = {
  div: 'HTMLDivElement', span: 'HTMLSpanElement', button: 'HTMLButtonElement', input: 'HTMLInputElement', canvas: 'HTMLCanvasElement',
  img: 'HTMLImageElement', a: 'HTMLAnchorElement', ul: 'HTMLUListElement', ol: 'HTMLOListElement', li: 'HTMLLIElement', p: 'HTMLParagraphElement',
  textarea: 'HTMLTextAreaElement', select: 'HTMLSelectElement', label: 'HTMLLabelElement', form: 'HTMLFormElement', video: 'HTMLVideoElement',
  audio: 'HTMLAudioElement', iframe: 'HTMLIFrameElement', dialog: 'HTMLDialogElement', svg: 'SVGSVGElement', section: 'HTMLElement', nav: 'HTMLElement',
};

/** The DOM's type for an element of a tag (`HTMLInputElement`), as lib.dom names it. */
export function domElementType(written: string): t.TSType {
  // `motion.button` renders a <button>
  const tag = written.replace(/^motion\./, '');
  const named = NAMED[tag];
  if (named) return t.tsTypeReference(t.identifier(named));
  const map = SVG_TAGS.has(tag) ? 'SVGElementTagNameMap' : /^[a-z][a-z0-9]*$/.test(tag) ? 'HTMLElementTagNameMap' : null;
  return map ? t.tsIndexedAccessType(t.tsTypeReference(t.identifier(map)), t.tsLiteralType(t.stringLiteral(tag))) : t.tsTypeReference(t.identifier('HTMLElement'));
}

/** The element the forwarded ref lands on (`<input ref={ref} />`), when it is one of the component's own elements. */
export function forwardedElement(comp: ComponentIR): { node: ElementNode; attr: AttrNode } | null {
  // (handed on through a ref of its own, that ref is on the element: ir/forward-refs)
  const own = comp.items.find((item) => item.kind === 'forward');
  const name = own?.kind === 'forward' ? own.ref : comp.forwardRef;
  if (!name) return null;
  let found: { node: ElementNode; attr: AttrNode } | null = null;
  const visit = (n: TNode): void => {
    if (found) return;
    if (n.type === 'element') {
      const attr = n.attrs.find((a) => a.kind === 'ref' && t.isIdentifier(unwrap(a.expr), { name }));
      if (attr) {
        found = { node: n, attr };
        return;
      }
      for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(visit);
  };
  visit(comp.template);
  return found;
}

/** Whether an element is there as long as the component is: under no test, in no list and in nothing another component draws. */
export function isAlwaysDrawn(comp: ComponentIR, element: ElementNode): boolean {
  const holds = (n: TNode): boolean => n === element || (((n.type === 'element' && !n.component) || n.type === 'fragment') && n.children.some(holds));
  return holds(comp.template);
}

/** Whether evaluating a value reads reactive state or props (a function inside it reads them when called, not now). */
export function readsReactive(node: t.Node, ir: FunctionIR): boolean {
  let found = false;
  const visit = (n: t.Node): void => {
    if (found || t.isFunction(n)) return;
    if (t.isIdentifier(n)) {
      const name = ir.refs.get(n);
      const b = name ? ir.bindings.get(name) : undefined;
      if (b && (b.reactive || b.kind === 'state' || b.kind === 'reducer' || b.kind === 'prop' || b.kind === 'propsObject' || b.kind === 'rest')) found = true;
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(value) ? value : [value]) if (t.isNode(c)) visit(c);
    }
  };
  visit(node);
  return found || (!t.isFunction(node) && readsLiveMember(node, ir));
}

/** The members of a handle that is not a literal: from its form, else from its type (written on it, or the ref's). */
export function handleMembers(item: Extract<ScriptItem, { kind: 'handle' }>, comp: FunctionIR, ctx: WebContext): HandleMember[] | null {
  if (item.members) return item.members;
  const type = item.type ?? ('handleType' in comp ? (comp as ComponentIR).handleType : null);
  const members = type ? ctx.types.members(type, ctx.sourceFile) : null;
  if (!members) return null;
  return [...members].map(([name, m]) => {
    const fnType = m.type && (t.isTSFunctionType(m.type) || (t.isTSUnionType(m.type) && m.type.types.some((x) => t.isTSFunctionType(x))));
    return { name, always: !m.optional, fn: !!fnType };
  });
}

/**
 * The type a handle is declared with: the one written (on the call, the factory or the ref), so a member some forms
 * lack reads as optional. Null when nothing is written.
 */
export function handleType(item: Extract<ScriptItem, { kind: 'handle' }>, comp: FunctionIR): t.TSType | null {
  const type = item.type ?? ('handleType' in comp ? (comp as ComponentIR).handleType : null);
  return type ? t.cloneNode(type, true) : null;
}

/** A child component a template renders, by its tag: one of this file's, or one it imports from the compiled files. */
export function childComponent(mod: ModuleIR, tag: string, ctx: WebContext): ComponentIR | null {
  const own = mod.components.find((c) => c.name === tag);
  if (own) return own;
  for (const decl of mod.imports) {
    for (const s of decl.specifiers) {
      if (s.local.name !== tag || t.isImportNamespaceSpecifier(s)) continue;
      const file = resolveLocal(ctx.sourceFile, decl.source.value, ctx.project);
      const other = file ? ctx.moduleOf?.(file) : null;
      if (!other) return null;
      const name = t.isImportDefaultSpecifier(s) ? other.defaultExport : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const real = name ? (other.aliases.get(name) ?? name) : null;
      return other.components.find((c) => c.name === real) ?? null;
    }
  }
  return null;
}

/** Whether a component hands a parent's ref one of its own elements (forwarded to it, or a handle that is one). */
export function forwardsElement(comp: ComponentIR): boolean {
  return comp.items.some((i) => i.kind === 'forward') || forwardedElement(comp)?.node.component === false;
}

/**
 * The members a parent's ref reaches on a component that hands it an imperative handle written as an object literal
 * (`useImperativeHandle(ref, () => ({ capture, reset }))`), or that passes its own ref on to such a component in the
 * same way (see passesHandle). Null for anything else (an element, a handle whose members are not visible).
 */
export function handleMemberNames(comp: ComponentIR, childOf: (c: ComponentIR, tag: string) => ComponentIR | null, depth = 0): { name: string; fn: boolean }[] | null {
  const handles = comp.items.filter((i): i is Extract<ScriptItem, { kind: 'handle' | 'expose' }> => i.kind === 'handle' || i.kind === 'expose');
  const [only] = handles;
  if (only && handles.length === 1 && !comp.items.some((i) => i.kind === 'forward')) {
    if (only.kind === 'expose') {
      // the literal itself: every member is there, by a name written out; a function when it is written as one (or
      // names one of the component's functions)
      const members = only.object.properties.map((p) => {
        if (!t.isObjectMember(p) || p.computed) return null;
        const name = t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
        if (name === null) return null;
        const value = t.isObjectProperty(p) ? p.value : null;
        const fn = t.isObjectMethod(p) ? p.kind === 'method' : t.isArrowFunctionExpression(value) || t.isFunctionExpression(value) || (t.isIdentifier(value) && comp.bindings.get(value.name)?.kind === 'function');
        return { name, fn };
      });
      return members.every((m): m is { name: string; fn: boolean } => m !== null) ? members : null;
    }
    const members = only.members;
    return members && members.every((m) => m.always) ? members.map((m) => ({ name: m.name, fn: m.fn })) : null;
  }
  if (handles.length || depth > 4) return null;
  const passed = passesHandle(comp);
  const inner = passed ? childOf(comp, passed.node.tag) : null;
  return inner ? handleMemberNames(inner, childOf, depth + 1) : null;
}

/**
 * The child component a forwarded ref is put on, when that child is always rendered while the component is (reached
 * through elements only: no condition, loop or slot on the way) and the ref is used nowhere else.
 */
export function passesHandle(comp: ComponentIR): { node: ElementNode; attr: AttrNode } | null {
  const found = forwardedElement(comp);
  if (!found?.node.component) return null;
  const target = found.node;
  const always = (n: TNode): boolean => n === target || (n.type === 'element' && !n.attrs.some((a) => a.kind === 'slotProp') && n.children.some(always)) || (n.type === 'fragment' && n.children.some(always));
  return always(comp.template) ? found : null;
}

/** The handle's value as one expression (a block that returns it becomes a function called in place). */
export function handleValue(value: t.Expression | t.BlockStatement): t.Expression {
  return t.isBlockStatement(value) ? t.callExpression(t.parenthesizedExpression(t.arrowFunctionExpression([], value)), []) : value;
}

/**
 * The child components a forwarded ref is put on when exactly one of them is rendered on every path through the
 * markup (`if (a) return <A ref={ref} />; return b ? <B ref={ref} /> : <C ref={ref} />`): React's ref then holds the
 * handle of whichever one is rendered. Null unless there are two or more such places, each on a component, every
 * condition on the way has an else that renders one too (no loop, slot or render prop between), and the ref appears
 * nowhere else in the markup. Added by V5 (wave 5); used by the Vue target.
 */
export function passesHandleEach(comp: ComponentIR): ElementNode[] | null {
  const name = comp.forwardRef;
  if (!name) return null;
  const targets: ElementNode[] = [];
  let elsewhere = false;
  const isTarget = (a: AttrNode): boolean => a.kind === 'ref' && t.isIdentifier(unwrap(a.expr), { name });
  const reads = (node: t.Node): boolean => {
    let found = false;
    t.traverseFast(node, (n) => {
      if (t.isIdentifier(n, { name })) found = true;
    });
    return found;
  };
  // every Babel node a template node (and the nodes inside it) holds: the ref read anywhere there
  const scan = (n: TNode): void => {
    for (const value of Object.values(n)) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (t.isNode(v) && reads(v)) elsewhere = true;
      }
    }
    if (n.type === 'element') for (const a of n.attrs) if ('expr' in a && t.isNode(a.expr) && reads(a.expr)) elsewhere = true;
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(scan);
    if (n.type === 'element') for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(scan);
  };
  const has = (n: TNode): boolean => {
    if (n.type === 'element' && n.attrs.some(isTarget)) return true;
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    return kids.some(has) || (n.type === 'element' && n.attrs.some((a) => a.kind === 'slotProp' && a.children.some(has)));
  };
  // how many targets every path through the node renders; -1 when paths differ or a target sits where it may repeat
  const count = (n: TNode): number => {
    const sum = (kids: TNode[]): number => kids.reduce((acc, k) => (acc < 0 ? acc : ((c) => (c < 0 ? -1 : acc + c))(count(k))), 0);
    if (n.type === 'element') {
      let self = 0;
      for (const a of n.attrs) {
        if (isTarget(a)) {
          if (!n.component) return -1;
          targets.push(n);
          self = 1;
        } else if (a.kind === 'slotProp') {
          if (a.children.some(has)) return -1;
        } else if ('expr' in a && t.isNode(a.expr) && reads(a.expr)) elsewhere = true;
      }
      const inner = sum(n.children);
      return inner < 0 ? -1 : self + inner;
    }
    if (n.type === 'fragment' || n.type === 'keyed') {
      if (n.type === 'keyed' && reads(n.key)) elsewhere = true;
      return sum(n.children);
    }
    if (n.type === 'if') {
      const counts = n.branches.map((b) => {
        if (b.test && reads(b.test)) elsewhere = true;
        return sum(b.children);
      });
      if (n.branches[n.branches.length - 1]?.test) counts.push(0);
      return counts.every((c) => c === counts[0]) ? (counts[0] ?? 0) : -1;
    }
    if (has(n)) return -1;
    scan(n);
    return 0;
  };
  const total = count(comp.template);
  return total === 1 && targets.length > 1 && !elsewhere ? targets : null;
}

/**
 * handleMemberNames, also through a component that passes its ref on to one of several children (passesHandleEach):
 * the members every one of them exposes, when they all expose the same names, each a function in all or in none.
 * Added by V5 (wave 5); used by the Vue target.
 */
export function handleMemberNamesAcross(comp: ComponentIR, childOf: (c: ComponentIR, tag: string) => ComponentIR | null, depth = 0): { name: string; fn: boolean }[] | null {
  if (depth > 4) return null;
  const own = comp.items.some((i) => i.kind === 'handle' || i.kind === 'expose' || i.kind === 'forward');
  const single = passesHandle(comp);
  const each = own ? null : single ? [single.node] : passesHandleEach(comp);
  if (!each) return handleMemberNames(comp, childOf, depth);
  let names: { name: string; fn: boolean }[] | null = null;
  for (const node of each) {
    const inner = childOf(comp, node.tag);
    const got = inner ? handleMemberNamesAcross(inner, childOf, depth + 1) : null;
    if (!got) return null;
    if (names) {
      const key = (list: { name: string; fn: boolean }[]): string => list.map((m) => `${m.name}:${m.fn}`).sort().join(',');
      if (key(names) !== key(got)) return null;
    } else names = got;
  }
  return names;
}

/** Why a handle has no faithful form, or null. */
export function handleProblem(members: HandleMember[] | null, reactive: boolean, needsNames: boolean): string | null {
  if (!members && (reactive || needsNames)) return 'useImperativeHandle builds its handle from something whose members are not visible (a hook result, a parameter): give the handle a type (`useImperativeHandle<Handle>`, `forwardRef<Handle, Props>`) or an object literal.';
  return null;
}
