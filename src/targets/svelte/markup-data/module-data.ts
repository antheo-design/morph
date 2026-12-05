import * as t from '@babel/types';
import type { AttrNode, ComponentIR, FragmentDef, ModuleIR, TNode } from '../../../ir/model.js';
import { lowerModuleFragments } from '../../../ir/lower.js';
import type { WebContext } from '../../shared/module.js';
import { moduleLets } from '../../shared/script.js';
import { MARKUP_ELEMENT_TYPE, MARKUP_TYPE, MARKUP_VIEW } from './helper.js';
import { markupTypes, planSites, textType } from './sites.js';

/**
 * Elements that module code builds (Svelte, markup as data): a table of elements (`const DOODLES = [<path/>, …]`), a
 * table of functions that return one (`(g) => <g/>`), a function that builds them in statements (`marked(text, ranges)`
 * pushing `<mark>`s and strings). The code stays as written, each element a record (see sites.ts); the sites become
 * snippets of a file of their own, `<Main>Elements.svelte`, exported from its module script, which the main file's
 * module script imports (a snippet of the main file itself would be declared after the module code that reads it).
 *
 * Only where every read is known: the value is not exported, no module code, hook or component script reads it, and a
 * component's markup reads it (or a loop item over it) only as a child, drawn by MarkupView as React draws a child, or
 * in places that do not render it (a DOM element's attribute, a test, a key). Anything else keeps its module-jsx error.
 */

/** The template nodes drawn through MarkupView, as the Svelte template finds them. */
const drawn = new WeakSet<object>();

/** The template's value node reads elements module code holds as data: drawn by MarkupView. */
export function drawsModuleData(node: object): boolean {
  return drawn.has(node);
}

export interface ModuleDataPlan {
  /** the module names whose code is written as data */
  names: string[];
  /** the sites, as render helpers of the module the file of sites prints as snippets */
  sites: FragmentDef[];
  /** a site draws a child value through MarkupView */
  view: boolean;
  /** the code names `Markup` once committed (a type React wrote as ReactNode) */
  type(): boolean;
  /** rewrites the statements (records in place of elements) and marks the template reads drawn by MarkupView */
  commit(): void;
}

const isJsx = (n: t.Node): boolean => t.isJSXElement(n) || t.isJSXFragment(n);

function containsJsx(node: t.Node): boolean {
  let found = false;
  t.traverseFast(node, (n) => {
    if (isJsx(n)) found = true;
  });
  return found;
}

/** The identifiers an expression reads (references only: not a member's property or an object's key). */
function referencedNodes(node: t.Node): t.Identifier[] {
  const out: t.Identifier[] = [];
  t.traverse(node, (n, ancestors) => {
    if (!t.isIdentifier(n)) return;
    const parent = ancestors[ancestors.length - 1]?.node;
    const grand = ancestors[ancestors.length - 2]?.node;
    if (!parent || t.isReferenced(n, parent, grand)) out.push(n);
  });
  return out;
}

/** The names an expression reads (references only: not a member's property or an object's key). */
function referenced(node: t.Node): Set<string> {
  const out = new Set<string>();
  for (const n of referencedNodes(node)) out.add(n.name);
  return out;
}

/** Every name any source node under `value` mentions (the IR's own objects walked through). */
function mentioned(value: unknown, names: ReadonlySet<string>, out: Set<string>, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) return;
  seen.add(value);
  if (t.isNode(value)) {
    t.traverseFast(value, (n) => {
      if (t.isIdentifier(n) && names.has(n.name)) out.add(n.name);
    });
    return;
  }
  if (value instanceof Map) {
    for (const v of value.values()) mentioned(v, names, out, seen);
    return;
  }
  if (Array.isArray(value)) {
    for (const v of value) mentioned(v, names, out, seen);
    return;
  }
  for (const v of Object.values(value)) mentioned(v, names, out, seen);
}

