import * as t from '@babel/types';
import type { FormComponent, FormHook, FormProp, FormStep, FormUnit } from '../form/types.js';
import { propLocal } from '../form/names.js';
import type { Term } from './term.js';
import type { FunctionNode } from './closure.js';

type StepOf<K extends FormStep['kind']> = Extract<FormStep, { kind: K }>;

/** What a name in the code stands for. `name` is the one both sides are compared under. */
export type Named =
  | { kind: 'cell'; name: string }
  | { kind: 'dispatch'; name: string; step: StepOf<'reducer'> }
  | { kind: 'prop'; name: string; prop: FormProp | null }
  | { kind: 'rest'; name: string }
  | { kind: 'derived'; name: string; step: StepOf<'derived'> }
  | { kind: 'taken'; name: string; own: string; step: StepOf<'taken'> }
  | { kind: 'element' | 'box' | 'id' | 'context' | 'hook'; name: string }
  | { kind: 'function'; name: string; own: string; node: FunctionNode }
  | { kind: 'module'; name: string; own: string; node: t.Node | null }
  | { kind: 'import'; name: string }
  | { kind: 'global'; name: string };

/** One local variable. `shared`: a closure sees it and somebody writes it again, so its value lives in the state. */
export interface Var {
  id: number;
  name: string;
  shared: string | null;
}

let nextVar = 1;
export const newVar = (name: string, shared: string | null = null): Var => ({ id: nextVar++, name, shared });

/** Local names, inside a component or hook. */
export class Env {
  readonly vars = new Map<string, Var>();
  constructor(
    readonly scope: Scope,
    readonly parent: Env | null,
    readonly locals: Locals = parent?.locals ?? NO_LOCALS,
  ) {}

  find(name: string): Var | null {
    for (let env: Env | null = this; env; env = env.parent) {
      const v = env.vars.get(name);
      if (v) return v;
    }
    return null;
  }
}

/** The names of a function's own variables that a function inside it sees and that are written after they are declared. */
export interface Locals {
  shared: ReadonlySet<string>;
}
const NO_LOCALS: Locals = { shared: new Set() };

/** A prop handed over by a component that writes another one in place: the code given, with the names it can see. */
export interface Given {
  value: t.Expression | true;
  env: Env;
  vars: ReadonlyMap<number, Term>;
}

/** Something a file declares outside its components. */
export interface Declaration {
  /** the name both sides are compared under */
  name: string;
  /** its own name, in the file that declares it */
  own: string;
  home: UnitScope;
  /** the value or function it holds, null when that is not one plain value */
  node: t.Node | null;
  statement: t.Statement;
}

/** The file a component is in: what its module level names mean, and how a plain read of state behaves there. */
export class UnitScope {
  /** names both sides are compared under, for module names and imports (match.ts fills them) */
  readonly module = new Map<string, { name: string; node: t.Node | null }>();
  readonly imports = new Map<string, string>();
  /** where a module name is declared, when that is another file of the same side */
  readonly homes = new Map<string, { file: UnitScope; own: string }>();
  /** the project's hooks this file uses, by the name it has for them, when their files are at hand (project.ts) */
  readonly hooks = new Map<string, FormHook>();
  /** the common names of constants and helpers the other side has nothing of (project.ts) */
  readonly alone = new Set<string>();
  private level: Scope | null = null;

  /** The module level as a place for code to run at: it sees the names of the file and of no component. */
  get outside(): Scope {
    const at = { file: this.unit.file, line: 1, column: 0, endLine: 1, endColumn: 0 };
    return (this.level ??= new Scope(this, { name: '', exported: false, params: [], steps: [], names: new Map(), returns: null, at }));
  }

  /** What a name of the module level is called on both sides, kept apart from locals and globals of the same name. */
  common(name: string): string {
    const own = this.module.get(name);
    return own ? `module ${own.name}` : this.imports.has(name) ? `import ${this.imports.get(name)!}` : name;
  }

  /** The declaration behind a module name, in this file or in the one it is imported from. */
  declaration(name: string): Declaration | null {
    const entry = this.module.get(name);
    const { file: home, own } = this.homes.get(name) ?? { file: this, own: name };
    const statement = entry && home.unit.module.find((s) => declared(s).some(([n]) => n === own));
    return statement ? { name: entry.name, own, home, node: entry.node, statement } : null;
  }

  constructor(
    readonly unit: FormUnit,
    /** the name of this side in a sentence, when the framework's is not the one to use */
    private readonly called?: string,
  ) {
    for (const s of unit.module) for (const [name, node] of declared(s)) this.module.set(name, { name, node });
    for (const i of unit.imports) if (!i.typeOnly) this.imports.set(i.local, `${i.from}#${i.imported}`);
  }

  /** whether a plain read of state gives the value at that moment */
  get live(): boolean {
    return this.unit.reads === 'live';
  }

  /** What this side is called in a sentence. */
  get says(): string {
    return this.called ?? { react: 'React', 'react-native': 'React Native', vue: 'the Vue file', svelte: 'the Svelte file', angular: 'the Angular file' }[this.unit.source];
  }

  /**
   * Whether a prop reads as the parent's value of that moment, even inside one turn. Svelte's props are read through the
   * parent's own state; Vue and Angular hand new values over when the parent renders again, which is after the turn.
   */
  get propsFollowParent(): boolean {
    return this.unit.source === 'svelte';
  }
}

