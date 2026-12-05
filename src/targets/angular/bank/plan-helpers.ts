import { relative } from 'node:path';
import * as t from '@babel/types';
import type { ModuleIR, ScriptItem, TNode } from '../../../ir/model.js';
import type { TypeOracle } from '../../../ir/oracle.js';
import { unwrap } from '../../../ir/lower.js';
import { resolveLocal, type Project } from '../../../analyzer/deps.js';
import { toPosix } from '../../../utils/fs-safe.js';
import { bankHelpers, declaredFunction, returnedValues, type BankHelper } from './helpers.js';
import { readNames, readsOfProp, readsOnlyData, slotsOfProp, walk } from './receivers.js';
import { BANK_READS, BANK_RECEIVERS, componentOf, passesOn } from './plan.js';

/** Per module: its render helpers written as functions returning bank values (bank/helpers.ts), when the plan took them. */
export const BANK_HELPERS = new WeakMap<ModuleIR, BankHelper[]>();
/** Per module: why each render helper that builds markup was not taken, by name (said in its module-jsx error). */
export const HELPER_REFUSALS = new WeakMap<ModuleIR, Map<string, string>>();

/** The values an expression may evaluate to, through `?:` arms and the right side of `&&` / `||` / `??`. */
function valueArms(e: t.Expression): Set<t.Node> {
  const out = new Set<t.Node>();
  const arms = (x: t.Expression): void => {
    const n = unwrap(x);
    out.add(n);
    if (t.isConditionalExpression(n)) {
      arms(n.consequent);
      arms(n.alternate);
    } else if (t.isLogicalExpression(n)) arms(n.right);
  };
  arms(e);
  return out;
}

/** Whether every read of one of `names` in `root` is the callee of a call that is one of `values`. */
function onlyCallsAmong(root: t.Node, names: ReadonlySet<string>, values: ReadonlySet<t.Node>): boolean {
  let ok = true;
  t.traverse(root, (n, ancestors) => {
    if (!ok || !t.isIdentifier(n) || !names.has(n.name)) return;
    const parent = ancestors[ancestors.length - 1];
    if (parent && (t.isMemberExpression(parent.node) || t.isOptionalMemberExpression(parent.node)) && parent.key === 'property' && !parent.node.computed) return;
    if (parent && t.isObjectProperty(parent.node) && parent.key === 'key' && !parent.node.computed) return;
    if (!(parent && t.isCallExpression(parent.node) && parent.key === 'callee' && values.has(parent.node))) ok = false;
  });
  return ok;
}

function readsAny(e: t.Node, names: ReadonlySet<string>): boolean {
  return [...readNames(e)].some((n) => names.has(n));
}

/** Every code node a script item holds, its lists included (a block's statements, an effect's dependencies). */
function itemNodes(item: ScriptItem): t.Node[] {
  const out: t.Node[] = [];
  for (const v of Object.values(item)) {
    if (t.isNode(v)) out.push(v);
    else if (Array.isArray(v)) for (const x of v) if (t.isNode(x)) out.push(x);
  }
  return out;
}

/**
 * Render helpers kept as module code (bank/helpers.ts), planned across the conversion: the module's helpers, and its
 * functions that return a helper's value as it is (`triggerIcon = (i, a) => (i === 'none' ? null : renderIcon(i, 15))`),
 * are the module's markup functions. Every use of one, in any module of the conversion, must be a value that renders:
 * `{renderIcon(icon, 14)}` (printed through `[morphNode]`) or a component prop (`icon={triggerIcon(icon, auto)}`) that
 * the receiving component renders as markup (its `{icon}` reads and node slots through `[morphNode]`, as module data).
 * Any other use refuses the module's helpers, with the reason in their module-jsx error (HELPER_REFUSALS).
 */
