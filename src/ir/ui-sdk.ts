import * as t from '@babel/types';
import type { Diagnostic, Target } from '../types.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from './model.js';
import { forEachElement } from './radix.js';
import type { TypeOracle } from './oracle.js';

/**
 * UI SDK (`@ui-sdk/core` with `@ui-sdk/react`), recognised by its imports, and converted to the same component on the
 * target's own UI SDK adapter (`@ui-sdk/vue`, `@ui-sdk/svelte`, `@ui-sdk/angular`). A UI SDK component is written as:
 *
 *   const menu = definePrimitive({ name: 'menu', options: { open: 'boolean', onOpenChange: 'callback' }, state, api,
 *     slots: (slot) => ({ trigger: slot({ on: { keydown } }), item: slot({ props: { value: 'string' } }) }),
 *     agent: { actions: ['open', 'close'] } });
 *   const MenuParts = createParts(menu, { trigger: 'button', item: 'div' });
 *   <MenuParts.Root open={open} onOpenChange={setOpen}>
 *     <MenuParts.Trigger render={<button className="pill" onClick={…}>Menu</button>} />
 *   </MenuParts.Root>
 *
 * The primitive (`definePrimitive` and everything it calls) is framework-free core code: it is copied across as it is,
 * behaviour and agent actions included (the agent bridge, `createAgent`, sees every instance an adapter renders, in
 * every framework). What changes is how its parts are rendered:
 *
 * - Vue and Svelte have `createParts` too: the call stays, imported from `@ui-sdk/vue/primitive` or
 *   `@ui-sdk/svelte/primitive`; `render={<el/>}` becomes the part's `render` slot (Vue `#render="{ props }"`) or snippet
 *   (Svelte `{#snippet render({ props })}`), whose props the element spreads (targets/vue/ui-sdk, targets/svelte/ui-sdk).
 * - Angular has no `createParts`: each `createParts` call becomes one directive per part (a root directive that makes
 *   the instance with `usePrimitive`, a directive per slot that binds its element with `usePart`), and each part element
 *   becomes the element it renders with its directive on it (targets/angular/ui-sdk).
 *
 * `markUiSdk` records what the module takes from UI SDK and marks each part element, for every target. `claimUiSdk`
 * checks every part element against what the map converts (anything else is a located `ui-sdk` error, never a silent
 * drop) and, when the whole module converts, moves the module's imports to the target's adapter, so the React-library
 * guard no longer refuses them.
 */

/** The React adapter's entry points the map converts. */
export const UI_SDK_PRIMITIVE = '@ui-sdk/react/primitive';
export const UI_SDK_AGENT = '@ui-sdk/react/agent';

/** A slot of a primitive, as its definition writes it (null fields: not readable from the source). */
export interface UiSdkSlot {
  /** its props, by name, with their kind (`string`, `value`, `callback`, …) */
  props: Map<string, string>;
  /**
   * the DOM events its behaviour listens to (`on: { keydown }`, and `click` for `press`); null when the slot's `on` is
   * not an object literal
   */
  handles: Set<string> | null;
  /** it writes attributes of its own (`attrs` or `role`): they may meet the element's (see claimUiSdk) */
  attrs: boolean;
}

/** What a primitive's definition says about itself, read from `definePrimitive({ … })` in the same module. */
export interface UiSdkSchema {
  /** the primitive's variable (`menuBehaviour`) */
  primitive: string;
  /** its options, by name, with their kind; `callback` options are what the component is told through */
  options: Map<string, string>;
  slots: Map<string, UiSdkSlot>;
  /** the options it says the component controls (`controlled: ['open']`), each a value and its change callback */
  controlled?: Set<string>;
}

/** One `const Parts = createParts(primitive, { slot: 'tag' })` of the module. */
export interface UiSdkParts {
  /** the variable that holds the parts (`MenuParts`) */
  local: string;
  /** the primitive's variable */
  primitive: string;
  /** each slot given a tag, by slot name (`root` among them when the root renders an element) */
  tags: Map<string, string>;
  /** the primitive's definition, when the module writes it (null: imported, or not readable) */
  schema: UiSdkSchema | null;
  /** the module statement that makes the parts (Angular replaces it with its directives) */
  statement: t.Statement;
  line?: number;
}

