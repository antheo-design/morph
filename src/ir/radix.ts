import * as t from '@babel/types';
import { lineOf } from './element-line.js';
import type { Diagnostic } from '../types.js';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, TNode } from './model.js';
import { templateExpressions } from '../targets/shared/inline.js';

/**
 * Radix UI primitives, recognised by their import (never by a component's name), and handed to a target that maps them
 * to its own Radix-like library (Vue: reka-ui; Svelte: bits-ui). shadcn/ui's components are thin wrappers over these
 * primitives:
 *
 *   import * as DialogPrimitive from '@radix-ui/react-dialog';      // or: import { Dialog as DialogPrimitive } from 'radix-ui'
 *   <DialogPrimitive.Content data-slot="dialog-content" className={cn(…)} {...props} />
 *
 * `markRadix` records every binding a Radix package gives the module (ModuleIR.radix) and marks each element that renders
 * a Radix part (ElementNode.radix), for every target, additively. `claimRadix` then runs for a target that maps Radix:
 * each element is checked against the target's map (an unmapped part or prop is a located error, never a silent drop),
 * and a binding read only as the tag of mapped parts leaves the module's imports, so the React-library guard no longer
 * refuses it; the target prints the mapped component and imports it itself. A target without a map (Angular, React
 * Native) never claims anything: every Radix import stays refused as `react-library`.
 */

/** The Radix packages a target may map (the part of `@radix-ui/react-<pkg>`, and the unified package's name in kebab case). */
export const RADIX_PACKAGES = ['slot', 'dialog', 'popover', 'dropdown-menu', 'tabs', 'accordion', 'switch', 'checkbox', 'select', 'tooltip', 'slider', 'progress', 'avatar', 'separator', 'label', 'aspect-ratio', 'toggle', 'collapsible', 'radio-group', 'toggle-group', 'alert-dialog', 'hover-card', 'scroll-area', 'direction', 'context-menu', 'menubar', 'navigation-menu'] as const;

/** One local name bound to a Radix package or to one of its parts. */
export interface RadixBinding {
  /** the local name (`DialogPrimitive`, `Root`) */
  local: string;
  /** the package, kebab case (`dialog`, `dropdown-menu`), for any Radix package (mapped or not) */
  pkg: string;
  /** the part the binding is (`Root`), or null when it is the whole package (`DialogPrimitive.Content` names the part) */
  part: string | null;
  /** the import's source as written */
  source: string;
  line?: number;
}

export interface RadixModuleInfo {
  /** by local name */
  bindings: Map<string, RadixBinding>;
}

/** The Radix part an element renders: `<DialogPrimitive.Content>` → { pkg: 'dialog', part: 'Content' }. */
export interface RadixPart {
  pkg: string;
  part: string;
}

declare module './model.js' {
  interface ModuleIR {
    /** the bindings Radix packages give the module (ir/radix); unset when it imports none */
    radix?: RadixModuleInfo;
  }
  interface ElementNode {
    /** the Radix part this element renders (ir/radix); unset for anything else */
    radix?: RadixPart;
  }
}

/** A React prop the target drops, with the reason the drop is harmless (it changes nothing the user can see or do). */
export interface RadixDrop {
  drop: true;
  why: string;
}

/**
 * One Radix part in a target's library. `props`: each React prop the map covers, by its React name, to the target's prop
 * name (or a harmless drop). `events`: each React callback prop to the target's event (`onOpenChange` → `update:open`).
 * `element`: the part renders a DOM element and passes any other attribute and DOM event to it (Radix spreads the rest
 * onto the element, as the targets' parts do), so `className`, `data-*`, `aria-*`, `id`, DOM attributes and DOM events
 * are passed through as they are; a part without one (Root, Portal) refuses any prop its map does not name.
 * `asChild`: the target's name of Radix's `asChild` (Vue `as-child`), when the part takes it.
 */
