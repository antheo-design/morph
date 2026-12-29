import * as t from '@babel/types';
import { parse } from '@babel/parser';
import type { Diagnostic } from '../../types.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from '../../ir/model.js';
import { domAttributeName, domEventName } from '../../ir/dom.js';
import { forEachElement } from '../../ir/radix.js';
import { claimedParts, pascalSlot, renderElementOf, renderValueOf, uiSdkReactName, type UiSdkParts, type UiSdkSchema } from '../../ir/ui-sdk.js';
import { escapeAttr } from '../shared/markup.js';

/**
 * UI SDK on Angular (ir/ui-sdk). `@ui-sdk/angular` has no `createParts`: a part is a directive on an element of your
 * own, calling `usePart`, under a root directive that makes the instance with `usePrimitive`. So each `createParts` call
 * becomes those directives, made from the primitive's schema (one input per option and slot prop, one output per
 * callback), and each part element becomes the element it renders, with its directive:
 *
 *   const MenuParts = createParts(menu, { trigger: 'button' })     →  @Directive({ selector: '[menuPartsRoot]' })
 *                                                                       class MenuPartsRoot { handle = usePrimitive(menu, () => …) }
 *                                                                       @Directive({ selector: '[menuPartsTrigger]' })
 *                                                                       class MenuPartsTrigger { part = usePart(inject(MenuPartsRoot).handle, 'trigger', …) }
 *   <MenuParts.Root open={open} onOpenChange={setOpen}>            →  <ng-container menuPartsRoot [open]="open()" (openChange)="setOpen($event)">
 *   <MenuParts.Trigger render={<button onClick={f}>Menu</button>} />  →  <button menuPartsTrigger (click)="f()">Menu</button>
 *
 * Core binds its listeners after Angular's template listeners, so the element's handler runs first and the slot's skips
 * an event it prevented (React's order). A part finds its root through Angular's injector, which follows where markup
 * is written: a part must sit inside its Root in the same template (checked; anything else is refused).
 */

/** A part element on Angular: its directive and what the directive takes (read by the template printer). */
export interface NgUiSdkPlan {
  /** the directive's class and the attribute that selects it */
  directive: string;
  attribute: string;
  /** the part's own props (options on Root, slot props on a slot part), as the element gave them */
  inputs: Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>[];
  /** the callbacks among them: each an output (`onOpenChange` → `(openChange)`) */
  outputs: { output: string; handler: t.Expression }[];
  /**
   * render given an element a render prop handed over (`render={root}`, a markup value, MarkupArg): the part is an
   * `<ng-container [morphNode]>` rendering it, and its directive (the slot's `…Of`) binds the element it renders
   */
  value?: t.Expression;
}

export const NG_UI_SDK_PLANS = new WeakMap<ElementNode, NgUiSdkPlan>();

/** The imports each module's directives need, by module (read by the Angular emitter). */
const NG_UI_SDK_IMPORTS = new WeakMap<ModuleIR, { source: string; name: string; type?: boolean }[]>();

export function angularUiSdkImports(mod: ModuleIR): readonly { source: string; name: string; type?: boolean }[] {
  return NG_UI_SDK_IMPORTS.get(mod) ?? [];
}

/** By module, the slots given an element a render prop handed over (`render={root}`), by parts: each has an `…Of` directive. */
const NG_UI_SDK_VALUES = new WeakMap<ModuleIR, Map<string, Set<string>>>();

/** Whether the module's directives bind a part to an element a markup value renders (they import `markupPart`). */
export function angularUiSdkMarkupPart(mod: ModuleIR): boolean {
  return [...(NG_UI_SDK_VALUES.get(mod)?.values() ?? [])].some((slots) => slots.size > 0);
}

/** `onOpenChange` → `openChange`: the output a callback option becomes. */
function outputName(callback: string): string {
  return callback.replace(/^on([A-Z])/, (_, c: string) => c.toLowerCase());
}

/** The directive classes the module's createParts calls become (a bank declared above them imports them by forwardRef). */
export function angularUiSdkDirectives(mod: ModuleIR): ReadonlySet<string> {
  const out = new Set<string>();
  for (const p of mod.uiSdk?.claimed ? mod.uiSdk.parts.values() : []) {
    if (!p.schema) continue;
    out.add(directiveName(p, 'root').cls);
    for (const slot of p.tags.keys()) out.add(directiveName(p, slot).cls);
    for (const slot of NG_UI_SDK_VALUES.get(mod)?.get(p.local) ?? []) out.add(`${directiveName(p, slot).cls}Of`);
  }
  return out;
}