export interface UiSdkModuleInfo {
  /** by the variable that holds them */
  parts: Map<string, UiSdkParts>;
  /** the import declarations from the React adapter (`@ui-sdk/react/…`), by source */
  imports: t.ImportDeclaration[];
  /** set by claimUiSdk once every part element of the module converts for the target */
  claimed?: boolean;
}

/** The part an element renders: `<MenuParts.Trigger>` → { parts: 'MenuParts', slot: 'trigger' } (`root` for Root). */
export interface UiSdkPart {
  parts: string;
  slot: string;
}

declare module './model.js' {
  interface ModuleIR {
    /** what the module takes from UI SDK (ir/ui-sdk); unset when it imports none of the React adapter */
    uiSdk?: UiSdkModuleInfo;
  }
  interface ElementNode {
    /** the UI SDK part this element renders (ir/ui-sdk); unset for anything else */
    uiSdk?: UiSdkPart;
  }
}

/** `tab-icon` → `TabIcon`: createParts names each slot's component in Pascal case. */
export function pascalSlot(slot: string): string {
  return slot.replace(/(^|-)(\w)/g, (_, _dash: string, c: string) => c.toUpperCase());
}

/** The kind of an option or slot prop as written (`'string'`, `{ kind: 'value', from: 'item.value' }`), or null. */
function kindOf(value: t.Node): string | null {
  if (t.isStringLiteral(value)) return value.value;
  if (t.isObjectExpression(value)) {
    for (const p of value.properties) if (t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'kind' }) && t.isStringLiteral(p.value)) return p.value.value;
  }
  return null;
}

function keyName(p: t.ObjectProperty | t.ObjectMethod): string | null {
  if (p.computed) return null;
  return t.isIdentifier(p.key) ? p.key.name : t.isStringLiteral(p.key) ? p.key.value : null;
}

function unwrapExpr(e: t.Node): t.Node {
  let x = e;
  while (t.isTSAsExpression(x) || t.isTSSatisfiesExpression(x) || t.isParenthesizedExpression(x) || t.isTSNonNullExpression(x)) x = x.expression;
  return x;
}

/** The object literal `kinds` maps (`options: { open: 'boolean' }`), or null when it is not one. */
function kindsOf(obj: t.Node | undefined): Map<string, string> | null {
  const x = obj ? unwrapExpr(obj) : null;
  if (!x || !t.isObjectExpression(x)) return null;
  const out = new Map<string, string>();
  for (const p of x.properties) {
    if (!t.isObjectProperty(p)) return null;
    const name = keyName(p);
    const kind = kindOf(p.value);
    if (!name || !kind) return null;
    out.set(name, kind);
  }
  return out;
}

/** A property of an object literal, by name. */
function prop(obj: t.ObjectExpression, name: string): t.ObjectProperty | t.ObjectMethod | undefined {
  return obj.properties.find((p): p is t.ObjectProperty | t.ObjectMethod => (t.isObjectProperty(p) || t.isObjectMethod(p)) && keyName(p) === name);
}

/** One slot's definition: `slot<T>({ props, on, press, attrs, role, bind })`. */
function slotOf(call: t.Node): UiSdkSlot | null {
  const x = unwrapExpr(call);
  if (!t.isCallExpression(x)) return null;
  const arg = x.arguments[0];
  const def = arg ? unwrapExpr(arg) : t.objectExpression([]);
  if (!t.isObjectExpression(def)) return null;
  const propsField = prop(def, 'props');
  const props = propsField ? (t.isObjectProperty(propsField) ? kindsOf(propsField.value) : null) : new Map<string, string>();
  if (!props) return null;
  const on = prop(def, 'on');
  let handles: Set<string> | null = new Set();
  if (on) {
    const value = t.isObjectProperty(on) ? unwrapExpr(on.value) : null;
    if (value && t.isObjectExpression(value)) {
      for (const p of value.properties) {
        const name = t.isObjectProperty(p) || t.isObjectMethod(p) ? keyName(p) : null;
        if (name) handles.add(name.toLowerCase());
        else handles = null;
        if (!handles) break;
      }
    } else handles = null;
  }
  if (handles && prop(def, 'press')) handles.add('click');
  return { props, handles, attrs: !!(prop(def, 'attrs') || prop(def, 'role') || prop(def, 'roles')) };
}

