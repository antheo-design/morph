import * as t from '@babel/types';
import type { ComponentIR, ElementNode, TNode } from '../../ir/model.js';
import { isValueTag } from '../shared/tag-kind.js';

/**
 * React's `{...props}` on an element. Angular templates have no attribute spreading, so the spread object goes to one
 * small directive, `[spreadProps]`, which sets each prop as React DOM would (a class, a style, a listener, a DOM property
 * or an attribute) and takes back what it set when the object changes or the element leaves.
 */

/** The directive's class name, as a component's `imports` list it. */
export const SPREAD = 'SpreadProps';

/** The directive's file, written once per conversion and imported by every component that spreads props this way. */
export const SPREAD_FILE = `import { afterRenderEffect, Directive, ElementRef, inject, input, untracked } from '@angular/core';

/**
 * React's \`{...props}\` on an element: each prop set as React DOM sets it (className, style, \`on*\` listeners, DOM
 * properties, attributes), and taken back when the object changes or the element leaves.
 */
@Directive({ selector: '[spreadProps]' })
export class SpreadProps {
  readonly spreadProps = input.required<object | null | undefined>();
  private readonly element = inject<ElementRef<HTMLElement | SVGElement>>(ElementRef).nativeElement;

  constructor() {
    // after the render, so a select's options are there when its value is set
    let first = true;
    afterRenderEffect((onCleanup) => {
      const props = this.spreadProps() ?? {};
      onCleanup(untracked(() => applyProps(this.element, props, first)));
      first = false;
    });
  }
}

/** Sets React props on an element (first: it has just been rendered); returns what undoes it. */
export function applyProps(element: HTMLElement | SVGElement, props: object, first: boolean): () => void {
  const undo: (() => void)[] = [];
  const svg = element instanceof SVGElement;
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || key === 'children' || key === 'key' || key === 'ref' || key === 'dangerouslySetInnerHTML') continue;
    if (key === 'defaultValue' && element instanceof HTMLSelectElement) {
      // a select has no default value of its own: React picks the option once, when it mounts
      if (first) element.value = String(value);
    } else if (/^on[A-Z]/.test(key) && typeof value === 'function') {
      const type = domEvent(element, key);
      const listener = (event: Event) => value(event);
      element.addEventListener(type, listener);
      undo.push(() => element.removeEventListener(type, listener));
    } else if (key === 'className' || key === 'class') {
      const classes = String(value ?? '').split(/\\s+/).filter(Boolean);
      element.classList.add(...classes);
      undo.push(() => element.classList.remove(...classes));
    } else if (key === 'style' && value && typeof value === 'object') {
      for (const [name, v] of Object.entries(value)) {
        if (v == null || v === false) continue;
        const property = name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => \`-\${c.toLowerCase()}\`);
        element.style.setProperty(property, typeof v === 'number' && v !== 0 && !name.startsWith('--') && !UNITLESS.test(name) ? \`\${v}px\` : String(v));
        undo.push(() => element.style.removeProperty(property));
      }
    } else if (!svg && key in element && typeof Reflect.get(element, key) !== 'object') {
      // a DOM property (value, checked, disabled, tabIndex, placeholder): set as React sets it, put back after
      const previous: unknown = Reflect.get(element, key);
      Reflect.set(element, key, value);
      undo.push(() => Reflect.set(element, key, previous));
    } else {
      const name = key === 'htmlFor' ? 'for' : /^(aria|data)-/.test(key) || !/[A-Z]/.test(key) ? key : svg ? (SVG_CAMEL.has(key) ? key : key.replace(/[A-Z]/g, (c) => \`-\${c.toLowerCase()}\`)) : key.toLowerCase();
      // (aria-*, data-* and spellCheck say true and false in words; any other attribute is there or not)
      const worded = /^(aria|data)-|^spellCheck$/.test(key);
      if (value === null || typeof value === 'function' || (value === false && !worded)) continue;
      element.setAttribute(name, value === true && !worded ? '' : String(value));
      undo.push(() => element.removeAttribute(name));
    }
  }
  return () => undo.forEach((step) => step());
}

/** The DOM event a React event prop listens to (\`onChange\` is \`input\` on a text field, \`change\` on a box or a select). */
function domEvent(element: Element, key: string): string {
  const name = key.slice(2).toLowerCase();
  if (name === 'doubleclick') return 'dblclick';
  if (name === 'change') return element instanceof HTMLSelectElement || (element instanceof HTMLInputElement && /^(checkbox|radio|file)$/.test(element.type)) ? 'change' : 'input';
  return name;
}

const UNITLESS = /^(opacity|zIndex|fontWeight|lineHeight|flex|flexGrow|flexShrink|order|scale|zoom)$/;
/** SVG attributes React writes in camelCase that keep it */
const SVG_CAMEL = new Set(['viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform', 'patternUnits', 'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'filterUnits', 'primitiveUnits', 'stdDeviation', 'pathLength', 'textLength', 'lengthAdjust', 'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'baseFrequency', 'numOctaves', 'tableValues', 'kernelMatrix', 'specularExponent', 'surfaceScale']);`;

