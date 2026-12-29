import type * as t from '@babel/types';
import type { FormComponent, FormHook, FormUnit } from '../form/types.js';
import type { Definitions } from './items.js';
import { isPackage, samePath } from './libraries.js';
import { componentName, type ImportMatch, matchFiles } from './match.js';
import { type Declaration, declared, UnitScope } from './scope.js';
import { shapeOf } from './shape.js';

/** A component or hook with the file it is in. */
export interface Placed<T> {
  of: T;
  file: UnitScope;
}
export type Owner = FormComponent | FormHook;

export const isComponent = (of: Owner): of is FormComponent => 'view' in of;

/** The files of one side. */
export class Side {
  readonly files: UnitScope[];

  constructor(units: readonly FormUnit[], called?: string) {
    this.files = units.map((u) => new UnitScope(u, called));
    // two files may each have a `sizes` of their own: a name both sides are compared under means one of them
    const files = new Map<string, number>();
    for (const f of this.files) for (const name of f.module.keys()) files.set(name, (files.get(name) ?? 0) + 1);
    for (const f of this.files) for (const [name, entry] of f.module) if (files.get(name)! > 1) f.module.set(name, { ...entry, name: `${name} of ${f.unit.file}` });
    for (const f of this.files) this.shareModules(f);
    for (const f of this.files) {
      for (const name of [...f.unit.hooks.map((h) => h.name), ...f.unit.imports.map((i) => i.local)]) {
        const hook = this.hook(name, f);
        if (hook) f.hooks.set(name, hook.of);
      }
    }
  }

  /** Everything of this side that is compared under a name of the module level: copies of one table in two files are two. */
  declarations(name: string): Declaration[] {
    const out: Declaration[] = [];
    for (const file of this.files) {
      for (const [own, entry] of file.module) {
        const d = entry.name === name ? file.declaration(own) : null;
        if (d && !out.some((o) => o.home === d.home && o.own === d.own)) out.push(d);
      }
    }
    return out;
  }

  /** The file a path written in another one leads to, when it was handed in. */
  file(from: string, inside: UnitScope): UnitScope | null {
    if (isPackage(from)) return null;
    const exact = joined(inside.unit.file, from);
    const all = this.files.filter((f) => f !== inside && samePath(from, f.unit.file));
    return all.find((f) => plain(f.unit.file) === exact) ?? (all.length === 1 ? all[0]! : null);
  }

  components(): Placed<FormComponent>[] {
    return this.files.flatMap((file) => file.unit.components.map((of) => ({ of, file })));
  }
  hooks(): Placed<FormHook>[] {
    return this.files.flatMap((file) => file.unit.hooks.map((of) => ({ of, file })));
  }

  /** What a name written in a file leads to, there or in the file it is imported from. */
  private find<T extends Owner>(name: string, file: UnitScope, from: (f: UnitScope) => readonly T[]): Placed<T> | null {
    const here = from(file).find((c) => c.name === name);
    if (here) return { of: here, file };
    const i = file.unit.imports.find((x) => x.local === name && !x.typeOnly);
    const other = i && this.file(i.from, file);
    if (!i || !other) return null;
    const list = from(other);
    const found = i.imported === 'default' ? (list.find((c) => 'isDefault' in c && c.isDefault) ?? (list.length === 1 ? list[0] : undefined)) : list.find((c) => (c.exportedAs ?? c.name) === i.imported);
    return found ? { of: found, file: other } : null;
  }
  component(name: string, file: UnitScope): Placed<FormComponent> | null {
    return this.find(name, file, (f) => f.unit.components);
  }
  hook(name: string, file: UnitScope): Placed<FormHook> | null {
    return this.find(name, file, (f) => f.unit.hooks);
  }