/** Reads `definePrimitive({ … })`: its options and its slots, or null when they are not literals the map can read. */
function schemaOf(primitive: string, init: t.CallExpression): UiSdkSchema | null {
  const arg = init.arguments[0];
  const def = arg ? unwrapExpr(arg) : null;
  if (!def || !t.isObjectExpression(def)) return null;
  const optionsField = prop(def, 'options');
  const options = optionsField ? (t.isObjectProperty(optionsField) ? kindsOf(optionsField.value) : null) : new Map<string, string>();
  if (!options) return null;
  const controlledField = prop(def, 'controlled');
  const controlledList = controlledField && t.isObjectProperty(controlledField) ? unwrapExpr(controlledField.value) : null;
  const controlled = new Set(controlledList && t.isArrayExpression(controlledList) ? controlledList.elements.filter((e): e is t.StringLiteral => t.isStringLiteral(e)).map((e) => e.value) : []);
  const slotsField = prop(def, 'slots');
  if (!slotsField) return { primitive, options, slots: new Map(), controlled };
  // `slots: (slot) => ({ … })` or `slots(slot) { return { … }; }`
  const fn = t.isObjectProperty(slotsField) ? unwrapExpr(slotsField.value) : slotsField;
  let body: t.Node | null = null;
  if (t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn) || t.isObjectMethod(fn)) {
    if (t.isBlockStatement(fn.body)) {
      const ret = fn.body.body.length === 1 ? fn.body.body[0] : undefined;
      body = ret && t.isReturnStatement(ret) && ret.argument ? unwrapExpr(ret.argument) : null;
    } else body = unwrapExpr(fn.body);
  }
  if (!body || !t.isObjectExpression(body)) return null;
  const slots = new Map<string, UiSdkSlot>();
  for (const p of body.properties) {
    if (!t.isObjectProperty(p)) return null;
    const name = keyName(p);
    const slot = slotOf(p.value);
    if (!name || !slot) return null;
    slots.set(name, slot);
  }
  return { primitive, options, slots, controlled };
}

/** The module's `const x = definePrimitive(…)` calls, by variable, read through the local name of `definePrimitive`. */
function primitivesOf(mod: ModuleIR, definePrimitive: Set<string>): Map<string, t.CallExpression> {
  const out = new Map<string, t.CallExpression>();
  for (const stmt of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!t.isVariableDeclaration(decl)) continue;
    for (const d of decl.declarations) {
      const init = d.init ? unwrapExpr(d.init) : null;
      if (t.isIdentifier(d.id) && init && t.isCallExpression(init) && t.isIdentifier(init.callee) && definePrimitive.has(init.callee.name)) out.set(d.id.name, init);
    }
  }
  return out;
}

/** The local names an import declaration binds to `imported` (`import { createParts as cp }` → cp). */
function localsOf(decls: t.ImportDeclaration[], imported: string): Set<string> {
  const out = new Set<string>();
  for (const d of decls) {
    if (d.importKind === 'type') continue;
    for (const s of d.specifiers) {
      if (!t.isImportSpecifier(s) || s.importKind === 'type') continue;
      const name = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      if (name === imported) out.add(s.local.name);
    }
  }
  return out;
}

