import * as t from '@babel/types';
import { lineOf } from '../../../ir/element-line.js';
import { parseExpression } from '@babel/parser';
import type { AttrNode, ComponentIR, ElementNode, ModuleIR, PropDecl, TNode } from '../../../ir/model.js';
import { isBlankText } from '../../../ir/walk.js';
import { forEachElement, type RadixBinding } from '../../../ir/radix.js';
import { unwrap } from '../../../ir/lower.js';
import { domAttributeName } from '../../../ir/dom.js';
import type { WebContext } from '../../shared/module.js';
import type { BitsPartMap, SynthPart } from './part.js';
import { BITS_GATED, BITS_REFUSED, SVELTE_PACKAGES as BITS_PACKAGES, bitsPartName } from './packages.js';
// M3: Radix packages morph writes itself (headless cores), imported from the conversion's barrel
import { DIRECTION_ROOTS, HELPER_CORES, READS_DIRECTION, SVELTE_CORES, SVELTE_CORES_FILE, useSvelteCorePackage, type SvelteCore } from './cores/index.js';
import { OUTPUT_IMPORTS } from '../../shared/module.js';
import { resolveLocal } from '../../../analyzer/deps.js';

/**
 * Prints claimed Radix parts (ir/radix) as bits-ui's, before the Svelte emitter runs: each element's tag becomes the
 * bits-ui part (`<SwitchPrimitive.Root>` stays `<SwitchPrimitive.Root>`, its namespace now imported from bits-ui), its
 * props and callbacks take bits-ui's names, Radix's controlled state its controlled form, `asChild` the `child` snippet,
 * a ref `bind:ref`; the module imports the namespaces it uses from bits-ui, and props typed as a Radix part's props are
 * typed as bits-ui's. Anything the map cannot say exactly is a located diagnostic.
 */
export function prepareSvelteRadix(mod: ModuleIR, ctx: WebContext): void {
  const info = mod.radix;
  if (!info) return;
  refuse(mod, ctx);
  const remaining =new Set(mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name)));
  // a binding claimRadix kept in the imports was refused, and the React-library guard has since replaced it with a
  // placeholder the module body declares: its elements stay as they are (stubbed, reported)
  const declared = new Set(mod.moduleBody.flatMap((s) => Object.keys(t.getOuterBindingIdentifiers(s))));
  const claimed = new Map([...info.bindings].filter(([local]) => !remaining.has(local) && !declared.has(local)));
  if (!claimed.size) return;
  const taken = new Set<string>([...mod.moduleJsx.moduleNames, ...remaining, ...mod.components.map((c) => c.name), ...mod.hooks.map((h) => h.name), ...mod.components.flatMap((c) => [...c.bindings.keys()])]);
  const run = new RadixRun(mod, ctx, claimed, taken);
  for (const comp of mod.components) run.component(comp);
  for (const comp of mod.components) run.callers(comp);
  // (M3: a core part rendered as the one child of a component's Slot takes the Slot's props)
  for (const comp of mod.components) slotOverCore(mod, comp, ctx);
  run.finishTypes();
  run.addImports();
}

/**
 * M3: `<Button asChild><AlertDialogPrimitive.Cancel {...props} /></Button>`, where Button renders Radix's Slot (its
 * asChild prop, ir/as-child) and its one child is a part of a core that takes a Slot's props (SvelteCore.slot): the
 * part becomes Button's `child` snippet and is given the props Button passes it as `slotProps`, which the core merges
 * under its own as Radix's Slot does (its own win, class names and styles joined, both handlers run). The component may
 * be of this file or imported by name from another file of the conversion (shadcn's Button).
 */
/** The component a local name imports by name from another file of the conversion, when it is one. */
function importedComponent(mod: ModuleIR, local: string, ctx: WebContext): ComponentIR | undefined {
  for (const decl of mod.imports) {
    for (const s of decl.specifiers) {
      if (!t.isImportSpecifier(s) || s.local.name !== local) continue;
      const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const file = resolveLocal(ctx.sourceFile, decl.source.value, ctx.project);
      return file ? ctx.moduleOf?.(file)?.components.find((c) => c.name === imported) : undefined;
    }
  }
  return undefined;
}

function slotOverCore(mod: ModuleIR, comp: ComponentIR, ctx: WebContext): void {
  forEachElement(comp, (el) => {
    if (!el.component || el.radix) return;
    const receiver = mod.components.find((c) => c.name === el.tag) ?? importedComponent(mod, el.tag, ctx);
    const key = receiver?.asChildProp;
    if (!key || el.attrs.some((a) => a.kind === 'slotProp' && a.name === 'child')) return;
    const flag = el.attrs.find((a) => (a.kind === 'bool' || a.kind === 'expr') && a.name === key);
    if (!flag || (flag.kind === 'expr' && !t.isBooleanLiteral(unwrap(flag.expr), { value: true }))) return;
    const content = el.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    const only = content[0];
    if (content.length !== 1 || only?.type !== 'element' || !only.radix) return;
    const core = SVELTE_CORES[only.radix.pkg];
    const name = bitsPartName(only.radix.pkg, only.radix.part);
    const part = name ? core?.parts[name] : undefined;
    if (!core?.core.slot || !part?.asChild) return;
    let local = 'slotProps';
    for (let i = 2; comp.bindings.has(local) || comp.props.some((p) => p.local === local); i++) local = `slotProps${i}`;
    only.attrs.unshift({ kind: 'expr', name: 'slotProps', expr: t.identifier(local) });
    const param = t.objectPattern([t.objectProperty(t.identifier('props'), t.identifier(local), false, false)]);
    param.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('props'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()]))))]));
    el.attrs.push({ kind: 'slotProp', name: 'child', children: [only], render: t.arrowFunctionExpression([param], t.nullLiteral()) });
    el.children = [];
  });
}

/**
 * A package bits-ui's parts cannot convert exactly (BITS_REFUSED): claimRadix has refused each of its elements, and this
 * says why, once per package, at its first element.
 */
function refuse(mod: ModuleIR, ctx: WebContext): void {
  const said = new Set<string>();
  for (const comp of mod.components) {
    forEachElement(comp, (el) => {
      const pkg = el.radix?.pkg;
      if (!pkg || said.has(pkg)) return;
      const why = BITS_REFUSED[pkg] ?? BITS_GATED[pkg];
      if (!why) return;
      said.add(pkg);
      const line = lineOf(el) ?? mod.radix?.bindings.get(el.tag.split('.')[0] ?? el.tag)?.line;
      ctx.diagnostics.push({ code: 'react-library', severity: 'error', message: `<${el.tag}> (Radix ${pkg}): ${why}. Not converted.`, file: ctx.sourceRel, target: 'svelte', ...(line ? { line } : {}) });
    });
  }
}

const LAYER = 'bits-ui';

/** Components that spread their rest props onto a bits-ui part taking the `child` snippet: a caller's `child` reaches it. */
const childForwarders = new WeakSet<ComponentIR>();

/** Whether a component passes a `child` snippet its caller gives on to a bits-ui part (see RadixRun.callers). */
export function passesBitsChild(comp: ComponentIR): boolean {
  return childForwarders.has(comp);
}

interface Located {
  el: ElementNode;
  pkg: string;
  /** the Radix part's own name (`Root`), its long alias resolved */
  part: string;
  map: BitsPartMap;
  binding: RadixBinding;
}

class RadixRun {
  /** bits-ui namespace → the local name the module imports it under */
  private readonly locals = new Map<string, string>();
  /** namespace bindings (`import * as SwitchPrimitive`) keep their name: bits-ui's namespace is imported under it */
  private readonly aliases = new Map<string, string>();

  constructor(
    private readonly mod: ModuleIR,
    private readonly ctx: WebContext,
    private readonly claimed: Map<string, RadixBinding>,
    private readonly taken: Set<string>,
  ) {}

  private warn(code: string, message: string, severity: 'error' | 'warning' | 'info', line?: number): void {
    this.ctx.diagnostics.push({ code, severity, message, file: this.ctx.sourceRel, target: 'svelte', ...(line ? { line } : {}) });
  }

  /** The local name bits-ui's namespace `ns` is read by, for a binding (a namespace binding keeps its own name). */
  private nsLocal(ns: string, binding: RadixBinding): string {
    if (binding.part === null) {
      this.aliases.set(binding.local, ns);
      return binding.local;
    }
    return this.ownLocal(ns);
  }

  /** The local name of a namespace the source has no name for. */
  private ownLocal(ns: string): string {
    const known = this.locals.get(ns);
    if (known) return known;
    let local = ns;
    for (let i = 2; this.taken.has(local); i++) local = i === 2 ? `Bits${ns}` : `Bits${ns}${i}`;
    this.taken.add(local);
    this.locals.set(ns, local);
    return local;
  }