/** A name in SCREAMING_CASE as a camelCase prefix (`DOODLES` → `doodles`, `STICKER_SET` → `stickerSet`). */
function prefixOf(name: string): string {
  if (!/^[A-Z0-9_]+$/.test(name)) return name;
  return name.toLowerCase().replace(/_+([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/** Reads React at run time (outside types): a factory of components, or a test of elements. */
function readsReact(stmt: t.Statement, reactNames: ReadonlySet<string>): boolean {
  let found = false;
  const visit = (n: t.Node): void => {
    if (found || n.type.startsWith('TS')) return;
    if (t.isIdentifier(n) && reactNames.has(n.name)) found = true;
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'typeArguments') continue;
      const value: unknown = Reflect.get(n, key);
      for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child)) visit(child);
    }
  };
  visit(stmt);
  return found;
}

/**
 * Every function in the statement changes nothing outside itself and reads no module `let`: a template re-runs a call
 * when what it reads changes, which is not React's count of renders, so a call must give the same value and leave
 * nothing behind however often it runs (`let calls = 0; function badge() { calls += 1; … }` does not). A call of
 * another function of the module that fails this fails it too; other calls are not looked into.
 */
function effectFree(stmt: t.Statement, mutable: ReadonlySet<string>, impure: ReadonlySet<string>): boolean {
  let ok = true;
  // each outermost function of the statement, with everything declared inside it (a nested callback's locals are its
  // locals too: `forEach(([s, e]) => { at = e; })` writes the outer function's own `at`; a nested callback's parameters
  // count as parameters: they may be reassigned, not written through)
  const outermost: t.Function[] = [];
  const find = (n: t.Node): void => {
    if (t.isFunction(n)) {
      outermost.push(n);
      return;
    }
    for (const key of t.VISITOR_KEYS[n.type] ?? []) {
      const child: unknown = Reflect.get(n, key);
      for (const c of Array.isArray(child) ? child : [child]) if (t.isNode(c)) find(c);
    }
  };
  find(stmt);
  for (const fn of outermost) {
    if (!ok) break;
    const own = new Set<string>();
    const params = new Set<string>();
    for (const p of fn.params) for (const n of Object.keys(t.getBindingIdentifiers(p))) params.add(n);
    t.traverseFast(fn.body, (n) => {
      if (t.isVariableDeclarator(n)) for (const name of Object.keys(t.getBindingIdentifiers(n.id))) own.add(name);
      if (t.isFunctionDeclaration(n) && n.id) own.add(n.id.name);
      if (t.isFunction(n)) for (const p of n.params) for (const name of Object.keys(t.getBindingIdentifiers(p))) params.add(name);
    });
    const root = (e: t.Node): { name: string; member: boolean } | null => {
      let cur = e;
      let member = false;
      while (t.isMemberExpression(cur) || t.isOptionalMemberExpression(cur)) {
        cur = cur.object;
        member = true;
      }
      return t.isIdentifier(cur) ? { name: cur.name, member } : null;
    };
    t.traverseFast(fn.body, (n) => {
      if (!ok) return;
      if (t.isAssignmentExpression(n) || t.isUpdateExpression(n)) {
        const target = root(t.isAssignmentExpression(n) ? n.left : n.argument);
        // the function's own locals, or its parameters themselves (not what they point to: the caller's objects)
        if (!target || !(own.has(target.name) || (params.has(target.name) && !target.member))) ok = false;
      } else if (t.isIdentifier(n) && mutable.has(n.name) && !own.has(n.name) && !params.has(n.name)) ok = false;
      else if ((t.isCallExpression(n) || t.isOptionalCallExpression(n)) && t.isIdentifier(n.callee) && impure.has(n.callee.name)) ok = false;
    });
  }
  return ok;
}