/** Records the module's use of UI SDK and marks each element that renders a part. Runs for every target. */
export function markUiSdk(mod: ModuleIR): void {
  const imports = mod.imports.filter((d) => d.source.value === '@ui-sdk/react' || d.source.value.startsWith('@ui-sdk/react/'));
  if (!imports.length) return;
  const primitiveImports = imports.filter((d) => d.source.value === UI_SDK_PRIMITIVE);
  const createParts = localsOf(primitiveImports, 'createParts');
  const core = mod.imports.filter((d) => d.source.value === '@ui-sdk/core');
  const primitives = primitivesOf(mod, localsOf(core, 'definePrimitive'));
  const parts = new Map<string, UiSdkParts>();
  for (const stmt of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
    if (!t.isVariableDeclaration(decl)) continue;
    for (const d of decl.declarations) {
      const init = d.init ? unwrapExpr(d.init) : null;
      if (!init || !t.isCallExpression(init) || !t.isIdentifier(init.callee) || !createParts.has(init.callee.name)) continue;
      if (!t.isIdentifier(d.id)) continue;
      const [prim, map] = init.arguments;
      const tags = new Map<string, string>();
      const literal = map ? unwrapExpr(map) : null;
      let readable = !!prim && t.isIdentifier(prim) && !!literal && t.isObjectExpression(literal);
      if (readable && literal && t.isObjectExpression(literal)) {
        for (const p of literal.properties) {
          const name = t.isObjectProperty(p) ? keyName(p) : null;
          const value = t.isObjectProperty(p) ? unwrapExpr(p.value) : null;
          if (!name || !value || !t.isStringLiteral(value)) {
            readable = false;
            break;
          }
          tags.set(name, value.value);
        }
      }
      if (!readable || !prim || !t.isIdentifier(prim)) continue;
      const def = primitives.get(prim.name);
      parts.set(d.id.name, {
        local: d.id.name,
        primitive: prim.name,
        tags,
        schema: def ? schemaOf(prim.name, def) : null,
        statement: stmt,
        ...(init.loc ? { line: init.loc.start.line } : {}),
      });
    }
  }
  mod.uiSdk = { parts, imports };
  if (!parts.size) return;
  for (const comp of mod.components) {
    forEachElement(comp, (el) => {
      if (!el.component) return;
      const [root, member, ...more] = el.tag.split('.');
      const p = root ? parts.get(root) : undefined;
      if (!p || !member || more.length) return;
      if (member === 'Root') {
        el.uiSdk = { parts: p.local, slot: 'root' };
        return;
      }
      for (const slot of p.tags.keys()) if (slot !== 'root' && pascalSlot(slot) === member) el.uiSdk = { parts: p.local, slot };
      // a member that names no part is marked with no slot: claimUiSdk says why
      if (!el.uiSdk) el.uiSdk = { parts: p.local, slot: '' };
    });
  }
}

/** The name an attribute has in React (the IR renames `className` to `class`). */
export function uiSdkReactName(a: AttrNode): string | null {
  if (a.kind === 'event') return a.react + (a.capture ? 'Capture' : '');
  if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' || a.kind === 'slotProp') return a.name === 'class' ? 'className' : a.name;
  if (a.kind === 'style') return 'style';
  return null;
}