export interface RadixPartMap {
  /** the target package (`reka-ui`) */
  from: string;
  /** the exported component (`DialogRoot`) */
  name: string;
  props: Record<string, string | RadixDrop>;
  events: Record<string, string>;
  element: boolean;
  asChild?: string;
  /** a documented difference that leaves the output correct (a data-* attribute Radix sets and the target does not, say) */
  notes?: string[];
  /**
   * Radix focuses the part itself on a left mouse press, before anything else (Tabs.Trigger: `currentTarget.focus()`,
   * so the tab shows its focus-visible ring after a click), and the target's part does not: the target adds that focus.
   */
  pressFocus?: boolean;
  /**
   * React callbacks (keys of `events`) whose target event may carry `undefined` where Radix always passes a value
   * (reka's Slider `update:modelValue` is `number[] | undefined`, Radix's `onValueChange` takes `number[]`): the
   * target calls the callback only with a value, which is every call React makes.
   */
  definedPayload?: string[];
}

/** A target's map of Radix: the packages it maps and each part's counterpart (undefined: no counterpart). */
export interface RadixTarget {
  /** the target's display name, for messages (`Vue`) */
  label: string;
  /** the library the parts come from, for messages (`reka-ui`) */
  library: string;
  packages: ReadonlySet<string>;
  /**
   * Why a package the target leaves out of `packages` is refused, when the target says (a mapped package whose browser
   * proof has not passed): claimRadix says it once per package, at its first element.
   */
  refusal?(pkg: string): string | undefined;
  mapRadixPart(pkg: string, part: string): RadixPartMap | undefined;
  /**
   * The target library's name of a CSS variable Radix sets on a part (`--radix-select-trigger-width` →
   * `--reka-select-trigger-width`), which shadcn's classes read (`min-w-(--radix-select-trigger-width)`); undefined when
   * the library sets none.
   */
  cssVariable(name: string): string | undefined;
}

/** The Radix package an import source names (`@radix-ui/react-dropdown-menu` → `dropdown-menu`), or null. */
export function radixPackageOf(source: string): string | null {
  const m = /^@radix-ui\/react-([a-z][a-z-]*)$/.exec(source);
  return m?.[1] ?? null;
}

/** `DropdownMenu` → `dropdown-menu` (the unified package's export names a package in Pascal case). */
export function radixPackageNamed(name: string): string {
  return name.replace(/[A-Z]/g, (c, i: number) => (i ? '-' : '') + c.toLowerCase());
}

/**
 * A part by its short name: each Radix package exports its parts twice (`Root` and `Dialog`, `Content` and
 * `DialogContent`), and the long form is the package's name followed by the short one (the package's own name alone is
 * its Root).
 */
export function radixPartNamed(pkg: string, name: string): string {
  const prefix = pkg.replace(/(^|-)([a-z])/g, (_, _dash: string, c: string) => c.toUpperCase());
  if (name === prefix) return 'Root';
  return name.startsWith(prefix) && /^[A-Z]/.test(name.slice(prefix.length)) ? name.slice(prefix.length) : name;
}

function bindingsOf(mod: ModuleIR): Map<string, RadixBinding> {
  const out = new Map<string, RadixBinding>();
  for (const decl of mod.imports) {
    if (decl.importKind === 'type') continue;
    const source = decl.source.value;
    const pkg = radixPackageOf(source);
    if (!pkg && source !== 'radix-ui') continue;
    const line = decl.loc?.start.line;
    for (const s of decl.specifiers) {
      if (t.isImportSpecifier(s) && s.importKind === 'type') continue;
      const imported = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : null;
      const base = { local: s.local.name, source, ...(line ? { line } : {}) };
      if (pkg) {
        // `import * as DialogPrimitive`: the package; `import { Root }`: a part; a default import names nothing of Radix
        if (t.isImportNamespaceSpecifier(s)) out.set(s.local.name, { ...base, pkg, part: null });
        else if (imported) out.set(s.local.name, { ...base, pkg, part: radixPartNamed(pkg, imported) });
      } else if (imported && /^[A-Z]/.test(imported)) {
        // `import { Dialog as DialogPrimitive } from 'radix-ui'`: the package, its parts read as members
        out.set(s.local.name, { ...base, pkg: radixPackageNamed(imported), part: null });
      }
    }
  }
  return out;
}