/** The module's functions that fail effectFree, each with the ones it calls. */
function impureFunctions(mod: ModuleIR, mutable: ReadonlySet<string>): Set<string> {
  const fns = new Map<string, t.Statement>();
  for (const s of mod.moduleBody) {
    const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isFunctionDeclaration(d) && d.id) fns.set(d.id.name, s);
    if (t.isVariableDeclaration(d)) for (const v of d.declarations) if (t.isIdentifier(v.id) && v.init && t.isFunction(v.init)) fns.set(v.id.name, s);
  }
  const impure = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, s] of fns) {
      if (impure.has(name) || effectFree(s, mutable, impure)) continue;
      impure.add(name);
      grew = true;
    }
  }
  return impure;
}

/** The type may hold an element (or is not known): a read of it anywhere but where MarkupView draws it may differ. */
function mayHoldElement(type: t.TSType | null): boolean {
  if (!type) return true;
  let holds = false;
  t.traverseFast(type, (n) => {
    if (t.isTSTypeReference(n) || t.isTSImportType(n) || t.isTSAnyKeyword(n) || t.isTSUnknownKeyword(n) || t.isTSObjectKeyword(n) || t.isTSTypeQuery(n)) holds = true;
  });
  return holds;
}

/**
 * Where the components' markup reads the data, and whether every read is one MarkupView draws exactly. `fails` gets the
 * data names a read cannot be (passed to a component, a render helper or a slot, mixed with a snippet prop); `draws`
 * the value nodes to draw.
 */