/** The element a part renders through `render={<el/>}`, when it does (null: no render prop). */
export function renderElementOf(el: ElementNode): ElementNode | null {
  const render = el.attrs.find((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && a.name === 'render');
  if (!render || render.render || render.when) return null;
  const content = render.children.filter((c) => !(c.type === 'text' && !c.value.trim()));
  const only = content.length === 1 ? content[0] : undefined;
  return only?.type === 'element' ? only : null;
}

/** The names a part takes as props of its own (the primitive's options on Root, the slot's props on a slot part). */
export function partPropNames(info: UiSdkParts, slot: string): Set<string> | null {
  const schema = info.schema;
  if (!schema) return null;
  const names = new Set<string>();
  if (slot === 'root') for (const k of schema.options.keys()) names.add(k);
  if (slot !== 'root' || info.tags.has('root')) for (const k of schema.slots.get(slot)?.props.keys() ?? []) names.add(k);
  return names;
}

/** Whether a module statement is one of the module's createParts calls. */
export function isPartsStatement(mod: ModuleIR, stmt: t.Statement): boolean {
  for (const p of mod.uiSdk?.parts.values() ?? []) if (p.statement === stmt) return true;
  return false;
}

const ADAPTER: Record<Exclude<Target, 'react-native'>, string> = { vue: '@ui-sdk/vue', svelte: '@ui-sdk/svelte', angular: '@ui-sdk/angular' };
const LABEL: Record<Exclude<Target, 'react-native'>, string> = { vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };

/** The React adapter's exports that come from core: the same in every adapter (`@ui-sdk/<fw>/agent` re-exports core's). */
const AGENT_EXPORTS = new Set(['createAgent', 'agentTools', 'registerTools']);

/**
 * For a web target: checks every part element of the module against the map. Each construct the map does not convert is
 * a located `ui-sdk` error, and then nothing of the module is claimed (its React adapter imports stay, and the
 * React-library guard refuses and stubs them, so the output never pretends). When everything converts, the imports move
 * to the target's adapter: `@ui-sdk/react/primitive` → `@ui-sdk/vue/primitive` (Vue, Svelte; Angular takes its
 * directives' imports itself, targets/angular/ui-sdk), `@ui-sdk/react/agent` → `@ui-sdk/<fw>/agent`.
 */
export function claimUiSdk(mod: ModuleIR, target: Exclude<Target, 'react-native'>, diagnostics: Diagnostic[], oracle?: TypeOracle): void {
  const info = mod.uiSdk;
  if (!info) return;
  let refused = false;
  const report = (message: string, line: number | undefined): void => {
    refused = true;
    diagnostics.push({ code: 'ui-sdk', severity: 'error', message, file: mod.file, target, ...(line ? { line } : {}) });
  };
  const label = LABEL[target];
  // what the module takes from the React adapter: createParts and the agent are mapped; anything else is not
  for (const decl of info.imports) {
    const source = decl.source.value;
    const line = decl.loc?.start.line;
    if (decl.importKind === 'type') continue;
    for (const s of decl.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind === 'type') continue;
      const imported = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
      if (source === UI_SDK_PRIMITIVE && imported === 'createParts') continue;
      if (source === UI_SDK_AGENT && imported && AGENT_EXPORTS.has(imported)) continue;
      const what = imported ? `${imported} from ${source}` : `${source} as a whole`;
      const why =
        source === UI_SDK_PRIMITIVE
          ? `${imported ?? 'it'} is React's own way to build a part by hand (React hooks and elements); morph converts parts made with createParts only`
          : source === UI_SDK_AGENT
            ? 'it is not one of the agent exports morph maps (createAgent, agentTools, registerTools)'
            : `UI SDK's ready-made React components are not in morph's map (it converts your own primitives, written with definePrimitive and rendered with createParts)`;
      report(`${what}: ${why}; not converted to ${label}.`, line);
    }
  }
  // createParts calls the map could not read (`createParts(prim, tags)` with a tag map that is not a literal of strings)
  const createParts = localsOf(info.imports.filter((d) => d.source.value === UI_SDK_PRIMITIVE), 'createParts');
  for (const stmt of mod.moduleBody) {
    t.traverseFast(stmt, (n) => {
      if (!t.isCallExpression(n) || !t.isIdentifier(n.callee) || !createParts.has(n.callee.name)) return;
      if ([...info.parts.values()].some((p) => p.statement === stmt)) return;
      report(`createParts(…) here is not \`const Parts = createParts(primitive, { slot: 'tag', … })\` at the top of the module (a variable, the primitive by name and a literal map of tags): morph reads the parts from that form only; not converted to ${label}.`, n.loc?.start.line);
    });
  }
  for (const p of info.parts.values()) {
    if (target === 'angular' && !p.schema) report(`${p.local}: the primitive ${p.primitive} is not written as \`const ${p.primitive} = definePrimitive({ … })\` in this module with literal options and slots, which Angular's directives are made from (one input per option and slot prop); not converted to ${label}.`, p.line);
  }
  for (const comp of mod.components) {
    const handed = renderParamsAt(comp);
    forEachElement(comp, (el) => {
      const part = el.uiSdk;
      if (!part) return;
      const p = info.parts.get(part.parts);
      if (!p) return;
      const line = lineOf(el) ?? p.line;
      const where = `<${el.tag}>`;
      if (!part.slot) {
        report(`${where}: ${p.local} has no such part (createParts makes Root and one part per slot its tag map names: ${['Root', ...[...p.tags.keys()].filter((s) => s !== 'root').map(pascalSlot)].join(', ')}); not converted.`, line);
        return;
      }
      const tag = p.tags.get(part.slot);
      const render = el.attrs.find((a): a is Extract<AttrNode, { kind: 'slotProp' }> => a.kind === 'slotProp' && a.name === 'render');
      // render given an element as a value: an element a render prop hands over (`part={(root) => <Parts.Box render={root} />}`)
      const value = render ? undefined : renderValueOf(el);
      const own = partPropNames(p, part.slot);
      if (value) {
        const x = unwrapExpr(value);
        const kind = t.isIdentifier(x) && handed.get(el)?.has(x.name) ? oracle?.elementKind(mod.file, x.loc) : undefined;
        if (!kind || !kind.element || kind.text || kind.unknown) {
          report(`${where}: render is a value (\`render={…}\`), neither one element written in place (\`render={<button … />}\`) nor an element a render prop hands over (\`part={(root) => <Parts.Box render={root} />}\`, its parameter typed as an element), which are what the ${label} part can be given. Not converted.`, line);
          return;
        }
        if (part.slot === 'root' && !tag) {
          report(`${where}: render on a Root that renders no element (its tag map gives root no tag): React ignores it; write the element inside Root instead. Not converted.`, line);
          return;
        }
        if (p.schema?.slots.get(part.slot)?.attrs) {
          report(`${where}: the slot ${part.slot} writes attributes of its own (attrs or role) and render's element is one a render prop hands over, whose class and style morph cannot see here: React merges them with the element's winning, which ${label}'s part does not do the same way. Not converted.`, line);
          return;
        }
        if (el.children.some((c) => !(c.type === 'text' && !c.value.trim()))) {
          report(`${where}: the part has children beside render (React renders render's own children and drops these, or uses them only when render has none). Not converted.`, line);
          return;
        }
      }
      if (render) {
        if (part.slot === 'root' && !tag) {
          report(`${where}: render on a Root that renders no element (its tag map gives root no tag): React ignores it; write the element inside Root instead. Not converted.`, line);
          return;
        }
        if (render.render) {
          report(`${where}: render is a function (\`render={(props, state) => …}\`); morph converts render as an element written in place (\`render={<button … />}\`) only. Not converted.`, line);
          return;
        }
        const element = renderElementOf(el);
        if (!element) {
          report(`${where}: render is not one element written in place (\`render={<button … />}\`): a value, a condition or several elements are read at run time, which the ${label} part cannot be given. Not converted.`, line);
          return;
        }
        if (element.component || element.portal || element.asChild || element.motion) {
          report(`${where}: render is ${element.component ? `a component (<${element.tag}>)` : element.motion ? `a motion element (<motion.${element.tag}>)` : 'not a plain element'}; morph renders a part onto a plain element (\`render={<button … />}\`) only, the element taking the part's attributes, listeners and ref. Not converted.`, line);
          return;
        }
        if (element.attrs.some((a) => a.kind === 'html')) {
          report(`${where}: render's element sets dangerouslySetInnerHTML, which the part's element cannot take with its slot props here. Not converted.`, line);
          return;
        }
        const slotDef = p.schema?.slots.get(part.slot);
        if (slotDef?.attrs && element.attrs.some((a) => (a.kind === 'static' || a.kind === 'expr') && (a.name === 'class' || a.name === 'style') || a.kind === 'style' || a.kind === 'spread')) {
          report(`${where}: the slot ${part.slot} writes attributes of its own (attrs or role) and the element sets a class, a style or a spread: React merges them with the element's winning, which ${label}'s part does not do the same way. Not converted.`, line);
          return;
        }
        if (element.attrs.some((a) => (a.kind === 'static' || a.kind === 'expr') && a.name === 'data-slot')) {
          report(`${where}: render's element writes its own data-slot, which UI SDK writes for every part (in React the element's wins, in ${label} the part's). Not converted.`, line);
          return;
        }
        const content = el.children.filter((c) => !(c.type === 'text' && !c.value.trim()));
        if (content.length) {
          report(`${where}: the part has children beside render (React renders render's own children and drops these, or uses them only when render has none); write them inside the element. Not converted.`, line);
          return;
        }
      }
      for (const a of el.attrs) {
        if (value && a.kind === 'expr' && a.name === 'render') continue;
        if (a === render || a.kind === 'ref' && (render || value)) {
          if (a.kind === 'ref') report(`${where}: a ref on a part that renders \`render\`'s element: put the ref on that element. Not converted.`, line);
          continue;
        }
        const name = uiSdkReactName(a);
        if (a.kind === 'spread') {
          report(`${where}: a spread on a part ({...${t.isIdentifier(a.expr) ? a.expr.name : 'props'}}) mixes the part's own props with the element's, which morph cannot tell apart; write each prop by name. Not converted.`, line);
          continue;
        }
        if (name === 'children') continue;
        if (name && own?.has(name)) continue;
        if (name && /^(className|style|children)$/.test(name) && a.kind === 'expr' && isFunction(a.expr)) {
          report(`${where}: ${name} is a function of the part's state, which React's parts call and ${label}'s do not take; not converted.`, line);
          continue;
        }
        // a part with an element passes the rest to it (with render, the element is render's: the attribute goes nowhere
        // the map can put it)
        if (tag && !render && !value) {
          if (a.kind === 'ref' && target !== 'angular') {
            report(`${where}: a ref on a part with no \`render\` element holds the ${label} component, not the element; write the element with \`render={<${tag} ref={…} />}\`. Not converted.`, line);
          }
          if (a.kind === 'slotProp') report(`${where}: markup passed as "${a.name}", which is not a prop of the ${part.slot} part; not converted.`, line);
          continue;
        }
        if (!own) {
          // the primitive is imported: Vue and Svelte take any prop as the part's own, as the adapters read the schema
          if (target !== 'angular' && part.slot === 'root' && !render && !value) continue;
          if (target !== 'angular' && (render || value)) continue;
        }
        report(
          render || value
            ? `${where}: "${name ?? a.kind}" is not ${part.slot === 'root' ? 'an option of' : 'a prop of the slot of'} ${p.primitive}, and the part renders \`render\`'s element: put it on that element. Not converted.`
            : `${where}: "${name ?? a.kind}" is not ${part.slot === 'root' ? 'an option of' : 'a prop of the slot of'} ${p.primitive}, and the part renders no element of its own, so it goes nowhere. Not converted.`,
          line,
        );
      }
    });
  }
  if (refused) return;
  info.claimed = true;
  const adapter = ADAPTER[target];
  mod.imports = mod.imports.flatMap((decl) => {
    if (!info.imports.includes(decl)) return [decl];
    if (decl.source.value === UI_SDK_AGENT) {
      const copy = t.cloneNode(decl, false);
      copy.source = t.stringLiteral(`${adapter}/agent`);
      return [copy];
    }
    if (decl.source.value !== UI_SDK_PRIMITIVE) return [decl];
    // Angular makes its own directives in place of createParts and imports what they use (targets/angular/ui-sdk)
    if (target === 'angular') return [];
    const copy = t.cloneNode(decl, false);
    copy.source = t.stringLiteral(`${adapter}/primitive`);
    return [copy];
  });
}

