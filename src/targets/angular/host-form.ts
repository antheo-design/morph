import * as t from '@babel/types';
import { lineOf } from '../../ir/element-line.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from '../../ir/model.js';
import { templateExpressions } from '../shared/inline.js';
import { svgHostAttribute } from './svg-hosts.js';
import type { NgDirective, NgPartMap, NgProp } from './radix/part.js';
// (M3: domEventName, the DOM event a React handler listens to)
import { NG_PLANS, domEventName, radixNeedsOf, radixRestMapOf, radixRestPartOf, writtenContext } from './radix/prepare.js';
import { NG_UI_SDK_PLANS } from './ui-sdk.js';
import { injectedDirectives, radixInputsAndOutputs } from './radix/template.js';

/**
 * The host form (H6): a component whose template is one element that is a Radix part on a radix-ng directive (shadcn's
 * `<ToggleGroupPrimitive.Item data-slot … className={cn(…)} {...props}>`) is that element itself. Angular selects the
 * component on the element (`selector: 'button[uiToggleGroupItem]'`), every caller writes the element with the attribute
 * (`<button uiToggleGroupItem …>`), the directive sits on it through `hostDirectives`, and the element's own attributes,
 * classes and listeners are host bindings. No element stands between the part and its caller's elements, as in React:
 *   - a radix-ng part in another component finds this one's directive through the injector (the host element is in the
 *     chain of the elements its caller writes inside it), where today's `display: contents` host hides it inside the
 *     component's own view;
 *   - classes that read positions (`first:`, `last:`, `peer-*`, `*:`) see the element among its real siblings.
 * Radix's props and callbacks of the part are the directive's inputs and outputs, bound where the caller writes the
 * element, through the same map and adapters as on a part's element (radix/template.ts); the caller's other attributes
 * and listeners land on the element, as React spreads them onto the part. A hand-written caller does the same: it writes
 * `<button uiToggleGroupItem value="left" aria-label="Left">`, binds radix-ng's inputs and outputs by their own names and
 * shapes (`[controlledValue]="['left']"`, `(onValueChange)="pick($event.value)"`) and puts no `restProps`.
 */

/** A component in the host form: the element it is and the part's directive. */
export interface HostForm {
  /** the root element's tag (`button`), which every caller writes */
  tag: string;
  map: NgPartMap;
  directive: NgDirective;
  pkg: string;
  part: string;
  /**
   * The part renders no element in Radix (Dialog's Root): the component keeps its `display: contents` host and its
   * element selector, and the part's directive is a host directive of that host, where the parts its callers write
   * inside it find it.
   */
  contents?: boolean;
}

/** Each component in the host form, by its IR (set while the Radix parts are prepared, before any file is emitted). */
export const HOST_FORMS = new WeakMap<ComponentIR, HostForm>();

/** The host form of a component, if it has one. */
export function hostFormOf(comp: ComponentIR | null | undefined): HostForm | undefined {
  return comp ? HOST_FORMS.get(comp) : undefined;
}

/**
 * M5: the plain host form. A component whose template is one HTML element with a static tag, and nothing that needs
 * an element of its own around it, is that element too, with no Radix part involved: `selector: 'li[uiItem]'`, the
 * element's own attributes, classes, styles and listeners as host bindings, its children as the template, and every
 * caller writes `<li uiItem …>`. No `display: contents` element stands between the component's root and its parent,
 * so `first:`, `last:`, `odd:`, `peer`, `*:` and `[&>li]:` see the root among its real siblings, as in React.
 * The condition (plainHostFor), everything else keeps today's `<ui-item style="display: contents">`:
 *   - the template is one element (no fragment, no `@if` / `@for` / `@switch` at the root), not a component, not a
 *     Radix part, with a static HTML tag of HOSTLESS_TAGS (no dynamic tag, no SVG);
 *   - no forwarded ref, no ref on the root, no rest props spread (a caller's other attributes would have to land on the
 *     element: not built), no render helper written in place, no markup held in data, no Framer props, no portal, no
 *     asChild, no inner HTML, no markup passed as a prop on the root, not a field React controls (`value`);
 *   - a component of the conversion renders it as a tag (a child; an entry no converted component renders keeps its
 *     `ui-` element selector, which hand-written callers and bootstraps use);
 *   - its name is never read as a value in any file of the conversion (an NgComponentOutlet or a module table would
 *     create it from its selector, which is not proven);
 *   - no caller writes children that Angular's template parser closes its element before (CLOSED_BY: a `<div>` or a
 *     component inside a `p`, an `li` inside an `li`).
 */
export interface PlainHost {
  /** the root element's tag, which every caller writes */
  tag: string;
}

/** The HTML tags a plain host may have (each an element Angular lets a component select by an attribute). */
const HOSTLESS_TAGS = new Set([
  'a', 'abbr', 'article', 'aside', 'b', 'blockquote', 'button', 'caption', 'code', 'dd', 'details', 'div', 'dl', 'dt', 'em', 'fieldset', 'figcaption', 'figure',
  'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'input', 'kbd', 'label', 'legend', 'li', 'main', 'mark', 'nav', 'ol', 'output',
  'p', 'pre', 'section', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul',
]);

/**
 * What one conversion's Angular modules do with component names, filled before any file is emitted: the names read as
 * values (not as a JSX tag) and the names rendered as a tag (`<Row …/>` in a template, in markup a value or a module
 * table holds). One record per conversion (keyed by an object the conversion owns), reached from each of its components.
 */