/** `MenuParts` + `trigger` → `MenuPartsTrigger` (class) / `menuPartsTrigger` (attribute). */
function directiveName(info: UiSdkParts, slot: string): { cls: string; attribute: string } {
  const cls = `${info.local}${pascalSlot(slot)}`;
  return { cls, attribute: cls.charAt(0).toLowerCase() + cls.slice(1) };
}

/** The type helper the directives' outputs are typed with: a callback's first argument (void when it takes none). */
const FIRST = 'UiSdkFirstArg';
const FIRST_DECL = `type ${FIRST}<F> = NonNullable<F> extends (...args: infer A) => unknown ? (A extends [] ? void : A[0]) : void;`;

const ident = (name: string): boolean => /^[A-Za-z_$][\w$]*$/.test(name);
const member = (obj: string, key: string): string => `${obj}[${JSON.stringify(key)}]`;
const field = (key: string): string => (ident(key) ? key : JSON.stringify(key));

/**
 * The type helper an output that carries every value of its callback is typed with (`onSet(key, on)` → `[key, on]`):
 * one value passes through Angular's `$event`, so several pass as one tuple, which the handler reads by position.
 */
const ARGS = 'UiSdkArgs';
const ARGS_DECL = `type ${ARGS}<F> = NonNullable<F> extends (...args: infer A) => unknown ? A : never;`;

/** A callback's output on its directive: its public name, the class member that holds it, and what it carries. */
interface NgOutput {
  /** the name the template listens to (`(pickChange)`) */
  name: string;
  /** the class member (the public name, unless an input of the class has it: then the output keeps it through an alias) */
  member: string;
  /** it carries every value of the callback as a tuple (some handler of the file reads more than the first) */
  tuple: boolean;
}

const SCALAR_KINDS = new Set(['string', 'number', 'boolean']);

/**
 * The outputs of one directive, by callback. A callback is its name without `on` (`onOpenChange` → `openChange`), as
 * Angular names outputs. When an input of the same class already has that name (`pick` beside `onPick`, which UI SDK
 * writes for a value and the callback that asks to change it), the two would be one member:
 *
 * - a value and its change (an option the primitive says it controls, or a scalar one: a string, a number, a
 *   boolean) take Angular's own pair, `pick` and `pickChange`, the names `model()` gives and `[(pick)]` binds. It
 *   stays an input and an output, not `model()`: a model holds the value it emits, and React's controlled value is
 *   the one the parent gives back, refused changes included.
 * - anything else (a list beside the callback that toggles one item of it, `prep` and `onPrep(id)`) is no change of
 *   the value: the output keeps its public name and its member takes another (`prepEvent`), as morph names a
 *   component's output beside a value of the same name.
 *
 * `inputs`: the class's inputs, by name with their kind. `tuples`: the callbacks to carry every value.
 */
function outputsOf(inputs: Map<string, string>, callbacks: string[], controlled: ReadonlySet<string>, tuples: ReadonlySet<string>): Map<string, NgOutput> {
  const out = new Map<string, NgOutput>();
  const taken = new Set([...inputs.keys(), ...callbacks.map(outputName)]);
  for (const key of callbacks) {
    const base = outputName(key);
    const tuple = tuples.has(key);
    const kind = inputs.get(base);
    if (kind === undefined) {
      out.set(key, { name: base, member: base, tuple });
      continue;
    }
    const change = `${base}Change`;
    if ((controlled.has(base) || SCALAR_KINDS.has(kind)) && !taken.has(change)) {
      taken.add(change);
      out.set(key, { name: change, member: change, tuple });
      continue;
    }
    let member = `${base}Event`;
    for (let i = 2; taken.has(member); i++) member = `${base}Event${i}`;
    taken.add(member);
    out.set(key, { name: base, member, tuple });
  }
  return out;
}