  addImports(): void {
    const pairs: [local: string, ns: string][] = [...this.aliases, ...[...this.locals].map(([ns, local]): [string, string] => [local, ns])];
    // M3: a namespace of a core comes from the conversion's barrel (cores/core.ts), written because it is used here
    const cores = new Map([...Object.entries(SVELTE_CORES).map(([pkg, c]): [string, SvelteCore] => [pkg, c.core]), ...Object.entries(HELPER_CORES)].map(([pkg, core]) => [core.ns, { pkg, core }]));
    const specifiers = pairs.filter(([, ns]) => !cores.has(ns)).map(([local, ns]) => t.importSpecifier(t.identifier(local), t.identifier(ns)));
    if (specifiers.length) this.mod.imports.push(t.importDeclaration(specifiers, t.stringLiteral(LAYER)));
    const own = pairs.filter(([, ns]) => cores.has(ns));
    if (!own.length) return;
    for (const [, ns] of own) {
      const c = cores.get(ns);
      if (c) useSvelteCorePackage(this.ctx.diagnostics, c.pkg);
    }
    const barrel = this.ctx.helperPath?.(SVELTE_CORES_FILE) ?? SVELTE_CORES_FILE;
    const decl = t.importDeclaration(own.map(([local, ns]) => t.importSpecifier(t.identifier(local), t.identifier(ns))), t.stringLiteral(barrel));
    // each component file imports the barrel by its own path (shared/module: OUTPUT_IMPORTS)
    OUTPUT_IMPORTS.set(decl, barrel);
    this.mod.imports.push(decl);
  }

  private locate(el: ElementNode): Located | null {
    const r = el.radix;
    if (!r) return null;
    const local = el.tag.split('.')[0] ?? el.tag;
    const binding = this.claimed.get(local);
    const part = bitsPartName(r.pkg, r.part);
    const map = part ? BITS_PACKAGES[r.pkg]?.parts[part] : undefined;
    if (!binding || !part || !map) return null;
    return { el, pkg: r.pkg, part, map, binding };
  }

  component(comp: ComponentIR): void {
    const found: Located[] = [];
    forEachElement(comp, (el) => {
      const at = this.locate(el);
      if (at) found.push(at);
    });
    if (!found.length) return;
    this.types(comp);
    // synthesised parts first: their parents give them their snippet's values
    const synth = found.filter((f) => f.map.synth || f.map.synthIn);
    for (const f of found) if (!f.map.synth && !f.map.synthIn) this.element(comp, f, synth);
    for (const s of synth) {
      if (this.placed.has(s.el)) continue;
      const parents = s.map.synth ? [s.map.synth.parent] : Object.keys(s.map.synthIn ?? {});
      this.warn('react-library', `<${s.el.tag}> (Radix ${s.pkg} ${s.part}) shows its parent's state, which bits-ui gives only inside the parent's own markup: it must sit inside its ${parents.join(' or ')} in the same component. Not converted.`, 'error', lineOf(s.el) ?? s.binding.line);
    }
  }

  private readonly placed = new Set<ElementNode>();

