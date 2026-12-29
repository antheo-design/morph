import * as t from '@babel/types';
import { allNames, freeNames, freshName } from '../../../form/rename.js';
import { declaredIn, declaringScope, markJsxValue } from '../../../form/scope.js';
import type { FormComponent, FormHook, FormUnit } from '../../../form/types.js';
import { moduleScope, walkComponent, walkUnit, type CodeVisitor } from '../../../form/walk.js';

/** New names for what the rewriting adds, clear of every name written anywhere in the file. */
export class Names {
  private readonly taken: Set<string>;
  /** the names a file, a component or a hook has, which any code in it may mean */
  private readonly outer: Set<string>;
  private readonly module: ReadonlySet<string>;

  constructor(unit: FormUnit) {
    this.taken = writtenIn(unit);
    this.module = new Set(moduleScope(unit).names);
    this.outer = new Set([...this.module, ...[...unit.components, ...unit.hooks].flatMap((of) => [...of.names.keys()])]);
  }

  fresh(base: string): string {
    const name = freshName(base, this.taken);
    this.taken.add(name);
    this.outer.add(name);
    return name;
  }

  /** A name in one component or hook. Another one of the file may have the same. */
  within(of: FormComponent | FormHook, base: string): string {
    const name = freshName(base, new Set([...this.module, ...of.names.keys(), ...writtenIn(of)]));
    this.taken.add(name);
    this.outer.add(name);
    return name;
  }

  /** A name for a local or a parameter: clear of what the code around it names. Other functions may have the same one. */
  near(base: string, code: t.Node): string {
    return freshName(base, new Set([...this.outer, ...allNames(code)]));
  }

  /** A name for the parameter of a function put around some code, which may have locals of that name. */
  around(base: string, ...code: t.Node[]): string {
    return freshName(base, new Set([...this.outer, ...freeNames(...code)]));
  }
}

/** Every name in a form; one that is only a property somewhere is avoided too, which costs nothing. */
function writtenIn(form: unknown): Set<string> {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    if (value instanceof Map) [...value.keys()].forEach((k) => names.add(String(k)));
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      const node = value as Partial<t.Identifier> & { local?: unknown };
      if ((node.type as string) === 'Identifier' || (node.type as string) === 'JSXIdentifier') names.add(node.name!);
      if (typeof node.local === 'string') names.add(node.local);
      if (typeof node.name === 'string') names.add(node.name);
      for (const [key, v] of Object.entries(value)) if (key !== 'loc') visit(v);
    }
  };
  visit(form);
  return names;
}

export const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

/**
 * Frees a name for a prop of a component: a step that has it gets another one, and so does what the module calls by it when
 * the component reads that. Gives false where the module's name has to stay, because the file exports it.
 */
export function makeWay(name: string, c: FormComponent, unit: FormUnit, names: Names): boolean {
  const kind = c.names.get(name);
  if (kind === 'prop') return true;
  if (kind) {
    renameOwn(c, name, names.fresh(name));
    return true;
  }
  const outside = unit.imports.find((i) => i.local === name && !i.typeOnly);
  const own = declaredIn(unit.module.filter((s) => !t.isExportNamedDeclaration(s) && !t.isExportDefaultDeclaration(s))).includes(name);
  if (!outside && !own) return ![...moduleScope(unit).names].includes(name) || !reads(c, name);
  if (!reads(c, name)) return true;
  if (exportsIt(unit, name)) return false;
  const to = names.fresh(name);
  if (outside) outside.local = to;
  walkUnit(unit, called(name, to, true));
  return true;
}

/** Gives something a component declares itself another name, with all its uses. */
export function renameOwn(c: FormComponent, name: string, to: string): void {
  for (const s of c.steps) {
    if ('name' in s && s.name === name) s.name = to;
    if ('names' in s) s.names = s.names.map((n) => (n === name ? to : n));
    if (s.kind === 'reducer' && s.dispatch === name) s.dispatch = to;
  }
  if (c.rest === name) c.rest = to;
  walkComponent(c, called(name, to));
  c.names = new Map([...c.names].map(([n, k]) => [n === name ? to : n, k]));
}

/** Renames every use of a name; with `outer`, only those that mean the module's. */
export function called(name: string, to: string, outer = false): CodeVisitor {
  return {
    name(n, place) {
      if (n.name !== name) return;
      if (outer && declaringScope(place.scope, name)?.parent) return;
      if (t.isObjectProperty(place.parent)) place.parent.shorthand = false;
      n.name = to;
      if (t.isJSXIdentifier(n)) markJsxValue(n);
    },
  };
}

function reads(c: FormComponent, name: string): boolean {
  let found = false;
  walkComponent(c, { name: (n) => void (n.name === name && (found = true)) });
  return found;
}

const exportsIt = (unit: FormUnit, name: string): boolean =>
  unit.module.some((s) => t.isExportNamedDeclaration(s) && s.specifiers.some((x) => t.isExportSpecifier(x) && x.local.name === name));
