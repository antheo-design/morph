import * as t from '@babel/types';
import type { ComponentIR, ElementNode, ModuleIR, ScriptItem, TNode } from './model.js';
import { substituteTemplate, templateExpressions } from '../targets/shared/inline.js';
import { unwrap } from './lower.js';

/**
 * Radix's Slot without Radix. shadcn's components switch their element for a Slot when given `asChild`:
 *
 *   const Comp = asChild ? Slot.Root : 'button';
 *   return <Comp data-slot="button" className={…} {...props} />;
 *
 * The Slot renders the one element it is given as children, with the Slot's props merged onto it (Radix's mergeProps:
 * the child's own props win, class names are joined, styles merged with the child's winning, a handler both have runs
 * the child's first, refs composed). This pass recognises the Slot by its import (`Slot` from 'radix-ui', read as
 * `Slot.Root` or `Slot.Slot`; `Slot` or `Root` from '@radix-ui/react-slot') and by that one use: a value of the
 * component that picks it or a tag name by a test, read only as an element's tag. The element keeps the tag and holds
 * the test (ElementNode.asChild); the value goes, and the import with it when nothing else reads the Slot. Any other
 * use stays as it was (the React-library placeholder and its diagnostic).
 */
export function slotAsChild(mod: ModuleIR): void {
  const slots = slotBindings(mod);
  if (!slots.length) return;
  const isSlot = (e: t.Node): boolean => {
    const x = t.isExpression(e) ? unwrap(e) : e;
    for (const s of slots) {
      if (s.member === null && t.isIdentifier(x, { name: s.local })) return true;
      if (s.member !== null && t.isMemberExpression(x) && !x.computed && t.isIdentifier(x.object, { name: s.local }) && t.isIdentifier(x.property) && s.member.has(x.property.name)) return true;
    }
    return false;
  };
  let converted = false;
  for (const comp of mod.components) {
    for (const item of [...comp.items]) {
      if (item.kind !== 'derived' || !t.isIdentifier(item.id) || item.declKind !== 'const') continue;
      const name = item.id.name;
      const init = unwrap(item.init);
      if (!t.isConditionalExpression(init)) continue;
      const slotFirst = isSlot(init.consequent) && t.isStringLiteral(unwrap(init.alternate));
      const slotLast = isSlot(init.alternate) && t.isStringLiteral(unwrap(init.consequent));
      if (!slotFirst && !slotLast) continue;
      const tagValue = unwrap(slotFirst ? init.alternate : init.consequent);
      if (!t.isStringLiteral(tagValue) || !/^[a-z][a-z0-9-]*$/.test(tagValue.value)) continue;
      const elements = tagged(comp, name);
      // read only as a tag, and on elements whose ref (if any) would reach the element itself
      if (!elements.length || readsName(comp, name, item) || elements.some((el) => el.attrs.some((a) => a.kind === 'ref' && !isForwarded(comp, a.expr)))) continue;
      for (const el of elements) {
        el.tag = tagValue.value;
        el.component = false;
        // the test's names keep their binding links (the targets rewrite props and state through them)
        const test = t.cloneNode(init.test, true);
        linkCopy(comp, init.test, test);
        el.asChild = slotFirst ? test : t.unaryExpression('!', test);
      }
      comp.items = comp.items.filter((i) => i !== item);
      comp.bindings.delete(name);
      const prop = slotFirst && t.isIdentifier(init.test) ? comp.props.find((p) => p.local === comp.refs.get(init.test as t.Identifier)) : undefined;
      if (prop) comp.asChildProp = prop.key;
      converted = true;
    }
  }
  if (!converted) return;
  // the Slot's import goes once nothing else of the module reads it
  for (const s of slots) {
    if (mentions(mod, s.local)) continue;
    s.decl.specifiers = s.decl.specifiers.filter((x) => x !== s.specifier);
    if (!s.decl.specifiers.length) mod.imports = mod.imports.filter((d) => d !== s.decl);
  }
}

/** Whether a ref is the one the caller gives the component, which reads nothing of the element itself. */
function isForwarded(comp: ComponentIR, ref: t.Expression): boolean {
  const inner = unwrap(ref);
  return t.isIdentifier(inner) && (comp.forwardRef === inner.name || comp.props.some((p) => p.key === 'ref' && p.local === inner.name));
}

interface SlotBinding {
  local: string;
  /** null: the binding is the Slot itself; else the members of the binding that are (`Slot.Root`) */
  member: Set<string> | null;
  decl: t.ImportDeclaration;
  specifier: t.ImportDeclaration['specifiers'][number];
}

function slotBindings(mod: ModuleIR): SlotBinding[] {
  const out: SlotBinding[] = [];
  for (const decl of mod.imports) {
    if (decl.importKind === 'type') continue;
    const source = decl.source.value;
    for (const s of decl.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind === 'type') continue;
      const imported = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
      if (source === 'radix-ui' && imported === 'Slot') out.push({ local: s.local.name, member: new Set(['Root', 'Slot']), decl, specifier: s });
      if (source === '@radix-ui/react-slot') {
        if (imported === 'Slot' || imported === 'Root') out.push({ local: s.local.name, member: null, decl, specifier: s });
        else if (t.isImportNamespaceSpecifier(s)) out.push({ local: s.local.name, member: new Set(['Root', 'Slot']), decl, specifier: s });
      }
    }
  }
  return out;
}