  /** A constant imported from another file of the side is a module name here too, so a table may move between files. */
  private shareModules(file: UnitScope): void {
    for (const i of file.unit.imports) {
      const other = i.typeOnly || i.imported === '' ? null : this.file(i.from, file);
      const entry = other?.module.get(i.imported);
      if (!other || !entry || file.module.has(i.local)) continue;
      file.module.set(i.local, entry);
      file.imports.delete(i.local);
      file.homes.set(i.local, other.homes.get(i.imported) ?? { file: other, own: i.imported });
    }
  }
}

/** What a sentence calls the two sides. */
export interface Called {
  react: string;
  output: string;
}

/** Two components or hooks that stand for each other. */
export interface Pair<T extends Owner = Owner> {
  react: Placed<T>;
  output: Placed<T>;
}

/**
 * Both sides of a conversion: which component, hook, context and module name of one stands for which of the other.
 *
 * Like every pairing here, this is a guess that everything else is checked under. Two components are paired by name only,
 * since a name is all that other files know them by.
 */
export class Project implements Definitions {
  readonly react: Side;
  readonly output: Side;
  readonly components: Pair<FormComponent>[];
  readonly hooks: Pair<FormHook>[];
  readonly imports = new Map<UnitScope, ImportMatch[]>();
  private readonly canonical = new Map<Owner, string>();
  private readonly contexts = new Map<string, string>();

  constructor(react: readonly FormUnit[], output: readonly FormUnit[], called?: Called) {
    this.react = new Side(react, called?.react);
    this.output = new Side(output, called?.output);
    this.components = this.pairs(this.react.components(), this.output.components());
    this.pairDefaults();
    this.pairPrivate();
    this.hooks = this.pairs(this.react.hooks(), this.output.hooks());
    this.react.components().forEach(({ of, file }, i) => this.canonical.set(of, `${of.name} of ${file.unit.file} ${i}`));
    this.react.hooks().forEach(({ of, file }, i) => this.canonical.set(of, `${of.name} of ${file.unit.file} hook ${i}`));
    for (const p of [...this.components, ...this.hooks]) this.canonical.set(p.output.of, this.canonical.get(p.react.of)!);
    this.output.components().forEach(({ of, file }, i) => this.canonical.has(of) || this.canonical.set(of, `${of.name} (only here) of ${file.unit.file} ${i}`));
    this.output.hooks().forEach(({ of, file }, i) => this.canonical.has(of) || this.canonical.set(of, `${of.name} (only here) of ${file.unit.file} hook ${i}`));
    this.pairContexts();
    this.pairFiles();
  }

  private pairs<T extends Owner>(as: Placed<T>[], bs: Placed<T>[]): Pair<T>[] {
    const out: Pair<T>[] = [];
    const left = [...bs];
    const plainName = (p: Placed<T>): string => (p.of.exportedAs ?? p.of.name).toLowerCase();
    for (const same of [(x: Placed<T>, y: Placed<T>) => x.of.name === y.of.name, (x: Placed<T>, y: Placed<T>) => plainName(x) === plainName(y)]) {
      for (const x of as) {
        if (out.some((p) => p.react.of === x.of)) continue;
        // of two with one name, the one in the file of that name
        const all = left.filter((y) => same(x, y));
        const y = all.find((c) => samePath(c.file.unit.file, x.file.unit.file)) ?? all[0];
        if (!y) continue;
        out.push({ react: x, output: y });
        left.splice(left.indexOf(y), 1);
      }
    }
    return out;
  }

  /** Other files know a component that is only there as the default export by its file, whatever it is called in it. */
  private pairDefaults(): void {
    const met = new Set<Owner>(this.components.flatMap((p) => [p.react.of, p.output.of]));
    for (const react of this.react.components()) {
      if (met.has(react.of) || !react.of.isDefault) continue;
      const output = this.output.components().find(({ of, file }) => !met.has(of) && of.defaultOnly && samePath(file.unit.file, react.file.unit.file));
      if (output) this.components.push({ react, output });
    }
  }