/**
 * The HTML attributes a parent commonly passes to a component whose props inherit an element's attributes and which
 * spreads the rest of its props on that element (`<input {...props} />`): each becomes an input, so the rest object
 * carries it on to the element. Other inherited attributes (`aria-*`, `data-*`, listeners) cannot be inputs of an
 * Angular component without being named; the emitter says so.
 */
export const HTML_INPUTS: Record<string, Record<string, 'string' | 'number' | 'boolean' | 'value'>> = {
  input: { type: 'string', name: 'string', value: 'value', defaultValue: 'value', placeholder: 'string', disabled: 'boolean', readOnly: 'boolean', required: 'boolean', autoComplete: 'string', autoFocus: 'boolean', maxLength: 'number', minLength: 'number', min: 'value', max: 'value', step: 'value', pattern: 'string', inputMode: 'string', checked: 'boolean', defaultChecked: 'boolean', title: 'string', tabIndex: 'number' },
  // a box or a radio button: the attributes a choice takes
  'input[checkbox]': { name: 'string', value: 'value', disabled: 'boolean', required: 'boolean', checked: 'boolean', defaultChecked: 'boolean', autoFocus: 'boolean', title: 'string', tabIndex: 'number' },
  textarea: { name: 'string', value: 'string', defaultValue: 'string', placeholder: 'string', disabled: 'boolean', readOnly: 'boolean', required: 'boolean', rows: 'number', cols: 'number', maxLength: 'number', minLength: 'number', autoComplete: 'string', autoFocus: 'boolean', wrap: 'string', title: 'string', tabIndex: 'number' },
  select: { name: 'string', value: 'value', defaultValue: 'value', disabled: 'boolean', required: 'boolean', multiple: 'boolean', autoComplete: 'string', autoFocus: 'boolean', title: 'string', tabIndex: 'number' },
  button: { type: 'string', name: 'string', value: 'value', disabled: 'boolean', autoFocus: 'boolean', form: 'string', title: 'string', tabIndex: 'number' },
  a: { href: 'string', target: 'string', rel: 'string', download: 'string', title: 'string', tabIndex: 'number' },
};

/** Whether a props heritage type names React's HTML or SVG attribute types (`Omit<InputHTMLAttributes<…>, 'type'>`). */
export function inheritsHtml(heritage: readonly t.TSType[]): boolean {
  let found = false;
  for (const h of heritage) {
    t.traverseFast(h, (n) => {
      if (!t.isTSTypeReference(n)) return;
      const name = t.isIdentifier(n.typeName) ? n.typeName.name : t.isTSQualifiedName(n.typeName) ? n.typeName.right.name : '';
      if (/HTMLAttributes$|^(SVGProps|SVGAttributes|LucideProps|AriaAttributes|DOMAttributes|DetailedHTMLProps|ComponentProps\w*|HTMLMotionProps|SVGMotionProps)$/.test(name)) found = true;
    });
  }
  return found;
}

/**
 * The DOM element a component spreads its rest props on (`<input {...props} />`), if any. A Lucide icon
 * (`isIcon`) renders as its own `<svg>`, which takes every attribute the icon has no input for. An element whose tag is
 * a value of the component is '*'.
 */
