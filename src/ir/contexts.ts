import * as t from '@babel/types';
import type { Diagnostic } from '../types.js';
import type { ComponentIR, ContextRef, ElementNode, FunctionIR, ModuleIR, ScriptItem, TNode } from './model.js';
import { cloneWithRefs } from './rewrite.js';

/** One problem with a context read or provider, said where it is. */
export interface ContextProblem {
  code: string;
  severity: Diagnostic['severity'];
  message: string;
  line?: number;
}

/**
 * Links a module's context reads and providers to their `createContext` declarations, once the graph is known:
 *
 * - `useContext(Ctx)` / `use(Ctx)` reads get their context;
 * - `<Ctx.Provider value={v}>` (React 19: `<Ctx value={v}>`) leaves the markup, its children rendering in place, and
 *   becomes one of the component's `provides`: a component provides from its own instance (Vue's provide, Svelte's
 *   context, Angular's providers), for everything it renders.
 *
 * What has no faithful form is reported and left out: a read of something that is not a context of the compiled files,
 * a provider inside a loop or a condition (it comes and goes, or repeats, where a component instance provides once), a
 * context provided twice by one component. A component it renders outside the provider also sees the value (a warning).
 */
export function resolveContexts(mod: ModuleIR, lookup: (local: string) => ContextRef | null, options: { conditional?: boolean } = {}): ContextProblem[] {
  const problems: ContextProblem[] = [];
  for (const fn of [...mod.components, ...mod.hooks]) resolveReads(fn, lookup, problems);
  for (const comp of mod.components) resolveProviders(comp, lookup, problems, options.conditional ?? false);
  return problems;
}

/** The declaration each linked context read reads (kept beside the IR, so passes that walk it never walk declarations). */
const linked = new WeakMap<ScriptItem, ContextRef>();

/** The context a read was linked to by resolveContexts, or null. */
export function contextOfRead(item: ScriptItem): ContextRef | null {
  return linked.get(item) ?? null;
}

function resolveReads(fn: FunctionIR, lookup: (local: string) => ContextRef | null, problems: ContextProblem[]): void {
  fn.items = fn.items.map((item): ScriptItem => {
    if (item.kind !== 'context') return item;
    const ref = lookup(item.context);
    if (ref) {
      linked.set(item, ref);
      return item;
    }
    const line = item.call.loc?.start.line;
    problems.push({
      code: item.hook === 'use' ? 'react-use' : 'context',
      severity: 'error',
      message:
        item.hook === 'use'
          ? `use(${item.context}) reads something other than a context created with createContext in the compiled files (a promise, or a library's context): not converted.`
          : `${item.context} is not a context created with createContext in the compiled files (a library's context, say): useContext(${item.context}) is not converted.`,
      ...(line ? { line } : {}),
    });
    // kept as written, so the code that reads it still compiles; the error says it does not work
    const binding = fn.bindings.get(item.name);
    if (binding) binding.reactive = false;
    return { kind: 'derived', id: t.identifier(item.name), names: [item.name], init: item.call, memo: false, type: null, declKind: 'const' };
  });
}

interface Where {
  /** inside a loop */
  loop: boolean;
  /** inside a branch that may not render (a condition, a slot's fallback, an exit animation, a render helper) */
  branch: boolean;
  /** inside a provider of this component */
  provided: boolean;
  /**
   * the tests that decide whether this markup renders, when only conditions (`if` branches) do: each holds; null once
   * something else decides it (a slot's fallback, an exit animation, a render helper)
   */
  when: t.Expression[] | null;
  /** the `if` branches this markup sits in, outermost first: the node and the branch's position */
  path: [TNode, number][];
}

/** Whether two places sit in different branches of one `if`, so they never render together. */
function exclusive(a: [TNode, number][], b: [TNode, number][]): boolean {
  return a.some(([node, i]) => b.some(([other, j]) => other === node && j !== i));
}

function providerName(n: ElementNode): string | null {
  // a Radix part, known by its import (ir/radix), is a component, never a React context's provider, even when the
  // part is named Provider (`<TooltipPrimitive.Provider>`)
  if (!n.component || n.radix) return null;
  const name = n.tag.endsWith('.Provider') ? n.tag.slice(0, -'.Provider'.length) : n.tag;
  return name.includes('.') ? null : name;
}