function templateReads(comps: ComponentIR[], data: ReadonlySet<string>, fails: Set<string>, draws: object[], text: (e: t.Expression) => boolean, snippets: ReadonlySet<string>, typeOf: (e: t.Expression) => t.TSType | null): void {
  for (const comp of comps) {
    const snippetProps = new Set(comp.props.filter((p) => p.kind === 'children' || p.kind === 'node').map((p) => p.local));
    /** the data an expression reads, directly or through a loop item or local over it */
    const origins = (e: t.Node, tainted: ReadonlyMap<string, Set<string>>): Set<string> => {
      const out = new Set<string>();
      for (const n of referenced(e)) {
        if (data.has(n) || snippets.has(n)) out.add(n);
        for (const o of tainted.get(n) ?? []) out.add(o);
      }
      return out;
    };
    // (only the data's own names fail: a snippet value is not this plan's to drop)
    const fail = (from: Iterable<string>): void => {
      for (const n of from) if (data.has(n)) fails.add(n);
    };
    // a read anywhere MarkupView does not draw it: only of a value that cannot be an element (a size, a key)
    const quiet = (e: t.Node, tainted: ReadonlyMap<string, Set<string>>): void => {
      for (const id of referencedNodes(e)) {
        if (!data.has(id.name) && !tainted.has(id.name)) continue;
        if (mayHoldElement(typeOf(id))) fail(origins(id, tainted));
      }
    };
    const withLocals = (locals: t.VariableDeclaration[], tainted: ReadonlyMap<string, Set<string>>): Map<string, Set<string>> => {
      const next = new Map(tainted);
      for (const l of locals) {
        for (const d of l.declarations) {
          const from = d.init ? origins(d.init, next) : new Set<string>();
          if (!from.size) continue;
          for (const name of Object.keys(t.getBindingIdentifiers(d.id))) next.set(name, from);
        }
      }
      return next;
    };
    const attrs = (list: AttrNode[], component: boolean, tainted: ReadonlyMap<string, Set<string>>): void => {
      for (const a of list) {
        if (a.kind === 'slotProp') {
          if (a.when) fail(origins(a.when, tainted));
          if (a.render) fail(origins(a.render, tainted));
          nodes(a.children, tainted);
          continue;
        }
        const e = a.kind === 'expr' || a.kind === 'spread' || a.kind === 'ref' || a.kind === 'style' || a.kind === 'html' ? a.expr : a.kind === 'event' ? a.handler : null;
        // a DOM element's attribute renders no element (React writes it as text too); a component's prop may
        if (e && component) fail(origins(e, tainted));
        else if (e) quiet(e, tainted);
      }
    };
    const nodes = (list: TNode[], tainted: ReadonlyMap<string, Set<string>>): void => {
      for (const n of list) node(n, tainted);
    };
    const node = (n: TNode, tainted: ReadonlyMap<string, Set<string>>): void => {
      switch (n.type) {
        case 'text':
        case 'unconverted':
          return;
        case 'expr': {
          const from = origins(n.expr, tainted);
          if (![...from].some((o) => data.has(o))) return;
          // a snippet (one the component is given, or markup the file's data holds as a snippet) has no Markup form:
          // MarkupView would draw nothing for it
          if ([...from].some((o) => snippets.has(o)) || [...referenced(n.expr)].some((r) => snippetProps.has(r))) fail(from);
          // text by React's types (a size read from the same row): printed as it is
          else if (!text(n.expr)) draws.push(n);
          else quiet(n.expr, tainted);
          return;
        }
        case 'element': {
          const component = n.component || /^[A-Z]/.test(n.tag);
          attrs(n.attrs, component, tainted);
          for (const e of [...Object.values(n.motion ?? {}), ...(n.portal ? [n.portal] : []), ...(n.asChild ? [n.asChild] : [])]) fail(origins(e, tainted));
          nodes(n.children, tainted);
          return;
        }
        case 'if':
          for (const b of n.branches) {
            if (b.test) quiet(b.test, tainted);
            nodes(b.children, tainted);
          }
          return;
        case 'for': {
          const from = origins(n.iterable, tainted);
          let inner: Map<string, Set<string>> = new Map(tainted);
          if (from.size && n.item) for (const name of Object.keys(t.getBindingIdentifiers(n.item))) inner.set(name, from);
          inner = withLocals(n.locals, inner);
          if (n.key) quiet(n.key, inner);
          nodes(n.children, inner);
          return;
        }
        case 'slot':
          for (const a of n.args ?? []) fail(origins(a, tainted));
          nodes(n.fallback, tainted);
          return;
        case 'render':
          for (const a of n.args) fail(origins(a, tainted));
          return;
        case 'keyed':
          quiet(n.key, tainted);
          nodes(n.children, tainted);
          return;
        case 'fragment':
          nodes(n.children, tainted);
          return;
        case 'presence':
          attrs(n.attrs, false, tainted);
          nodes(n.children, tainted);
          return;
      }
    };
    node(comp.template, new Map());
    for (const f of comp.fragments) node(f.template, withLocals(f.locals, new Map()));
    for (const v of comp.markupValues ?? []) node(v.template, new Map());
  }
}

/**
 * Plans the module's statements that build elements as data. Nothing changes until `commit`; null when none can be.
 * `taken`: every name the module and its components use (the site names are added to it).
 */