/** An output's declaration and the callback value that emits it (`onPick: (...args) => this.pickChange.emit(…)`). */
function outputCode(key: string, o: NgOutput, type: string): { line: string; value: string } {
  const carried = o.tuple ? `${ARGS}<${type}>` : `${FIRST}<${type}>`;
  const alias = o.member !== o.name ? `{ alias: ${JSON.stringify(o.name)} }` : '';
  return {
    line: `  readonly ${o.member} = output<${carried}>(${alias});`,
    value: `${field(key)}: (...args: unknown[]) => this.${o.member}.emit(${o.tuple ? 'args' : 'args[0]'} as ${carried})`,
  };
}

/** One directive's inputs and outputs for a schema's names (`kinds`), typed from the primitive. */
function members(kinds: Map<string, string>, type: (key: string) => string, outputs: Map<string, NgOutput>): { lines: string[]; values: string[] } {
  const lines: string[] = [];
  const values: string[] = [];
  for (const [key, kind] of kinds) {
    if (!ident(key)) continue;
    if (kind === 'callback') {
      const code = outputCode(key, outputs.get(key) ?? { name: outputName(key), member: outputName(key), tuple: false }, type(key));
      lines.push(code.line);
      values.push(code.value);
    } else {
      lines.push(`  readonly ${key} = input<${type(key)}>();`);
      // (an input reads undefined until bound; a prop React's types require is always bound where it converted)
      values.push(`${field(key)}: this.${key}() as ${type(key)}`);
    }
  }
  return { lines, values };
}

/** The names one directive class holds (the Root's: the options and its slot's props; a slot's: its props). */
function classKinds(info: UiSdkParts, schema: UiSdkSchema, slot: string): Map<string, string> {
  if (slot !== 'root') return schema.slots.get(slot)?.props ?? new Map<string, string>();
  const rootSlot = info.tags.get('root') ? (schema.slots.get('root')?.props ?? new Map<string, string>()) : new Map<string, string>();
  return new Map([...schema.options, ...[...rootSlot].filter(([k]) => !schema.options.has(k))]);
}

/** The outputs of the directive a slot of these parts becomes (`tuples`: the callbacks of that slot to carry every value). */
function directiveOutputs(info: UiSdkParts, schema: UiSdkSchema, slot: string, tuples: ReadonlySet<string>): Map<string, NgOutput> {
  const kinds = classKinds(info, schema, slot);
  const inputs = new Map([...kinds].filter(([k, v]) => v !== 'callback' && ident(k)));
  const callbacks = [...kinds].filter(([k, v]) => v === 'callback' && ident(k)).map(([k]) => k);
  return outputsOf(inputs, callbacks, schema.controlled ?? new Set(), tuples);
}

/** The directives one createParts call becomes, as code (`tuples`: by slot, the callbacks that carry every value). */
function directivesOf(info: UiSdkParts, schema: UiSdkSchema, tuples: ReadonlyMap<string, ReadonlySet<string>>, values: ReadonlySet<string> = new Set()): string {
  const prim = info.primitive;
  const root = directiveName(info, 'root');
  const out: string[] = [];
  const rootOutputs = directiveOutputs(info, schema, 'root', tuples.get('root') ?? new Set());
  const opt = members(schema.options, (key) => member(`OptionsOf<typeof ${prim}>`, key), rootOutputs);
  const rootTag = info.tags.get('root');
  const rootSlot = rootTag ? (schema.slots.get('root')?.props ?? new Map<string, string>()) : new Map<string, string>();
  // (an option and a root slot prop of the same name are one input)
  const rootProps = members(new Map([...rootSlot].filter(([k]) => !schema.options.has(k))), (key) => member(`PropsOf<typeof ${prim}, 'root'>`, key), rootOutputs);
  // (the root slot's props read the same members: an option's, or the root prop's own)
  const rootValues = [...rootSlot.keys()].filter(ident).map((k) => {
    const type = schema.options.has(k) ? member(`OptionsOf<typeof ${prim}>`, k) : member(`PropsOf<typeof ${prim}, 'root'>`, k);
    if (rootSlot.get(k) !== 'callback') return `${field(k)}: this.${k}() as ${type}`;
    return outputCode(k, rootOutputs.get(k) ?? { name: outputName(k), member: outputName(k), tuple: false }, type).value;
  });
  out.push(
    `@Directive({ selector: '[${root.attribute}]', exportAs: '${root.attribute}' })`,
    `class ${root.cls} {`,
    ...opt.lines,
    ...rootProps.lines,
    `  readonly handle = usePrimitive(${prim}, () => ({ ${opt.values.join(', ')} }));`,
    ...(rootTag ? [`  readonly part = usePart(this.handle, 'root', () => ({ ${rootValues.join(', ')} }));`] : []),
    '}',
  );
  for (const slot of info.tags.keys()) {
    if (slot === 'root') continue;
    const d = directiveName(info, slot);
    const props = schema.slots.get(slot)?.props ?? new Map<string, string>();
    const m = members(props, (key) => member(`PropsOf<typeof ${prim}, '${slot}'>`, key), directiveOutputs(info, schema, slot, tuples.get(slot) ?? new Set()));
    out.push(
      `@Directive({ selector: '[${d.attribute}]', exportAs: '${d.attribute}' })`,
      `class ${d.cls} {`,
      ...m.lines,
      `  readonly part = usePart(inject(${root.cls}).handle, '${slot}', () => ({ ${m.values.join(', ')} }));`,
      '}',
    );
    // the slot given an element a render prop handed over (`render={root}`): on the [morphNode] that renders it, the
    // same part bound to the element it renders (markupPart)
    if (values.has(slot)) {
      out.push(
        `@Directive({ selector: '[${d.attribute}Of]', exportAs: '${d.attribute}Of' })`,
        `class ${d.cls}Of {`,
        ...m.lines,
        `  readonly part = markupPart(() => usePart(inject(${root.cls}).handle, '${slot}', () => ({ ${m.values.join(', ')} })));`,
        '}',
      );
    }
  }
  return out.join('\n');
}