export function restElement(comp: ComponentIR, isIcon: (tag: string) => boolean = () => false): string | null {
  if (!comp.rest) return null;
  let tag: string | null = null;
  const visit = (n: TNode): void => {
    if (tag) return;
    if (n.type === 'element') {
      const isValue = n.component && isValueTag(comp, n.tag);
      if ((!n.component || isIcon(n.tag) || isValue) && n.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: comp.rest ?? '' }))) {
        // `<input type="checkbox">` and `<input type="radio">` take a choice's attributes
        const type = n.attrs.find((a) => a.kind === 'static' && a.name === 'type');
        tag = isValue ? '*' : n.component ? 'svg' : n.tag === 'input' && type?.kind === 'static' && /^(checkbox|radio)$/.test(type.value) ? 'input[checkbox]' : n.tag;
        return;
      }
      for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(visit);
  };
  visit(comp.template);
  return tag;
}

/**
 * The components a component spreads its rest props on (`<Input data-slot="group" {...props} />`), each as it is
 * written; none when it spreads them on an element of its own too (that element takes them, see restElement).
 */
export function restComponents(comp: ComponentIR, isIcon: (tag: string) => boolean = () => false): ElementNode[] {
  const { rest } = comp;
  if (!rest || restElement(comp, isIcon)) return [];
  const out: ElementNode[] = [];
  const visit = (n: TNode): void => {
    if (n.type === 'element') {
      if (n.component && n.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: rest }))) out.push(n);
      for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(visit);
    }
    const kids: TNode[] = n.type === 'if' ? n.branches.flatMap((b) => b.children) : n.type === 'slot' ? n.fallback : 'children' in n ? n.children : [];
    kids.forEach(visit);
  };
  visit(comp.template);
  return out;
}

/**
 * Whether what a component shows is one element, in each of its branches, and its rest props are on it: a listener
 * around the component then hears what one on that element would, and nothing of anything beside it.
 */
export function restAtRoot(comp: ComponentIR, childOf: (parent: ComponentIR, tag: string) => ComponentIR | null, isIcon: (comp: ComponentIR, tag: string) => boolean, above: ReadonlySet<ComponentIR> = new Set()): boolean {
  const { rest } = comp;
  if (!rest || above.has(comp)) return false;
  const only = (nodes: readonly TNode[]): boolean => {
    const shown = nodes.filter((n) => !(n.type === 'text' && !n.value.trim()));
    const [n] = shown;
    if (!n || shown.length > 1) return shown.length === 0;
    if (n.type === 'fragment') return only(n.children);
    if (n.type === 'if') return n.branches.every((b) => only(b.children));
    if (n.type !== 'element' || !n.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: rest }))) return false;
    if (!n.component || isIcon(comp, n.tag)) return true;
    const child = childOf(comp, n.tag);
    return !!child && restAtRoot(child, childOf, isIcon, new Set([...above, comp]));
  };
  return only([comp.template]);
}

/** The type of an HTML attribute input. */
export function htmlInputType(kind: 'string' | 'number' | 'boolean' | 'value'): t.TSType {
  if (kind === 'number') return t.tsNumberKeyword();
  if (kind === 'boolean') return t.tsBooleanKeyword();
  if (kind === 'value') return t.tsUnionType([t.tsStringKeyword(), t.tsNumberKeyword()]);
  return t.tsStringKeyword();
}

/**
 * The keys of a module constant written as an object literal (`const SELECT_ROW = { size: 'sm', align: 'end' }`, with
 * or without `as const`), so a spread of it on a component can be bound key by key; null otherwise.
 */
export function constObjectKeys(moduleBody: t.Statement[], name: string): string[] | null {
  for (const st of moduleBody) {
    const decl = t.isExportNamedDeclaration(st) ? st.declaration : st;
    if (!t.isVariableDeclaration(decl) || decl.kind !== 'const') continue;
    for (const d of decl.declarations) {
      if (!t.isIdentifier(d.id, { name }) || !d.init) continue;
      let init: t.Expression = d.init;
      while (t.isTSAsExpression(init) || t.isTSSatisfiesExpression(init)) init = init.expression;
      if (!t.isObjectExpression(init)) return null;
      const keys: string[] = [];
      for (const p of init.properties) {
        if (!t.isObjectProperty(p) || p.computed) return null;
        if (t.isIdentifier(p.key)) keys.push(p.key.name);
        else if (t.isStringLiteral(p.key)) keys.push(p.key.value);
        else return null;
      }
      return keys;
    }
  }
  return null;
}