/** The part a tag names through the module's Radix bindings (`DialogPrimitive.Content`, `Root`), or null. */
function partOfTag(tag: string, bindings: Map<string, RadixBinding>): RadixPart | null {
  const [root, member, ...more] = tag.split('.');
  const b = root ? bindings.get(root) : undefined;
  if (!b || more.length) return null;
  if (b.part === null) return member ? { pkg: b.pkg, part: radixPartNamed(b.pkg, member) } : null;
  return member ? null : { pkg: b.pkg, part: b.part };
}

/** Calls `visit` on every element of a component's markup (fragments and markup passed as props included). */
export function forEachElement(comp: ComponentIR, visit: (el: ElementNode) => void): void {
  forEachNode(comp, (n) => {
    if (n.type === 'element') visit(n);
  });
}

/** Calls `visit` on everything in a component's markup, as forEachElement does on its elements. */
export function forEachNode(comp: ComponentIR, visit: (node: TNode) => void): void {
  const walk = (n: TNode): void => {
    visit(n);
    switch (n.type) {
      case 'element':
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
        n.children.forEach(walk);
        return;
      case 'if':
        for (const b of n.branches) b.children.forEach(walk);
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
  walk(comp.template);
  for (const f of comp.fragments) walk(f.template);
}

/** Records the module's Radix bindings and marks each element that renders a Radix part. Runs for every target. */
export function markRadix(mod: ModuleIR): void {
  const bindings = bindingsOf(mod);
  if (!bindings.size) return;
  mod.radix = { bindings };
  for (const comp of mod.components) {
    forEachElement(comp, (el) => {
      if (!el.component) return;
      const part = partOfTag(el.tag, bindings);
      if (part) el.radix = part;
    });
  }
}

/** The Radix part an element renders, when it renders one (set by markRadix). */
export function radixPartOf(el: ElementNode): RadixPart | undefined {
  return el.radix;
}

/** Attributes every element part passes to its element as they are. */
function passesThrough(name: string): boolean {
  return name === 'class' || name === 'id' || name === 'key' || name === 'style' || name === 'role' || name === 'tabIndex' || name === 'title' || name === 'dir' || /^(data|aria)-/.test(name);
}

/** The name an attribute has in React (the IR renames `className` to `class`). */
function reactName(a: AttrNode): string | null {
  if (a.kind === 'event') return a.react;
  if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' || a.kind === 'slotProp') return a.name === 'class' ? 'className' : a.name;
  return null;
}

/**
 * For a target that maps Radix: checks every Radix element of the module against the map and claims each binding that
 * is read only as the tag of mapped parts (its import leaves `mod.imports`; the target imports the mapped components).
 * Diagnostics: `react-library` (error) for a package or part the target does not map, `radix-prop` (error) for a prop or
 * handler its map does not cover. A binding with any refused or unmapped use is not claimed, so the React-library guard
 * still refuses its import and stubs it.
 */
export function claimRadix(mod: ModuleIR, map: RadixTarget, diagnostics: Diagnostic[], target: Diagnostic['target']): void {
  const info = mod.radix;
  if (!info) return;
  const refused = new Set<string>();
  const used = new Set<string>();
  const saidRefusal = new Set<string>();
  const report = (code: string, message: string, line: number | undefined): void => {
    diagnostics.push({ code, severity: 'error', message, file: mod.file, ...(target ? { target } : {}), ...(line ? { line } : {}) });
  };
  for (const comp of mod.components) {
    forEachElement(comp, (el) => {
      const part = el.radix;
      if (!part) return;
      const local = el.tag.split('.')[0] ?? el.tag;
      used.add(local);
      const binding = info.bindings.get(local);
      const line = lineOf(el) ?? binding?.line;
      const where = `<${el.tag}> (Radix ${part.pkg} ${part.part})`;
      if (!map.packages.has(part.pkg)) {
        refused.add(local);
        // Slot is converted where a component picks it by asChild (ir/as-child), never as a tag of its own
        const refusal = map.refusal?.(part.pkg);
        const first = refusal !== undefined && !saidRefusal.has(part.pkg);
        if (first) saidRefusal.add(part.pkg);
        const why =
          part.pkg === 'slot'
            ? `Radix's Slot rendered as a tag (it merges its props onto its one child at run time) has no ${map.label} counterpart; morph converts Slot only where a component picks it by asChild (\`const Comp = asChild ? Slot.Root : 'button'\`); not converted.`
            : first
              ? `the Radix package ${part.pkg} is not converted to ${map.library}: ${refusal}.`
              : `the Radix package ${part.pkg} has no ${map.label} counterpart in morph's map of ${map.library}; not converted.`;
        report('react-library', `${where}: ${why}`, line);
        return;
      }
      const mapped = map.mapRadixPart(part.pkg, part.part);
      if (!mapped) {
        refused.add(local);
        report('react-library', `${where}: ${map.library} has no counterpart of this part; not converted.`, line);
        return;
      }
      for (const a of el.attrs) {
        const name = reactName(a);
        if (a.kind === 'spread' || a.kind === 'ref' || a.kind === 'style' || name === null) continue;
        if (name === 'asChild') {
          if (mapped.asChild) continue;
          refused.add(local);
          report('radix-prop', `${where}: asChild has no ${map.label} counterpart on ${mapped.name}; not converted.`, line);
          continue;
        }
        if (name === 'children' || name in mapped.props || (a.kind === 'event' && name in mapped.events)) continue;
        // a part without an element (Root, Portal, Provider) puts a data-* attribute nowhere in React either
        if (!mapped.element && a.kind !== 'event' && /^data-/.test(name)) continue;
        if (mapped.element && (passesThrough(name) || (a.kind === 'event' && !isRadixHandler(name)) || (a.kind !== 'event' && !/^on[A-Z]/.test(name) && /^[a-z]/.test(name) && !RADIX_ONLY_PROP.test(name)))) continue;
        refused.add(local);
        report('radix-prop', `${where}: "${name}" is not covered by morph's map of ${mapped.name} (${map.library}); not converted rather than dropped.`, line);
      }
    });
  }
  // a binding read anywhere but as a tag (a value, `Primitive.Root.displayName`) keeps its import and its refusal
  const claimed = [...used].filter((l) => !refused.has(l) && !readOutsideTags(mod, l));
  if (!claimed.length) return;
  renameCssVariables(mod, map, diagnostics, target);
  const gone = new Set(claimed);
  mod.imports = mod.imports.flatMap((decl) => {
    if (!info.bindings.size || decl.importKind === 'type') return [decl];
    const kept = decl.specifiers.filter((s) => !gone.has(s.local.name));
    if (kept.length === decl.specifiers.length) return [decl];
    if (!kept.length) return [];
    const copy = t.cloneNode(decl, false);
    copy.specifiers = kept;
    return [copy];
  });
}

/**
 * Radix's CSS variables in the module's strings (class names such as `max-h-(--radix-select-content-available-height)`)
 * become the target library's (`--reka-…`), which sets the same values on the same parts. A Radix variable the library
 * does not set stays as written, with a warning: what reads it falls back as it would with no Radix at all.
 */
function renameCssVariables(mod: ModuleIR, map: RadixTarget, diagnostics: Diagnostic[], target: Diagnostic['target']): void {
  const missing = new Set<string>();
  const rename = (text: string): string =>
    text.replace(/--radix-[a-z][a-z-]*[a-z]/g, (name) => {
      const to = map.cssVariable(name);
      if (to === undefined) missing.add(name);
      return to ?? name;
    });
  const visit = (root: t.Node): void => {
    t.traverseFast(root, (n) => {
      if (t.isStringLiteral(n) && n.value.includes('--radix-')) n.value = rename(n.value);
      else if (t.isTemplateElement(n) && n.value.raw.includes('--radix-')) n.value = { raw: rename(n.value.raw), cooked: n.value.cooked === null || n.value.cooked === undefined ? n.value.cooked : rename(n.value.cooked) };
    });
  };
  for (const stmt of mod.moduleBody) visit(stmt);
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      for (const value of Object.values(item)) {
        if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) visit(v);
        if (t.isNode(value)) visit(value);
      }
    }
  }
  for (const comp of mod.components) {
    for (const root of [comp.template, ...comp.fragments.map((f) => f.template)]) for (const e of templateExpressions(root)) visit(e);
    forEachElement(comp, (el) => {
      for (const a of el.attrs) if (a.kind === 'static' && a.value.includes('--radix-')) a.value = rename(a.value);
    });
  }
  for (const name of missing) {
    diagnostics.push({ code: 'radix-css-var', severity: 'warning', message: `${name} is a CSS variable Radix sets that ${map.library} does not: what reads it is left as written and gets no value in ${map.label}.`, file: mod.file, ...(target ? { target } : {}) });
  }
}