export function planHelpers(modules: Map<string, ModuleIR>, project: Project, oracle: TypeOracle): void {
  const owners = new Map<ModuleIR, { helpers: BankHelper[]; fns: Set<string> }>();
  for (const mod of modules.values()) {
    const { helpers, refused } = bankHelpers(mod);
    if (refused.size) HELPER_REFUSALS.set(mod, new Map([...refused].map(([n, r]) => [n, `${r.why} (line ${r.line ?? '?'})`])));
    if (!helpers.length || refused.size) {
      // one refused helper of the file keeps the others as they were (a helper may return another's value)
      if (helpers.length) {
        const map = HELPER_REFUSALS.get(mod) ?? new Map<string, string>();
        for (const h of helpers) if (!map.has(h.name)) map.set(h.name, `another helper of the file is not converted (${[...refused.keys()].join(', ')})`);
        HELPER_REFUSALS.set(mod, map);
      }
      continue;
    }
    const fns = new Set(helpers.map((h) => h.name));
    // functions returning a helper's value as it is join them (followed through their returned values)
    let grew = true;
    while (grew) {
      grew = false;
      for (const stmt of mod.moduleBody) {
        const d = declaredFunction(stmt);
        if (!d || fns.has(d.name) || !readsAny(d.fn.body, fns)) continue;
        if (returnedValues(d.fn).some((v) => t.isCallExpression(v) && t.isIdentifier(v.callee) && fns.has(v.callee.name))) {
          fns.add(d.name);
          grew = true;
        }
      }
    }
    owners.set(mod, { helpers, fns });
  }
  if (!owners.size) return;
  const refuse = (owner: ModuleIR, why: string): void => {
    const plan = owners.get(owner);
    if (!plan) return;
    const map = HELPER_REFUSALS.get(owner) ?? new Map<string, string>();
    for (const h of plan.helpers) if (!map.has(h.name)) map.set(h.name, why);
    HELPER_REFUSALS.set(owner, map);
    owners.delete(owner);
  };
  // the owner's own code: every markup function reads the others only as values it returns
  for (const [owner, { fns }] of [...owners]) {
    for (const stmt of owner.moduleBody) {
      if (!readsAny(stmt, fns)) continue;
      const d = declaredFunction(stmt);
      const fn = d && fns.has(d.name) ? d.fn : null;
      if (fn && onlyCallsAmong(fn.body, fns, new Set(returnedValues(fn)))) continue;
      refuse(owner, `the file's code reads ${[...fns].filter((f) => readsAny(stmt, new Set([f]))).join(', ')} as a value (line ${stmt.loc?.start.line ?? '?'})`);
      break;
    }
    if (owners.has(owner) && owner.hooks.some((h) => h.items.some((i) => itemNodes(i).some((v) => readsAny(v, fns))))) refuse(owner, 'a hook of the file reads one of them');
  }
  // every module's components: what they render, and the props they pass
  const tentative = new Map<ModuleIR, { reads: TNode[]; receivers: { from: ModuleIR; tag: string; prop: string }[] }>();
  for (const owner of owners.keys()) tentative.set(owner, { reads: [], receivers: [] });
  for (const mod of modules.values()) {
    // the markup functions this module names: its own, and those it imports from an owner, by local name
    const visible = new Map<string, ModuleIR>();
    const own = owners.get(mod);
    if (own) for (const f of own.fns) visible.set(f, mod);
    for (const decl of mod.imports) {
      if (decl.importKind === 'type') continue;
      const file = resolveLocal(mod.file, decl.source.value, project);
      const other = file ? modules.get(file) : undefined;
      const plan = other ? owners.get(other) : undefined;
      if (!other || !plan) continue;
      for (const s of decl.specifiers) {
        if (t.isImportNamespaceSpecifier(s)) {
          refuse(other, `${toPosix(relative(project.root, mod.file))} imports the file as a namespace`);
          continue;
        }
        const imported = t.isImportDefaultSpecifier(s) ? other.defaultExport : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
        if (imported && plan.fns.has(imported)) visible.set(s.local.name, other);
      }
    }
    if (!visible.size) continue;
    const names = new Set(visible.keys());
    const ownersOf = (e: t.Node): ModuleIR[] => {
      const out = new Set<ModuleIR>();
      for (const n of readNames(e)) {
        const o = visible.get(n);
        if (o) out.add(o);
      }
      return [...out];
    };
    const where = (at: t.Node): string => `${toPosix(relative(project.root, mod.file))}:${at.loc?.start.line ?? '?'}`;
    // module code of another file that reads one (not the owner's own, checked above)
    if (!own)
      for (const stmt of mod.moduleBody) if (readsAny(stmt, names)) for (const o of ownersOf(stmt)) refuse(o, `module code of ${where(stmt)} reads one as a value`);
    for (const hook of mod.hooks) for (const i of hook.items) for (const v of itemNodes(i)) if (readsAny(v, names)) for (const o of ownersOf(v)) refuse(o, `a hook reads one (${where(v)})`);
    for (const comp of mod.components) {
      for (const item of comp.items) for (const v of itemNodes(item)) if (readsAny(v, names)) for (const o of ownersOf(v)) refuse(o, `${comp.name} reads one in its script code (${where(v)})`);
      walk([comp.template, ...comp.fragments.map((f) => f.template)], (n) => {
        if (n.type === 'expr') {
          if (!readsAny(n.expr, names)) return;
          for (const o of ownersOf(n.expr)) {
            if (onlyCallsAmong(n.expr, names, valueArms(n.expr))) tentative.get(o)?.reads.push(n);
            else refuse(o, `${comp.name} renders a value made from one (${where(n.expr)})`);
          }
          return;
        }
        if (n.type !== 'element') {
          const tests: t.Node[] =
            n.type === 'if' ? n.branches.flatMap((b) => (b.test ? [b.test] : [])) : n.type === 'for' ? [n.iterable, ...n.locals] : n.type === 'keyed' ? [n.key] : n.type === 'render' ? n.args : n.type === 'slot' ? (n.args ?? []) : n.type === 'presence' ? n.attrs.flatMap((a) => (a.kind === 'expr' ? [a.expr] : [])) : [];
          for (const e of tests) if (readsAny(e, names)) for (const o of ownersOf(e)) refuse(o, `${comp.name} tests or loops over a value made from one (${where(e)})`);
          return;
        }
        for (const a of n.attrs) {
          const e = a.kind === 'event' ? a.handler : a.kind === 'static' || a.kind === 'bool' || a.kind === 'slotProp' ? null : a.expr;
          if (!e || !readsAny(e, names)) continue;
          for (const o of ownersOf(e)) {
            if (a.kind === 'expr' && n.component && onlyCallsAmong(e, names, valueArms(e))) tentative.get(o)?.receivers.push({ from: mod, tag: n.tag, prop: a.name });
            else refuse(o, `<${n.tag}> ${a.kind === 'event' ? 'reads one in a handler' : n.component ? 'gets a value made from one' : 'is not a component'} (${where(e)})`);
          }
        }
      });
    }
  }
  // the receivers: as for module data, each renders the prop as markup and reads nothing else of it in script code
  for (const [owner, plan] of tentative) {
    if (!owners.has(owner)) continue;
    const reads: TNode[] = [...plan.reads];
    const receiverMods: ModuleIR[] = [owner];
    let why: string | null = null;
    for (const r of plan.receivers) {
      const found = componentOf(r.from, r.tag, modules, project);
      if (!found) {
        why = `<${r.tag}> is not a component of this conversion`;
        break;
      }
      const decl = found.comp.props.find((p) => p.key === r.prop);
      if (!decl) {
        why = `<${r.tag}> has no prop "${r.prop}"`;
        break;
      }
      const on = passesOn(found.comp, decl.local);
      if (on) {
        why = `<${r.tag}> passes "${r.prop}" on to <${on}>, whose reads of it are not followed`;
        break;
      }
      const prop = new Set([decl.local]);
      if (found.comp.items.some((item) => itemNodes(item).some((v) => !readsOnlyData(v, prop, new Set())))) {
        why = `<${r.tag}> reads "${r.prop}" in its script code`;
        break;
      }
      const marked: TNode[] = [...readsOfProp(found.comp, r.prop)].filter((n) => {
        const kind = oracle.elementKind(found.mod.file, n.expr.loc);
        return kind.element || kind.unknown;
      });
      marked.push(...slotsOfProp(found.comp, r.prop));
      if (!marked.length) {
        why = `<${r.tag}> does not render "${r.prop}" as markup (it prints it as text, tests it or passes it on)`;
        break;
      }
      reads.push(...marked);
      receiverMods.push(found.mod);
    }
    if (why) {
      refuse(owner, why);
      continue;
    }
    // inside the banked markup, a read of the helper's own values that may be markup renders through the directive too
    const helpers = owners.get(owner)?.helpers ?? [];
    for (const h of helpers)
      for (const p of h.pieces)
        walk([p.template], (n) => {
          if (n.type !== 'expr') return;
          const kind = oracle.elementKind(owner.file, n.expr.loc);
          if (kind.element || kind.unknown) reads.push(n);
        });
    BANK_HELPERS.set(owner, helpers);
    for (const n of reads) BANK_READS.add(n);
    for (const m of receiverMods) BANK_RECEIVERS.add(m);
  }
}
