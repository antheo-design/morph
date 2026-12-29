import * as t from '@babel/types';
import type { ComponentIR, FragmentDef, KeptMarkup, ModuleIR, TNode } from '../../../ir/model.js';
import { lowerModuleFragments } from '../../../ir/lower.js';
import type { WebContext } from '../../shared/module.js';
import { reactValues, runtimeReadsIn } from '../../shared/react-values.js';
import { MARKUP_ELEMENT_TYPE, MARKUP_TYPE, MARKUP_VIEW, useMarkupHelper } from './helper.js';
import { markupTypes, planSites } from './sites.js';

/**
 * One component's elements held as data on Svelte (see sites.ts): the code lowering kept because a template has no
 * form for it (FunctionIR.keptMarkup), written as script code that builds records, and the sites as snippets. Each
 * kept piece is written only when every element in it can be (otherwise its error stays as lowering reported it).
 */
export class MarkupData {
  /** the sites, as render helpers the template prints as snippets */
  readonly sites: FragmentDef[] = [];
  /** the kept values written, by the names they declare */
  readonly written = new Set<string>();
  /** a site or the template draws a value through MarkupView */
  view = false;
  /** the code names `Markup` (a type React wrote as ReactNode, or a site's child value) */
  type = false;
  private readonly kept: KeptMarkup[];
  /** the kept expressions already written, each once (a template printed twice finds it here) */
  private readonly drawn = new Map<KeptMarkup, t.Expression>();

  constructor(
    private readonly mod: ModuleIR,
    private readonly comp: ComponentIR,
    private readonly ctx: WebContext,
    /** a name is free in the file */
    private readonly free: (name: string) => boolean,
    private readonly reserve: (name: string) => void,
  ) {
    this.kept = comp.keptMarkup ?? [];
  }

  /** The kept values this component writes, each planned and rewritten in place; the rest keep their error. */
  values(): Extract<KeptMarkup, { kind: 'value' }>[] {
    if (!this.kept.length || ![MARKUP_VIEW, MARKUP_TYPE, MARKUP_ELEMENT_TYPE].every((n) => this.free(n))) return [];
    const out: Extract<KeptMarkup, { kind: 'value' }>[] = [];
    // a value the template reads anywhere but where lowering left it unconverted (`{items.length}` is fine in script,
    // but `{cell(r, c)}` printed as text would show an object): not written
    const templates = [this.comp.template, ...this.comp.fragments.map((f) => f.template)];
    const outside = readsOutsideUnconverted(templates);
    // the kept expressions the template renders (`{cell(r, c)}`): each must be drawable once the value is written
    const slots = inSlotProps(templates);
    const reads = this.kept.filter((k): k is Extract<KeptMarkup, { kind: 'expression' }> => k.kind === 'expression');
    for (const kept of this.kept) {
      if (kept.kind !== 'value' || kept.names.some((n) => outside.has(n))) continue;
      // M4: a block computing several values at once (`{ out, n }`, each read from the object after it): the template
      // reads the values, not the object, and would print the records as text; not written, the error stays
      if (kept.item.kind === 'block' && kept.item.members) continue;
      // M4: script code that reads the value (`const first = out[0]`, `out.length`) would read the records, and read
      // them once: not written, the error stays
      if (readByScript(this.comp, new Set(kept.names))) continue;
      const names = new Set(kept.names);
      const readers = reads.filter((r) => {
        let hit = false;
        t.traverseFast(r.expr, (n) => {
          if (t.isIdentifier(n) && names.has(n.name)) hit = true;
        });
        return hit;
      });
      // a read that holds elements of its own, or passes the value to a component's prop, would not be drawn
      if (readers.some((r) => slots.has(r.id) || containsJsx(r.expr))) continue;
      const item = kept.item;
      // an expression is planned inside a statement that holds it, so an element written as the whole value is a site too
      const holder = item.kind === 'derived' ? t.expressionStatement(item.init) : item.kind === 'function' && !t.isFunctionDeclaration(item.node) ? t.expressionStatement(item.node) : null;
      const roots: t.Node[] = item.kind === 'block' ? item.statements : holder ? [holder] : item.kind === 'function' ? [item.node] : [];
      // the render helpers it calls that lowering kept only for it (KeptMarkup `calls`): written the same way, as script
      // functions of their own in front of it, each returning what React's returned with its elements as records
      const called = (kept.calls ?? []).filter((c) => !this.written.has(c.name));
      const calledHolders = called.map((c) => (t.isFunctionDeclaration(c.node) ? c.node : t.expressionStatement(c.node)));
      // its own names are declared by the code being written
      for (const n of [...kept.names, ...called.map((c) => c.name)]) this.written.add(n);
      if (!this.plan([...roots, ...calledHolders], item.kind === 'derived' ? (kept.names[0] ?? 'value') : item.name, true)) {
        for (const n of [...kept.names, ...called.map((c) => c.name)]) this.written.delete(n);
        continue;
      }
      if (item.kind === 'derived' && holder) item.init = holder.expression;
      if ((item.kind === 'block' || item.kind === 'derived') && item.type) this.type = markupTypes([item.type]) || this.type;
      this.withdraw(kept.diagnostic);
      called.forEach((c, i) => {
        const h = calledHolders[i];
        const node = h && t.isExpressionStatement(h) && (t.isArrowFunctionExpression(h.expression) || t.isFunctionExpression(h.expression)) ? h.expression : c.node;
        out.push({ kind: 'value', item: { kind: 'function', name: c.name, node }, names: [c.name], reactive: false, after: kept.after, diagnostic: kept.diagnostic });
      });
      out.push(kept);
    }
    return out;
  }