function isFunction(e: t.Expression): boolean {
  const x = unwrapExpr(e);
  return t.isArrowFunctionExpression(x) || t.isFunctionExpression(x);
}

function lineOf(el: ElementNode): number | undefined {
  for (const a of el.attrs) {
    const e = a.kind === 'event' ? a.handler : 'expr' in a ? a.expr : null;
    const line = e?.loc?.start.line;
    if (line) return line;
    if (a.kind === 'slotProp') {
      for (const c of a.children) if (c.type === 'element') {
        const inner = lineOf(c);
        if (inner) return inner;
      }
    }
  }
  return undefined;
}

/** A part's render element on Vue and Svelte: the scope's name is on its `render` slot prop (`uiSdkScope`), the spread of the part's props onto the element is marked `uiSdk` (both survive the copies a target makes of private components' markup). */

/** A name for a part's render props that nothing of the component, its props or its module already takes. */
export function freeUiSdkName(mod: ModuleIR, comp: { bindings: Map<string, unknown>; props: { local: string }[]; propsObject: string | null; moduleNames: Set<string> }, base: string, taken: Set<string>): string {
  const used = (n: string): boolean =>
    taken.has(n) || comp.bindings.has(n) || comp.props.some((p) => p.local === n) || comp.propsObject === n || comp.moduleNames.has(n) || mod.exportedNames.has(n) || mod.uiSdk?.parts.has(n) === true;
  let name = base;
  for (let i = 2; used(name); i++) name = `${base}${i}`;
  taken.add(name);
  return name;
}