/** A type written as source (`UiSdkArgs<OptionsOf<typeof menu>['onSet']>`) as a node. */
function typeOf(source: string): t.TSType {
  const stmt = parse(`let x: ${source};`, { sourceType: 'module', plugins: ['typescript'] }).program.body[0];
  const id = t.isVariableDeclaration(stmt) ? stmt.declarations[0]?.id : null;
  if (!id || !t.isIdentifier(id) || !t.isTSTypeAnnotation(id.typeAnnotation)) throw new Error(`not a type: ${source}`);
  return id.typeAnnotation.typeAnnotation;
}

const unwrapHandler = (handler: t.Expression): t.Expression => {
  let x: t.Expression = handler;
  while (t.isTSAsExpression(x) || t.isParenthesizedExpression(x)) x = x.expression;
  return x;
};

/** How many values a handler takes, where the file says (its own function, a function of the component); else null. */
function handlerArity(handler: t.Expression, comp: ComponentIR): number | null {
  const x = unwrapHandler(handler);
  if (t.isArrowFunctionExpression(x) || t.isFunctionExpression(x)) return x.params.length;
  if (t.isIdentifier(x)) {
    for (const item of comp.items) {
      if (item.kind === 'function' && item.name === x.name) return item.node.params.length;
      if (item.kind === 'derived' && t.isIdentifier(item.id, { name: x.name })) {
        let init: t.Node = item.init;
        // useCallback(fn, deps)
        if (t.isCallExpression(init) && init.arguments[0] && t.isExpression(init.arguments[0])) init = init.arguments[0];
        if (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) return init.params.length;
      }
    }
  }
  return null;
}

/**
 * A handler of an output that carries every value as a tuple, as a handler of that one tuple (`args`, typed as the
 * output is): a function written in place reads its own names from it (`(key, on) => …` →
 * `(args) => { const [key, on] = args; … }`), any other is called with each value it takes
 * (`save` → `(args) => save(args[0], args[1])`), or with all of them when the file does not say how many.
 */
function tupleHandler(handler: t.Expression, comp: ComponentIR, type: t.TSType): t.Expression {
  const fn = unwrapHandler(handler);
  const args = Object.assign(t.identifier('args'), { typeAnnotation: t.tsTypeAnnotation(type) });
  if ((t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn)) && fn.params.every((p) => t.isIdentifier(p) || t.isObjectPattern(p) || t.isArrayPattern(p) || t.isAssignmentPattern(p))) {
    // (a parameter's own type annotation has no place in an array pattern: the tuple's type gives it)
    const names = fn.params.map((p) => (t.isIdentifier(p) || t.isObjectPattern(p) || t.isArrayPattern(p) ? Object.assign(p, { typeAnnotation: null }) : p) as t.PatternLike);
    const unpack = t.variableDeclaration('const', [t.variableDeclarator(t.arrayPattern(names), t.identifier('args'))]);
    const body = t.isBlockStatement(fn.body) ? fn.body.body : [t.expressionStatement(fn.body)];
    return t.arrowFunctionExpression([args], t.blockStatement([unpack, ...body]), fn.async);
  }
  const arity = handlerArity(fn, comp);
  const values = arity === null ? [t.spreadElement(t.identifier('args'))] : Array.from({ length: arity }, (_, i) => t.memberExpression(t.identifier('args'), t.numericLiteral(i), true));
  return t.arrowFunctionExpression([args], t.callExpression(fn, values));
}