  /**
   * A component only its own file uses may be called something else where it got a file of its own: `Item` of `Menu.tsx`
   * in `MenuItem.vue`. It is the one the output's `Menu` writes as `<Item>`, or the one named after both.
   */
  private pairPrivate(): void {
    const met = new Set<Owner>(this.components.flatMap((p) => [p.react.of, p.output.of]));
    const pair = (react: Placed<FormComponent>, output: Placed<FormComponent> | null | undefined): boolean => {
      if (!output || met.has(output.of)) return false;
      this.components.push({ react, output });
      met.add(react.of).add(output.of);
      return true;
    };
    for (let again = true; again; ) {
      again = false;
      for (const x of this.react.components()) {
        if (met.has(x.of) || x.of.exported) continue;
        const near = this.components.filter((p) => p.react.file === x.file);
        if (near.some((p) => pair(x, this.output.component(x.of.name, p.output.file)))) again = true;
        else if (pair(x, this.output.components().find((c) => near.some((p) => c.of.name === `${p.react.of.name}${x.of.name}`)))) again = true;
      }
    }
  }

  private side(file: UnitScope): Side {
    return this.react.files.includes(file) ? this.react : this.output;
  }

  /** Whether nothing on the other side is paired with it. */
  private lone(of: Owner): boolean {
    return this.canonical.get(of)!.includes(' (only here) ');
  }

  /** Whether React has it too, in a file that was not handed in: both sides import it from the same place. */
  notHandedIn({ of }: Placed<Owner>): boolean {
    if (!this.lone(of)) return false;
    return [...this.imports].some(([file, all]) => all.some(({ output: { local } }) => (this.output.component(local, file) ?? this.output.hook(local, file))?.of === of));
  }

  // ---- names ----

  /** What both sides call a component or hook. */
  canonicalName(of: Owner): string {
    return this.canonical.get(of)!;
  }

  find(name: string, file: UnitScope): { component: FormComponent; file: UnitScope } | null {
    const found = this.side(file).component(name, file);
    return found && { component: found.of, file: found.file };
  }

  /** The name both sides know a component by that is written in the markup of a file. */
  nameOf(name: string, file: UnitScope): string {
    const found = this.side(file).component(name, file);
    // a file only one side handed in: the import says which one of the other side it stands for
    if (!found || (this.lone(found.of) && this.imports.get(file)?.some((m) => m.output.local === name))) return componentName(name, file);
    return this.canonical.get(found.of)!;
  }

  /** The hook a call in a file leads to, and the name both sides know it by. */
  hookCalled(name: string, file: UnitScope): { name: string; hook: FormHook | null } {
    const found = this.side(file).hook(name, file);
    return found && !(this.lone(found.of) && this.imports.get(file)?.some((m) => m.output.local === name)) ? { name: this.canonical.get(found.of)!, hook: found.of } : { name: componentName(name, file), hook: null };
  }

  /**
   * What one side imports from a file or package that was not handed in, while the other side declares something of that
   * name itself: `near` from `near-lib` and an own `near`. The two may well do the same, so neither can show a difference.
   */
  importsOfOwn(): string[] {
    const own = (side: Side): Set<string> => new Set(side.files.flatMap((f) => [...f.unit.module].flatMap((s) => declared(s).map(([n]) => n))));
    const from = (side: Side, others: ReadonlySet<string>): string[] => side.files.flatMap((f) => [...f.imports].filter(([local]) => !f.module.has(local)).map(([, name]) => name)).filter((name) => others.has(name.slice(name.lastIndexOf('#') + 1)));
    const [ofReact, ofOutput] = [own(this.react), own(this.output)];
    return (this.ownImports ??= [...new Set([...from(this.react, ofOutput), ...from(this.output, ofReact)])].map((name) => `import ${name}`));
  }
  private ownImports: string[] | null = null;