/**
 * Radix's own callback props on a part (`onEscapeKeyDown`, `onPointerDownOutside`, `onOpenAutoFocus`, `onValueChange`):
 * not DOM events, so passing one through to the element would silently do nothing; each must be mapped.
 */
function isRadixHandler(name: string): boolean {
  return /^on(Open|Close)AutoFocus$|^onEscapeKeyDown$|^onPointerDownOutside$|^onFocusOutside$|^onInteractOutside$|^on\w+Change$|^onSelect$|^onValueCommit$|^onLoadingStatusChange$|^onEntryFocus$/.test(name);
}

/** Radix props that change behaviour (not DOM attributes): each must be in the map, or it is refused. */
const RADIX_ONLY_PROP = /^(forceMount|loop|side|sideOffset|align|alignOffset|avoidCollisions|collisionPadding|collisionBoundary|updatePositionStrategy|container|nonce|getValueLabel|sticky|hideWhenDetached|position|disableOutsidePointerEvents|trapFocus|modal|orientation|activationMode|collapsible|textValue|delayDuration|skipDelayDuration|disableHoverableContent|decorative|delayMs|inverted|minStepsBetweenThumbs|arrowPadding|ratio|pressed|defaultPressed|rovingFocus|value|defaultValue|checked|defaultChecked|open|defaultOpen|disabled|required|name|type|dir|max|min|step)$/;