/** Each claimed part element of a module with its component, in markup order. */
export function claimedParts(mod: ModuleIR): { comp: ModuleIR['components'][number]; el: ElementNode; info: UiSdkParts; part: UiSdkPart }[] {
  const out: { comp: ModuleIR['components'][number]; el: ElementNode; info: UiSdkParts; part: UiSdkPart }[] = [];
  if (!mod.uiSdk?.claimed) return out;
  for (const comp of mod.components) {
    forEachElement(comp, (el) => {
      const part = el.uiSdk;
      const info = part ? mod.uiSdk?.parts.get(part.parts) : undefined;
      if (part && info && part.slot) out.push({ comp, el, info, part });
    });
  }
  return out;
}

/** Whether a tag names a part of the module's createParts (`MenuParts.Trigger`). */
export function isUiSdkPartTag(mod: ModuleIR | null, tag: string): boolean {
  const root = tag.split('.')[0];
  return !!mod?.uiSdk?.claimed && !!root && tag.includes('.') && mod.uiSdk.parts.has(root);
}

/** The `render` a part is given as a value (`render={root}`), not an element written in place; null when there is none. */
export function renderValueOf(el: ElementNode): t.Expression | null {
  const value = el.attrs.find((a): a is Extract<AttrNode, { kind: 'expr' }> => a.kind === 'expr' && a.name === 'render');
  return value && !el.attrs.some((a) => a.kind === 'slotProp' && a.name === 'render') ? value.expr : null;
}