  /** A Radix part's element, rewritten in place as bits-ui's. */
  private element(comp: ComponentIR, at: Located, synth: Located[]): void {
    const { el, map } = at;
    if (map.plain) {
      this.plain(at, map.plain);
      return;
    }
    const ns = BITS_PACKAGES[at.pkg]?.ns ?? '';
    const member = map.name.split('.')[1] ?? 'Root';
    el.tag = `${map.ns ? this.ownLocal(map.ns) : this.nsLocal(ns, at.binding)}.${member}`;
    const where = `<${el.tag}> (Radix ${at.pkg} ${at.part})`;
    const line = lineOf(el) ?? at.binding.line;
    if (map.radixArrow) {
      this.arrow(el, where, line);
      return;
    }
    const stateNames = statePairs(map);
    const values = new Map<string, Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>>();
    const changes = new Map<string, t.Expression>();
    const attrs: AttrNode[] = [];
    let asChild = false;
    for (const a of el.attrs) {
      if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') {
        if (a.name === 'asChild') {
          const literal = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr)));
          const on = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr), { value: true }));
          if (!literal) this.warn('radix-prop', `${where}: asChild is decided at run time (${a.kind === 'expr' ? 'an expression' : 'a string'}); bits-ui's form is a \`child\` snippet written in the markup. Not converted.`, 'error', line);
          asChild = on;
          continue;
        }
        const to = map.props[a.name];
        // a part with no element of its own (Root, Portal): Radix reads its own props only, so a data-* or aria-*
        // attribute given to it reaches nothing in React either (shadcn's `data-slot="dialog"`)
        if (to === undefined && !map.element && /^(data|aria)-/.test(a.name)) continue;
        if (to === undefined) {
          // an attribute the part passes to its element: the DOM's name for React's (`htmlFor` → `for`)
          attrs.push(map.element ? { ...a, name: domName(a.name) } : a);
          continue;
        }
        if (typeof to !== 'string') {
          this.dropped(at, a, to.why, where, line);
          continue;
        }
        if (stateNames.has(a.name)) {
          values.set(a.name, a);
          continue;
        }
        attrs.push({ ...a, name: to });
        continue;
      }
      if (a.kind === 'event') {
        const to = map.events[a.react];
        if (to === undefined) {
          attrs.push(a);
          continue;
        }
        if (stateNames.has(a.react)) changes.set(a.react, a.handler);
        // a bits-ui callback prop, by its name as written (`onSelect` would otherwise print as the DOM's `onselect`)
        else attrs.push({ kind: 'expr', name: to, expr: a.handler });
        continue;
      }
      if (a.kind === 'ref') {
        const ref = this.ref(comp, a.expr);
        if (ref) attrs.push(ref);
        else this.warn('radix-prop', `${where}: this ref is not converted (bits-ui hands a part's element to \`bind:ref\`, which takes an element ref of the component).`, 'error', line);
        continue;
      }
      attrs.push(a);
    }
    attrs.push(...this.state(comp, at, values, changes, attrs));
    this.radixDefaults(comp, at, attrs, where, line);
    if (map.pressFocus) pressFocus(attrs);
    if (map.noFocus) this.noFocus(attrs, where, line);
    if (map.radixStyle) this.radixStyle(attrs, map.radixStyle, where, line);
    if (restSpread(comp, attrs) && !this.forwarders.has(comp.name)) {
      this.forwarders.set(comp.name, { comp, at });
      if (map.asChild) childForwarders.add(comp);
    }
    if (map.cssVars) {
      const style = Object.entries(map.cssVars).map(([radix, bits]) => `${radix}: var(${bits})`).join('; ');
      if (attrs.some((a) => a.kind === 'style' || ((a.kind === 'static' || a.kind === 'expr') && a.name === 'style'))) this.warn('radix-data', `${where}: Radix sets ${Object.keys(map.cssVars).join(', ')} on this part, bits-ui ${Object.values(map.cssVars).join(', ')}; the part has a style of its own, so the Radix names are not given (a class reading them reads nothing).`, 'warning', line);
      else attrs.push({ kind: 'static', name: 'style', value: style });
    }
    this.dataDiffers(at, attrs, where, line);
    this.collapsible(at, el.attrs, where, line);
    if (map.differs) this.warn('radix-behaviour', `${where}: ${map.differs}.`, 'warning', line);
    el.attrs = attrs;
    // (M3: a part that writes the DirectionProvider's direction as its root's dir)
    this.direction(comp, at, where, line);
    this.anchored(comp, at);
    if (asChild) this.asChild(el, where, line);
    // a synthesised child part (Checkbox.Indicator) under this one: the children become bits-ui's `children` snippet
    const mine = synth.filter((s) => synthSpec(s.map, at.part) && s.pkg === at.pkg && contains(el, s.el));
    const spec = mine[0] ? synthSpec(mine[0].map, at.part) : undefined;
    if (spec?.fromProps) this.fromParent(comp, el, mine, attrs);
    else if (spec) this.synthesise(comp, el, mine, attrs, spec);
  }

  private readonly saidDirection = new Set<string>();

  /**
   * M3: in a file that renders Radix's DirectionProvider (the direction core), a bits-ui part whose Radix counterpart
   * writes the direction as its root's `dir` attribute (DIRECTION_ROOTS) is rendered inside the core's Consumer, which
   * reads the provider's direction where it is rendered and gives it to the part as its `dir` (the part's own dir, else
   * the provider's, else ltr, as Radix's useDirection). Any other bits-ui part whose Radix counterpart reads the
   * direction does not get it: said once per package.
   */
  private direction(comp: ComponentIR, at: Located, where: string, line: number | undefined): void {
    const provider = [...this.claimed.values()].find((b) => b.pkg === 'direction');
    if (!provider || at.map.core) return;
    if (DIRECTION_ROOTS[at.pkg] !== at.part) {
      // (a part of a package whose root takes the direction, as an item does through its root, is not said)
      if (READS_DIRECTION.includes(at.pkg) && !Object.hasOwn(DIRECTION_ROOTS, at.pkg) && !this.saidDirection.has(at.pkg)) {
        this.saidDirection.add(at.pkg);
        this.warn('radix-behaviour', `${where}: Radix's ${at.pkg} reads the DirectionProvider's dir; bits-ui's part follows the page's direction instead, so the provider's dir does not reach it.`, 'warning', line);
      }
      return;
    }
    const el = at.el;
    const ns = this.nsLocal('Direction', provider);
    let local = 'radixDir';
    for (let i = 2; comp.bindings.has(local) || this.taken.has(local); i++) local = `radixDir${i}`;
    this.taken.add(local);
    const own = el.attrs.filter((a) => (a.kind === 'static' || a.kind === 'expr') && a.name === 'dir');
    el.attrs = [{ kind: 'expr', name: 'dir', expr: t.identifier(local) }, ...el.attrs.filter((a) => !own.includes(a))];
    const param = t.objectPattern([t.objectProperty(t.identifier('dir'), t.identifier(local), false, false)]);
    const consumer: ElementNode = {
      type: 'element',
      tag: `${ns}.Consumer`,
      component: true,
      motion: null,
      attrs: [...own, { kind: 'slotProp', name: 'children', children: [el], render: t.arrowFunctionExpression([param], t.nullLiteral()) }],
      children: [],
    };
    this.wrap(comp, el, consumer);
  }

  /** Whether the file renders Radix's Popover.Anchor. */
  private hasAnchor: boolean | null = null;

  /**
   * In a file with a Popover.Anchor, its popovers' roots stand in the scope that holds the anchor's element, and their
   * contents are given that element (cores/popover-anchor). A file without one is written as if there were no such part.
   */
  private anchored(comp: ComponentIR, at: Located): void {
    if (at.pkg !== 'popover' || (at.part !== 'Root' && at.part !== 'Content')) return;
    if (this.hasAnchor === null) {
      let found = false;
      for (const c of this.mod.components) forEachElement(c, (el) => void (found ||= el.radix?.pkg === 'popover' && bitsPartName('popover', el.radix.part) === 'Anchor'));
      this.hasAnchor = found;
    }
    if (!this.hasAnchor) return;
    const ns = this.ownLocal('PopoverAnchor');
    const holder = (tag: string): ElementNode => ({ type: 'element', tag: `${ns}.${tag}`, component: true, motion: null, attrs: [], children: [] });
    if (at.part === 'Root') {
      this.wrap(comp, at.el, { ...holder('Scope'), children: [at.el] });
      return;
    }
    let local = 'anchor';
    for (let i = 2; comp.bindings.has(local) || comp.props.some((p) => p.local === local) || this.taken.has(local); i++) local = `anchor${i}`;
    this.taken.add(local);
    at.el.attrs.unshift({ kind: 'expr', name: 'customAnchor', expr: t.identifier(local) });
    const param = t.objectPattern([t.objectProperty(t.identifier('anchor'), t.identifier(local), false, local === 'anchor')]);
    this.wrap(comp, at.el, { ...holder('Consumer'), attrs: [{ kind: 'slotProp', name: 'children', children: [at.el], render: t.arrowFunctionExpression([param], t.nullLiteral()) }] });
  }

  /** Puts an element that holds a part in the part's place. */
  private wrap(comp: ComponentIR, el: ElementNode, consumer: ElementNode): void {
    if (comp.template === el) {
      comp.template = consumer;
      return;
    }
    // (the consumer holds the part: it is put in the part's place once, and not walked into)
    let done = false;
    const walk = (nodes: TNode[]): void => {
      const i = nodes.indexOf(el);
      if (i >= 0) {
        nodes[i] = consumer;
        done = true;
        return;
      }
      for (const n of nodes) {
        if (done) return;
        if (n.type === 'element') {
          walk(n.children);
          for (const a of n.attrs) if (a.kind === 'slotProp' && !done) walk(a.children);
        } else if (n.type === 'if') for (const b of n.branches) walk(b.children);
        else if (n.type === 'slot') walk(n.fallback);
        else if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') walk(n.children);
      }
    };
    for (const root of [comp.template, ...comp.fragments.map((f) => f.template)]) if (!done) walk([root]);
  }

  /**
   * Radix's default of a prop where bits-ui's differs (BitsPartMap.defaults): the prop as the source resolves it, given
   * last so it wins, falling back on Radix's default. Where the prop may carry a value, what bits-ui still does
   * differently with it is said (BitsPartMap.differsWith).
   */
  private radixDefaults(comp: ComponentIR, at: Located, attrs: AttrNode[], where: string, line: number | undefined): void {
    const differs = at.map.differsWith;
    if (differs && differs.props.some((p) => propValue(comp, attrs, p) !== null)) this.warn('radix-data', `${where}: ${differs.why}.`, 'warning', line);
    for (const [name, def] of Object.entries(at.map.defaults ?? {})) {
      const given = propValue(comp, attrs, name);
      if (given === 'refused') {
        this.warn('radix-prop', `${where}: ${name} may come from a spread morph cannot read the prop from (only an object named in the markup). Not converted.`, 'error', line);
        continue;
      }
      for (let i = attrs.length - 1; i >= 0; i--) {
        const a = attrs[i];
        if (a && (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && a.name === name) attrs.splice(i, 1);
      }
      attrs.push({ kind: 'expr', name, expr: fold(given ? t.logicalExpression('??', given, parseExpression(def)) : parseExpression(def)) });
    }
  }

  /**
   * Synthesised parts whose values are their parent's props, not a snippet's (SynthPart.fromProps: Progress.Indicator):
   * each is written in place, reading the parent's props as the source gives them.
   */
  private fromParent(comp: ComponentIR, el: ElementNode, mine: Located[], parentAttrs: AttrNode[]): void {
    for (const s of mine) {
      const spec = s.map.synth;
      if (!spec?.fromProps) continue;
      const values = new Map<string, t.Expression>();
      let refused = false;
      for (const [p, def] of Object.entries(spec.fromProps)) {
        const given = propValue(comp, parentAttrs, p);
        if (given === 'refused') refused = true;
        else values.set(p, given ? fold(t.logicalExpression('??', given, parseExpression(def))) : parseExpression(def));
      }
      if (refused) {
        this.warn('radix-prop', `<${s.el.tag}> (Radix ${s.pkg} ${s.part}): its parent's props may come from a spread morph cannot read them from (only an object named in the markup). Not converted.`, 'error', lineOf(s.el) ?? s.binding.line);
        continue;
      }
      const replaced = this.synthElement(s, spec, values, undefined);
      if (replaced) {
        replaceNode(el, s.el, replaced);
        this.placed.add(s.el);
      }
    }
  }

  /**
   * A part whose Radix element takes no focus (BitsPartMap.noFocus): given no tabindex of its own, it gets the one a
   * spread of the source carries, else `null`, written last, so bits-ui's `tabindex="-1"` is not rendered.
   */
  private noFocus(attrs: AttrNode[], where: string, line: number | undefined): void {
    if (attrs.some((a) => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && /^tab-?index$/i.test(a.name))) return;
    let value: t.Expression = t.nullLiteral();
    for (const a of attrs) {
      if (a.kind !== 'spread') continue;
      if (!t.isIdentifier(a.expr)) {
        this.warn('radix-behaviour', `${where}: a tabindex may come from a spread morph cannot read it from (only a named object), and Radix's part takes no focus where bits-ui's has tabindex="-1"; the part is given none, so a tabindex in that spread is not rendered.`, 'warning', line);
        continue;
      }
      // a later spread wins, as in React: `rest.tabindex ?? earlier ?? null`
      value = t.logicalExpression('??', t.memberExpression(t.identifier(a.expr.name), t.identifier('tabindex')), value);
    }
    attrs.push({ kind: 'expr', name: 'tabindex', expr: value });
  }

  /**
   * Radix's own inline style under the part's (BitsPartMap.radixStyle): joined before a static style, which then wins
   * where both set a property, as Radix's object spread does; else written first, so a style through a spread replaces
   * it (said) and a style given as an expression is refused, since joining it needs its form at run time.
   */
  private radixStyle(attrs: AttrNode[], style: string, where: string, line: number | undefined): void {
    const i = attrs.findIndex((a) => (a.kind === 'static' || a.kind === 'expr') && a.name === 'style');
    const given = i >= 0 ? attrs[i] : undefined;
    if (given?.kind === 'static') {
      attrs[i] = { ...given, value: `${style}; ${given.value}` };
      return;
    }
    if (given || attrs.some((a) => a.kind === 'style')) {
      this.warn('radix-behaviour', `${where}: Radix sets ${style} on this part under the style it is given, which bits-ui does not; the style here is not a fixed string, so Radix's is not joined to it and the browser's focus outline may show.`, 'warning', line);
      return;
    }
    attrs.unshift({ kind: 'static', name: 'style', value: style });
    if (attrs.some((a) => a.kind === 'spread')) this.warn('radix-behaviour', `${where}: Radix sets ${style} on this part under the style it is given, which bits-ui does not; it is written here, and a style given through the spread replaces it (Radix would keep ${style} unless that style sets it).`, 'warning', line);
  }

  /** A single accordion given no `collapsible` keeps its open item open in Radix; bits-ui's always closes it on a click. */
  private collapsible(at: Located, given: AttrNode[], where: string, line: number | undefined): void {
    if (at.pkg !== 'accordion' || at.part !== 'Root') return;
    const type = given.find((a) => (a.kind === 'static' || a.kind === 'expr') && a.name === 'type');
    const single = type?.kind === 'static' ? type.value === 'single' : type?.kind === 'expr' ? !t.isStringLiteral(unwrap(type.expr), { value: 'multiple' }) : false;
    if (!single || given.some((a) => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && a.name === 'collapsible')) return;
    this.warn('radix-behaviour', `${where}: a single accordion without collapsible keeps its open item open in Radix; bits-ui's single accordion closes it on a click, so Svelte lets it close.`, 'warning', line);
  }

  /** A part Radix renders as a plain element with its props (BitsPartMap.plain): that element, its events by DOM names. */
  private plain(at: Located, tag: string): void {
    const { el } = at;
    const where = `<${el.tag}> (Radix ${at.pkg} ${at.part})`;
    const line = lineOf(el) ?? at.binding.line;
    const attrs: AttrNode[] = [];
    let asChild = false;
    for (const a of el.attrs) {
      if ((a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && a.name === 'asChild') {
        const literal = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr)));
        if (!literal) this.warn('radix-prop', `${where}: asChild is decided at run time on a part written as a plain <${tag}>. Not converted.`, 'error', line);
        asChild = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr), { value: true }));
        continue;
      }
      if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') {
        attrs.push({ ...a, name: domName(a.name) });
        continue;
      }
      attrs.push(a.kind === 'event' ? { ...a, name: a.react.slice(2).toLowerCase() } : a);
    }
    delete el.radix;
    if (asChild) {
      this.plainAsChild(el, attrs, where, line);
      return;
    }
    el.tag = tag;
    el.component = false;
    el.attrs = attrs;
  }

  /**
   * asChild on a part written as a plain element: Radix's Slot puts the part's attributes on its one child element, the
   * child's own winning and class names joined. Attributes both set otherwise (a handler, a style) are refused.
   */
  private plainAsChild(el: ElementNode, partAttrs: AttrNode[], where: string, line: number | undefined): void {
    const content = el.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    const only = content[0];
    if (content.length !== 1 || only?.type !== 'element' || only.portal) {
      this.warn('radix-prop', `${where}: asChild merges the part onto its one child element; it has ${content.length === 1 ? 'a child that is not an element' : `${content.length} children`}. Not converted.`, 'error', line);
      return;
    }
    const named = (a: AttrNode): string | null => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? a.name : null);
    const own = new Set(only.attrs.map(named).filter((n): n is string => n !== null));
    const merged: AttrNode[] = [];
    for (const a of partAttrs) {
      const name = named(a);
      if (name === null || (name === 'class' && own.has('class')) || only.attrs.some((b) => b.kind === 'spread')) {
        this.warn('radix-prop', `${where}: asChild merges the part's ${name ?? a.kind} onto <${only.tag}>, which needs merging at run time. Not converted.`, 'error', line);
        return;
      }
      if (!own.has(name)) merged.push(a);
    }
    el.tag = only.tag;
    el.component = only.component;
    el.motion = only.motion;
    el.children = only.children;
    el.attrs = [...merged, ...only.attrs];
  }

  /** Radix's arrow svg, with the part's props, as bits-ui's Arrow's children (BitsPartMap.radixArrow). */
  private arrow(el: ElementNode, where: string, line: number | undefined): void {
    const svg: AttrNode[] = [];
    const size: Record<string, AttrNode> = { width: { kind: 'static', name: 'width', value: '10' }, height: { kind: 'static', name: 'height', value: '5' } };
    for (const a of el.attrs) {
      const name = a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? a.name : null;
      if (name === 'asChild' || a.kind === 'ref' || a.kind === 'style' || a.kind === 'spread' || a.kind === 'html' || name === 'style') {
        this.warn('radix-prop', `${where}: ${name ?? a.kind} on the arrow is not converted (morph writes Radix's own svg inside bits-ui's arrow, without merging it at run time).`, 'error', line);
        return;
      }
      if (name === 'width' || name === 'height') size[name] = a;
      else if (name !== null) svg.push({ ...a, name: domName(name) });
      else svg.push(a.kind === 'event' ? { ...a, name: a.react.slice(2).toLowerCase() } : a);
    }
    const polygon: ElementNode = { type: 'element', tag: 'polygon', component: false, motion: null, attrs: [{ kind: 'static', name: 'points', value: '0,0 30,0 15,10' }], children: [] };
    const attrs: AttrNode[] = [...svg, ...Object.values(size), { kind: 'static', name: 'viewBox', value: '0 0 30 10' }, { kind: 'static', name: 'preserveAspectRatio', value: 'none' }, { kind: 'static', name: 'style', value: 'display: block' }];
    // Radix renders the polygon, not the arrow's children, unless asChild (refused above)
    el.children = [{ type: 'element', tag: 'svg', component: false, motion: null, attrs, children: [polygon] }];
    el.attrs = [];
  }

  /** A harmless drop is checked against the value it was given (Accordion's `collapsible`). */
  private dropped(at: Located, a: Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>, why: string, where: string, line: number | undefined): void {
    if (at.pkg === 'accordion' && a.name === 'collapsible') {
      const yes = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr), { value: true }));
      if (!yes) this.warn('radix-behaviour', `${where}: collapsible is ${a.kind === 'expr' ? 'decided at run time' : 'false'}; ${why}, so a click on the open item closes it in Svelte where Radix may keep it open.`, 'warning', line);
      return;
    }
    this.warn('radix-prop', `${where}: ${a.name} is left out: ${why}.`, 'info', line);
  }

  /**
   * Radix's state props. Controlled (`open={o}`): a function binding, which bits-ui reads and writes through
   * (`bind:open={() => o, onOpenChange}`), so the value stays the parent's as in React. A default only
   * (`defaultOpen`): bits-ui's prop given once, which bits-ui then changes itself. The change callback keeps its name
   * otherwise. A component that spreads its own rest props onto the part (shadcn's wrappers) takes the three props
   * itself and keeps the state as Radix's useControllableState does.
   */
  private state(comp: ComponentIR, at: Located, values: Map<string, Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>>, changes: Map<string, t.Expression>, attrs: AttrNode[]): AttrNode[] {
    const out: AttrNode[] = [];
    const where = `<${at.el.tag}> (Radix ${at.pkg} ${at.part})`;
    const line = lineOf(at.el) ?? at.binding.line;
    const third = at.map.indeterminate;
    for (const pair of stateTriples(at.map)) {
      const value = values.get(pair.prop);
      const def = values.get(pair.def);
      const change = changes.get(pair.change) ?? null;
      const rest = restSpread(comp, attrs);
      if (value) {
        const v = attrValue(value);
        if (!third) {
          out.push(binding(pair.to, v, change, comp));
          continue;
        }
        // Radix's CheckedState: bits-ui's value is it being true, its `indeterminate` it being the string
        out.push(binding(pair.to, isTrue(v), change, comp), binding(third, isString(t.cloneNode(v, true)), null));
        continue;
      }
      if (rest && !def && !at.map.discriminated && pair.hasDefault) {
        const kept = this.controllable(comp, at.map, pair, change, where, line);
        if (kept) {
          out.push(...kept);
          continue;
        }
      }
      if (rest && at.map.discriminated) this.forwarded.set(comp, at);
      if (def) {
        const d = attrValue(def);
        if (third && def.kind !== 'bool' && !t.isBooleanLiteral(d)) out.push({ kind: 'expr', name: pair.to, expr: isTrue(d) }, { kind: 'expr', name: third, expr: isString(t.cloneNode(d, true)) });
        else out.push(def.kind === 'static' ? { ...def, name: pair.to } : { kind: 'expr', name: pair.to, expr: d });
      }
      if (change) out.push({ kind: 'expr', name: pair.toChange, expr: change });
    }
    return out;
  }

  /** components that spread their rest onto a part whose state their callers give bits-ui themselves (see callers) */
  readonly forwarded = new Map<ComponentIR, Located>();

  /** components of the module that spread their rest props onto a part (shadcn's wrappers), by name */
  private readonly forwarders = new Map<string, { comp: ComponentIR; at: Located }>();

  /**
   * A component of this module rendering a wrapper that spreads its rest onto a part (`<DialogTrigger asChild>`): what
   * it gives the wrapper reaches the part, so Radix's props take bits-ui's form here: `asChild` the `child` snippet, a
   * renamed prop or callback its bits-ui name, a harmless drop dropped, and, for a part whose state the wrapper cannot
   * keep (see BitsPartMap.discriminated), the default as bits-ui's value.
   */
  callers(comp: ComponentIR): void {
    forEachElement(comp, (el) => {
      if (!el.component || el.radix) return;
      const fwd = this.forwarders.get(el.tag);
      if (!fwd || fwd.comp === comp) return;
      const map = fwd.at.map;
      const where = `<${el.tag}> (spreads its props onto Radix ${fwd.at.pkg} ${fwd.at.part})`;
      const line = lineOf(el);
      const kept = this.defaults.get(fwd.comp) ?? [];
      const triples = stateTriples(map);
      const attrs: AttrNode[] = [];
      let asChild = false;
      for (const a of el.attrs) {
        if ((a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && a.name === 'asChild' && map.asChild) {
          const literal = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr)));
          if (!literal) {
            this.warn('radix-prop', `${where}: asChild is decided at run time; bits-ui's form is a \`child\` snippet written in the markup. Not converted.`, 'error', line);
            attrs.push(a);
            continue;
          }
          asChild = a.kind === 'bool' || (a.kind === 'expr' && t.isBooleanLiteral(unwrap(a.expr), { value: true }));
          continue;
        }
        const name = a.kind === 'event' ? a.react : a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? a.name : null;
        // a prop the wrapper takes itself (shadcn's DialogContent `showCloseButton`) does not reach the part through its rest
        if (name !== null && fwd.comp.props.some((p) => p.key === name)) {
          attrs.push(a);
          continue;
        }
        const triple = name ? triples.find((p) => p.prop === name || p.def === name || p.change === name) : undefined;
        if (triple && kept.some((p) => p.prop === triple.prop)) {
          // the wrapper keeps this state itself (see controllable)
          attrs.push(a);
          continue;
        }
        if (triple && (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool')) {
          if (name === triple.def) attrs.push({ ...a, name: triple.to });
          else {
            this.warn('radix-state', `${where}: ${name} is given through the wrapper's rest props, so bits-ui takes it as a plain prop: it follows each new value, but a change the parent does not accept still shows (Radix would keep the parent's value).`, 'warning', line);
            attrs.push({ ...a, name: triple.to });
          }
          continue;
        }
        if (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') {
          const to = map.props[a.name];
          // the part renders no element (a Portal): a data-* or aria-* attribute reaches nothing in React either
          if (to === undefined && !map.element && /^(data|aria)-/.test(a.name)) continue;
          if (to !== undefined && typeof to !== 'string') {
            this.dropped(fwd.at, a, to.why, where, line);
            continue;
          }
          attrs.push(typeof to === 'string' && to !== a.name ? { ...a, name: to } : a);
          continue;
        }
        if (a.kind === 'event') {
          const to = map.events[a.react];
          attrs.push(to !== undefined ? { kind: 'expr', name: to, expr: a.handler } : a);
          continue;
        }
        attrs.push(a);
      }
      this.collapsible(fwd.at, el.attrs, where, line);
      el.attrs = attrs;
      if (asChild) this.asChild(el, where, line);
    });
  }

  /**
   * The component's rest props reach the part (`<SwitchPrimitive.Root {...props} />`): its callers set Radix's state
   * props on it. The component takes the value, its default and its callback out of the rest, and binds bits-ui's prop to
   * a state that follows the value while one is given and holds its own otherwise (Radix's useControllableState).
   */
  private controllable(comp: ComponentIR, map: BitsPartMap, pair: StateTriple, change: t.Expression | null, where: string, line: number | undefined): AttrNode[] | null {
    if (comp.propsStyle !== 'destructured' || !comp.rest) return null;
    if (change || comp.props.some((p) => p.key === pair.prop || p.key === pair.def || p.key === pair.change)) {
      this.warn('radix-prop', `${where}: the component takes ${[pair.prop, pair.def, pair.change].filter((k) => comp.props.some((p) => p.key === k)).join(', ') || pair.change} itself and spreads the rest of its props onto the part; morph keeps Radix's state from the rest only. Not converted.`, 'error', line);
      return null;
    }
    const alloc = (name: string): string => {
      let local = name;
      for (let i = 2; comp.bindings.has(local) || comp.props.some((p) => p.local === local) || this.taken.has(local); i++) local = `${name}${i}`;
      this.taken.add(local);
      return local;
    };
    const value = alloc(pair.prop);
    const def = alloc(pair.def);
    const onChange = alloc(pair.change);
    const own = alloc(`${pair.prop}State`);
    const prop = (key: string, local: string, kind: PropDecl['kind']): PropDecl => ({ key, local, defaultValue: null, kind, type: null, optional: true, inherited: true, doc: null, templateDefault: null });
    comp.props.push(prop(pair.prop, value, 'value'), prop(pair.def, def, 'value'), prop(pair.change, onChange, 'event'));
    for (const name of [value, def, onChange]) comp.bindings.set(name, { name, kind: 'prop', reactive: true });
    comp.bindings.set(own, { name: own, kind: 'state', reactive: true });
    // the state holds the default until the component's own changes (Radix reads defaultProp once); with none, bits-ui's
    // own fallback (`false`, or BitsPartMap.fallbacks), as binding undefined to a prop with a fallback throws
    const fallback = map.fallbacks?.[pair.to];
    comp.items.unshift({ kind: 'state', name: own, setter: null, init: t.logicalExpression('??', t.identifier(def), fallback === undefined ? t.booleanLiteral(false) : t.stringLiteral(fallback)), type: null });
    const v = t.identifier('next');
    const current = (): t.Expression => t.conditionalExpression(t.binaryExpression('===', t.identifier(value), t.identifier('undefined')), t.identifier(own), t.identifier(value));
    const third = map.indeterminate;
    const getter = t.arrowFunctionExpression([], third ? isTrue(t.parenthesizedExpression(current())) : current());
    const setter = t.arrowFunctionExpression(
      [v],
      t.blockStatement([
        t.ifStatement(t.binaryExpression('===', t.identifier(value), t.identifier('undefined')), t.expressionStatement(t.assignmentExpression('=', t.identifier(own), t.identifier('next')))),
        // bits-ui's binding is typed with its optional prop's `undefined`, which it never writes; Radix's callback takes the value
        t.ifStatement(t.binaryExpression('!==', t.identifier('next'), t.identifier('undefined')), t.expressionStatement(t.optionalCallExpression(t.identifier(onChange), [t.identifier('next')], true))),
      ]),
    );
    this.defaults.set(comp, [...(this.defaults.get(comp) ?? []), { ...pair, ...(third ? { indeterminate: third } : {}) }]);
    const out: AttrNode[] = [{ kind: 'expr', name: `bind:${pair.to}`, expr: t.sequenceExpression([getter, setter]) }];
    // bits-ui clears `indeterminate` itself as it sets the value, whose setter above gives Radix's callback the result
    if (third) out.push({ kind: 'expr', name: `bind:${third}`, expr: t.sequenceExpression([t.arrowFunctionExpression([], isString(t.parenthesizedExpression(current()))), t.arrowFunctionExpression([], t.blockStatement([]))]) });
    return out;
  }

  /** components whose props take a Radix default (`defaultChecked`): their props type says so (see types) */
  private readonly defaults = new Map<ComponentIR, StateTriple[]>();

  /** `ref={el}` on a part: bits-ui's bindable `ref`, for an element ref of the component. */
  private ref(comp: ComponentIR, expr: t.Expression): AttrNode | null {
    const inner = unwrap(expr);
    if (!t.isIdentifier(inner)) return null;
    const b = comp.bindings.get(inner.name);
    if (b?.kind !== 'ref' || b.refKind !== 'dom' || b.escapes || comp.forwardRef === inner.name) return null;
    return { kind: 'expr', name: 'bind:ref', expr: t.identifier(inner.name) };
  }

  /**
   * `asChild`: the one element the part is given becomes bits-ui's `child` snippet, spreading the props bits-ui gives
   * first so its own win, its class joined after theirs and each of its handlers run before theirs, as Radix's Slot
   * merges them.
   */
  private asChild(el: ElementNode, where: string, line: number | undefined): void {
    const content = el.children.filter((c) => !(c.type === 'text' && isBlankText(c.value)));
    const only = content[0];
    if (content.length !== 1 || only?.type !== 'element' || only.portal) {
      this.warn('radix-prop', `${where}: asChild merges the part onto its one child element; it has ${content.length === 1 ? 'a child that is not an element' : `${content.length} children`}. Not converted.`, 'error', line);
      return;
    }
    if (only.attrs.some((a) => a.kind === 'style' || a.kind === 'spread' || a.kind === 'html' || a.kind === 'ref')) {
      this.warn('radix-prop', `${where}: asChild merges the part onto <${only.tag}>, whose style, spread or ref would need merging with bits-ui's props at run time, which the \`child\` snippet does not do. Not converted.`, 'error', line);
      return;
    }
    const local = 'props';
    const given = (member: string): t.MemberExpression => t.memberExpression(t.identifier(local), t.identifier(member));
    const attrs: AttrNode[] = [{ kind: 'spread', expr: t.identifier(local) }];
    for (const a of only.attrs) {
      if ((a.kind === 'static' || a.kind === 'expr') && a.name === 'class') {
        const own = a.kind === 'static' ? t.stringLiteral(a.value) : a.expr;
        const joined = t.callExpression(t.memberExpression(t.callExpression(t.memberExpression(t.arrayExpression([given('class'), own]), t.identifier('filter')), [t.identifier('Boolean')]), t.identifier('join')), [t.stringLiteral(' ')]);
        attrs.push({ kind: 'expr', name: 'class', expr: joined });
      } else if (a.kind === 'event' && !only.component) {
        const event = t.identifier('event');
        const theirs = given(`on${a.name}${a.capture ? 'capture' : ''}`);
        // a handler written to take nothing is called with nothing (as TypeScript requires), any other with the event
        const own = unwrap(a.handler);
        const takesNothing = (t.isArrowFunctionExpression(own) || t.isFunctionExpression(own)) && !own.params.length;
        const first = takesNothing && t.isArrowFunctionExpression(own) && t.isExpression(own.body) ? own.body : t.callExpression(a.handler, takesNothing ? [] : [event]);
        const body = t.blockStatement([
          t.expressionStatement(first),
          t.ifStatement(t.binaryExpression('===', t.unaryExpression('typeof', theirs), t.stringLiteral('function')), t.expressionStatement(t.callExpression(t.cloneNode(theirs), [event]))),
        ]);
        attrs.push({ ...a, handler: t.arrowFunctionExpression([event], body) });
      } else if (a.kind === 'event') {
        this.warn('radix-prop', `${where}: asChild merges the part onto <${only.tag}>, a component whose own ${a.react} would need running before bits-ui's. Not converted.`, 'error', line);
        return;
      } else attrs.push(a);
    }
    const param = t.objectPattern([t.objectProperty(t.identifier('props'), t.identifier(local), false, true)]);
    param.typeAnnotation = t.tsTypeAnnotation(t.tsTypeLiteral([t.tsPropertySignature(t.identifier('props'), t.tsTypeAnnotation(t.tsTypeReference(t.identifier('Record'), t.tsTypeParameterInstantiation([t.tsStringKeyword(), t.tsUnknownKeyword()]))))]));
    const merged: ElementNode = { ...only, attrs };
    el.attrs.push({ kind: 'slotProp', name: 'child', children: [merged], render: t.arrowFunctionExpression([param], t.nullLiteral()) });
    el.children = [];
  }

  /**
   * The children of a part that holds a synthesised part (Checkbox.Root holding Checkbox.Indicator) become bits-ui's
   * `children` snippet, whose values (`{ checked, indeterminate }`) the synthesised element reads; each such element is
   * written as Radix renders it, under Radix's condition.
   */
  private synthesise(comp: ComponentIR, el: ElementNode, mine: Located[], parentAttrs: AttrNode[], spec: SynthPart): void {
    const names = new Map<string, string>();
    for (const p of spec.params) {
      let local = `${p}Value`;
      for (let i = 2; comp.bindings.has(local) || this.taken.has(local); i++) local = `${p}Value${i}`;
      this.taken.add(local);
      names.set(p, local);
    }
    const disabled = parentAttrs.find((a): a is Extract<AttrNode, { kind: 'expr' | 'bool' | 'static' }> => (a.kind === 'expr' || a.kind === 'bool' || a.kind === 'static') && a.name === 'disabled');
    for (const s of mine) {
      const replaced = this.synthElement(s, spec, names, disabled);
      if (replaced) {
        replaceNode(el, s.el, replaced);
        this.placed.add(s.el);
      }
    }
    this.freeChildren(comp, el);
    const pattern = t.objectPattern(spec.params.map((p) => t.objectProperty(t.identifier(p), t.identifier(names.get(p) ?? p), false, false)));
    el.attrs.push({ kind: 'slotProp', name: 'children', children: el.children, render: t.arrowFunctionExpression([pattern], t.nullLiteral()) });
    el.children = [];
  }

  /**
   * The component's own `children` prop rendered inside the part's `children` snippet (a Checkbox wrapper that renders
   * its children beside the Indicator) would be shadowed by the snippet's name: the prop takes another local name. Only a prop
   * read nowhere but as a rendered slot is renamed; any other read keeps the name and is refused.
   */
  private freeChildren(comp: ComponentIR, el: ElementNode): void {
    const prop = comp.props.find((p) => p.local === 'children');
    if (!prop) return;
    const slots: Extract<TNode, { type: 'slot' }>[] = [];
    visitNodes(el.children, (n) => {
      if (n.type === 'slot' && n.prop === prop.local) slots.push(n);
    });
    if (!slots.length) return;
    const read = (n: t.Node): boolean => {
      let found = false;
      t.traverseFast(n, (x) => {
        if (t.isIdentifier(x, { name: prop.local })) found = true;
      });
      return found;
    };
    const elsewhere = comp.items.some((item) => Object.values(item).some((v: unknown) => (Array.isArray(v) ? v : [v]).some((x: unknown) => t.isNode(x) && read(x))));
    let exprRead = false;
    forEachElement(comp, (e) => {
      for (const a of e.attrs) if (('expr' in a && a.expr && read(a.expr)) || (a.kind === 'event' && read(a.handler))) exprRead = true;
    });
    if (elsewhere || exprRead) {
      this.warn('radix-prop', `<${el.tag}>: the component's own children are rendered inside the part's \`children\` snippet and read elsewhere, so they cannot take another name. Not converted.`, 'error', lineOf(el));
      return;
    }
    let local = 'childrenContent';
    for (let i = 2; comp.bindings.has(local) || comp.props.some((p) => p.local === local) || this.taken.has(local); i++) local = `childrenContent${i}`;
    this.taken.add(local);
    const binding = comp.bindings.get(prop.local);
    if (binding) {
      comp.bindings.delete(prop.local);
      comp.bindings.set(local, { ...binding, name: local });
    }
    visitNodes([comp.template, ...comp.fragments.map((f) => f.template)], (n) => {
      if (n.type === 'slot' && n.prop === prop.local) n.prop = local;
    });
    prop.local = local;
  }

  private synthElement(s: Located, spec: SynthPart, names: Map<string, string | t.Expression>, disabled: Extract<AttrNode, { kind: 'expr' | 'bool' | 'static' }> | undefined): TNode | null {
    const where = `<${s.el.tag}> (Radix ${s.pkg} ${s.part})`;
    const line = lineOf(s.el) ?? s.binding.line;
    const attrs: AttrNode[] = [];
    let force: t.Expression | null = null;
    for (const a of s.el.attrs) {
      if ((a.kind === 'bool' || a.kind === 'expr') && a.name === 'forceMount') {
        force = a.kind === 'bool' ? t.booleanLiteral(true) : a.expr;
        continue;
      }
      // a style of its own is kept, unless Radix sets one on the element too (merged at run time, which this does not)
      if ((a.kind === 'style' && spec.style) || a.kind === 'ref' || ((a.kind === 'bool' || a.kind === 'expr' || a.kind === 'static') && a.name === 'asChild')) {
        this.warn('radix-prop', `${where}: ${a.kind === 'style' ? 'a style' : a.kind === 'ref' ? 'a ref' : 'asChild'} on the indicator is not converted (morph writes Radix's own <${spec.tag}> here).`, 'error', line);
        return null;
      }
      // the part is now a plain element: a DOM event keeps its DOM name
      attrs.push(a.kind === 'event' ? { ...a, name: a.react.slice(2).toLowerCase() } : a);
    }
    const read = (src: string): t.Expression => readWith(names, src);
    for (const [name, value] of Object.entries(spec.attrs)) {
      const expr = read(value);
      // a value known here (Radix's default) is written as the attribute it is, or left out where it is undefined
      if (t.isIdentifier(expr, { name: 'undefined' })) continue;
      attrs.unshift(t.isStringLiteral(expr) ? { kind: 'static', name, value: expr.value } : { kind: 'expr', name, expr });
    }
    if (disabled && !spec.noDisabled) {
      const test = disabled.kind === 'bool' ? t.booleanLiteral(true) : disabled.kind === 'static' ? t.stringLiteral(disabled.value) : t.cloneNode(disabled.expr, true);
      attrs.unshift({ kind: 'expr', name: 'data-disabled', expr: t.conditionalExpression(test, t.stringLiteral(''), t.identifier('undefined')) });
    }
    if (spec.style) attrs.push({ kind: 'static', name: 'style', value: Object.entries(spec.style).map(([k, v]) => `${k}: ${v}`).join('; ') });
    const element: ElementNode = { type: 'element', tag: spec.tag, component: false, motion: null, attrs: attrs.map((a) => (a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool' ? { ...a, name: a.name } : a)), children: s.el.children };
    if (spec.when === undefined) return element;
    const when = read(spec.when);
    return { type: 'if', branches: [{ test: force ? t.logicalExpression('||', force, when) : when, children: [element] }] };
  }

  /** A class of the part that reads a data attribute whose value differs between Radix and bits-ui. */
  private dataDiffers(at: Located, attrs: AttrNode[], where: string, line: number | undefined): void {
    const differs = at.map.dataDiffers;
    if (!differs?.length) return;
    const texts: string[] = [];
    for (const a of attrs) {
      if (a.kind === 'static' && a.name === 'class') texts.push(a.value);
      if (a.kind === 'expr' && a.name === 'class') t.traverseFast(a.expr, (n) => {
        if (t.isStringLiteral(n)) texts.push(n.value);
        if (t.isTemplateElement(n)) texts.push(n.value.raw);
      });
    }
    for (const attr of differs) {
      const short = attr.replace(/^data-/, '');
      if (!texts.some((x) => x.includes(`data-[${short}`) || x.includes(`[${attr}`))) continue;
      this.warn('radix-data', `${where}: its class reads ${attr}, which bits-ui sets on this part and Radix does not: those classes apply in Svelte only.`, 'warning', line);
    }
  }

  /**
   * Props typed as a Radix part's (`React.ComponentProps<typeof SwitchPrimitive.Root>`): bits-ui's props of the part
   * (`SwitchPrimitive.RootProps`), and Radix's default of its state for a component that keeps it (see controllable).
   */
  private types(comp: ComponentIR): void {
    const swap = (type: t.TSType): t.TSType | null => {
      if (!t.isTSTypeReference(type)) return null;
      const name = t.isIdentifier(type.typeName) ? type.typeName.name : t.isTSQualifiedName(type.typeName) ? type.typeName.right.name : '';
      const arg = type.typeParameters?.params[0];
      if (!/^ComponentProps(WithoutRef|WithRef)?$/.test(name) || !t.isTSTypeQuery(arg)) return null;
      const q = arg.exprName;
      const [root, member] = t.isTSQualifiedName(q) && t.isIdentifier(q.left) ? [q.left.name, q.right.name] : t.isIdentifier(q) ? [q.name, null] : [null, null];
      const binding = root ? this.claimed.get(root) : undefined;
      if (!binding || !root) return null;
      const radixPart = binding.part ?? member;
      const part = radixPart ? bitsPartName(binding.pkg, radixPart) : null;
      const map = part ? BITS_PACKAGES[binding.pkg]?.parts[part] : undefined;
      const ns = BITS_PACKAGES[binding.pkg]?.ns;
      // a synthesised or plain part keeps the element typing React's ComponentProps gave (ir/lower: `extendsHtml`)
      if (!map || map.synth || map.synthIn || map.plain || !ns) return null;
      const local = map.ns ? this.ownLocal(map.ns) : this.nsLocal(ns, binding);
      const memberName = map.name.split('.')[1] ?? 'Root';
      const ref = t.tsTypeReference(t.tsQualifiedName(t.identifier(local), t.identifier(`${memberName}Props`)));
      if (map.defaults && !this.retype.has(comp)) this.retype.set(comp, { ref, keys: Object.keys(map.defaults) });
      // (M3: a core's props a component takes itself are typed as the core types them, Radix's own types)
      else if (map.core && Object.keys(map.props).length && !this.retype.has(comp)) this.retype.set(comp, { ref, keys: Object.keys(map.props) });
      return ref;
    };
    let found = false;
    const walk = (type: t.TSType | null): t.TSType | null => {
      if (!type) return type;
      const direct = swap(type);
      if (direct) {
        found = true;
        return direct;
      }
      if (t.isTSIntersectionType(type) || t.isTSUnionType(type)) type.types = type.types.map((m) => walk(m) ?? m);
      return type;
    };
    comp.propsType = walk(comp.propsType);
    comp.propsHeritage = comp.propsHeritage.map((h) => walk(h) ?? h);
    if (found && comp.extendsHtml && /^ComponentProps/.test(comp.extendsHtml.react) && comp.propsType) {
      // the props are bits-ui's part's, not an element's attributes
      comp.extendsHtml = null;
      const parts = t.isTSIntersectionType(comp.propsType) ? comp.propsType.types : [comp.propsType];
      for (const p of parts) if (this.isPartProps(p)) comp.propsHeritage.push(p);
    }
    this.pending.push(comp);
  }

  private readonly pending: ComponentIR[] = [];

  /**
   * Components typed as a part's props that take a prop with a Radix default themselves (Progress's `value`): the prop
   * is typed as bits-ui types it on the part, which is Radix's type, not the element attribute's of the same name.
   */
  private readonly retype = new Map<ComponentIR, { ref: t.TSTypeReference; keys: string[] }>();

  /** a bits-ui part's props type, as types() writes it */
  private isPartProps(p: t.TSType): p is t.TSTypeReference {
    return t.isTSTypeReference(p) && t.isTSQualifiedName(p.typeName) && /Props$/.test(p.typeName.right.name);
  }

  /**
   * After the elements: a component that keeps Radix's state (see controllable) declares the three props it takes out
   * of its rest, each typed as bits-ui types the part's value and callback (the default as the value).
   */
  finishTypes(): void {
    for (const [comp, { ref, keys }] of this.retype) {
      const own: string[] = [];
      for (const p of comp.props) {
        if (!keys.includes(p.key)) continue;
        own.push(p.key);
        comp.declared.set(p.key, { type: t.tsIndexedAccessType(t.cloneNode(ref, true), t.tsLiteralType(t.stringLiteral(p.key))), optional: true, doc: null });
      }
      if (!own.length) continue;
      // the component gives the part Radix's default itself, so its caller may leave the prop out even where bits-ui
      // requires it (ScrollArea.Scrollbar's orientation): the part's props type leaves it to the component's declaration
      const omit = t.tsTypeReference(t.identifier('Omit'), t.tsTypeParameterInstantiation([t.cloneNode(ref, true), t.tsUnionType(own.map((k) => t.tsLiteralType(t.stringLiteral(k))))]));
      const swapRef = (type: t.TSType): t.TSType => {
        if (type === ref) return omit;
        if (t.isTSIntersectionType(type) || t.isTSUnionType(type)) type.types = type.types.map(swapRef);
        return type;
      };
      if (comp.propsType) comp.propsType = swapRef(comp.propsType);
      comp.propsHeritage = comp.propsHeritage.map(swapRef);
    }
    for (const comp of this.pending) {
      const pairs = this.defaults.get(comp);
      if (!pairs?.length) continue;
      const heritage = comp.propsHeritage.find((h): h is t.TSTypeReference => this.isPartProps(h));
      // a CheckedState value is not bits-ui's boolean: the part's own value and callback leave its props type
      const retyped = pairs.filter((p) => p.indeterminate).flatMap((p) => [p.to, p.toChange]);
      if (heritage && retyped.length) {
        const omit = t.tsTypeReference(t.identifier('Omit'), t.tsTypeParameterInstantiation([t.cloneNode(heritage, true), t.tsUnionType(retyped.map((k) => t.tsLiteralType(t.stringLiteral(k))))]));
        comp.propsHeritage = comp.propsHeritage.map((h) => (h === heritage ? omit : h));
      }
      for (const p of pairs) {
        const of = (member: string): t.TSType | null => (heritage ? t.tsIndexedAccessType(t.cloneNode(heritage, true), t.tsLiteralType(t.stringLiteral(member))) : null);
        // Radix's CheckedState, as Radix types the value and its callback
        const checked = (): t.TSType => t.tsUnionType([t.tsBooleanKeyword(), t.tsLiteralType(t.stringLiteral('indeterminate'))]);
        const param = t.identifier(p.prop);
        param.typeAnnotation = t.tsTypeAnnotation(checked());
        comp.declared.set(p.prop, { type: p.indeterminate ? checked() : of(p.to), optional: true, doc: null });
        comp.declared.set(p.def, { type: p.indeterminate ? checked() : of(p.to), optional: true, doc: null });
        comp.declared.set(p.change, { type: p.indeterminate ? t.tsFunctionType(null, [param], t.tsTypeAnnotation(t.tsVoidKeyword())) : of(p.toChange), optional: true, doc: null });
      }
    }
  }
}

interface StateTriple {
  /** Radix's value prop (`open`), its default (`defaultOpen`), its callback (`onOpenChange`) */
  prop: string;
  def: string;
  change: string;
  /** bits-ui's value prop and callback */
  to: string;
  toChange: string;
  /** bits-ui's prop for Radix's 'indeterminate' value (BitsPartMap.indeterminate) */
  indeterminate?: string;
  /** Radix takes a default of the value (`defaultOpen`): it keeps the value itself when not given one */
  hasDefault?: boolean;
}

/**
 * Radix focuses the part on a left press that is not a Ctrl-click (BitsPartMap.pressFocus), after the part's own
 * mousedown handler unless that prevented it; bits-ui's part does not, so the part is given that handler.
 */
function pressFocus(attrs: AttrNode[]): void {
  const i = attrs.findIndex((a) => a.kind === 'event' && a.react === 'onMouseDown' && !a.capture);
  const own = i >= 0 ? attrs[i] : undefined;
  const event = t.identifier('event');
  event.typeAnnotation = t.tsTypeAnnotation(t.tsTypeReference(t.identifier('MouseEvent')));
  const target = (): t.MemberExpression => t.memberExpression(t.identifier('event'), t.identifier('currentTarget'));
  const tests: t.Expression[] = [
    t.binaryExpression('===', t.memberExpression(t.identifier('event'), t.identifier('button')), t.numericLiteral(0)),
    t.unaryExpression('!', t.memberExpression(t.identifier('event'), t.identifier('ctrlKey'))),
    ...(own ? [t.unaryExpression('!', t.memberExpression(t.identifier('event'), t.identifier('defaultPrevented')))] : []),
    t.binaryExpression('instanceof', target(), t.identifier('HTMLElement')),
  ];
  const focus = t.ifStatement(tests.reduce((a, b) => t.logicalExpression('&&', a, b)), t.expressionStatement(t.callExpression(t.memberExpression(target(), t.identifier('focus')), [])));
  const body = own?.kind === 'event' ? [t.expressionStatement(t.callExpression(own.handler, [t.identifier('event')])), focus] : [focus];
  const handler: AttrNode = { kind: 'expr', name: 'onmousedown', expr: t.arrowFunctionExpression([event], t.blockStatement(body)) };
  if (i >= 0) attrs.splice(i, 1, handler);
  else attrs.push(handler);
}

/**
 * The DOM's name of a React DOM attribute a part passes to its element (`htmlFor` → `for`, `tabIndex` → `tabindex`).
 * React's `defaultValue` / `defaultChecked` are state, never renamed to an attribute here.
 */
function domName(name: string): string {
  return name === 'defaultValue' || name === 'defaultChecked' ? name : domAttributeName(name);
}

/**
 * An expression of a map (`selected ? 'checked' : 'unchecked'`), its parameters read by their local names (a snippet's)
 * or replaced by the expressions they stand for (a parent's props, SynthPart.fromProps), then folded.
 */
function readWith(names: Map<string, string | t.Expression>, src: string): t.Expression {
  const swap = (n: t.Node): t.Node => {
    if (t.isIdentifier(n)) {
      const to = names.get(n.name);
      if (typeof to === 'string') return t.identifier(to);
      if (to) return t.cloneNode(to, true);
      return n;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const value: unknown = Reflect.get(n, key);
      if (Array.isArray(value)) Reflect.set(n, key, value.map((v: unknown) => (t.isNode(v) ? swap(v) : v)));
      else if (t.isNode(value)) Reflect.set(n, key, swap(value));
    }
    return n;
  };
  const e = swap(parseExpression(src));
  return fold(t.isExpression(e) ? e : parseExpression(src));
}

/**
 * The value a part is given for a prop, as its attributes give it in order (the last wins, as in React): an attribute
 * of that name, or a spread of an object named in the markup that may hold it (`'max' in props ? props.max : …`; the
 * component's rest props hold no prop it takes itself). null: nothing gives it; 'refused': a spread whose keys cannot
 * be read here (a call, a member).
 */
function propValue(comp: ComponentIR, attrs: AttrNode[], name: string): t.Expression | null | 'refused' {
  let value: t.Expression | null = null;
  for (const a of attrs) {
    if ((a.kind === 'static' || a.kind === 'expr' || a.kind === 'bool') && a.name === name) value = attrValue(a);
    else if (a.kind === 'spread') {
      const obj = unwrap(a.expr);
      if (!t.isIdentifier(obj)) return 'refused';
      if (obj.name === comp.rest && comp.props.some((p) => p.key === name)) continue;
      const read = t.memberExpression(t.identifier(obj.name), t.identifier(name));
      // a spread that holds the key gives its value, undefined too; one that does not leaves what came before
      value = value === null ? read : t.conditionalExpression(t.binaryExpression('in', t.stringLiteral(name), t.identifier(obj.name)), read, value);
    }
  }
  return value;
}

/** Folds what a known value decides (`null ?? 100` → `100`, `null == null ? 'a' : b` → `'a'`), so the output reads plainly. */
function fold(e: t.Expression): t.Expression {
  const known = (x: t.Expression): boolean => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' });
  const literal = (x: t.Expression): boolean => t.isNumericLiteral(x) || t.isStringLiteral(x) || t.isBooleanLiteral(x);
  if (t.isLogicalExpression(e) && e.operator === '??') {
    const left = fold(e.left);
    const right = fold(e.right);
    if (known(left)) return right;
    if (literal(left)) return left;
    // `(x ?? null) ?? y`: the inner default is nullish itself, so `x ?? y`
    if (t.isLogicalExpression(left) && left.operator === '??' && known(left.right)) return fold(t.logicalExpression('??', left.left, right));
    return t.logicalExpression('??', left, right);
  }
  if (t.isBinaryExpression(e) && (e.operator === '==' || e.operator === '===') && t.isExpression(e.left)) {
    const left = fold(e.left);
    const right = fold(e.right);
    if (t.isNullLiteral(left) && t.isNullLiteral(right)) return t.booleanLiteral(true);
    if (e.operator === '==' && t.isNullLiteral(right) && literal(left)) return t.booleanLiteral(false);
    // `(x ?? null) == null` is `x == null`; `(x ?? null) === 50` is `x === 50` (neither nullish value is 50)
    if (t.isLogicalExpression(left) && left.operator === '??' && known(left.right) && ((e.operator === '==' && t.isNullLiteral(right)) || literal(right))) return t.binaryExpression(e.operator, left.left, right);
    return t.binaryExpression(e.operator, left, right);
  }
  if (t.isConditionalExpression(e)) {
    const test = fold(e.test);
    if (t.isBooleanLiteral(test)) return fold(test.value ? e.consequent : e.alternate);
    return t.conditionalExpression(test, fold(e.consequent), fold(e.alternate));
  }
  return e;
}


/** How a synthesised part (BitsPartMap.synth / synthIn) is written inside the parent part `parent`, if it can sit there. */
function synthSpec(map: BitsPartMap, parent: string): SynthPart | undefined {
  if (map.synth) return map.synth.parent === parent ? map.synth : undefined;
  return map.synthIn && Object.hasOwn(map.synthIn, parent) ? map.synthIn[parent] : undefined;
}

/** `v === true`: bits-ui's boolean of a Radix CheckedState */
function isTrue(v: t.Expression): t.Expression {
  return t.binaryExpression('===', v, t.booleanLiteral(true));
}

/** `typeof v === 'string'`: a Radix CheckedState is 'indeterminate' (a test TypeScript allows on a plain boolean too) */
function isString(v: t.Expression): t.Expression {
  return t.binaryExpression('===', t.unaryExpression('typeof', v), t.stringLiteral('string'));
}

/** The state props of a part: a Radix prop `x` and `defaultX` mapped to the same bits-ui prop, with `onXChange`. */
function stateTriples(map: BitsPartMap): StateTriple[] {
  const out: StateTriple[] = [];
  // (M3: a core takes Radix's state props as they are: nothing is bound)
  if (map.core) return out;
  for (const [prop, to] of Object.entries(map.props)) {
    const cap = prop.charAt(0).toUpperCase() + prop.slice(1);
    const def = `default${cap}`;
    const change = `on${cap}Change`;
    // `defaultX` absent: Radix has no default for this value (DropdownMenu.RadioGroup), so it is controlled or fixed
    if (typeof to !== 'string' || (map.props[def] !== undefined && map.props[def] !== to) || /^default[A-Z]/.test(prop)) continue;
    const toChange = map.events[change];
    if (toChange) out.push({ prop, def, change, to, toChange, ...(map.props[def] === to ? { hasDefault: true } : {}) });
  }
  return out;
}

function statePairs(map: BitsPartMap): Set<string> {
  return new Set(stateTriples(map).flatMap((p) => [p.prop, p.def, p.change]));
}

function attrValue(a: Extract<AttrNode, { kind: 'static' | 'expr' | 'bool' }>): t.Expression {
  return a.kind === 'bool' ? t.booleanLiteral(true) : a.kind === 'static' ? t.stringLiteral(a.value) : a.expr;
}

/** `bind:open={() => value, change}`: bits-ui reads the value and writes through the callback (none: it stays). */
function binding(to: string, value: t.Expression, change: t.Expression | null, comp?: ComponentIR): AttrNode {
  const fn = change ? unwrap(change) : null;
  // a function written here, a React state setter or a function the component declares is the setter; any other name
  // may hold undefined (an optional callback prop), so it is called if set
  const kind = fn && t.isIdentifier(fn) ? comp?.bindings.get(fn.name)?.kind : undefined;
  const direct = t.isArrowFunctionExpression(fn) || t.isFunctionExpression(fn) || kind === 'setter' || kind === 'function' || kind === 'dispatch';
  const setter = !change ? t.arrowFunctionExpression([], t.blockStatement([])) : direct ? change : t.arrowFunctionExpression([t.identifier('next')], t.optionalCallExpression(change, [t.identifier('next')], true));
  return { kind: 'expr', name: `bind:${to}`, expr: t.sequenceExpression([t.arrowFunctionExpression([], value), setter]) };
}

/** The component's own rest props, spread onto the part. */
function restSpread(comp: ComponentIR, attrs: AttrNode[]): boolean {
  return !!comp.rest && attrs.some((a) => a.kind === 'spread' && t.isIdentifier(unwrap(a.expr), { name: comp.rest ?? '' }));
}

function contains(root: ElementNode, target: ElementNode): boolean {
  let found = false;
  visitNodes(root.children, (n) => {
    if (n === target) found = true;
  });
  return found;
}

function visitNodes(nodes: TNode[], fn: (n: TNode) => void): void {
  for (const n of nodes) {
    fn(n);
    switch (n.type) {
      case 'element':
        visitNodes(n.children, fn);
        for (const a of n.attrs) if (a.kind === 'slotProp') visitNodes(a.children, fn);
        break;
      case 'if':
        for (const b of n.branches) visitNodes(b.children, fn);
        break;
      case 'slot':
        visitNodes(n.fallback, fn);
        break;
      case 'for':
      case 'fragment':
      case 'keyed':
      case 'presence':
        visitNodes(n.children, fn);
        break;
      default:
        break;
    }
  }
}

/** Replaces `target` with `replacement` wherever it sits under `root`. */
function replaceNode(root: ElementNode, target: ElementNode, replacement: TNode): void {
  const swap = (list: TNode[]): void => {
    const i = list.indexOf(target);
    if (i >= 0) list[i] = replacement;
  };
  const walk = (nodes: TNode[]): void => {
    swap(nodes);
    for (const n of nodes) {
      switch (n.type) {
        case 'element':
          walk(n.children);
          for (const a of n.attrs) if (a.kind === 'slotProp') walk(a.children);
          break;
        case 'if':
          for (const b of n.branches) walk(b.children);
          break;
        case 'slot':
          walk(n.fallback);
          break;
        case 'for':
        case 'fragment':
        case 'keyed':
        case 'presence':
          walk(n.children);
          break;
        default:
          break;
      }
    }
  };
  walk(root.children);
}