/**
 * Walks a component's markup and its render helpers' (`ComponentIR.fragments`), telling `visit` for each node whether
 * it sits inside an element that renders the parts' Root. A helper's markup is inside the Root when every call of it
 * the component makes (a `render` node: `{items.map((it) => row(it))}`) is: in the component's own markup under the
 * Root, or in another helper that is itself inside it (a helper's calls of itself, a tree's rows, follow from the
 * first). Angular writes such a helper's markup in place (shared/fragments), where its parts find the Root; a helper
 * that renders itself (a tree) is shown from the file's template bank (bank/kept, prepareBankedUiSdk), with the
 * injector of the place it is shown (bank/runtime: `MorphNode`), where they find it too.
 */
function walkUnderRoot(comp: ComponentIR, parts: string, visit: (n: TNode, under: boolean) => void): void {
  const walk = (n: TNode, under: boolean, each: (n: TNode, under: boolean) => void): void => {
    each(n, under);
    switch (n.type) {
      case 'element': {
        const here = under || (n.uiSdk?.parts === parts && n.uiSdk.slot === 'root');
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach((c) => walk(c, here, each));
        n.children.forEach((c) => walk(c, here, each));
        return;
      }
      case 'if':
        n.branches.forEach((b) => b.children.forEach((c) => walk(c, under, each)));
        return;
      case 'slot':
        n.fallback.forEach((c) => walk(c, under, each));
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach((c) => walk(c, under, each));
        return;
      default:
        return;
    }
  };
  const shown = new Map<string, boolean | 'pending'>();
  const insideRootFragment = (name: string): boolean => {
    const known = shown.get(name);
    if (known !== undefined) return known === true;
    shown.set(name, 'pending');
    let calls = 0;
    let all = true;
    const sites = (n: TNode, under: boolean, from: string | null): void => {
      if (n.type !== 'render' || n.name !== name || from === name) return;
      // (a call from a helper still being decided, a cycle through another helper, follows from the others)
      if (from !== null && shown.get(from) === 'pending') return;
      calls++;
      if (!under) all = false;
    };
    walk(comp.template, false, (n, under) => sites(n, under, null));
    for (const f of comp.fragments) {
      if (f.name === name) continue;
      const fUnder = insideRootFragment(f.name);
      walk(f.template, fUnder, (n, under) => sites(n, under, f.name));
    }
    const inside = calls > 0 && all;
    shown.set(name, inside);
    return inside;
  };
  walk(comp.template, false, visit);
  for (const f of comp.fragments) walk(f.template, insideRootFragment(f.name), visit);
}

/** Whether a part element sits inside its parts' Root in its component's markup (see walkUnderRoot). */
function insideRoot(comp: ComponentIR, el: ElementNode, parts: string): boolean {
  let found = false;
  walkUnderRoot(comp, parts, (n, under) => {
    if (n === el) found = under;
  });
  return found;
}

/**
 * Whether a component of the module is rendered only inside the parts' Root: it is not exported (a caller elsewhere
 * could render it anywhere), the module renders it at least once, and every element that renders it is inside a Root
 * in its own component's markup, or in a component that is itself rendered only so. Its elements then sit under the
 * Root's element in Angular's injector tree, where the parts find the root directive.
 */
function renderedInsideRoot(mod: ModuleIR, comp: ComponentIR, parts: string, seen: Set<ComponentIR>): boolean {
  if (comp.exported || mod.exportedNames.has(comp.name) || seen.has(comp)) return false;
  seen.add(comp);
  let uses = 0;
  let all = true;
  for (const other of mod.components) {
    if (other === comp) continue;
    forEachElement(other, (el) => {
      if (!el.component || el.tag !== comp.name) return;
      uses++;
      if (!insideRoot(other, el, parts) && !renderedInsideRoot(mod, other, parts, seen)) all = false;
    });
  }
  return uses > 0 && all;
}

