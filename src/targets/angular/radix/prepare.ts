import * as t from '@babel/types';
import { parse } from '@babel/parser';
import type { Diagnostic } from '../../../types.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, PropDecl, TNode } from '../../../ir/model.js';
import { forEachElement } from '../../../ir/radix.js';
import { templateExpressions } from '../../shared/inline.js';
import { HOST_FORMS, hostFormFor, noteValueReads } from '../host-form.js';
import { NG_RADIX } from './packages.js';
import { ngPart, ngType, type NgDirective, type NgHelper, type NgPartMap, type NgWrittenContext } from './part.js';

/** A claimed Radix element on Angular and the part it renders (read by the template printer, see template.ts). */
export interface NgPlan {
  map: NgPartMap;
  pkg: string;
  part: string;
  /** Radix's callbacks given to the part (the directive's outputs), taken out of the element's attributes */
  events: AttrNode[];
  /** the attributes the directive takes as inputs, taken out of the element's at its first print */
  taken?: AttrNode[];
  /** the template reference to the directive, once printed */
  ref?: string;
  /** NgPartMap.stateFrom: the element above it, in the same template, whose directive its state reads */
  ancestor?: ElementNode;
  /**
   * H6: the element is its component's root in the host form (host-form.ts): the directive sits on the component's host
   * through `hostDirectives`, its inputs and outputs are bound by the caller, and the template prints only the reference
   * to it and Radix's state read from it, which become the class's injected directive and host bindings.
   */
  host?: boolean;
  /**
   * H6: the directive the part's state reads (NgPartMap.stateFrom) is not in this template: the component injects it
   * (its host sits inside that part's element where its callers write it), under `inject`, named at the first print.
   */
  injectState?: NgDirective;
  inject?: string;
  /** the first element of the component that injects the same directive: they share its member */
  injectOwner?: ElementNode;
}

/** M3: the DOM event a React handler prop listens to (`onClick` → `click`, `onDoubleClick` → `dblclick`), its capture suffix aside. */
export function domEventName(react: string): string {
  const name = react.replace(/Capture$/, '').slice(2).toLowerCase();
  return name === 'doubleclick' ? 'dblclick' : name;
}

/** Each claimed Radix element of the conversion, by node (set by prepareAngularRadix). */
export const NG_PLANS = new WeakMap<ElementNode, NgPlan>();

/**
 * H6: a Radix part a component's markup holds that radix-ng finds (or reads the state of) through the injector, outside
 * the component's own template: every caller must write the component inside an element of that part, or inside a
 * component in the host form that is one (checked where each caller writes it: radixNeedsAt in host-form.ts).
 */
export interface RadixNeed {
  pkg: string;
  part: string;
  /** the element that needs it, for the message */
  by: string;
  /** its radix-ng directive's class */
  directive: string;
}

const NEEDS = new WeakMap<ComponentIR, RadixNeed[]>();

/** H6: a component that spreads its rest props onto a Radix part it keeps in its own template, and that part. */
const REST_PARTS = new WeakMap<ComponentIR, string>();
const REST_MAPS = new WeakMap<ComponentIR, NgPartMap>();

/** The map of the Radix part a component's rest props reach (see REST_PARTS), if any. */
export function radixRestMapOf(comp: ComponentIR | null | undefined): NgPartMap | undefined {
  return comp ? REST_MAPS.get(comp) : undefined;
}

/** The Radix part a component's rest props reach in its own template (see REST_PARTS), if any. */
export function radixRestPartOf(comp: ComponentIR | null | undefined): string | undefined {
  return comp ? REST_PARTS.get(comp) : undefined;
}

/** What a component's callers must place it inside (see RadixNeed). */
export function radixNeedsOf(comp: ComponentIR | null | undefined): readonly RadixNeed[] {
  return (comp && NEEDS.get(comp)) ?? [];
}

function addNeed(comp: ComponentIR, need: RadixNeed): void {
  const list = NEEDS.get(comp) ?? [];
  if (!list.some((n) => n.pkg === need.pkg && n.part === need.part)) list.push(need);
  NEEDS.set(comp, list);
}