/** One component or hook as the runner sees it. */
export class Scope {
  readonly root: Env;
  /** the component whose instance this code belongs to: a component written in place belongs to the one around it */
  readonly owner: Scope;
  private readonly named = new Map<string, Named>();
  /** what this side uses for a prop that is left out, where the other side has it undefined (declarations.ts) */
  readonly absent = new Map<string, t.Expression>();
  readonly steps: readonly FormStep[];

  constructor(
    readonly file: UnitScope,
    readonly of: FormComponent | FormHook,
    /** own name to the name both sides are compared under */
    readonly names: ReadonlyMap<string, string> = new Map(),
    readonly given: ReadonlyMap<string, Given> | null = null,
    around: Scope | null = null,
  ) {
    this.owner = around?.owner ?? this;
    this.steps = of.steps;
    this.root = new Env(this, null);
    if ('props' in of) {
      for (const p of of.props) this.add(propLocal(p.name), { kind: 'prop', name: p.name, prop: p });
      if (of.rest) this.add(of.rest, { kind: 'rest', name: this.common(of.rest) });
    }
    for (const step of of.steps) this.addStep(step);
    // what a reader names without a step of its own (a hook's parameter kept as a prop, a member of a hook's result)
    for (const [name, kind] of of.names) {
      if (this.named.has(name)) continue;
      if (kind === 'prop') this.add(name, { kind: 'prop', name: this.common(name), prop: null });
      else if (kind === 'rest' || kind === 'hook' || kind === 'context' || kind === 'id' || kind === 'element' || kind === 'box') this.add(name, { kind, name: this.common(name) });
    }
  }

  common(name: string): string {
    return this.names.get(name) ?? name;
  }

  private add(own: string, named: Named): void {
    this.named.set(own, named);
  }

  private addStep(step: FormStep): void {
    switch (step.kind) {
      case 'cell':
        return this.add(step.name, { kind: 'cell', name: this.common(step.name) });
      case 'reducer':
        this.add(step.name, { kind: 'cell', name: this.common(step.name) });
        return this.add(step.dispatch, { kind: 'dispatch', name: this.common(step.name), step });
      case 'derived':
        return this.add(step.name, { kind: 'derived', name: this.common(step.name), step });
      case 'taken':
        for (const n of step.names) this.add(n, { kind: 'taken', name: this.common(n), own: n, step });
        return;
      case 'element':
      case 'box':
      case 'id':
      case 'context':
        return this.add(step.name, { kind: step.kind, name: this.common(step.name) });
      case 'function':
        return this.add(step.name, { kind: 'function', name: this.common(step.name), own: step.name, node: step.node });
      case 'hook':
        for (const n of step.names) this.add(n, { kind: 'hook', name: this.common(n) });
        return;
      default:
        return;
    }
  }

  /** What a name that is no local stands for. */
  lookup(name: string): Named {
    const own = this.named.get(name);
    if (own) return own;
    const module = this.file.module.get(name);
    if (module) return { kind: 'module', name: module.name, own: name, node: module.node };
    const imported = this.file.imports.get(name);
    if (imported) return { kind: 'import', name: imported };
    return { kind: 'global', name };
  }

  functions(): Extract<Named, { kind: 'function' }>[] {
    return [...this.named.values()].filter((n) => n.kind === 'function');
  }
}

/** The names a module level statement declares, with what each holds. */
export function declared(s: t.Statement): [string, t.Node | null][] {
  const d = t.isExportNamedDeclaration(s) || t.isExportDefaultDeclaration(s) ? s.declaration : s;
  if (t.isFunctionDeclaration(d) || t.isClassDeclaration(d)) return d.id ? [[d.id.name, d]] : [];
  if (t.isVariableDeclaration(d)) {
    return d.declarations.flatMap((v): [string, t.Node | null][] =>
      t.isIdentifier(v.id) ? [[v.id.name, d.kind === 'const' ? (v.init ?? null) : null]] : Object.keys(t.getBindingIdentifiers(v.id)).map((n) => [n, null]),
    );
  }
  if (t.isTSEnumDeclaration(d)) return [[d.id.name, null]];
  return [];
}

const localsOf = new WeakMap<t.Node, Locals>();

/**
 * Which variables of a function are shared with the functions inside it. Goes by name: two variables with one name in
 * one function count together, which can only mark one as shared too often, never too seldom.
 */
export function sharedLocals(root: t.Node): Locals {
  const known = localsOf.get(root);
  if (known) return known;
  const written = new Set<string>();
  const inside = new Set<string>();
  const visit = (node: t.Node, nested: boolean): void => {
    if (t.isTypeScript(node) && !t.isTSAsExpression(node) && !t.isTSNonNullExpression(node) && !t.isTSSatisfiesExpression(node)) return;
    if (t.isAssignmentExpression(node)) for (const n of Object.keys(t.getBindingIdentifiers(node.left as t.LVal, false, true))) written.add(n);
    if (t.isUpdateExpression(node) && t.isIdentifier(node.argument)) written.add(node.argument.name);
    if ((t.isForOfStatement(node) || t.isForInStatement(node)) && !t.isVariableDeclaration(node.left)) for (const n of Object.keys(t.getBindingIdentifiers(node.left))) written.add(n);
    // a variable declared empty and given its value once later is written after its declaration too
    if (nested && t.isIdentifier(node)) inside.add(node.name);
    const deeper = nested || (node !== root && t.isFunction(node));
    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child = (node as unknown as Record<string, unknown>)[key];
      for (const c of Array.isArray(child) ? child : [child]) if (c && typeof (c as t.Node).type === 'string') visit(c as t.Node, deeper);
    }
  };
  visit(root, false);
  const out: Locals = { shared: new Set([...written].filter((n) => inside.has(n))) };
  localsOf.set(root, out);
  return out;
}
