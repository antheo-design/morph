import * as t from '@babel/types';
import { unwrap } from '../../../form/scope.js';
import type { FormHook, FormStep, FormUnit } from '../../../form/types.js';
import { Facts } from './facts.js';
import { isPure } from './pure.js';

/** The form of the file an import means, or null when there is none (a package, a file nobody read). */
export type Imported = (from: string, file: string) => FormUnit | null;

export interface Found {
  hook: FormHook;
  /** the file it is written in */
  unit: FormUnit;
  /** what the calling file imports it from; null when it is its own */
  from: string | null;
}

/** What a hook provides to the components below the one that calls it. */
export interface Gives {
  contexts: { name: string; unit: FormUnit }[];
  /** what the hook gives back is the one thing it provides, or it gives nothing back */
  same: boolean;
  /** all it does is provide its one parameter */
  plain: boolean;
}

/** An import of the project's own files, which are converted too. */
export const isProject = (from: string): boolean => /^\.|^@\/|^~\/|^\$lib\//.test(from);

const NOTHING: Gives = { contexts: [], same: false, plain: false };

/** The hooks a file calls, its own and those of the files beside it, and what each does that its caller has to know. */
export class Hooks {
  private readonly known = new Map<FormHook, Gives>();
  private readonly inside = new Map<FormHook, Facts>();

  /** `unit` as the reader gave it: what is asked here is asked of forms nobody has rewritten. */
  constructor(readonly unit: FormUnit, private readonly imported: Imported = () => null) {}

  /** The hook behind a call. `unseen`: one of the project whose file is not here. */
  called(call: t.CallExpression, unit = this.unit): Found | 'unseen' | null {
    if (!t.isIdentifier(call.callee)) return null;
    const { name } = call.callee;
    const own = unit.hooks.find((h) => h.name === name);
    if (own) return { hook: own, unit, from: null };
    const i = unit.imports.find((x) => x.local === name);
    if (!i || !isProject(i.from)) return null;
    if (!this.imported(i.from, unit.file)) return 'unseen';
    return this.exported(i.from, i.imported, unit.file);
  }

  /** The hook a file gives out under a name, through files that only hand it on. */
  exported(from: string, name: string, file: string, seen = new Set<FormUnit>()): Found | null {
    const unit = this.imported(from, file);
    if (!unit || seen.has(unit)) return null;
    seen.add(unit);
    const hook = unit.hooks.find((h) => (h.exportedAs ? h.exportedAs === name : h.exported && h.name === name));
    if (hook) return { hook, unit, from };
    for (const s of unit.module) {
      if (!t.isExportAllDeclaration(s) && !t.isExportNamedDeclaration(s)) continue;
      if (!s.source) continue;
      const x = t.isExportAllDeclaration(s) ? null : s.specifiers.find((p) => t.isExportSpecifier(p) && publicName(p) === name);
      const inner = t.isExportAllDeclaration(s) ? name : t.isExportSpecifier(x) ? x.local.name : null;
      const found = inner === null ? null : this.exported(s.source.value, inner, unit.file, seen);
      if (found) return found;
    }
    return null;
  }

  gives(hook: FormHook, unit: FormUnit): Gives {
    const known = this.known.get(hook);
    if (known) return known;
    this.known.set(hook, NOTHING);
    const contexts: Gives['contexts'] = [];
    /** the last thing it provides, where that has a name */
    let value: string | null = null;
    for (const s of hook.steps) {
      if (s.kind === 'provide') {
        contexts.push({ name: s.context, unit });
        value = t.isIdentifier(s.value) ? s.value.name : null;
      }
      const found = s.kind === 'hook' ? this.called(s.call, unit) : null;
      if (s.kind !== 'hook' || !found || found === 'unseen') continue;
      const inner = this.gives(found.hook, found.unit);
      contexts.push(...inner.contexts);
      if (!inner.contexts.length) continue;
      const whole = inner.plain && !s.pattern ? s.call.arguments[0] : inner.same ? s.pattern : null;
      value = t.isIdentifier(whole) ? whole.name : null;
    }
    const same = contexts.length === 1 && (hook.returns === null || (value !== null && t.isIdentifier(unwrap(hook.returns), { name: value })));
    const [param] = hook.params;
    const plain = same && hook.steps.length === 1 && hook.steps[0]!.kind === 'provide' && hook.params.length === 1 && t.isIdentifier(param, { name: value ?? '' });
    const made = { contexts, same, plain };
    this.known.set(hook, made);
    return made;
  }

