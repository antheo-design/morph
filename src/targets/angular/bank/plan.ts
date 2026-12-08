import { relative } from 'node:path';
import * as t from '@babel/types';
import type { Diagnostic } from '../../../types.js';
import type { ComponentIR, ModuleIR, ScriptItem, TNode } from '../../../ir/model.js';
import type { TypeOracle } from '../../../ir/oracle.js';
import { resolveLocal, type Project } from '../../../analyzer/deps.js';
import { toPosix } from '../../../utils/fs-safe.js';
import { bankReceivers, markupHolders, markupKeys, propAliases, readsOfProp, readsOnlyData } from './receivers.js';
import { planHelpers } from './plan-helpers.js';

/**
 * The conversion-wide plan of the Angular template bank, made once before any file is emitted (a receiver may be
 * emitted before the file that passes it markup). For each module whose data holds markup (ModuleIR.markupValues):
 * either the module keeps its values and gets a bank (BANKED), and each `{…}` read of a receiver that renders them is
 * marked (BANK_READS) in a receiver module (BANK_RECEIVERS); or it is refused, with the reason located where the data is
 * passed, and each value is declared null as before. A module without markup values is not touched.
 */
export const BANKED = new WeakSet<ModuleIR>();
export const BANK_READS = new WeakSet<TNode>();
export const BANK_RECEIVERS = new WeakSet<ModuleIR>();