/** The names a part element takes as its own (the Root: the options, and its slot's props when it renders one; a slot part: its props). */
function ownOf(p: UiSdkParts, schema: UiSdkSchema, slot: string): Map<string, string> {
  const own = new Map<string, string>();
  if (slot === 'root') for (const [k, v] of schema.options) own.set(k, v);
  if (slot !== 'root' || p.tags.has('root')) for (const [k, v] of schema.slots.get(slot)?.props ?? []) if (!own.has(k)) own.set(k, v);
  return own;
}

const handlerOf = (a: AttrNode): t.Expression | null => (a.kind === 'event' ? a.handler : a.kind === 'expr' ? a.expr : null);

/** By module, the callbacks whose outputs carry every value, by parts and slot (read again for banked markup). */
const NG_UI_SDK_TUPLES = new WeakMap<ModuleIR, Map<string, Map<string, Set<string>>>>();

/**
 * One part element as the element it renders with its directive's plan: its own props become the directive's inputs
 * and outputs (a callback that carries every value given a handler of the tuple), and the element is render's element,
 * the part's own tag with the rest of its props, or an `<ng-container>` for a Root with no tag.
 */
function planPart(comp: ComponentIR, el: ElementNode, p: UiSdkParts, schema: UiSdkSchema, slot: string, tuples: ReadonlySet<string>): void {
  const own = ownOf(p, schema, slot);
  const named = directiveOutputs(p, schema, slot, tuples);
  const inputs: NgUiSdkPlan['inputs'] = [];
  const outputs: NgUiSdkPlan['outputs'] = [];
  const rest: AttrNode[] = [];
  const value = renderValueOf(el);
  for (const a of el.attrs) {
    const name = uiSdkReactName(a);
    if (a.kind === 'slotProp' && a.name === 'render') continue;
    if (value && a.kind === 'expr' && a.name === 'render') continue;
    if (name && own.has(name)) {
      if (own.get(name) === 'callback') {
        const handler = handlerOf(a);
        if (!handler) continue;
        const o = named.get(name) ?? { name: outputName(name), member: outputName(name), tuple: false };
        if (!o.tuple) {
          outputs.push({ output: o.name, handler });
          continue;
        }
        // the output carries every value: the handler takes the tuple, typed as the output is
        const from = slot === 'root' && schema.options.has(name) ? `OptionsOf<typeof ${p.primitive}>` : `PropsOf<typeof ${p.primitive}, '${slot}'>`;
        outputs.push({ output: o.name, handler: tupleHandler(handler, comp, typeOf(`${ARGS}<${member(from, name)}>`)) });
        continue;
      }
      if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') inputs.push(a.name === 'class' ? { ...a, name: 'className' } : a);
      continue;
    }
    rest.push(a);
  }
  const d = directiveName(p, slot);
  const plan: NgUiSdkPlan = { directive: d.cls, attribute: d.attribute, inputs, outputs };
  if (outputs.length) el.apart = outputs.map((o) => ({ kind: 'event', name: o.output, react: o.output, capture: false, handler: o.handler }));
  const element = renderElementOf(el);
  const tag = p.tags.get(slot);
  if (value) {
    // render given an element a render prop handed over: the [morphNode] that renders it, with the slot's `…Of` directive
    plan.directive = `${d.cls}Of`;
    plan.attribute = `${d.attribute}Of`;
    plan.value = value;
    el.tag = 'ng-container';
    el.attrs = [];
    el.children = [];
  } else if (element) {
    // the part becomes render's element, its attributes and children as written
    el.tag = element.tag;
    el.attrs = element.attrs;
    el.children = element.children;
  } else if (tag) {
    // the part renders its tag: the rest of its props are the element's attributes and listeners, by their DOM names
    el.tag = tag;
    el.attrs = rest.map((a): AttrNode => {
      if (a.kind === 'event') return { ...a, name: domEventName(a.react, tag, []) };
      if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') return { ...a, name: a.name === 'class' ? 'class' : domAttributeName(a.name) };
      return a;
    });
  } else {
    // a Root that renders no element: the instance's directive on an <ng-container>
    el.tag = 'ng-container';
    el.attrs = [];
  }
  el.component = false;
  delete el.uiSdk;
  NG_UI_SDK_PLANS.set(el, plan);
}