/** The places in markup where what the caller gives is drawn, by the props they draw. */
function slotsIn(n: TNode, into = new Map<string, TNode[]>()): Map<string, TNode[]> {
  if (n.type === 'slot') into.set(n.prop, [n]);
  for (const child of n.type === 'if' ? n.branches.flatMap((b) => b.children) : 'children' in n ? n.children : []) slotsIn(child, into);
  return into;
}

/**
 * The two an element with a Slot can be, apart: what stands around the one element the caller gives, holding the
 * attributes that go on it (ElementNode.slotted), and the element itself. For a target that writes both out.
 */
export function slotsApart(mod: ModuleIR): void {
  for (const comp of mod.components) {
    const apart = (n: TNode): TNode => {
      if (n.type === 'if') return { ...n, branches: n.branches.map((b) => ({ ...b, children: b.children.map(apart) })) };
      if (n.type !== 'element') return 'children' in n ? { ...n, children: n.children.map(apart) } : n;
      const { asChild, ...own } = { ...n, children: n.children.map(apart) };
      if (!asChild) return own;
      const [copy] = substituteTemplate(own, new Map(), comp.refs, slotsIn(own));
      const { attrs, children } = copy as ElementNode;
      const holder: ElementNode = { type: 'element', tag: 'span', component: false, motion: null, attrs: [{ kind: 'static', name: 'style', value: 'display: contents' }], children, slotted: attrs };
      return { type: 'if', branches: [{ test: asChild, children: [holder] }, { test: null, children: [own] }] };
    };
    if (asChildElements(comp).length) comp.template = apart(comp.template);
  }
}

/** The elements of a component's markup that become a Radix Slot under a test (ElementNode.asChild). */
export function asChildElements(comp: ComponentIR): ElementNode[] {
  return elementsWhere(comp, (n) => !!n.asChild);
}

/** Every element of the component's markup (its fragments too) whose tag is `name`. */
function tagged(comp: ComponentIR, name: string): ElementNode[] {
  return elementsWhere(comp, (n) => n.component && n.tag === name);
}

function elementsWhere(comp: ComponentIR, keep: (n: ElementNode) => boolean): ElementNode[] {
  const out: ElementNode[] = [];
  const visit = (n: TNode): void => {
    switch (n.type) {
      case 'element':
        if (keep(n)) out.push(n);
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
        n.children.forEach(visit);
        return;
      case 'if':
        for (const b of n.branches) b.children.forEach(visit);
        return;
      case 'slot':
        n.fallback.forEach(visit);
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach(visit);
        return;
      default:
        return;
    }
  };
  visit(comp.template);
  for (const f of comp.fragments) visit(f.template);
  return out;
}

/** Whether anything but a tag reads the value: script items (other than its own declaration) or markup expressions. */
function readsName(comp: ComponentIR, name: string, own: ScriptItem | null): boolean {
  const roots: t.Node[] = [];
  for (const item of comp.items) {
    if (item === own) continue;
    for (const value of Object.values(item)) {
      if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) roots.push(v);
      if (t.isNode(value)) roots.push(value);
    }
  }
  roots.push(...templateExpressions(comp.template));
  for (const f of comp.fragments) roots.push(...templateExpressions(f.template));
  let found = false;
  for (const root of roots) {
    t.traverseFast(root, (n) => {
      if (t.isIdentifier(n) && (comp.refs.get(n) === name || n.name === name)) found = true;
    });
  }
  return found;
}

/** Copies the binding links of `from`'s identifiers onto the same identifiers of its copy `to` (same shape, in order). */
function linkCopy(comp: ComponentIR, from: t.Node, to: t.Node): void {
  const a: t.Identifier[] = [];
  const b: t.Identifier[] = [];
  t.traverseFast(from, (n) => {
    if (t.isIdentifier(n)) a.push(n);
  });
  t.traverseFast(to, (n) => {
    if (t.isIdentifier(n)) b.push(n);
  });
  a.forEach((id, i) => {
    const name = comp.refs.get(id);
    const copy = b[i];
    if (name && copy) comp.refs.set(copy, name);
  });
}

/** Whether the module still reads a name: its statements, its functions' code and markup (tags included). */
function mentions(mod: ModuleIR, name: string): boolean {
  let found = false;
  const look = (root: t.Node): void => {
    t.traverseFast(root, (n) => {
      if (t.isIdentifier(n, { name }) || t.isJSXIdentifier(n, { name })) found = true;
    });
  };
  for (const stmt of mod.moduleBody) look(stmt);
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      for (const value of Object.values(item)) {
        if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) look(v);
        if (t.isNode(value)) look(value);
      }
    }
  }
  for (const comp of mod.components) {
    for (const root of [comp.template, ...comp.fragments.map((f) => f.template)]) {
      for (const e of templateExpressions(root)) look(e);
      if (hasTagRoot(root, name)) found = true;
    }
  }
  return found;
}

/** Whether an element's tag is `name` or a member of it (`Slot.Root`). */
function hasTagRoot(n: TNode, name: string): boolean {
  switch (n.type) {
    case 'element':
      return n.tag === name || n.tag.startsWith(`${name}.`) || n.children.some((c) => hasTagRoot(c, name)) || n.attrs.some((a) => a.kind === 'slotProp' && a.children.some((c) => hasTagRoot(c, name)));
    case 'if':
      return n.branches.some((b) => b.children.some((c) => hasTagRoot(c, name)));
    case 'slot':
      return n.fallback.some((c) => hasTagRoot(c, name));
    case 'for':
    case 'fragment':
    case 'keyed':
    case 'presence':
      return n.children.some((c) => hasTagRoot(c, name));
    default:
      return false;
  }
}