  /**
   * A value the template renders where lowering left an `unconverted` node: the expression MarkupView draws (its
   * elements rewritten as records), or null when it has none.
   */
  /** The expression reads a kept value this component wrote as data. */
  readsWritten(expr: t.Node): boolean {
    let found = false;
    t.traverseFast(expr, (n) => {
      if (t.isIdentifier(n) && this.written.has(n.name)) found = true;
    });
    return found;
  }

  rendered(node: { kept?: string; value?: string }): t.Expression | null {
    if (node.value) {
      if (!this.written.has(node.value)) return null;
      this.view = true;
      return t.identifier(node.value);
    }
    // markup the template renders where it has no form for it (`{(() => { … return <b/>; })()}`): drawn when every
    // value it reads that lowering kept is written and every element inside it can be a record
    // markup passed to a component's prop (a snippet in Svelte, which the receiver may call with arguments): not a child
    if (node.kept !== undefined && inSlotProps([this.comp.template, ...this.comp.fragments.map((f) => f.template)]).has(node.kept)) return null;
    const entry = node.kept === undefined ? undefined : this.kept.find((k): k is Extract<KeptMarkup, { kind: 'expression' }> => k.kind === 'expression' && k.id === node.kept);
    const done = entry ? this.drawn.get(entry) : undefined;
    if (done) return t.cloneNode(done, true);
    const expr = entry?.expr;
    if (!entry || !expr || ![MARKUP_VIEW, MARKUP_TYPE, MARKUP_ELEMENT_TYPE].every((n) => this.free(n))) return null;
    let reads = false;
    let unwritten = false;
    const kept = new Set(this.kept.flatMap((k) => (k.kind === 'value' ? k.names : [])));
    t.traverseFast(expr, (n) => {
      if (!t.isIdentifier(n) || !kept.has(n.name)) return;
      reads = true;
      if (!this.written.has(n.name)) unwritten = true;
    });
    let jsx = false;
    t.traverseFast(expr, (n) => {
      if (t.isJSXElement(n) || t.isJSXFragment(n)) jsx = true;
    });
    if (unwritten || (!reads && !jsx) || this.templateOnly([expr])) return null;
    const holder = t.expressionStatement(expr);
    if (jsx && !this.plan([holder], 'value', false)) return null;
    this.withdraw(entry.diagnostic);
    this.view = true;
    this.drawn.set(entry, holder.expression);
    return holder.expression;
  }

  /**
   * Names the source declares that the Svelte script does not: render helpers written as snippets or inlined, markup
   * values, module markup, kept values not written, and what React does with its elements (`cloneElement`, `Children`).
   * Code that reads one cannot run as script.
   */
  private templateOnly(roots: t.Node[]): boolean {
    if (runtimeReadsIn(roots, reactValues(this.mod)).size) return true;
    const jsx = this.mod.moduleJsx;
    const names = new Set([
      ...this.comp.fragments.map((f) => f.name),
      ...(this.comp.markupValues ?? []).map((v) => v.name),
      ...(this.mod.markupValues ?? []).map((v) => v.name),
      ...(this.mod.snippetHelpers?.defs ?? []).map((d) => d.name),
      ...jsx.renderFns.keys(),
      ...jsx.constants.keys(),
      ...jsx.maps.keys(),
      ...this.kept.flatMap((k) => (k.kind === 'value' ? k.names.filter((n) => !this.written.has(n)) : [])),
    ]);
    let found = false;
    for (const root of roots) {
      t.traverseFast(root, (n) => {
        if (!t.isIdentifier(n)) return;
        // a name of the component's own that lowering wrote into the template only (a render helper it inlined)
        const own = this.comp.refs.get(n);
        if (names.has(n.name) || (own !== undefined && !this.comp.bindings.has(own) && !this.written.has(own))) found = true;
      });
    }
    return found;
  }