interface NameUses {
  values: Set<string>;
  rendered: Set<string>;
  /** by component name: the elements its callers write directly inside it (a tag, or `<Name` for a component) */
  children: Map<string, Set<string>>;
  /** by component name: the elements its callers write it directly inside (a tag, or `<Name` for a component) */
  parents: Map<string, Set<string>>;
  /** the conversion's components by name */
  components: Map<string, ComponentIR>;
}
const NAME_USES = new WeakMap<object, NameUses>();
const USES_OF = new WeakMap<ComponentIR, NameUses>();
const PLAIN_HOSTS = new WeakMap<ComponentIR, PlainHost | null>();

/**
 * The children that make Angular's template parser close an element of this tag before them (Angular's own
 * `closedByChildren`, @angular/compiler html_tags): a caller writing `<p uiNote><div>…</div></p>`, or `<p><div uiCard>`,
 * would not parse, so a component written in such a place keeps its element host.
 */
const CLOSED_BY: Record<string, string[]> = {
  p: ['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'],
  thead: ['tbody', 'tfoot'],
  tbody: ['tbody', 'tfoot'],
  tfoot: ['tbody'],
  tr: ['tr'],
  td: ['td', 'th'],
  th: ['td', 'th'],
  li: ['li'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
};

const nameOf = (n: ElementNode): string => (n.component ? `<${n.tag}` : n.tag);

const noteIn = (map: Map<string, Set<string>>, key: string, value: string): void => {
  let known = map.get(key);
  if (!known) map.set(key, (known = new Set()));
  known.add(value);
};

/** The elements written directly as children (through branches, loops and fragments), each noted. */
function childElements(nodes: TNode[], note: (n: ElementNode) => void): void {
  for (const n of nodes) {
    if (n.type === 'element') note(n);
    else if (n.type === 'if') for (const b of n.branches) childElements(b.children, note);
    else if (n.type === 'slot') childElements(n.fallback, note);
    else if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') childElements(n.children, note);
  }
}

/**
 * The component tags in markup as lowered (elements, branches, loops, slots and the markup passed as props), with the
 * elements written directly inside and around each.
 */
function renderedTags(n: TNode, into: Set<string>, children: Map<string, Set<string>>, parents: Map<string, Set<string>>): void {
  switch (n.type) {
    case 'element':
      if (n.component) into.add(n.tag);
      childElements(n.children, (c) => {
        if (n.component) noteIn(children, n.tag, nameOf(c));
        if (c.component) noteIn(parents, c.tag, nameOf(n));
      });
      for (const a of n.attrs) if (a.kind === 'slotProp') for (const c of a.children) renderedTags(c, into, children, parents);
      for (const c of n.children) renderedTags(c, into, children, parents);
      return;
    case 'if':
      for (const b of n.branches) for (const c of b.children) renderedTags(c, into, children, parents);
      return;
    case 'slot':
      for (const c of n.fallback) renderedTags(c, into, children, parents);
      return;
    case 'for':
    case 'fragment':
    case 'keyed':
    case 'presence':
      for (const c of n.children) renderedTags(c, into, children, parents);
      return;
    default:
      return;
  }
}

/**
 * Notes the names a module reads as values (its components' code and markup, its hooks and module code; not the
 * `Name.displayName = …` lines or `export { Name }` lists that only name a component) and the names it renders as a
 * tag. Called for every Angular module before any is emitted, with the Radix preparation (radix/prepare.ts), so a
 * component's form is known to every caller. `conversion`: an object of the conversion that prepares the module (the
 * same for all its modules).
 */
export function noteValueReads(mod: ModuleIR, conversion: object): void {
  let uses = NAME_USES.get(conversion);
  if (!uses) NAME_USES.set(conversion, (uses = { values: new Set(), rendered: new Set(), children: new Map(), parents: new Map(), components: new Map() }));
  const into = uses;
  for (const comp of mod.components) {
    USES_OF.set(comp, into);
    into.components.set(comp.name, comp);
  }
  const roots: t.Node[] = [];
  const tags = new Set<string>();
  const children = new Map<string, Set<string>>();
  const parents = new Map<string, Set<string>>();
  for (const comp of mod.components) {
    roots.push(...templateExpressions(comp.template));
    renderedTags(comp.template, tags, children, parents);
    for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) roots.push(v);
    for (const f of comp.fragments) {
      roots.push(...templateExpressions(f.template));
      renderedTags(f.template, tags, children, parents);
    }
    for (const v of comp.markupValues ?? []) renderedTags(v.template, tags, children, parents);
  }
  for (const hook of mod.hooks) for (const item of hook.items) for (const v of Object.values(item)) if (t.isNode(v)) roots.push(v);
  for (const st of mod.moduleBody) {
    if (t.isExportNamedDeclaration(st) && !st.declaration) continue;
    if (t.isExportDefaultDeclaration(st) && t.isIdentifier(st.declaration)) continue;
    if (t.isExpressionStatement(st) && t.isAssignmentExpression(st.expression) && t.isMemberExpression(st.expression.left) && t.isIdentifier(st.expression.left.object)) continue;
    roots.push(st);
  }
  const local = new Set<string>();
  for (const root of roots)
    t.traverse(root, (n, ancestors) => {
      // markup in code (a module table, a value): its tags are rendered (the template bank stamps them)
      if (t.isJSXOpeningElement(n) && t.isJSXIdentifier(n.name) && /^[A-Z]/.test(n.name.name)) tags.add(n.name.name);
      if (!t.isIdentifier(n)) return;
      const parent = ancestors[ancestors.length - 1];
      // (a member's or an object key's name is no read of the binding)
      if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
      if (parent && t.isObjectProperty(parent.node) && parent.key === 'key' && !parent.node.computed) return;
      local.add(n.name);
    });
  for (const name of local) into.values.add(name);
  for (const name of tags) into.rendered.add(name);
  // (a component tag is noted by its own name where the module imports it under another)
  const alias = new Map<string, string>();
  for (const d of mod.imports) for (const sp of d.specifiers) if (t.isImportSpecifier(sp)) alias.set(sp.local.name, t.isIdentifier(sp.imported) ? sp.imported.name : sp.imported.value);
  const own = (x: string): string => (x.startsWith('<') ? `<${alias.get(x.slice(1)) ?? x.slice(1)}` : x);
  for (const [map, to] of [[children, into.children], [parents, into.parents]] as const)
    for (const [name, from] of map) for (const x of from) noteIn(to, alias.get(name) ?? name, own(x));
  // (an imported component used under another name: its own name is used too)
  for (const d of mod.imports)
    for (const s of d.specifiers) {
      if (!t.isImportSpecifier(s)) continue;
      const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      if (local.has(s.local.name)) into.values.add(imported);
      if (tags.has(s.local.name)) into.rendered.add(imported);
    }
}