/**
 * For each element of a component's markup, the parameters of the render functions it sits in (`part={(root) => …}`):
 * the values a render prop hands over, which the element may read (a loop's own names in between hide them).
 */
function renderParamsAt(comp: ComponentIR): Map<ElementNode, Set<string>> {
  const out = new Map<ElementNode, Set<string>>();
  const without = (names: Set<string>, hidden: Iterable<string>): Set<string> => {
    const next = new Set(names);
    for (const n of hidden) next.delete(n);
    return next;
  };
  const walk = (n: TNode, names: Set<string>): void => {
    switch (n.type) {
      case 'element':
        out.set(n, names);
        for (const a of n.attrs) {
          if (a.kind !== 'slotProp') continue;
          const inner = a.render ? new Set([...names, ...a.render.params.flatMap((p) => Object.keys(t.getBindingIdentifiers(p)))]) : names;
          a.children.forEach((c) => walk(c, inner));
        }
        n.children.forEach((c) => walk(c, names));
        return;
      case 'if':
        n.branches.forEach((b) => b.children.forEach((c) => walk(c, names)));
        return;
      case 'slot':
        n.fallback.forEach((c) => walk(c, names));
        return;
      case 'for': {
        const own = [...(n.item ? Object.keys(t.getBindingIdentifiers(n.item)) : []), ...(n.index ? [n.index] : []), ...n.locals.flatMap((l) => Object.keys(t.getBindingIdentifiers(l)))];
        n.children.forEach((c) => walk(c, without(names, own)));
        return;
      }
      case 'fragment':
      case 'keyed':
      case 'presence':
        n.children.forEach((c) => walk(c, names));
        return;
      default:
        return;
    }
  };
  walk(comp.template, new Set());
  for (const f of comp.fragments) walk(f.template, new Set());
  return out;
}