  private plan(roots: t.Node[], prefix: string, script: boolean): boolean {
    if (this.templateOnly(roots)) return false;
    const taken = new Set<string>();
    const snippetProps = new Set(this.comp.props.filter((p) => p.kind === 'children' || p.kind === 'node').map((p) => p.local));
    const imports = this.mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name));
    const result = planSites(roots, {
      moduleNames: new Set([...this.mod.moduleJsx.moduleNames, ...imports, ...this.mod.components.map((c) => c.name)]),
      motionNames: this.mod.motionNames,
      snippetProps,
      taken: {
        has: (n: string) => taken.has(n) || !this.free(n),
        add: (n: string) => {
          taken.add(n);
        },
      },
      typeOf: (e) => this.ctx.oracle?.typeOfExpression(this.ctx.sourceFile, e.loc) ?? null,
      prefix,
      script,
    });
    if (!result.ok) return false;
    const fns = new Map(result.sites.map((s) => [s.name, s.fn]));
    const defs = lowerModuleFragments(this.mod, fns);
    if (!defs) return false;
    result.commit();
    for (const s of result.sites) this.reserve(s.name);
    this.sites.push(...defs);
    if (result.view) this.view = this.type = true;
    this.type = markupTypes(roots) || this.type;
    if (this.sites.length || this.view) useMarkupHelper(this.ctx.diagnostics);
    return true;
  }

  private withdraw(d: object): void {
    // an error is withdrawn once: a second read of the same value finds it gone
    const at = this.ctx.diagnostics.findIndex((x) => x === d);
    if (at >= 0) this.ctx.diagnostics.splice(at, 1);
  }
}

/** The names an expression of these templates reads, leaving out the nodes lowering left unconverted. */
function readsOutsideUnconverted(templates: TNode[]): Set<string> {
  const out = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const v of value) visit(v);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    if (t.isNode(value)) {
      t.traverseFast(value, (n) => {
        if (t.isIdentifier(n)) out.add(n.name);
      });
      return;
    }
    // an unconverted node, or a value read that lowering kept (`{cell(r, c)}`): drawn by MarkupView, not read here
    if (Reflect.get(value, 'type') === 'unconverted' || (Reflect.get(value, 'type') === 'expr' && typeof Reflect.get(value, 'kept') === 'string')) return;
    for (const v of Object.values(value)) visit(v);
  };
  visit(templates);
  return out;
}

/** The kept expressions these templates pass to a component's prop as its markup (`art={…}`), by id. */
function inSlotProps(templates: TNode[]): Set<string> {
  const out = new Set<string>();
  const visit = (value: unknown, inSlot: boolean): void => {
    if (Array.isArray(value)) {
      for (const v of value) visit(v, inSlot);
      return;
    }
    if (typeof value !== 'object' || value === null || t.isNode(value)) return;
    const kind: unknown = Reflect.get(value, 'kind');
    const type: unknown = Reflect.get(value, 'type');
    const kept: unknown = Reflect.get(value, 'kept');
    if (type === 'unconverted' && inSlot && typeof kept === 'string') out.add(kept);
    for (const v of Object.values(value)) visit(v, inSlot || kind === 'slotProp');
  };
  visit(templates, false);
  return out;
}

/** M4. Whether a script item of the component (its code, not its template) reads one of these names. */
function readByScript(comp: ComponentIR, names: ReadonlySet<string>): boolean {
  let found = false;
  for (const item of comp.items) {
    for (const value of Object.values(item)) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (!t.isNode(v)) continue;
        t.traverseFast(v, (n) => {
          if (t.isIdentifier(n) && names.has(comp.refs.get(n) ?? '')) found = true;
        });
      }
    }
  }
  return found;
}

function containsJsx(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (t.isJSXElement(n) || t.isJSXFragment(n)) found = true;
  });
  return found;
}