/** Whether a component takes the plain host form (the condition above), decided once per component. */
export function plainHostFor(comp: ComponentIR | null | undefined): PlainHost | undefined {
  if (!comp) return undefined;
  const known = PLAIN_HOSTS.get(comp);
  if (known !== undefined) return known ?? undefined;
  const decided = decidePlainHost(comp);
  PLAIN_HOSTS.set(comp, decided);
  return decided ?? undefined;
}

function decidePlainHost(comp: ComponentIR): PlainHost | null {
  const el = comp.template;
  // (a UI SDK part's element carries its directive, which a host's attributes cannot apply: targets/angular/ui-sdk)
  if (HOST_FORMS.has(comp) || el.type !== 'element' || el.component || NG_PLANS.has(el) || NG_UI_SDK_PLANS.has(el) || !HOSTLESS_TAGS.has(el.tag)) return null;
  if (comp.forwardRef || comp.rest || comp.fragments.length || comp.markupValues?.length || comp.keptMarkup?.length) return null;
  if (el.motion || el.portal || el.asChild) return null;
  for (const a of el.attrs) if (a.kind !== 'static' && a.kind !== 'expr' && a.kind !== 'bool' && a.kind !== 'event' && a.kind !== 'style') return null;
  // a text a person types carries the Controlled directive, which a host cannot (a tick is kept by the constructor)
  if (/^(input|textarea|select)$/.test(el.tag) && el.attrs.some((a) => a.kind === 'expr' && a.name === 'value')) return null;
  // nor is a field that starts on a value one: its directive is chosen by the attribute in a template
  if (el.attrs.some((a) => a.kind !== 'spread' && 'name' in a && /^default(?:Value|Checked)$/.test(a.name))) return null;
  // (a component no conversion prepared, one no component of the conversion renders (an entry: its callers are
  // hand-written, and its element selector stays), or one whose name is read as a value: today's host)
  const uses = USES_OF.get(comp);
  if (!uses || !uses.rendered.has(comp.name) || uses.values.has(comp.name)) return null;
  // (an element Angular's parser would close before a child its callers write inside it, or one it closes before this
  // element where a caller writes it: CLOSED_BY; a component counts by its root element's tag)
  const tagOf = (x: string): string | null => {
    if (!x.startsWith('<')) return x;
    const root = uses.components.get(x.slice(1))?.template;
    return root?.type === 'element' && !root.component ? root.tag : null;
  };
  const inside = [...(uses.children.get(comp.name) ?? [])].map(tagOf);
  if (inside.some((x) => x !== null && (CLOSED_BY[el.tag] ?? []).includes(x))) return null;
  const around = [...(uses.parents.get(comp.name) ?? [])].map(tagOf);
  if (around.some((x) => x !== null && (CLOSED_BY[x] ?? []).includes(el.tag))) return null;
  return { tag: el.tag };
}

/** The attribute a host-form component is selected by: its element selector camel-cased (`ui-toggle` → `uiToggle`). */
export function hostAttribute(selector: string): string {
  return svgHostAttribute(selector);
}

/**
 * Whether a component whose root element `el` is a claimed Radix part takes the host form; checked on the component as
 * lowered (before the part's element is prepared). Narrow on purpose: everything else keeps the element host.
 * - the component is exported (a private one may be written in place by its caller, which has no host to put it on),
 *   takes no forwarded ref, has no render helper or markup held in data;
 * - its template is this one element, with a static tag, no Framer props, no portal, no `asChild`, no ref, no inner HTML
 *   and no markup passed as a prop;
 * - the element gives the part none of Radix's props or callbacks itself (they reach it only through the rest props,
 *   so the caller binds them on the host), and spreads nothing but the component's rest props, which nothing else reads.
 */
