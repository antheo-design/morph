import * as t from '@babel/types';
import type { AttrNode, ElementNode, TNode } from '../../../ir/model.js';
import { escapeAttr } from '../../shared/markup.js';
import { NG_RADIX } from './packages.js';
import type { NgAdaptContext, NgPartMap } from './part.js';
import { NG_PLANS } from './prepare.js';

/** What the Angular template printer lends the Radix bindings: its own printing of values and handlers. */
export interface NgRadixPrinter {
  /** a value as a template expression */
  expr(e: t.Expression, hint: string): string;
  /** a handler as a template statement for an output */
  handler(e: t.Expression, event: string): string;
  /** a fresh template name (a template reference to the directive) */
  name(base: string): string;
  /** the component imports this directive class */
  use(name: string): void;
}

/**
 * The bindings of a claimed Radix element that carries a radix-ng directive (prepare.ts): the directive's attribute,
 * Radix's props as its inputs, Radix's callbacks as its outputs, and Radix's own attributes read from the directive
 * (`#toggle="rdxToggle" [attr.data-state]="toggle.pressed() ? 'on' : 'off'"`). The attributes it takes leave the
 * element's, which the printer writes as for any element. Null for any other element.
 */
export function angularRadixBindings(n: ElementNode, p: NgRadixPrinter): string[] | null {
  const plan = NG_PLANS.get(n);
  const directive = plan?.map.directive;
  if (!plan || !directive) return null;
  const { map } = plan;
  if (!plan.taken) {
    const taken: AttrNode[] = [];
    const kept: AttrNode[] = [];
    for (const a of n.attrs) {
      const radixProp = (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && Object.hasOwn(map.inputs, a.name);
      const radixEvent = a.kind === 'event' && Object.hasOwn(map.outputs, a.react);
      (radixProp || radixEvent ? taken : kept).push(a);
    }
    plan.taken = taken;
    n.attrs = kept;
  }
  // (H6, host form: the directive is the class's host directive, bound by the caller; see host-form.ts)
  const directives = [directive, ...(map.also ?? [])];
  if (!plan.host) for (const d of directives) p.use(d.name);
  const out: string[] = plan.host ? [] : directives.map((d) => d.attribute);
  if (!plan.host) out.push(...radixInputsAndOutputs(map, [...plan.taken, ...plan.events], p));
  if (map.state) {
    // the directive the state reads: this element's, or (stateFrom) the part's above it, already printed, or (H6) the
    // part's its component's callers place it in, which the component injects (see injectedDirectives)
    let ref = plan.ancestor ? NG_PLANS.get(plan.ancestor)?.ref : undefined;
    if (plan.injectState) {
      // (one member per directive: the first element that injects it names it)
      const owner = (plan.injectOwner ? NG_PLANS.get(plan.injectOwner) : undefined) ?? plan;
      ref = plan.inject ?? owner.inject ?? p.name(memberOf(plan.injectState.name));
      owner.inject = ref;
      plan.inject = ref;
    } else if (!map.stateFrom) {
      // (a directive with no exportAs is named only in the host form, where the class injects it: NgPartMap.hostOnly)
      ref = plan.ref ?? p.name(directive.exportAs ? directive.exportAs.replace(/^rdx/, '').replace(/^\w/, (c) => c.toLowerCase()) : memberOf(directive.name));
      plan.ref = ref;
      out.push(`#${ref}="${directive.exportAs}"`);
    }
    // (a key `style.--x` is a style property; any other an attribute)
    if (ref) for (const [attr, src] of Object.entries(map.state)) out.push(`[${attr.startsWith('style.') ? attr : `attr.${attr}`}]="${escapeAttr(src.replace(/\$/g, ref))}"`);
  }
  return out;
}

/**
 * Radix's props and callbacks given to a part, as its directive's input and output bindings: each value through the
 * map's adapter where radix-ng's shape differs (`[controlledValue]="align() ? [align()] : []"`), each callback reading
 * Radix's argument from the output's event (`$event.checked`, `($event.value[0] ?? '')`). The element's other
 * attributes are not printed here. Used on a part's element and, for a component in the host form, where a caller
 * writes the component's host element (host-form.ts).
 */
export function radixInputsAndOutputs(map: NgPartMap, attrs: readonly AttrNode[], p: Pick<NgRadixPrinter, 'expr' | 'handler'> & { mayBeUndefined?: (e: t.Expression) => boolean; mayBeText?: (e: t.Expression, text: string) => boolean }): string[] {
  const ctx: NgAdaptContext = {
    literal: (prop) => {
      const a = attrs.find((x) => x.kind === 'static' && x.name === prop);
      return a?.kind === 'static' ? a.value : undefined;
    },
    mayBeUndefined: (e) => p.mayBeUndefined?.(e) ?? true,
    mayBeText: (e, text) => p.mayBeText?.(e, text) ?? true,
  };
  const out: string[] = [];
  const gives = (prop: string): boolean => attrs.some((x) => (x.kind === 'static' || x.kind === 'expr' || x.kind === 'bool') && x.name === prop);
  // a controlled part given no handler: radix-ng's own write is still undone (NgOutput.controlledBy)
  for (const [react, output] of Object.entries(map.outputs)) {
    if (output.controlledBy && output.cancel && gives(output.controlledBy) && !attrs.some((x) => x.kind === 'event' && x.react === react)) out.push(`(${output.output})="${escapeAttr(output.cancel)}"`);
  }
  for (const a of attrs) {
    if (a.kind === 'event') {
      const output = map.outputs[a.react];
      if (!output) continue;
      // an output that emits an event object: Radix's value is a member of it
      const statement = p.handler(a.handler, output.output);
      const event = output.event ? output.event(ctx) : output.pick ? `$event.${output.pick}` : null;
      // (an event read that is a call's whole argument loses its own parentheses: `align.set($event.value[0] ?? '')`)
      const bare = event?.replace(/^\((.*)\)$/, '$1');
      const adapted = event && bare !== undefined ? statement.replace(/\(\$event\)|\$event\b/g, (found) => (found === '($event)' ? `(${bare})` : event)) : statement;
      // a controlled part: radix-ng's own write is undone after the handler (NgOutput.controlledBy)
      const cancel = output.controlledBy && output.cancel && gives(output.controlledBy) ? `; ${output.cancel}` : '';
      out.push(`(${output.output})="${escapeAttr(adapted + cancel)}"`);
      continue;
    }
    if (a.kind !== 'static' && a.kind !== 'expr' && a.kind !== 'bool') continue;
    const prop = Object.hasOwn(map.inputs, a.name) ? map.inputs[a.name] : undefined;
    const input = prop?.input;
    if (!prop || !input) continue;
    // an attribute the directive owns, written as text: the attribute, which sets the input of its name
    if (prop.attribute && a.kind === 'static' && input === a.name && !prop.adapt) {
      out.push(`${input}="${escapeAttr(a.value)}"`);
      continue;
    }
    const given = a.kind === 'static' ? t.stringLiteral(a.value) : a.kind === 'bool' ? t.booleanLiteral(true) : a.expr;
    const value = prop.adapt ? prop.adapt(given, ctx) : given;
    out.push(`[${input}]="${escapeAttr(p.expr(value, input))}"`);
    // (a second input the same prop feeds: NgProp.extra)
    const extra = prop.extra?.adapt(given, ctx);
    if (prop.extra && extra) out.push(`[${prop.extra.input}]="${escapeAttr(p.expr(extra, prop.extra.input))}"`);
  }
  return out;
}

/** The radix-ng directives the given class names of a file name (`RdxToggle`), each with the entry point it comes from. */
export function angularRadixImports(uses: Iterable<string>): [name: string, from: string][] {
  const wanted = new Set(uses);
  const out = new Map<string, string>();
  for (const parts of Object.values(NG_RADIX)) {
    for (const part of Object.values(parts)) {
      if (part.directive && wanted.has(part.directive.name)) out.set(part.directive.name, part.directive.from);
      // (H6: the structural directive that mounts a part, NgPartMap.presence)
      if (part.presence && wanted.has(part.presence.name)) out.set(part.presence.name, part.presence.from);
      // (and the more directives on the same element, NgPartMap.also)
      for (const d of part.also ?? []) if (wanted.has(d.name)) out.set(d.name, d.from);
      // (the outer element's, NgPartMap.outer)
      if (part.outer && wanted.has(part.outer.directive.name)) out.set(part.outer.directive.name, part.outer.directive.from);
    }
  }
  return [...out];
}

/** A member name for an injected directive (`RdxAccordionItemDirective` → `accordionItem`). */
function memberOf(name: string): string {
  return name.replace(/^Rdx/, '').replace(/Directive$/, '').replace(/^\w/, (c) => c.toLowerCase());
}

/**
 * H6: the directives a component's markup reads the state of through the injector (NgPlan.injectState), each as the
 * member its template names: `protected readonly accordionItem = inject(RdxAccordionItemDirective);`. Read after the
 * template is printed.
 */
export function injectedDirectives(roots: readonly TNode[]): { member: string; directive: string }[] {
  const out = new Map<string, string>();
  const walk = (n: TNode): void => {
    if (n.type === 'element') {
      const plan = NG_PLANS.get(n);
      if (plan?.inject && plan.injectState) out.set(plan.inject, plan.injectState.name);
      for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
      n.children.forEach(walk);
    } else if (n.type === 'if') n.branches.forEach((b) => b.children.forEach(walk));
    else if (n.type === 'slot') n.fallback.forEach(walk);
    else if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') n.children.forEach(walk);
  };
  roots.forEach(walk);
  return [...out].map(([member, directive]) => ({ member, directive }));
}