export function planModuleData(mod: ModuleIR, ctx: WebContext, reactNames: ReadonlySet<string>, taken: Set<string>): ModuleDataPlan | null {
  if (!mod.components.length || [MARKUP_VIEW, MARKUP_TYPE, MARKUP_ELEMENT_TYPE].some((n) => taken.has(n))) return null;
  const statements = new Map<t.Statement, string[]>();
  const mutable = moduleLets(mod.moduleBody);
  const impure = impureFunctions(mod, mutable);
  for (const s of mod.moduleBody) {
    if (!(t.isVariableDeclaration(s) || t.isFunctionDeclaration(s)) || !containsJsx(s) || readsReact(s, reactNames) || !effectFree(s, mutable, impure)) continue;
    const names = Object.keys(t.getOuterBindingIdentifiers(s));
    // exported: other files read it as a value, where nothing says how they render it
    if (!names.length || names.some((n) => mod.exportedNames.has(n))) continue;
    statements.set(s, names);
  }
  if (!statements.size) return null;
  const imports = new Set(mod.imports.filter((d) => d.importKind !== 'type').flatMap((d) => d.specifiers.filter((s) => !(t.isImportSpecifier(s) && s.importKind === 'type')).map((s) => s.local.name)));
  const typeOf = (e: t.Expression): t.TSType | null => ctx.oracle?.typeOfExpression(ctx.sourceFile, e.loc) ?? null;
  // markup Svelte holds as snippets: the file's data, a component's data, the file's render helpers
  const snippets = new Set([...(mod.markupValues ?? []), ...mod.components.flatMap((c) => c.markupValues ?? []), ...(mod.snippetHelpers?.defs ?? [])].map((v) => v.name));
  // and the module values that hold them (`const DOODLES = [doodles, doodles2]` once lowering took its elements out)
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of mod.moduleBody) {
      if (statements.has(s)) continue;
      const reads = new Set<string>();
      mentioned(s, snippets, reads, new WeakSet());
      if (!reads.size) continue;
      for (const n of Object.keys(t.getOuterBindingIdentifiers(s))) {
        if (snippets.has(n)) continue;
        snippets.add(n);
        grew = true;
      }
    }
  }
  for (;;) {
    const data = new Set([...statements.values()].flat());
    const fails = new Set<string>();
    // module code that is not data, hooks, and the components' script code read it as a value they may hand on
    for (const s of mod.moduleBody) if (!statements.has(s)) mentioned(s, data, fails, new WeakSet());
    mentioned(mod.hooks, data, fails, new WeakSet());
    for (const c of mod.components) mentioned([c.items, c.props, c.bindings, c.keptMarkup ?? [], c.provides], data, fails, new WeakSet());
    mentioned(mod.markupValues ?? [], data, fails, new WeakSet());
    mentioned(mod.snippetHelpers?.defs ?? [], data, fails, new WeakSet());
    const draws: object[] = [];
    templateReads(mod.components, data, fails, draws, (e) => {
      const type = typeOf(e);
      return type !== null && textType(type);
    }, snippets, typeOf);
    // a statement that reads data dropped is dropped too (it would hold a stand-in)
    for (const [s, names] of statements) {
      const reads = new Set<string>();
      mentioned(s, data, reads, new WeakSet());
      if ([...reads].some((r) => fails.has(r) && !names.includes(r))) for (const n of names) fails.add(n);
    }
    for (const [s, names] of statements) if (names.some((n) => fails.has(n))) statements.delete(s);
    if (fails.size) {
      if (!statements.size) return null;
      continue;
    }
    // every read is drawn exactly: plan the sites
    const planned: { stmt: t.Statement; commit: () => void; fns: [string, t.ArrowFunctionExpression][]; view: boolean }[] = [];
    let refused: t.Statement | null = null;
    for (const [stmt, names] of statements) {
      const result = planSites([stmt], {
        moduleNames: imports,
        motionNames: mod.motionNames,
        snippetProps: new Set(),
        taken: { has: (n) => taken.has(n), add: (n) => taken.add(n) },
        typeOf,
        prefix: prefixOf(names[0] ?? 'value'),
        script: true,
      });
      if (!result.ok) {
        refused = stmt;
        break;
      }
      planned.push({ stmt, commit: result.commit, fns: result.sites.map((s): [string, t.ArrowFunctionExpression] => [s.name, s.fn]), view: result.view });
    }
    if (refused) {
      statements.delete(refused);
      if (!statements.size) return null;
      continue;
    }
    const defs = lowerModuleFragments(mod, new Map(planned.flatMap((p) => p.fns)));
    if (!defs) return null;
    let type = false;
    return {
      names: [...statements.values()].flat(),
      sites: defs,
      view: planned.some((p) => p.view),
      type: () => type,
      commit: () => {
        for (const p of planned) {
          p.commit();
          type = markupTypes([p.stmt]) || p.view || type;
        }
        for (const d of draws) drawn.add(d);
      },
    };
  }
}