/**
 * The part elements of markup the file's template bank shows (bank/kept: a render helper that renders itself, lowered
 * again from its source), planned as the component's own are, so the bank's template writes each with its directive.
 * The bank shows its views with the injector of the place it shows them (bank/runtime: `MorphNode`), so a part there
 * finds the Root its helper is called inside (checked for the helper by prepareAngularUiSdk). False when a part element
 * cannot be planned there (a Root, a member that names no part, a primitive the map cannot read): the bank does not
 * take the markup.
 */
export function prepareBankedUiSdk(mod: ModuleIR, comp: ComponentIR, template: TNode): boolean {
  const info = mod.uiSdk;
  if (!info?.claimed || !info.parts.size) return true;
  const found: { el: ElementNode; p: UiSdkParts; slot: string }[] = [];
  let ok = true;
  const walk = (n: TNode): void => {
    switch (n.type) {
      case 'element': {
        const [root, memberName, ...more] = n.component ? n.tag.split('.') : [];
        const p = root ? info.parts.get(root) : undefined;
        if (p && memberName && !more.length) {
          const slot = [...p.tags.keys()].find((s) => s !== 'root' && pascalSlot(s) === memberName);
          // (a part given an element a render prop handed over is not taken into the bank)
          if (!slot || !p.schema || renderValueOf(n)) ok = false;
          else found.push({ el: n, p, slot });
        }
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
        n.children.forEach(walk);
        return;
      }
      case 'if':
        n.branches.forEach((b) => b.children.forEach(walk));
        return;
      case 'slot':
        n.fallback.forEach(walk);
        return;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach(walk);
        return;
      default:
        return;
    }
  };
  walk(template);
  if (!ok) return false;
  const tuples = NG_UI_SDK_TUPLES.get(mod);
  for (const { el, p, slot } of found) planPart(comp, el, p, p.schema as UiSdkSchema, slot, tuples?.get(p.local)?.get(slot) ?? new Set());
  return true;
}

/**
 * Prepares one module's UI SDK parts for the Angular emitter, before any module is emitted: its createParts calls
 * become directives, and its part elements the elements they render with their plans. A part the map cannot place is a
 * located `ui-sdk` error (pushed to `diagnostics`), and stays as it was (the emitter refuses its tag).
 */