/**
 * A part radix-ng mounts through a structural directive (NgPartMap.presence): the node becomes the `<ng-template>` that
 * carries the directive, and the part's element (a copy of the node, with its plan) its one child.
 */
function wrapInPresence(el: ElementNode, presence: NonNullable<NgPartMap['presence']>): void {
  const inner: ElementNode = { ...el };
  const plan = NG_PLANS.get(el);
  if (plan) NG_PLANS.set(inner, plan);
  el.tag = 'ng-template';
  el.component = false;
  el.motion = null;
  el.attrs = [];
  el.children = [inner];
  delete el.radix;
  NG_PLANS.set(el, { map: ngPart('ng-template', { ...presence, exportAs: '' }), pkg: plan?.pkg ?? '', part: 'Presence', events: [] });
}

/** A plain part's Radix props as its element gave them, by element (a part below it may read them: stateFrom). */
const PLAIN_VALUES = new WeakMap<ElementNode, Map<string, t.Expression>>();

/** The name an attribute has in React (the IR renames `className` to `class`). */
function reactName(a: AttrNode): string | null {
  if (a.kind === 'event') return a.react;
  if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') return a.name === 'class' ? 'className' : a.name;
  return null;
}

/** Whether an element's markup projects the children its component is given (a `slot` node anywhere below it). */
function projectsChildren(el: ElementNode): boolean {
  const walk = (n: TNode): boolean => {
    switch (n.type) {
      case 'slot':
        return true;
      case 'element':
        return n.children.some(walk) || n.attrs.some((a) => a.kind === 'slotProp' && a.children.some(walk));
      case 'if':
        return n.branches.some((b) => b.children.some(walk));
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        return n.children.some(walk);
      default:
        return false;
    }
  };
  return el.children.some(walk);
}

/**
 * A part radix-ng writes as two elements (NgPartMap.outer): the node becomes the outer element, with the outer
 * directive and the Radix props it takes, and the part's element (a copy of the node, with its plan and the rest of its
 * attributes) its one child.
 */
function wrapInOuter(el: ElementNode, outer: NonNullable<NgPartMap['outer']>, pkg: string): void {
  const inner: ElementNode = { ...el };
  const plan = NG_PLANS.get(el);
  if (plan) NG_PLANS.set(inner, plan);
  const mine = (a: AttrNode): boolean => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && Object.hasOwn(outer.inputs, a.name);
  inner.attrs = el.attrs.filter((a) => !mine(a));
  el.tag = outer.tag;
  el.component = false;
  el.motion = null;
  el.attrs = el.attrs.filter(mine);
  el.children = [inner];
  delete el.radix;
  NG_PLANS.set(el, { map: ngPart(outer.tag, outer.directive, { inputs: { ...outer.inputs } }), pkg, part: 'Outer', events: [] });
}

/** What a part's differences read from the attributes an element gives it (NgPartMap.differencesAt). */
export function writtenContext(attrs: readonly AttrNode[]): NgWrittenContext {
  const find = (prop: string): AttrNode | undefined => attrs.find((x) => reactName(x) === prop);
  return {
    literal: (prop) => {
      const a = find(prop);
      return a?.kind === 'static' ? a.value : undefined;
    },
    given: (prop) => find(prop) !== undefined,
    isTrue: (prop) => {
      const a = find(prop);
      return a?.kind === 'bool' || (a?.kind === 'expr' && t.isBooleanLiteral(a.expr, { value: true }));
    },
  };
}

/** The value an attribute gives, as an expression (`checked` alone is true). */
function valueOf(a: Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>): t.Expression {
  return a.kind === 'static' ? t.stringLiteral(a.value) : a.kind === 'bool' ? t.booleanLiteral(true) : a.expr;
}

function lineOf(el: ElementNode): number | undefined {
  for (const a of el.attrs) {
    const e = a.kind === 'event' ? a.handler : 'expr' in a ? a.expr : null;
    const line = e?.loc?.start.line;
    if (line) return line;
  }
  return undefined;
}