/** Whether a component passes an element it built to a render prop as it is (a slot node with `markup`, MarkupArg). */
function passesMarkupArgs(comp: ComponentIR): boolean {
  let found = false;
  const walk = (n: TNode): void => {
    if (found) return;
    switch (n.type) {
      case 'slot':
        if (n.markup?.length) found = true;
        n.fallback.forEach(walk);
        return;
      case 'element':
        for (const a of n.attrs) if (a.kind === 'slotProp') a.children.forEach(walk);
        n.children.forEach(walk);
        return;
      case 'if':
        n.branches.forEach((b) => b.children.forEach(walk));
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
  return found;
}

/** The component a module renders as `<tag>`: its own, or the one an import names (directly, not through a barrel). */
export function componentOf(mod: ModuleIR, tag: string, modules: Map<string, ModuleIR>, project: Project): { comp: ComponentIR; mod: ModuleIR } | null {
  const own = mod.components.find((c) => c.name === tag);
  if (own) return { comp: own, mod };
  for (const decl of mod.imports) {
    const spec = decl.specifiers.find((s) => s.local.name === tag);
    if (!spec || t.isImportNamespaceSpecifier(spec)) continue;
    const file = resolveLocal(mod.file, decl.source.value, project);
    const other = file ? modules.get(file) : undefined;
    if (!other) return null;
    const name = t.isImportDefaultSpecifier(spec) ? other.defaultExport : t.isIdentifier(spec.imported) ? spec.imported.name : spec.imported.value;
    const comp = other.components.find((c) => c.name === name);
    return comp ? { comp, mod: other } : null;
  }
  return null;
}

/** Whether the receiver passes the prop on to another component (whose reads this plan does not follow). */
export function passesOn(comp: ComponentIR, local: string): string | null {
  let found: string | null = null;
  const walk = (nodes: TNode[]): void => {
    for (const n of nodes) {
      if (found) return;
      if (n.type === 'element') {
        if (n.component)
          for (const a of n.attrs) {
            const e = a.kind === 'expr' || a.kind === 'spread' ? a.expr : null;
            if (!e) continue;
            let reads = false;
            t.traverseFast(e, (x) => {
              if (t.isIdentifier(x, { name: local })) reads = true;
            });
            if (reads) found = n.tag;
          }
        for (const a of n.attrs) if (a.kind === 'slotProp') walk(a.children);
        walk(n.children);
      } else if (n.type === 'if') for (const b of n.branches) walk(b.children);
      else if (n.type === 'for' || n.type === 'fragment' || n.type === 'keyed' || n.type === 'presence') walk(n.children);
      else if (n.type === 'slot') walk(n.fallback);
    }
  };
  walk([comp.template]);
  return found;
}

export function planBanks(modules: Map<string, ModuleIR>, project: Project, oracle: TypeOracle, diagnostics: Diagnostic[]): void {
  // a component that hands an element it built to a render prop (MarkupArg) passes a markup value: the module types
  // React's markup as the runtime's MarkupNode, which takes it
  for (const mod of modules.values()) if (mod.components.some(passesMarkupArgs)) BANK_RECEIVERS.add(mod);
  for (const mod of modules.values()) {
    if (!mod.markupValues?.length) continue;
    const names = mod.markupValues.map((v) => v.name);
    const holders = markupHolders(mod, new Set(names));
    const keys = markupKeys(mod, new Set(names));
    const { receivers, refused, line: refusedAt } = bankReceivers(mod, holders, keys);
    let why = refused;
    let line: number | null = refusedAt;
    const reads: TNode[] = [];
    const receiverMods: ModuleIR[] = [];
    if (!why && !receivers.length) why = 'no component of the file passes it to a component';
    for (const r of receivers) {
      if (why) break;
      line = r.line;
      const found = componentOf(mod, r.tag, modules, project);
      if (!found) {
        why = `<${r.tag}> is not a component of this conversion`;
        break;
      }
      const decl = found.comp.props.find((p) => p.key === r.prop);
      // (an entry of it under another name, `const current = steps[index]`, is the same data)
      const aliases = decl ? propAliases(found.comp, decl.local) : new Map<string, ScriptItem>();
      const names = decl ? [decl.local, ...aliases.keys()] : [];
      const on = names.map((n) => passesOn(found.comp, n)).find((x) => x !== null) ?? null;
      if (on) {
        why = `<${r.tag}> passes "${r.prop}" on to <${on}>, whose reads of it are not followed`;
        break;
      }
      // the receiver's own script code may read plain data out of it, never the markup itself
      const prop = new Set(names);
      const declaring = new Set(aliases.values());
      if (found.comp.items.some((item) => !declaring.has(item) && Object.values(item).some((v) => t.isNode(v) && !readsOnlyData(v, prop, keys)))) {
        why = `<${r.tag}> reads "${r.prop}" in its script code in a way that may reach the markup`;
        break;
      }
      // only the reads React's types say may be an element: those render through the bank's directive
      const marked = [...readsOfProp(found.comp, r.prop)].filter((n) => {
        const kind = oracle.elementKind(found.mod.file, n.expr.loc);
        return kind.element && !kind.unknown;
      });
      if (!marked.length) {
        why = `<${r.tag}> does not render "${r.prop}" as markup where it holds some (it prints it as text, tests it or passes it on), so the markup would not show`;
        break;
      }
      reads.push(...marked);
      receiverMods.push(found.mod);
    }
    if (!why) {
      BANKED.add(mod);
      for (const n of reads) BANK_READS.add(n);
      for (const m of receiverMods) BANK_RECEIVERS.add(m);
      continue;
    }
    diagnostics.push({
      code: 'module-jsx',
      severity: 'error',
      message: `The file's data holds markup (${names.join(', ')}) outside any component. Angular renders such markup from a template bank only where every component that receives the data renders it as markup, and here ${why}. Not converted; each value is declared null.`,
      file: toPosix(relative(project.root, mod.file)),
      target: 'angular',
      ...(line ? { line } : {}),
    });
    // the data still names each value: each is declared, empty, so the file compiles and renders nothing there
    const placeholders = mod.markupValues.map((v) => {
      const decl = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(v.name), t.nullLiteral())]);
      t.addComment(decl, 'trailing', ' markup not converted (see the module-jsx error)', true);
      return decl;
    });
    mod.moduleBody.unshift(...placeholders);
    mod.markupValues = [];
  }
  // render helpers kept as module code: functions returning bank values, where every use renders them (plan-helpers.ts)
  planHelpers(modules, project, oracle);
}