export function prepareAngularUiSdk(mod: ModuleIR, diagnostics?: Diagnostic[]): void {
  const info = mod.uiSdk;
  if (!info?.claimed) return;
  const report = (message: string, line?: number): void => {
    diagnostics?.push({ code: 'ui-sdk', severity: 'error', message, file: mod.file, target: 'angular', ...(line ? { line } : {}) });
  };
  const claimed = claimedParts(mod);
  // (read before any part element changes: each Root is still marked)
  const outside = new Set(claimed.filter(({ comp, el, info: p, part }) => part.slot !== 'root' && !insideRoot(comp, el, p.local) && !renderedInsideRoot(mod, comp, p.local, new Set())).map(({ el }) => el));
  // the callbacks some handler of the file reads more than one value of (`onSet={(key, on) => …}`), by parts and slot:
  // their outputs carry every value, as a tuple, and every handler of them takes it
  const tuples = new Map<string, Map<string, Set<string>>>();
  NG_UI_SDK_TUPLES.set(mod, tuples);
  for (const { comp, el, info: p, part } of claimed) {
    if (!p.schema || outside.has(el)) continue;
    const own = ownOf(p, p.schema, part.slot);
    for (const a of el.attrs) {
      const name = uiSdkReactName(a);
      const handler = handlerOf(a);
      if (!name || own.get(name) !== 'callback' || !handler || (handlerArity(handler, comp) ?? 0) < 2) continue;
      const bySlot = tuples.get(p.local) ?? new Map<string, Set<string>>();
      tuples.set(p.local, bySlot);
      const keys = bySlot.get(part.slot) ?? new Set<string>();
      bySlot.set(part.slot, keys);
      keys.add(name);
    }
  }
  const tuplesOf = (p: UiSdkParts): ReadonlyMap<string, ReadonlySet<string>> => tuples.get(p.local) ?? new Map();
  // the slots given an element a render prop handed over (`render={root}`): each gets its `…Of` directive
  const values = new Map<string, Set<string>>();
  NG_UI_SDK_VALUES.set(mod, values);
  for (const { el, info: p, part } of claimed) {
    if (!p.schema || outside.has(el) || part.slot === 'root' || !renderValueOf(el)) continue;
    const slots = values.get(p.local) ?? new Set<string>();
    values.set(p.local, slots);
    slots.add(part.slot);
  }
  for (const { comp, el, info: p, part } of claimed) {
    const schema = p.schema;
    if (!schema) continue;
    const line = el.attrs.map((a) => (a.kind === 'event' ? a.handler : 'expr' in a ? a.expr : null)?.loc?.start.line).find((l) => l !== undefined) ?? p.line;
    if (!outside.has(el) && part.slot === 'root' && renderValueOf(el)) {
      report(`<${el.tag}>: render on a Root given an element a render prop hands over: the Root's directive makes the instance where it is written, which an element shown elsewhere cannot carry. Not converted to Angular.`, line);
      continue;
    }
    if (outside.has(el)) {
      report(`<${el.tag}> is not inside <${p.local}.Root> in ${comp.name}'s own markup, nor is ${comp.name} rendered only inside it by this file: Angular finds a part's root through its injector, which follows where markup is written, so a part passed in as children (or in an exported component a caller places anywhere) would not find it. Not converted to Angular.`, line);
      continue;
    }
    planPart(comp, el, p, schema, part.slot, tuplesOf(p).get(part.slot) ?? new Set());
  }
  // each createParts call becomes its directives, in its place
  const imports: { source: string; name: string; type?: boolean }[] = [];
  const code = new Map([...info.parts.values()].filter((x) => x.schema).map((x) => [x, directivesOf(x, x.schema as UiSdkSchema, tuplesOf(x), values.get(x.local))]));
  // (each type helper once per file, where an output uses it)
  const helpers = [...code.values()].join('\n');
  const decls = [...(helpers.includes(`${FIRST}<`) ? [FIRST_DECL] : []), ...(helpers.includes(`${ARGS}<`) ? [ARGS_DECL] : [])];
  let first = true;
  mod.moduleBody = mod.moduleBody.flatMap((stmt) => {
    const p = [...info.parts.values()].find((x) => x.statement === stmt);
    const directives = p ? code.get(p) : undefined;
    if (!directives) return [stmt];
    const source = `${first ? decls.map((d) => `${d}\n`).join('') : ''}${directives}`;
    first = false;
    const program = parse(source, { sourceType: 'module', plugins: ['typescript', ['decorators', { decoratorsBeforeExport: true }]] }).program;
    return program.body;
  });
  for (const name of ['Directive', 'inject', 'input', 'output']) imports.push({ source: '@angular/core', name });
  imports.push({ source: '@ui-sdk/angular/primitive', name: 'usePrimitive' }, { source: '@ui-sdk/angular/primitive', name: 'usePart' });
  imports.push({ source: '@ui-sdk/core', name: 'OptionsOf', type: true }, { source: '@ui-sdk/core', name: 'PropsOf', type: true });
  NG_UI_SDK_IMPORTS.set(mod, imports);
}

/** What the Angular template printer lends the UI SDK bindings. */
export interface NgUiSdkPrinter {
  expr(e: t.Expression, hint: string): string;
  handler(e: t.Expression, event: string): string;
  use(name: string): void;
}

/** A part element's directive attribute, inputs and outputs (null for any other element). */
export function angularUiSdkBindings(n: ElementNode, p: NgUiSdkPrinter): string[] | null {
  const plan = NG_UI_SDK_PLANS.get(n);
  if (!plan) return null;
  p.use(plan.directive);
  const out = [plan.attribute];
  for (const a of plan.inputs) {
    const value = a.kind === 'static' ? t.stringLiteral(a.value) : a.kind === 'bool' ? t.booleanLiteral(true) : a.expr;
    out.push(`[${a.name}]="${escapeAttr(p.expr(value, a.name))}"`);
  }
  for (const o of plan.outputs) out.push(`(${o.output})="${escapeAttr(p.handler(o.handler, o.output))}"`);
  // render given an element a render prop handed over: the [morphNode] that renders it (its directive binds the element)
  if (plan.value) {
    p.use('MorphNode');
    out.push(`[morphNode]="${escapeAttr(p.expr(plan.value, 'node'))}"`);
  }
  return out;
}