/**
 * Prepares the claimed Radix parts of one module for the Angular emitter, before any module is emitted (a parent in
 * another file reads this module's components as they are now). Each claimed element becomes the element Radix renders
 * (`<TogglePrimitive.Root>` → `<button>`): a plain part gets Radix's attributes computed from its props; a directive
 * part is printed with its directive by the template (template.ts). A component that takes the part's props as its own
 * and spreads its rest onto the part (shadcn's `{ className, ...props }: React.ComponentProps<typeof
 * TogglePrimitive.Root>`) takes each mapped Radix prop and callback as a prop of its own, passed on to the part, and its
 * other rest props as the element's attributes (the HTML rest props of `<button {...props}>`).
 */
export function prepareAngularRadix(mod: ModuleIR, packages: ReadonlySet<string>, diagnostics: Diagnostic[]): void {
  // M5: the names this module reads as values, for every module of the conversion before any is emitted (the plain
  // host form, host-form.ts plainHostFor); the diagnostics list is the conversion's own
  noteValueReads(mod, diagnostics);
  if (!mod.radix) return;
  // a binding claimRadix claimed has left the imports; one still there is refused, and its elements stay as they are
  const imported = new Set(mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name)));
  const extras = new Map<string, number | undefined>();
  const clicks: { el: ElementNode; comp: ComponentIR; why: string; where: string }[] = [];
  // a module function a plain part's attributes call: declared once in the module, under a name the module leaves free
  const declared = new Map<string, string>();
  const helper = (h: NgHelper): string => {
    const known = declared.get(h.name);
    if (known !== undefined) return known;
    const taken = new Set([...mod.moduleBody.flatMap((st) => Object.keys(t.getOuterBindingIdentifiers(st))), ...mod.imports.flatMap((d) => d.specifiers.map((sp) => sp.local.name)), ...mod.components.map((c) => c.name)]);
    let local = h.name;
    for (let i = 2; taken.has(local); i++) local = `${h.name}${i}`;
    mod.moduleBody.push(...parse(h.source(local), { sourceType: 'module', plugins: ['typescript'] }).program.body);
    declared.set(h.name, local);
    return local;
  };
  for (const comp of mod.components) {
    // (H6: the first element of the component that injects each directive, whose member the others share)
    const injecting = new Map<string, ElementNode>();
    walkElements(comp, (el, above) => {
      const part = el.radix;
      if (!part || !el.component || !packages.has(part.pkg)) return;
      const local = el.tag.split('.')[0] ?? el.tag;
      if (imported.has(local)) return;
      const parts = NG_RADIX[part.pkg];
      const map = parts && Object.hasOwn(parts, part.part) ? parts[part.part] : undefined;
      if (!map) return;
      // a part whose state reads another part's directive: inside it in the same template (a template reference), or (H6)
      // inside the element its component's callers place it in (the directive injected by the component, the need
      // checked where each caller writes the component, see radixNeedsAt)
      const ancestor = map.stateFrom ? [...above].reverse().find((a) => a.radix?.pkg === part.pkg && a.radix.part === map.stateFrom) : undefined;
      const stateDirective = map.stateFrom && !ancestor ? parts?.[map.stateFrom]?.directive : undefined;
      if (map.stateFrom && !ancestor && !stateDirective) {
        const message = `<${el.tag}> (Radix ${part.pkg} ${part.part}) is not inside its ${map.stateFrom} in the same component: radix-ng's ${map.name} reads its ${map.stateFrom} through the element tree, and Radix's data-state on it cannot be read here; not converted.`;
        diagnostics.push({ code: 'radix-prop', severity: 'error', message, file: mod.file, target: 'angular', ...(lineOf(el) ? { line: lineOf(el) } : {}) });
        return;
      }
      // H6: a component whose root is this part becomes the part's element itself (host-form.ts)
      const host = el === comp.template && map.directive && !map.presence && (!map.stateFrom || stateDirective) ? hostFormFor(mod, comp, el, map, part.pkg, part.part) : null;
      // a part radix-ng finds its root through the injector: inside that root's element here, or inside the element its
      // component's callers place it in (an element of that part, or a component in the host form that is one)
      const within = map.within ? [...above].reverse().find((a) => a.radix?.pkg === part.pkg && a.radix.part === map.within) : undefined;
      // a provider whose children a component projects: they are declared in its caller's template, where the provider
      // inside this component's own template is not above them (NgPartMap.providesToChildren)
      if (map.providesToChildren && projectsChildren(el)) {
        const message = `<${el.tag}> (Radix ${part.pkg} ${part.part}) holds children this component is given: radix-ng's ${map.name} reaches the parts below it through Angular's injector, and children a component projects are declared in its caller's template, where this provider is not above them; not converted (write the provider where its parts are written).`;
        const line = lineOf(el) ?? comp.line;
        diagnostics.push({ code: 'radix-prop', severity: 'error', message, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
        return;
      }
      // a part that converts only as a host-form root (NgPartMap.hostOnly)
      if (map.hostOnly && !host) {
        const message = `<${el.tag}> (Radix ${part.pkg} ${part.part}): ${map.hostOnly}; here it is not the one root element of an exported component that spreads its rest props onto it: not converted.`;
        const line = lineOf(el) ?? comp.line;
        diagnostics.push({ code: 'radix-prop', severity: 'error', message, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
        return;
      }
      const needs = [...(map.within && !within ? [map.within] : []), ...(stateDirective && map.stateFrom && map.stateFrom !== map.within ? [map.stateFrom] : [])];
      for (const need of needs) addNeed(comp, { pkg: part.pkg, part: need, by: `<${el.tag}> (Radix ${part.pkg} ${part.part})`, directive: map.name });
      // a prop another prop's value shape follows must be a literal where the part is written (the host form: where its
      // caller writes it, see host-form.ts)
      if (!host) {
        const restSpread = !!comp.rest && el.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: comp.rest ?? '' }));
        for (const [key, prop] of Object.entries(map.inputs)) {
          if (!prop.literal) continue;
          const given = el.attrs.find((a) => reactName(a) === key);
          if (given ? given.kind === 'static' : !restSpread || comp.props.some((p) => p.key === key)) continue;
          const message = `<${el.tag}> (Radix ${part.pkg} ${part.part}): ${key} must be written here as a string literal, as radix-ng's value shapes follow it (${map.name} takes ${prop.input ?? key}); ${given ? 'it is a value' : 'it comes through the rest props'}: not converted.`;
          diagnostics.push({ code: 'radix-prop', severity: 'error', message, file: mod.file, target: 'angular', ...(lineOf(el) ? { line: lineOf(el) } : {}) });
          return;
        }
      }
      if (map.differs) {
        const line = lineOf(el) ?? comp.line;
        diagnostics.push({ code: 'radix-behaviour', severity: 'warning', message: `<${el.tag}> (Radix ${part.pkg} ${part.part}): ${map.differs}.`, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
      }
      // differences that follow the props where the part is written: here, or (host form) at its callers
      if (map.differencesAt && !host) {
        for (const why of map.differencesAt(writtenContext(el.attrs))) {
          const line = lineOf(el) ?? comp.line;
          diagnostics.push({ code: 'radix-behaviour', severity: 'warning', message: `<${el.tag}> (Radix ${part.pkg} ${part.part}): ${why}.`, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
        }
      }
      // a Radix prop radix-ng needs no input for (NgPartMap.drops) leaves the element
      if (map.drops) el.attrs = el.attrs.filter((a) => !Object.hasOwn(map.drops ?? {}, reactName(a) ?? ''));
      if (map.clickDiffers) clicks.push({ el, comp, why: map.clickDiffers, where: `<${el.tag}> (Radix ${part.pkg} ${part.part})` });
      if (host) {
        // the caller's own attributes land on the host element, as React spreads them onto the part: no rest input
        el.attrs = el.attrs.filter((a) => !(a.kind === 'spread' && t.isIdentifier(a.expr, { name: comp.rest ?? '' })));
        comp.rest = null;
        HOST_FORMS.set(comp, host);
        // (a part that renders no element: the root's own attributes go nowhere, in React and in the output: a note)
        if (host.contents)
          for (const a of el.attrs) {
            const name = reactName(a);
            if (name === null || a.kind === 'event' || Object.hasOwn(map.inputs, name)) continue;
            diagnostics.push({ code: 'radix-ignored', severity: 'info', message: `${name} on <${el.tag}> (Radix ${part.pkg} ${part.part}) is ignored: Radix renders no element for this part and passes nothing but its own props on, and neither does the Angular output.`, file: mod.file, target: 'angular', ...(lineOf(el) ?? comp.line ? { line: lineOf(el) ?? comp.line } : {}) });
          }
      } else if (map.tag === 'ng-template' || map.tag === 'ng-container') {
        // a part Radix renders no element for (Dialog's Portal): Radix reads its own props and passes nothing else on
        // (read from its source), so another attribute given to it goes nowhere in React either, said as a note; Radix's
        // own props stay for the directive; the rest props reach no element, and their callers are checked where they
        // give them (radixNeedsAt: a refused Radix prop is an error there, anything else the same note)
        const keep = (a: AttrNode): boolean => a.kind === 'slotProp' || (a.kind === 'event' ? Object.hasOwn(map.outputs, a.react) : (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && Object.hasOwn(map.inputs, a.name));
        const restSpread = (a: AttrNode): boolean => a.kind === 'spread' && !!comp.rest && t.isIdentifier(a.expr, { name: comp.rest });
        for (const a of el.attrs) {
          if (keep(a) || restSpread(a)) continue;
          const name = reactName(a) ?? (a.kind === 'spread' ? 'a spread' : a.kind);
          diagnostics.push({ code: 'radix-ignored', severity: 'info', message: `${name} on <${el.tag}> (Radix ${part.pkg} ${part.part}) is ignored: Radix renders no element for this part and passes nothing but its own props on, and neither does the Angular output.`, file: mod.file, target: 'angular', ...(lineOf(el) ? { line: lineOf(el) } : {}) });
        }
        if (el.attrs.some(restSpread) && !REST_PARTS.has(comp)) {
          REST_PARTS.set(comp, `<${el.tag}> (Radix ${part.pkg} ${part.part})`);
          REST_MAPS.set(comp, map);
        }
        el.attrs = el.attrs.filter(keep);
      } else {
        takeRestProps(comp, el, map);
        // (H6: the rest props reach this part: an asChild a caller gives the component would reach it too)
        if (comp.rest && el.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: comp.rest ?? '' })) && !REST_PARTS.has(comp)) {
          REST_PARTS.set(comp, `<${el.tag}> (Radix ${part.pkg} ${part.part})`);
          REST_MAPS.set(comp, map);
        }
      }
      retypeProps(comp, map);
      el.tag = map.tag;
      el.component = false;
      // (M3: the element is a DOM element now: a DOM handler written on the part, `onClick`, carried React's name as a
      // component's; it listens under the DOM event's name, as on any element; Radix's callbacks stay the directive's)
      el.attrs = el.attrs.map((a) => (a.kind === 'event' && !Object.hasOwn(map.outputs, a.react) ? { ...a, name: domEventName(a.react) } : a));
      if (map.plainAttrs) writePlain(comp, el, map, ancestor, helper);
      else {
        // Radix's callbacks leave the element now: they are the directive's outputs, never DOM listeners, and a handler
        // left in the markup would read as a callback the component tests (an input holding a function, not an output)
        const events = el.attrs.filter((a) => a.kind === 'event' && Object.hasOwn(map.outputs, a.react));
        el.attrs = el.attrs.filter((a) => !events.includes(a));
        NG_PLANS.set(el, { map, pkg: part.pkg, part: part.part, events, ...(ancestor ? { ancestor } : {}), ...(host ? { host: true } : {}), ...(stateDirective ? { injectState: stateDirective } : {}), ...(stateDirective && injecting.has(stateDirective.name) ? { injectOwner: injecting.get(stateDirective.name) } : {}) });
        if (stateDirective && !injecting.has(stateDirective.name)) injecting.set(stateDirective.name, el);
        if (map.presence) wrapInPresence(el, map.presence);
        if (map.outer) wrapInOuter(el, map.outer, part.pkg);
      }
      for (const attr of map.extraAttributes ?? []) if (!extras.has(attr)) extras.set(attr, lineOf(el));
    });
  }
  // a click handler on a part whose radix-ng directive handles clicks differently: on the part itself, or given by a
  // caller of this module to a component that spreads its rest props onto the part
  const isClick = (a: AttrNode): boolean => a.kind === 'event' && a.react === 'onClick';
  for (const { el, comp, why, where } of clicks) {
    const lines: (number | undefined)[] = [];
    const own = el.attrs.find(isClick);
    if (own?.kind === 'event') lines.push(own.handler.loc?.start.line);
    const rest = comp.rest;
    if (rest && el.attrs.some((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: rest }))) {
      for (const caller of mod.components) {
        forEachElement(caller, (c) => {
          const given = c.component && c.tag === comp.name ? c.attrs.find(isClick) : undefined;
          if (given?.kind === 'event') lines.push(given.handler.loc?.start.line);
        });
      }
    }
    for (const line of lines) diagnostics.push({ code: 'radix-behaviour', severity: 'warning', message: `${where}: ${why}.`, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
  }
  // (M3: morph's slider core reads its own dir only, not a DirectionProvider's, which is radix-ng's here: said at each
  // slider of a file that renders a provider)
  const parts: { el: ElementNode; pkg: string; part: string; line: number | undefined }[] = [];
  for (const comp of mod.components) forEachElement(comp, (el) => void (el.radix && parts.push({ el, pkg: el.radix.pkg, part: el.radix.part, line: lineOf(el) ?? comp.line })));
  // (M3: children a component projects into the alert dialog's Portal are made once, by the template that declares them)
  for (const p of parts) {
    if (p.pkg !== 'alert-dialog' || p.part !== 'Portal' || !projectsChildren(p.el)) continue;
    const line = p.line;
    diagnostics.push({ code: 'radix-behaviour', severity: 'warning', message: "children this component passes into the alert dialog's Portal are made once by the template that declares them, so what they hold (an input's text, a checkbox) stays between openings, where Radix makes them again each time the dialog opens.", file: mod.file, target: 'angular', ...(line ? { line } : {}) });
  }
  if (parts.some((p) => p.pkg === 'direction')) {
    for (const p of parts) {
      if (p.pkg !== 'slider' || p.part !== 'Root') continue;
      const line = p.line;
      diagnostics.push({ code: 'radix-behaviour', severity: 'warning', message: "Radix's Slider reads the direction of a DirectionProvider above it; morph's Angular slider follows its own dir (else ltr), so a provider's dir does not reach it.", file: mod.file, target: 'angular', ...(line ? { line } : {}) });
    }
  }
  // an attribute radix-ng sets and Radix does not: a class of this module that reads it matches on Angular only
  for (const [attr, line] of extras) {
    if (!readsAttribute(mod, attr)) continue;
    diagnostics.push({ code: 'radix-data', severity: 'warning', message: `radix-ng sets ${attr} where Radix does not: a class name of this file that reads it applies on Angular only.`, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
  }
}

/**
 * The component spreads its rest props onto the part: each Radix prop and callback the part maps that the element is not
 * given by name and the component does not take itself is a prop of the component, passed on by name (a Radix prop in
 * an Angular component's rest would be set as an attribute, not on the directive).
 */
function takeRestProps(comp: ComponentIR, el: ElementNode, map: NgPartMap): void {
  const rest = comp.rest;
  if (!rest || comp.propsStyle !== 'destructured') return;
  const at = el.attrs.findIndex((a) => a.kind === 'spread' && t.isIdentifier(a.expr, { name: rest }));
  if (at < 0) return;
  const given = new Set(el.attrs.map((a) => (a.kind === 'style' ? 'style' : reactName(a))).filter((n): n is string => n !== null));
  const own = new Set(comp.props.map((p) => p.key));
  const added: AttrNode[] = [];
  const alloc = (key: string): string => {
    let name = key;
    for (let i = 2; comp.bindings.has(name) || comp.props.some((p) => p.local === name); i++) name = `${key}${i}`;
    return name;
  };
  const declare = (key: string, kind: PropDecl['kind'], type: t.TSType | null): t.Identifier => {
    const local = alloc(key);
    comp.props.push({ key, local, defaultValue: null, kind, type, optional: true, inherited: true, doc: null, templateDefault: null });
    comp.bindings.set(local, { name: local, kind: 'prop', reactive: true });
    const id = t.identifier(local);
    comp.refs.set(id, local);
    return id;
  };
  // (and those an outer element takes: NgPartMap.outer)
  for (const [key, prop] of Object.entries({ ...map.inputs, ...map.outer?.inputs })) {
    if (given.has(key) || own.has(key) || prop.attribute) continue;
    const id = declare(key, prop.type === 'style' ? 'style' : 'value', ngType(prop.type));
    added.push(prop.type === 'style' ? { kind: 'style', expr: id } : { kind: 'expr', name: key, expr: id });
  }
  for (const [key, out] of Object.entries(map.outputs)) {
    if (given.has(key) || own.has(key)) continue;
    const param = t.identifier('value');
    param.typeAnnotation = t.tsTypeAnnotation(ngType(out.payload) ?? t.tsUnknownKeyword());
    const type = t.tsFunctionType(null, [param], t.tsTypeAnnotation(t.tsVoidKeyword()));
    added.push({ kind: 'event', name: out.output, react: key, capture: false, handler: declare(key, 'event', type) });
  }
  el.attrs.splice(at, 0, ...added);
}

/**
 * Props typed as the part's own (`React.ComponentProps<typeof TogglePrimitive.Root>`) are the attributes of the element
 * Radix renders (`React.ComponentProps<'button'>`) on Angular, its Radix props being the component's own (see
 * takeRestProps). (A prop the component destructures keeps the type React's checker gives it.)
 */
function retypeProps(comp: ComponentIR, map: NgPartMap): void {
  let retyped = false;
  const visit = (type: t.TSType | null): void => {
    if (!type) return;
    t.traverseFast(type, (n) => {
      if (!t.isTSTypeReference(n) || !n.typeParameters) return;
      const name = t.isIdentifier(n.typeName) ? n.typeName.name : t.isTSQualifiedName(n.typeName) ? n.typeName.right.name : '';
      if (!/^(ComponentProps|ComponentPropsWithoutRef|ComponentPropsWithRef|ElementRef|ComponentRef)$/.test(name)) return;
      n.typeParameters.params = n.typeParameters.params.map((p) => {
        if (!t.isTSTypeQuery(p)) return p;
        retyped = true;
        return t.tsLiteralType(t.stringLiteral(map.tag));
      });
    });
  };
  visit(comp.propsType);
  comp.propsHeritage.forEach(visit);
  if (retyped && comp.extendsHtml && !comp.extendsHtml.anyElement) comp.extendsHtml = { ...comp.extendsHtml, element: map.tag };
}

/** A plain part: Radix's attributes, computed from the props the element gives, before the element's own. */
function writePlain(comp: ComponentIR, el: ElementNode, map: NgPartMap, ancestor: ElementNode | undefined, helper: (h: NgHelper) => string): void {
  const values = new Map<string, t.Expression>();
  const kept: AttrNode[] = [];
  for (const a of el.attrs) {
    const name = reactName(a);
    if (name !== null && a.kind !== 'event' && Object.hasOwn(map.inputs, name) && (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool')) values.set(name, valueOf(a));
    // a part that takes its style as a prop (a wrapper's: AspectRatio) computes the element's style from it
    else if (a.kind === 'style' && map.wrapper) values.set('style', a.expr);
    else kept.push(a);
  }
  PLAIN_VALUES.set(el, values);
  const own = new Set(kept.map(reactName));
  // the props the attributes read: the part's own, or (stateFrom) the part's above it
  const from = ancestor ? (PLAIN_VALUES.get(ancestor) ?? new Map<string, t.Expression>()) : values;
  // each read is a copy whose names still resolve to the component's bindings
  const get = (prop: string): t.Expression | null => {
    const v = from.get(prop);
    return v ? linkedClone(v, comp.refs) : null;
  };
  const computed = map.plainAttrs?.(get, helper) ?? {};
  const radix: AttrNode[] = Object.entries(computed)
    .filter(([name, e]) => !own.has(name) && !t.isIdentifier(e, { name: 'undefined' }))
    .map(([name, e]): AttrNode => (t.isStringLiteral(e) ? { kind: 'static', name, value: e.value } : { kind: 'expr', name, expr: e }));
  const wrapper = map.wrapper;
  if (!wrapper) {
    el.attrs = [...radix, ...kept];
    return;
  }
  // Radix renders an element of its own around the part's: this node becomes it, and the part's element its one child
  const style = get('style');
  const inner: ElementNode = { type: 'element', tag: map.tag, component: false, motion: null, attrs: [...radix, ...kept, { kind: 'style', expr: wrapper.innerStyle(style) }], children: el.children };
  el.tag = wrapper.tag;
  el.attrs = [...Object.entries(wrapper.attrs).map(([name, value]): AttrNode => ({ kind: 'static', name, value })), { kind: 'style', expr: wrapper.style(get) }];
  el.children = [inner];
}

/**
 * Calls `visit` on every element of a component's markup, as ir/radix forEachElement walks it, with the elements above
 * it in the same template (an element's own attributes are visited before its children).
 */
function walkElements(comp: ComponentIR, visit: (el: ElementNode, above: readonly ElementNode[]) => void): void {
  const walk = (n: TNode, above: ElementNode[]): void => {
    switch (n.type) {
      case 'element': {
        visit(n, above);
        const inner = [...above, n];
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach((c) => walk(c, inner));
        n.children.forEach((c) => walk(c, inner));
        return;
      }
      case 'if':
        for (const b of n.branches) b.children.forEach((c) => walk(c, above));
        return;
      case 'slot':
        n.fallback.forEach((c) => walk(c, above));
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach((c) => walk(c, above));
        return;
      default:
        return;
    }
  };
  walk(comp.template, []);
  for (const f of comp.fragments) walk(f.template, []);
}

/** A deep copy of an expression whose identifiers resolve to the same bindings as the original's (FunctionIR.refs). */
function linkedClone(e: t.Expression, refs: WeakMap<t.Node, string>): t.Expression {
  const copy = t.cloneNode(e, true, false);
  const from: t.Node[] = [];
  const to: t.Node[] = [];
  t.traverseFast(e, (n) => void from.push(n));
  t.traverseFast(copy, (n) => void to.push(n));
  from.forEach((n, i) => {
    const name = refs.get(n);
    const twin = to[i];
    if (name !== undefined && twin) refs.set(twin, name);
  });
  return copy;
}

/** Whether a string of the module (a class name) reads a data attribute (`data-[pressed]:…`, `[data-pressed]`). */
function readsAttribute(mod: ModuleIR, attr: string): boolean {
  const bare = attr.replace(/^data-/, '');
  const pattern = new RegExp(`data-\\[${bare}[\\]=]|\\[${attr}[\\]=]|data-${bare}:`);
  let found = false;
  const look = (root: t.Node): void => {
    t.traverseFast(root, (n) => {
      if ((t.isStringLiteral(n) && pattern.test(n.value)) || (t.isTemplateElement(n) && pattern.test(n.value.raw))) found = true;
    });
  };
  for (const st of mod.moduleBody) look(st);
  for (const comp of mod.components) {
    for (const e of templateExpressions(comp.template)) look(e);
    forEachElement(comp, (el) => {
      for (const a of el.attrs) if (a.kind === 'static' && pattern.test(a.value)) found = true;
    });
  }
  return found;
}