function resolveProviders(comp: ComponentIR, lookup: (local: string) => ContextRef | null, problems: ContextProblem[], conditional: boolean): void {
  /** components, slots and helper calls rendered outside every provider, with where they sit */
  const outside: { what: string; path: [TNode, number][] }[] = [];
  /** where each provider under a condition sits */
  const placed: [TNode, number][][] = [];
  const valueOf = (n: ElementNode): t.Expression => {
    for (const a of n.attrs) {
      if (a.kind === 'expr' && a.name === 'value') return a.expr;
      if (a.kind === 'static' && a.name === 'value') return t.stringLiteral(a.value);
      if (a.kind === 'bool' && a.name === 'value') return t.booleanLiteral(true);
    }
    return t.identifier('undefined');
  };
  const walk = (nodes: TNode[], where: Where): TNode[] =>
    nodes.flatMap((n): TNode[] => {
      switch (n.type) {
        case 'element': {
          const name = providerName(n);
          const ref = name ? lookup(name) : null;
          if (!name || (!ref && !n.tag.endsWith('.Provider'))) {
            if (!where.provided && (n.component || n.tag === 'slot')) outside.push({ what: `<${n.tag}>`, path: where.path });
            for (const a of n.attrs) if (a.kind === 'slotProp') a.children = walk(a.children, where);
            n.children = walk(n.children, where);
            return [n];
          }
          const value = valueOf(n);
          const line = value.loc?.start.line;
          const at = line ? { line } : {};
          const inner = (): TNode[] => walk(n.children, { ...where, provided: true });
          if (!ref) {
            problems.push({ code: 'context', severity: 'error', message: `<${n.tag}>: ${name} is not a context created with createContext in the compiled files; its children render without it.`, ...at });
            return inner();
          }
          if (n.attrs.some((a) => a.kind === 'spread')) {
            problems.push({ code: 'context-provider', severity: 'error', message: `<${n.tag}> takes its props from a spread: the value it provides is not known, so it is not provided.`, ...at });
            return inner();
          }
          if (comp.provides.some((p) => p.context.decl === ref.decl)) {
            problems.push({ code: 'context-provider', severity: 'error', message: `${comp.name} provides ${name} twice: a component provides one value per context, so the inner provider is not converted. Move it into a component of its own.`, ...at });
            return inner();
          }
          // under conditions only: the component provides `value` while they hold and passes on the value from above
          // otherwise, which is what everything the branch renders reads either way
          const when = where.when;
          if (conditional && !where.loop && where.branch && when?.length) {
            comp.provides.push({ context: ref, value, when: when.map((c) => cloneWithRefs(c, comp)).reduce((a, b) => t.logicalExpression('&&', a, b)) });
            placed.push(where.path);
            return inner();
          }
          if (where.loop || where.branch) {
            problems.push({
              code: 'context-provider',
              severity: 'error',
              message: `<${n.tag}> sits ${where.loop ? 'inside a loop' : 'inside a condition'}: a component provides one value for everything it renders, from setup on, so a provider that ${where.loop ? 'repeats' : 'comes and goes'} has no direct form. Move it into a component of its own.`,
              ...at,
            });
            return inner();
          }
          comp.provides.push({ context: ref, value });
          return inner();
        }
        case 'if': {
          // a branch renders when every earlier test fails and its own holds
          const failed: t.Expression[] = [];
          n.branches.forEach((b, i) => {
            const own = b.test ? [...failed, b.test] : [...failed];
            const when = where.when ? [...where.when, ...own] : null;
            b.children = walk(b.children, { ...where, branch: true, when, path: [...where.path, [n, i]] });
            if (b.test) failed.push(t.unaryExpression('!', t.isIdentifier(b.test) || t.isMemberExpression(b.test) || t.isCallExpression(b.test) ? b.test : t.parenthesizedExpression(b.test)));
          });
          return [n];
        }
        case 'for':
          n.children = walk(n.children, { ...where, loop: true });
          return [n];
        case 'slot':
          if (!where.provided) outside.push({ what: 'a slot', path: where.path });
          n.fallback = walk(n.fallback, { ...where, branch: true, when: null });
          return [n];
        case 'presence':
          n.children = walk(n.children, { ...where, branch: true, when: null });
          return [n];
        case 'fragment':
        case 'keyed':
          n.children = walk(n.children, where);
          return [n];
        case 'render':
          if (!where.provided) outside.push({ what: `${n.name}()`, path: where.path });
          return [n];
        default:
          return [n];
      }
    });
  // a provider at the root leaves all its children in its place, not one node
  const whole = (nodes: TNode[]): TNode => (nodes.length === 1 ? nodes[0]! : { type: 'fragment', children: nodes });
  comp.template = whole(walk([comp.template], { loop: false, branch: false, provided: false, when: [], path: [] }));
  for (const f of comp.fragments) {
    // a helper's markup renders where it is called: a call outside the providers is counted there
    f.template = whole(walk([f.template], { loop: false, branch: true, provided: true, when: null, path: [] }));
  }
  // what renders only where every provider under a condition does not (another branch of its `if`) reads the value
  // from above, as in React
  const seen = comp.provides.some((p) => !p.when) ? outside : outside.filter((o) => !placed.every((at) => exclusive(at, o.path)));
  if (comp.provides.length && seen.length) {
    const names = comp.provides.map((p) => p.context.local).join(', ');
    problems.push({
      code: 'context-provider-scope',
      severity: 'warning',
      message: `${comp.name} renders ${[...new Set(seen.map((o) => o.what))].slice(0, 3).join(', ')} outside its ${names} provider: the component provides for everything it renders, so ${seen.length > 1 ? 'those' : 'that'} would read the provided value where React gives the value from above.`,
    });
  }
}