export function hostFormFor(mod: ModuleIR, comp: ComponentIR, el: ElementNode, map: NgPartMap, pkg: string, part: string): HostForm | null {
  const directive = map.directive;
  // (a part whose state reads another part's injects that part's directive: radix/template.ts)
  if (!directive || map.plainAttrs || map.wrapper) return null;
  const exported = comp.exported || mod.exportedNames.has(comp.name) || mod.defaultExport === comp.name;
  if (!exported || comp.forwardRef || comp.fragments.length || comp.markupValues?.length) return null;
  if (comp.template !== el || el.motion || el.portal || el.asChild || map.tag === 'ng-template') return null;
  const rest = comp.rest;
  for (const a of el.attrs) {
    if (a.kind === 'ref' || a.kind === 'html' || a.kind === 'slotProp') return null;
    if (a.kind === 'spread' && !(rest && t.isIdentifier(a.expr, { name: rest }))) return null;
    if (a.kind === 'event' && Object.hasOwn(map.outputs, a.react)) return null;
    if ((a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && Object.hasOwn(map.inputs, a.name === 'class' ? 'className' : a.name)) return null;
  }
  if (rest) {
    if (comp.propsStyle !== 'destructured') return null;
    // the rest props are read only by the spread onto the element
    let reads = 0;
    const roots: t.Node[] = [...templateExpressions(comp.template)];
    for (const item of comp.items) for (const v of Object.values(item)) if (t.isNode(v)) roots.push(v);
    for (const root of roots) t.traverseFast(root, (n) => void (t.isIdentifier(n) && comp.refs.get(n) === rest && reads++));
    const spreads = el.attrs.filter((a) => a.kind === 'spread').length;
    if (reads > spreads) return null;
  }
  return { tag: map.tag, map, directive, pkg, part, ...(map.tag === 'ng-container' ? { contents: true } : {}) };
}

/** What a caller's template printer lends the host form: its own printing. */
export interface HostFormPrinter {
  expr(e: t.Expression, hint: string): string;
  handler(e: t.Expression, event: string): string;
  /** React's type of a value, when the checker gives one */
  typeOf(e: t.Expression): t.TSType | null;
  /** the attributes as the printer writes them on a DOM element of this tag */
  dom(attrs: AttrNode[]): string[];
  /** the attributes as the printer writes them on the component, every value bound (no static attribute) */
  own(attrs: AttrNode[]): string[];
  warn(code: string, message: string, severity: 'warning' | 'error' | 'info', line?: number): void;
}

const reactName = (a: AttrNode): string | null =>
  a.kind === 'event' ? a.react : a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? (a.name === 'class' ? 'className' : a.name) : null;

/** The elements above `target` in a component's markup (empty when it is not found there). */
function ancestorsOf(comp: ComponentIR, target: ElementNode): ElementNode[] | null {
  const walk = (n: TNode, above: ElementNode[]): ElementNode[] | null => {
    switch (n.type) {
      case 'element': {
        if (n === target) return above;
        const inner = [...above, n];
        for (const a of n.attrs) if (a.kind === 'slotProp') for (const c of a.children) {
          const found = walk(c, inner);
          if (found) return found;
        }
        for (const c of n.children) {
          const found = walk(c, inner);
          if (found) return found;
        }
        return null;
      }
      case 'if':
        for (const b of n.branches) for (const c of b.children) {
          const found = walk(c, above);
          if (found) return found;
        }
        return null;
      case 'slot':
        for (const c of n.fallback) {
          const found = walk(c, above);
          if (found) return found;
        }
        return null;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        for (const c of n.children) {
          const found = walk(c, above);
          if (found) return found;
        }
        return null;
      default:
        return null;
    }
  };
  return walk(comp.template, []) ?? comp.fragments.map((f) => walk(f.template, [])).find((x) => x !== null) ?? null;
}

/**
 * The attributes a caller writes on a host-form component's element (`<button uiToggleGroupItem …>`): Radix's props and
 * callbacks of the part as the directive's inputs and outputs (adapted as on a part's element), the component's own
 * props as its inputs (bound, so none lands on the element as an attribute too), and every other attribute and listener
 * as the element's own, as React spreads the rest props onto the part. A part radix-ng finds its root through the
 * injector must be written inside that root (its element, or a host-form component of it) in the caller's template.
 * (M3: `ownEvents`, the event props the child declares: any other handler is the element's listener.)
 */
export function hostFormCaller(n: ElementNode, form: HostForm, ownKeys: ReadonlySet<string>, p: HostFormPrinter, ownEvents?: ReadonlySet<string>): string[] {
  const radix: AttrNode[] = [];
  const own: AttrNode[] = [];
  const dom: AttrNode[] = [];
  // (a Radix prop radix-ng needs no input for: NgPartMap.drops)
  const drops: AttrNode[] = [];
  for (const a of n.attrs) {
    const name = reactName(a);
    if (name !== null && form.map.drops && Object.hasOwn(form.map.drops, name)) {
      drops.push(a);
      continue;
    }
    if (a.kind === 'event' ? Object.hasOwn(form.map.outputs, a.react) : name !== null && Object.hasOwn(form.map.inputs, a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? a.name : '')) radix.push(a);
    // (M3: a handler is the component's own only where it declares that event prop (`ownEvents`); a DOM handler its
    // element type takes, `onClick`, is the element's listener, as React spreads it onto the part)
    else if (name === null || (ownKeys.has(name) && !(a.kind === 'event' && ownEvents && !ownEvents.has(name)))) own.push(a);
    else dom.push(a);
  }
  const where = `<${n.tag}> (Radix ${form.pkg} ${form.part}, written as its <${form.tag}>)`;
  // Radix's asChild reaches the part through the rest props: the part's attributes would go onto the child element,
  // which the host form cannot do (the element is the component's own)
  if (dom.some((a) => reactName(a) === 'asChild'))
    p.warn('radix-prop', `${where}: asChild would put the part's attributes onto the one element given as children; the component is that element itself on Angular, so it cannot: not converted.`, 'error', lineOf(n));
  for (const [key, prop] of Object.entries(form.map.inputs)) {
    const given = radix.find((a) => reactName(a) === key);
    if (prop.literal && given && given.kind !== 'static') p.warn('radix-prop', `${where}: ${key} must be written here as a string literal, as radix-ng's value shapes follow it; it is a value: not converted.`, 'error', lineOf(n));
  }
  for (const why of form.map.differencesAt?.(writtenContext([...radix, ...drops])) ?? []) p.warn('radix-behaviour', `${where}: ${why}.`, 'warning', lineOf(n));
  // what React's types say a value may be (true where they say nothing)
  const may = (e: t.Expression, test: (x: t.TSType) => boolean): boolean => {
    const type = p.typeOf(e);
    if (!type || t.isTSAnyKeyword(type) || t.isTSUnknownKeyword(type)) return true;
    return (t.isTSUnionType(type) ? type.types : [type]).some((x) => t.isTSAnyKeyword(x) || t.isTSUnknownKeyword(x) || test(x));
  };
  const printer = {
    expr: p.expr,
    handler: p.handler,
    mayBeUndefined: (e: t.Expression) => may(e, (x) => t.isTSUndefinedKeyword(x)),
    mayBeText: (e: t.Expression, text: string) => may(e, (x) => t.isTSStringKeyword(x) || (t.isTSLiteralType(x) && t.isStringLiteral(x.literal) && x.literal.value === text)),
  };
  // a part that renders no element (HostForm.contents): Radix passes nothing but its own props on, so the caller's other
  // attributes and listeners go nowhere in React; on Angular they would land on the wrapper's contents host (a class
  // or a listener there would reach the children), so they are left out, said as a note
  if (form.contents) {
    for (const a of dom) p.warn('radix-ignored', `${reactName(a) ?? 'a spread'} on <${n.tag}> is ignored: ${form.pkg} ${form.part} renders no element in Radix and passes nothing but its own props on, and neither does the Angular output.`, 'info', lineOf(n));
    return [...radixInputsAndOutputs(form.map, radix, printer), ...p.own(own)];
  }
  // (M3: a handler written on a component carries React's name, `onClick`; on the element it is the DOM event's, `click`,
  // as on any element, so React's focus and blur become the bubbling focusin and focusout there too)
  const listeners = dom.map((a): AttrNode => (a.kind === 'event' ? { ...a, name: domEventName(a.react) } : a));
  return [...radixInputsAndOutputs(form.map, radix, printer), ...p.own(own), ...p.dom(listeners)];
}

/**
 * Where a caller writes a component that holds a Radix part radix-ng finds (or reads) through the injector outside the
 * component's own template (radixNeedsOf): the caller's template must have, above it, an element of that part or a
 * component in the host form that is one. Otherwise the part would silently run on its own: a located error.
 */
export function radixNeedsAt(caller: ComponentIR, n: ElementNode, child: ComponentIR | null, formOf: (tag: string) => HostForm | undefined, warn: (message: string, line?: number) => void, note?: (message: string, line?: number) => void): void {
  // an asChild that reaches a Radix part through the child's rest props: React's Slot would put the part's attributes
  // onto the one element given as children; the part is an element of the child's own template on Angular, and the
  // rest props would set asChild on it as an attribute
  const restPart = radixRestPartOf(child);
  const asChild = n.attrs.find((a) => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && a.name === 'asChild');
  if (restPart && asChild && !(asChild.kind === 'expr' && t.isBooleanLiteral(asChild.expr, { value: false })))
    warn(`<${n.tag}> is given asChild, which its rest props pass on to ${restPart}: Radix's Slot would put that part's attributes onto the one element given as children instead of rendering the part's own; on Angular the part is an element of ${n.tag}'s own template, which a directive cannot move onto projected content; not converted.`, lineOf(n));
  // a Radix prop the part's map refuses, given to the child for its rest props to pass on (NgPartMap.refusedProps)
  const restMap = radixRestMapOf(child);
  const refused = restMap?.refusedProps ?? {};
  for (const a of n.attrs) {
    const name = a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? a.name : null;
    if (restPart && name && Object.hasOwn(refused, name)) warn(`<${n.tag}> is given ${name}, which its rest props pass on to ${restPart}: ${refused[name]}; not converted.`, lineOf(n));
  }
  // the rest props reach a part that renders no element: an attribute the child does not take goes nowhere, in React
  // (Radix passes nothing but its own props on) and in the output, said as a note
  if (restPart && child && restMap && (restMap.tag === 'ng-template' || restMap.tag === 'ng-container')) {
    const own = new Set([...child.props.map((x) => x.key), 'key', 'children']);
    for (const a of n.attrs) {
      const name = a.kind === 'event' ? a.react : a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? (a.name === 'class' ? 'className' : a.name) : a.kind === 'ref' ? 'ref' : null;
      if (!name || own.has(name) || Object.hasOwn(refused, name) || name === 'asChild' || Object.hasOwn(restMap.inputs, name) || Object.hasOwn(restMap.outputs, name)) continue;
      note?.(`${name} on <${n.tag}> is ignored: its rest props pass it on to ${restPart}, which renders no element in Radix and passes nothing but its own props on, and neither does the Angular output.`, lineOf(n) ?? caller.line);
    }
  }
  const needs = radixNeedsOf(child);
  if (!needs.length) return;
  const above = ancestorsOf(caller, n) ?? [];
  // (a caller that holds parts of its own needing the same root is placed inside that root by its own callers, where
  // they check it: shadcn's DialogContent holds the Content part and the DialogPortal wrapper)
  const own = radixNeedsOf(caller);
  for (const need of needs) {
    if (own.some((o) => o.pkg === need.pkg && o.part === need.part)) continue;
    const inside = above.some((a) => {
      const plan = NG_PLANS.get(a);
      if (plan) return plan.pkg === need.pkg && plan.part === need.part;
      const other = a.component ? formOf(a.tag) : undefined;
      return other?.pkg === need.pkg && other.part === need.part;
    });
    if (!inside) warn(`<${n.tag}> holds ${need.by}, and is not written inside its ${need.part} in this template: radix-ng's ${need.directive} finds its ${need.part} through Angular's injector, which follows the templates the elements are written in, so here it would run on its own; not converted.`, lineOf(n));
  }
}

/**
 * The element a caller writes for a child whose rest props reach a Radix part that renders no element, without the
 * attributes that go nowhere (as in React; radixNeedsAt says them): the child's own props, Radix's props of the part
 * and asChild stay. Any other child: the element as it is.
 */
export function withoutIgnoredAttrs(n: ElementNode, child: ComponentIR | null): ElementNode {
  const map = radixRestMapOf(child);
  if (!child || !map || (map.tag !== 'ng-template' && map.tag !== 'ng-container')) return n;
  const own = new Set([...child.props.map((x) => x.key), 'key', 'children']);
  const refused = map.refusedProps ?? {};
  const stays = (a: AttrNode): boolean => {
    const name = a.kind === 'event' ? a.react : a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? (a.name === 'class' ? 'className' : a.name) : a.kind === 'ref' ? 'ref' : null;
    return !name || own.has(name) || Object.hasOwn(refused, name) || name === 'asChild' || Object.hasOwn(map.inputs, name) || Object.hasOwn(map.outputs, name);
  };
  return n.attrs.every(stays) ? n : { ...n, attrs: n.attrs.filter(stays) };
}

/** Names of the helper directives a host binding cannot carry (they are directives, not attributes). */
const HELPER_ATTRIBUTES = new Set(['spreadProps', 'bindRef', 'bindRefTo', 'bindRefOn', 'motion', 'controlled', 'morphNode', 'lucideIcon', 'ngTemplateOutlet', 'ngComponentOutlet', 'ngProjectAs']);

/** One attribute of a printed element: its name as written and its value (null: none), unescaped. */
interface PrintedAttr {
  name: string;
  value: string | null;
}

const unescape = (s: string): string => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&');

/** The root element of printed markup: its attributes and its content, or why it cannot be read as one element. */
function readRoot(markup: string, tag: string): { attrs: PrintedAttr[]; content: string } | string {
  const text = markup.trim();
  if (!text.startsWith(`<${tag}`) || !/[\s>/]/.test(text.charAt(tag.length + 1))) return `the template does not start with its <${tag}>`;
  const attrs: PrintedAttr[] = [];
  let i = tag.length + 1;
  let end = -1;
  let closed = false;
  while (i < text.length) {
    while (i < text.length && /\s/.test(text.charAt(i))) i++;
    if (text.startsWith('/>', i)) {
      end = i + 2;
      closed = true;
      break;
    }
    if (text.charAt(i) === '>') {
      end = i + 1;
      break;
    }
    let j = i;
    while (j < text.length && !/[\s=>]/.test(text.charAt(j)) && !text.startsWith('/>', j)) j++;
    const name = text.slice(i, j);
    if (!name) return `an attribute of <${tag}> could not be read`;
    if (text.charAt(j) === '=' && text.charAt(j + 1) === '"') {
      const close = text.indexOf('"', j + 2);
      if (close < 0) return `an attribute of <${tag}> is not closed`;
      attrs.push({ name, value: unescape(text.slice(j + 2, close)) });
      i = close + 1;
    } else {
      attrs.push({ name, value: null });
      i = j;
    }
  }
  if (end < 0) return `<${tag}> is not closed`;
  if (closed) return text.slice(end).trim() ? `the template has more than its <${tag}>` : { attrs, content: '' };
  const closing = `</${tag}>`;
  const rest = text.slice(end);
  if (!rest.trimEnd().endsWith(closing)) return VOID.has(tag) && !rest.trim() ? { attrs, content: '' } : `the template has more than its <${tag}>`;
  const content = rest.trimEnd().slice(0, -closing.length);
  // (an element of the same tag inside: the closing tag found last must be the root's)
  const opens = (content.match(new RegExp(`<${tag}[\\s>/]`, 'g')) ?? []).length;
  const closes = (content.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
  if (opens !== closes) return `the template has more than its <${tag}>`;
  // (only white space that holds a line break goes, which React's JSX drops too; the printer writes the children's own
  // white space exactly, so any other space is text React renders)
  return { attrs, content: content.replace(/^[ \t]*\n\s*/, '').replace(/\s*\n[ \t]*$/, '') };
}

/** A read of the component's className input in a printed expression. */
const CLASS_READ = /(?<![\w$.])className\(\)/;
/** The member holding the class attribute a caller writes on the host element (see hostedClass). */
const CLASS_ATTRIBUTE = 'classAttribute';

/**
 * The source of a pattern for `name` read as a value: not part of a longer name, and not a member (`a.name`,
 * `a?.name`). The last dot of a spread is no member dot: `...name` reads the value.
 */
export function nameRead(name: string): string {
  return `(?<![\\w$]|(?<!\\.\\.)\\.)${name.replace(/\$/g, '\\$')}(?![\\w$])`;
}

/** One `@let` at the start of a template. */
const LET = /^@let ([A-Za-z_$][\w$]*) = ([^;]*);/;

/**
 * `code` with each read of `name` (not a member, not inside a string) written as `by`; with `by` null, `code` itself
 * when it never reads the name, and something else when it does.
 */
function readsName(code: string, name: string, by: string | null): string {
  const pattern = new RegExp(nameRead(name), 'g');
  return code
    .split(/('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(pattern, (found: string, at: number) => {
            const before = part.slice(0, at).trimEnd().slice(-1);
            const after = part.slice(at + found.length).trimStart().charAt(0);
            const member = before === '{' || before === ',';
            // an object key (`{ name: … }`) is no read; a shorthand (`{ name }`) is the key and the read
            if (member && after === ':') return found;
            const value = by ?? `\u0000${name}`;
            return member && (after === '}' || after === ',') ? `${found}: ${value}` : value;
          }),
    )
    .join('');
}

const VOID = new Set(['input', 'img', 'br', 'hr', 'area', 'base', 'col', 'embed', 'link', 'meta', 'source', 'track', 'wbr']);

/** The decorator and class of a host-form component, from its template as printed (its one root element). */
export interface HostedClass {
  /** `button[uiToggleGroupItem]` */
  selector: string;
  /** the root element's children */
  template: string;
  /** the root element's attributes, classes and listeners, as host metadata */
  host: t.ObjectExpression;
  hostDirectives: t.ArrayExpression;
  /** class members: the directive, injected, where the template read it by its exportAs (`#toggle="rdxToggle"`) */
  members: t.ClassProperty[];
  /** the directive classes the file imports for it */
  uses: string[];
}

/**
 * The class of a host-form component: its root element as printed becomes its host (attributes and bindings as host
 * metadata, the part's directive in hostDirectives with every mapped input and output exposed under radix-ng's names),
 * the element's children its template, and a template reference to the directive a member that injects it (host
 * bindings and the children read it by the same name). A string: why the printed root cannot be the host.
 */
export function hostedClass(given: HostForm | PlainHost, selector: string, markup: string, api: (name: string) => string): HostedClass | string {
  // (M5: a plain host has no Radix part: no directive, no exportAs, never contents)
  const form: HostForm | null = 'directive' in given ? given : null;
  const tag = given.tag;
  const inject = (): string => api('inject');
  // the template's `@let` values (`@let contextValue = context();`): a host binding cannot read one, so each binding
  // reads its expression in its place (a read of signals and members, the same value each time it is read); the
  // template keeps those its children read
  const lets: { name: string; expr: string }[] = [];
  let body = markup.trimStart();
  for (let m = LET.exec(body); m; m = LET.exec(body)) {
    const [whole, name = '', expr = ''] = m;
    if (/(^|[^=!<>])=(?!=)|\+\+|--/.test(expr.replace(/'[^']*'|"[^"]*"/g, "''"))) return `its @let ${name} writes a value`;
    lets.push({ name, expr });
    body = body.slice(whole.length).trimStart();
  }
  const root = readRoot(body, tag);
  if (typeof root === 'string') return root;
  // a part with no element (contents): its attributes have nowhere to go, as in React; a binding is refused
  if (form?.contents) {
    const bound = root.attrs.find((a) => /^[[(*]/.test(a.name));
    if (bound) return `its root renders no element in Radix and carries ${bound.name}`;
    root.attrs = root.attrs.filter((a) => a.name.startsWith('#'));
  }
  const inlined = (value: string): string => lets.reduceRight((v, l) => readsName(v, l.name, /^[\w$.]+(\(\))?$/.test(l.expr) ? l.expr : `(${l.expr})`), value);
  for (const a of root.attrs) if (a.value !== null && !a.name.startsWith('#') && /^[[(]/.test(a.name)) a.value = inlined(a.value);
  // (the content is markup, not an expression: a child's binding reads the name inside the double quotes of its
  // attribute, `[paused]="pausedValue"`, which readsName takes for a string and skips. The name anywhere in the content
  // keeps the `@let`: one kept and unread is harmless, one dropped and read fails the compiler.)
  const namedInMarkup = (name: string): boolean => new RegExp(nameRead(name)).test(root.content);
  const kept = lets.filter((l) => namedInMarkup(l.name) || lets.some((o) => o !== l && readsName(o.expr, l.name, null) !== o.expr));
  // (joined with nothing between: a line break before text would be a leading space Angular keeps)
  root.content = kept.map((l) => `@let ${l.name} = ${l.expr};`).join('') + root.content;
  const host: t.ObjectProperty[] = [];
  const members: t.ClassProperty[] = [];
  for (const a of root.attrs) {
    if (a.name.startsWith('#')) {
      if (!form || a.value !== form.directive.exportAs) return `the template names its <${tag}> (${a.name})`;
      const member = t.classProperty(t.identifier(a.name.slice(1)), t.callExpression(t.identifier(inject()), [t.identifier(form.directive.name)]));
      member.accessibility = 'protected';
      member.readonly = true;
      members.push(member);
      continue;
    }
    const bare = a.name.replace(/^\[\(?|\)?\]$|^\(|\)$/g, '').split('.')[0] ?? a.name;
    if (HELPER_ATTRIBUTES.has(bare) || a.name.startsWith('*') || a.name.startsWith('[(')) return `its <${tag}> carries ${a.name}, a directive or binding a host cannot take`;
    // the class the component computes from its className (shadcn's `cn(…, className)`): a class a hand-written caller
    // writes on the element (`<button uiToggle class="px-8">`) is read as that className, so it merges as React's
    // className does (Angular would keep the static class beside the computed one, unmerged)
    let value = a.value ?? '';
    if (a.name === '[class]' && CLASS_READ.test(value)) {
      value = value.replace(new RegExp(CLASS_READ.source, 'g'), `(className() ?? ${CLASS_ATTRIBUTE})`);
      const member = t.classProperty(
        t.identifier(CLASS_ATTRIBUTE),
        t.callExpression(t.identifier(inject()), [t.newExpression(t.identifier(api('HostAttributeToken')), [t.stringLiteral('class')]), t.objectExpression([t.objectProperty(t.identifier('optional'), t.booleanLiteral(true))])]),
      );
      member.accessibility = 'protected';
      member.readonly = true;
      members.push(member);
    }
    host.push(t.objectProperty(/^[A-Za-z_$][\w$]*$/.test(a.name) ? t.identifier(a.name) : t.stringLiteral(a.name), t.stringLiteral(value)));
  }
  const names = (list: string[]): t.ArrayExpression => t.arrayExpression([...new Set(list)].map((x) => t.stringLiteral(x)));
  // one entry per directive on the element (the part's, then NgPartMap.also), each exposing the inputs that are its own
  const radixForm = form;
  const entries = (radixForm ? [radixForm.directive, ...(radixForm.map.also ?? [])] : []).map((d, i) => {
    if (!radixForm) return t.objectExpression([]);
    const form = radixForm;
    const mine = (x: NgProp): boolean => (x.on ?? form.directive.name) === d.name;
    const inputs = Object.values(form.map.inputs).flatMap((x) => (x.input && mine(x) ? [x.input, ...(x.extra ? [x.extra.input] : [])] : []));
    const outputs = i === 0 ? Object.values(form.map.outputs).map((x) => x.output) : [];
    return t.objectExpression([
      t.objectProperty(t.identifier('directive'), t.identifier(d.name)),
      ...(inputs.length ? [t.objectProperty(t.identifier('inputs'), names(inputs))] : []),
      ...(outputs.length ? [t.objectProperty(t.identifier('outputs'), names(outputs))] : []),
    ]);
  });
  // (contents: the component's own element host, display: contents)
  if (form?.contents) host.push(t.objectProperty(t.identifier('style'), t.stringLiteral('display: contents')));
  return { selector: form?.contents ? selector : `${tag}[${hostAttribute(selector)}]`, template: root.content, host: t.objectExpression(host), hostDirectives: t.arrayExpression(entries), members, uses: form ? [form.directive, ...(form.map.also ?? [])].map((d) => d.name) : [] };
}

/**
 * Writes a host-form class into a component's decorator and members as the emitter built them: the attribute selector,
 * the host bindings in place of `display: contents`, the directive in `hostDirectives` (after `imports`), the root's
 * children as the template, and the injected directive first among the members.
 */
export function applyHostedClass(meta: t.ObjectProperty[], members: t.ClassBody['body'], hosted: HostedClass, template: t.Expression): void {
  const at = (key: string): number => meta.findIndex((p) => t.isIdentifier(p.key, { name: key }));
  const set = (key: string, value: t.Expression): void => {
    const i = at(key);
    if (i >= 0) meta[i] = t.objectProperty(t.identifier(key), value);
  };
  set('selector', t.stringLiteral(hosted.selector));
  set('template', template);
  const host = t.objectProperty(t.identifier('host'), hosted.host);
  const hostAt = at('host');
  if (hosted.host.properties.length) {
    if (hostAt >= 0) meta[hostAt] = host;
  } else if (hostAt >= 0) meta.splice(hostAt, 1);
  const after = Math.max(at('imports'), at('changeDetection'), at('providers'));
  // (M5: a plain host has no directive)
  if (hosted.hostDirectives.elements.length) meta.splice(after + 1, 0, t.objectProperty(t.identifier('hostDirectives'), hosted.hostDirectives));
  // (a member of the class already named like the class attribute's: the attribute's takes another name)
  const taken = new Set(members.flatMap((m) => ('key' in m && t.isIdentifier(m.key) ? [m.key.name] : [])));
  if (taken.has(CLASS_ATTRIBUTE)) {
    let name = CLASS_ATTRIBUTE;
    for (let i = 2; taken.has(name); i++) name = `${CLASS_ATTRIBUTE}${i}`;
    for (const m of hosted.members) if (t.isIdentifier(m.key, { name: CLASS_ATTRIBUTE })) m.key = t.identifier(name);
    for (const p of hosted.host.properties) if (t.isObjectProperty(p) && t.isStringLiteral(p.value)) p.value = t.stringLiteral(p.value.value.replace(new RegExp(`\\b${CLASS_ATTRIBUTE}\\b`, 'g'), name));
  }
  members.unshift(...hosted.members);
}

/**
 * The members a component injects for the Radix parts its template reads through the injector (radix/template.ts
 * injectedDirectives): `protected readonly accordionItem = inject(RdxAccordionItemDirective);`. `use` names each class
 * for the file's imports (not the decorator's: a class it injects is no template import).
 */
export function injectedMembers(comp: ComponentIR, inject: () => string, use: (name: string) => void): t.ClassProperty[] {
  return injectedDirectives([comp.template, ...comp.fragments.map((f) => f.template)]).map(({ member, directive }) => {
    use(directive);
    const p = t.classProperty(t.identifier(member), t.callExpression(t.identifier(inject()), [t.identifier(directive)]));
    p.accessibility = 'protected';
    p.readonly = true;
    return p;
  });
}