/** Whether the module reads a name anywhere but as an element's tag: its statements, script items or markup values. */
function readOutsideTags(mod: ModuleIR, name: string): boolean {
  let found = false;
  const lookValue = (root: t.Node): void => {
    // types (`ComponentProps<typeof DialogPrimitive.Root>`) are mapped where they are used, not read as values
    const strip = (n: t.Node): boolean => n.type.startsWith('TS') && n.type !== 'TSAsExpression' && n.type !== 'TSNonNullExpression' && n.type !== 'TSSatisfiesExpression';
    const walk = (n: t.Node): void => {
      if (found || strip(n)) return;
      if (t.isIdentifier(n, { name }) || t.isJSXIdentifier(n, { name })) {
        found = true;
        return;
      }
      for (const key of t.VISITOR_KEYS[n.type] ?? []) {
        if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'typeArguments') continue;
        const value: unknown = Reflect.get(n, key);
        for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) walk(child);
      }
    };
    walk(root);
  };
  for (const stmt of mod.moduleBody) lookValue(stmt);
  for (const fn of [...mod.components, ...mod.hooks]) {
    for (const item of fn.items) {
      for (const value of Object.values(item)) {
        if (Array.isArray(value)) for (const v of value) if (t.isNode(v)) lookValue(v);
        if (t.isNode(value)) lookValue(value);
      }
    }
  }
  for (const comp of mod.components) for (const root of [comp.template, ...comp.fragments.map((f) => f.template)]) for (const e of templateExpressions(root)) lookValue(e);
  return found;
}