  context(name: string, file: UnitScope): string {
    const i = file.unit.imports.find((x) => x.local === name && !x.typeOnly);
    const own = i && i.imported !== 'default' ? i.imported : name;
    return this.side(file) === this.react ? own : (this.contexts.get(own) ?? `${own} (only here)`);
  }

  /** Every context one side declares, reads or provides, under the name its own files know it by. */
  private contextNames(side: Side): Set<string> {
    const out = new Set<string>();
    for (const file of side.files) {
      for (const c of file.unit.contexts) out.add(c.name);
      for (const of of [...file.unit.components, ...file.unit.hooks]) {
        for (const s of of.steps) {
          if (s.kind !== 'context' && s.kind !== 'provide') continue;
          const i = file.unit.imports.find((x) => x.local === s.context && !x.typeOnly);
          out.add(i && i.imported !== 'default' ? i.imported : s.context);
        }
      }
    }
    return out;
  }

  /** `ThemeContext` in React is `ThemeKey` in Vue: a context is private to the files that share it, so its name is free. */
  private pairContexts(): void {
    const key = (n: string): string => n.replace(/(?:Injection|Context|Ctx|Key|Symbol|Token)+$/i, '').toLowerCase();
    const [as, bs] = [[...this.contextNames(this.react)], [...this.contextNames(this.output)]];
    const taken = new Set<string>();
    for (const same of [(a: string, b: string) => a === b, (a: string, b: string) => key(a) === key(b)]) {
      for (const b of bs) {
        if (this.contexts.has(b)) continue;
        const a = as.find((x) => !taken.has(x) && same(x, b));
        if (!a) continue;
        this.contexts.set(b, a);
        taken.add(a);
      }
    }
  }

  /** Gives the module names and imports of every output file the names of the React file its components come from. */
  private pairFiles(): void {
    const matched = new Set<UnitScope>();
    const all = [...this.components, ...this.hooks].map((p) => [p.react.file, p.output.file] as const);
    for (const [a, b] of all) {
      if (matched.has(b)) continue;
      matched.add(b);
      this.imports.set(b, matchFiles(a, b));
      this.sameTables(a, b);
    }
    const names = (files: Iterable<UnitScope>): Set<string> => new Set([...files].flatMap((f) => [...f.module.values()].map((e) => e.name)));
    const [ofReact, ofOutput] = [names(this.react.files), names(this.output.files)];
    for (const f of this.react.files) for (const { name } of f.module.values()) if (!ofOutput.has(name)) f.alone.add(name);
    for (const f of this.output.files) for (const { name } of f.module.values()) if (!ofReact.has(name)) f.alone.add(name);
  }

  /** A module constant or helper under another name: the one with the same code, when there is only one. */
  private sameTables(a: UnitScope, b: UnitScope): void {
    const taken = new Set([...b.module.values()].map((e) => e.name));
    for (const [own, entry] of b.module) {
      if (!entry.name.endsWith('(only here)') || !entry.node) continue;
      const shape = shapeOf(entry.node, (n) => (n === own ? '#' : b.common(n)));
      const all = [...a.module].filter(([n, e]) => !taken.has(e.name) && e.node && shapeOf(e.node, (x) => (x === n ? '#' : a.common(x))) === shape);
      if (all.length === 1) b.module.set(own, { ...entry, name: all[0]![1].name });
    }
  }
}

const plain = (path: string): string => path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\.(tsx?|jsx?|vue|svelte)$/, '').replace(/\.component$/, '').replace(/\/index$/, '');

/** A relative path from the file it is written in. */
function joined(file: string, from: string): string {
  const parts = plain(file.replace(/[^/\\]*$/, '')).split('/').filter(Boolean);
  for (const p of from.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.' && p !== '') parts.push(p);
  }
  return plain(parts.join('/'));
}

/** The names a file's module level gives a piece of code, for comparing it with the code of the other side. */
export function moduleNames(code: t.Node, file: UnitScope): string {
  return shapeOf(code, (n) => file.common(n));
}