  /** Whether an ordinary function gives the same answer for the same arguments, as its own code shows. */
  givesTheSame(call: t.CallExpression & { callee: t.Identifier }): boolean {
    const i = this.unit.imports.find((x) => x.local === call.callee.name);
    const unit = i ? this.imported(i.from, this.unit.file) : this.unit;
    if (!unit || !call.arguments.every((a) => t.isLiteral(a))) return false;
    const name = i?.imported ?? call.callee.name;
    const same = (code: t.Node): boolean => isPure(code, () => true);
    const hook = unit.hooks.find((h) => h.name === name);
    if (hook) return !hook.steps.length && hook.returns !== null && same(t.arrowFunctionExpression(hook.params as t.ArrowFunctionExpression['params'], hook.returns));
    for (const s of unit.module) {
      const d = t.isExportNamedDeclaration(s) ? s.declaration : s;
      if (t.isFunctionDeclaration(d) && d.id?.name === name) return same(t.functionExpression(null, d.params as t.FunctionExpression['params'], d.body, d.generator, d.async));
      const made = t.isVariableDeclaration(d, { kind: 'const' }) ? d.declarations.find((x) => t.isIdentifier(x.id, { name }))?.init : null;
      if (made) return t.isFunction(made) && same(made);
    }
    return false;
  }

  /**
   * What a name taken from a hook is inside it: the hook's own name for it, and which member of that is read. Null where the
   * hook's form is not here, or gives something that is no name.
   */
  givenAs(s: Extract<FormStep, { kind: 'hook' }>, name: string, path: readonly string[]): { facts: Facts; name: string; member: readonly string[] } | null {
    const found = this.called(s.call);
    if (!found || found === 'unseen' || !found.hook.returns) return null;
    const way = t.isIdentifier(s.pattern, { name }) ? [...path] : keyIn(s.pattern, name, path);
    let value: t.Expression | null = way && unwrap(found.hook.returns);
    while (way?.length && t.isObjectExpression(value)) {
      const key = way.shift()!;
      const p: t.ObjectProperty | undefined = value.properties.findLast((x): x is t.ObjectProperty => t.isObjectProperty(x) && !x.computed && t.isIdentifier(x.key, { name: key }));
      value = p && t.isExpression(p.value) ? unwrap(p.value) : null;
    }
    if (!way || !t.isIdentifier(value) || !found.hook.names.has(value.name)) return null;
    let facts = this.inside.get(found.hook);
    if (!facts) this.inside.set(found.hook, (facts = new Facts(found.hook, found.unit.source)));
    return { facts, name: value.name, member: way };
  }

  /** Whether a name holds what a context gave: which object that is stays the same for as long as the component is there. */
  isContext(name: string, steps: readonly FormStep[], unit = this.unit, seen = new Set<FormHook>()): boolean {
    const s = steps.find((x) => ('name' in x && x.name === name) || ('names' in x && x.names.includes(name)));
    if (s?.kind === 'context') return true;
    if (s?.kind !== 'hook' || !t.isIdentifier(s.pattern)) return false;
    const found = this.called(s.call, unit);
    if (!found || found === 'unseen' || !found.hook.returns || seen.has(found.hook)) return false;
    const given = unwrap(found.hook.returns);
    return t.isIdentifier(given) && this.isContext(given.name, found.hook.steps, found.unit, seen.add(found.hook));
  }
}

/** Where a name that a pattern takes out of an object comes from, and the rest of the way: `{ user: me }` and `me.name` is user, name. */
function keyIn(pattern: t.LVal | null, name: string, path: readonly string[]): string[] | null {
  if (!t.isObjectPattern(pattern)) return null;
  for (const p of pattern.properties) {
    if (!t.isObjectProperty(p) || p.computed || !t.isIdentifier(p.key)) continue;
    const target = t.isAssignmentPattern(p.value) ? p.value.left : p.value;
    if (t.isIdentifier(target, { name })) return [p.key.name, ...path];
  }
  return null;
}

export const publicName = (s: t.ExportSpecifier): string => (t.isIdentifier(s.exported) ? s.exported.name : s.exported.value);
