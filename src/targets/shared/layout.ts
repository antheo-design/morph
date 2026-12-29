import { posix } from 'node:path';
import * as t from '@babel/types';
import type { Target } from '../../types.js';
import type { ComponentIR, ModuleIR } from '../../ir/model.js';
import { inlinedComponents } from './inline.js';
import { inCompound } from '../../ir/compounds.js';
import { isSheet } from '../../analyzer/sheets.js';

/**
 * Where one source file's output lives for one target, and where each of its exports can be imported from.
 *
 * A file with components becomes one main component file (`sfc`) that also holds the file's types, constants, hooks
 * and canvas loops, and its own stylesheet. Small private components get no file (Vue writes them in place, Svelte as
 * snippets). Only components that must stand alone get a file beside it: other exported components, and private ones
 * with state of their own.
 */
export interface ModuleLayout {
  /** absolute source path */
  source: string;
  /** source path relative to the project root, forward slashes */
  sourceRel: string;
  /** `inlined-style`: a stylesheet folded into the `<style>` of the one component file that imports it */
  kind: 'sfc' | 'module' | 'copy' | 'inlined-style';
  /** the main component file (it holds the non-component exports), or the plain module */
  modulePath: string;
  /** the component whose file is `modulePath` */
  mainComponent: string | null;
  /** component name → its output file, for every component that has one */
  components: Map<string, string>;
  /** private components with no file of their own */
  inlined: Set<string>;
  defaultComponent: string | null;
  /** a default export that is not a component: a component file's default is the component, so this one is named */
  defaultValue: string | null;
  /** stylesheets whose rules go in the main file's `<style>` */
  styles: { file: string; code: string }[];
  /** Svelte: the module file uses runes (a .svelte.ts file) */
  runes: boolean;
}

const COMPONENT_EXT: Record<Target, string> = { vue: '.vue', svelte: '.svelte', angular: '.ts', 'react-native': '.tsx' };

function stripExt(p: string): string {
  return p.replace(/\.(tsx|ts|jsx|js|mts)$/, '');
}

function pascal(stem: string): string {
  return stem.replace(/(^|[-_.\s]+)([a-zA-Z0-9])/g, (_, __, c: string) => c.toUpperCase());
}

/** `CrmTable` → `crm-table`, `shader-background` stays as it is. */
export function angularFileName(stem: string): string {
  return stem
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .toLowerCase();
}

/** A component that gets a file (Angular: a class) of its own even when private: exported, or part of a compound. */
function standsAlone(mod: ModuleIR, c: ComponentIR): boolean {
  return isExportedComponent(mod, c) || inCompound(mod, c.name);
}

export function isExportedComponent(mod: ModuleIR, c: ComponentIR): boolean {
  return c.exported || mod.exportedNames.has(c.name) || mod.defaultExport === c.name || [...mod.aliases].some(([alias, name]) => name === c.name && mod.exportedNames.has(alias));
}

/** The component a file is named after: its default export, the one named like the file, or the first exported. */
function mainComponentOf(mod: ModuleIR, sourceRel: string): ComponentIR | undefined {
  const stem = pascal(posix.basename(stripExt(sourceRel))).toLowerCase();
  return (
    mod.components.find((c) => c.name === mod.defaultExport) ??
    mod.components.find((c) => isExportedComponent(mod, c) && c.name.toLowerCase() === stem) ??
    mod.components.find((c) => isExportedComponent(mod, c)) ??
    mod.components[0]
  );
}

export function emptyLayout(source: string, sourceRel: string, kind: ModuleLayout['kind']): ModuleLayout {
  return { source, sourceRel, kind, modulePath: sourceRel, mainComponent: null, components: new Map(), inlined: new Set(), defaultComponent: null, defaultValue: null, styles: [], runes: false };
}

/** Another name for a component (`export const PrismSpillCard = PrismSpill`) reaches the component's own file. */
function addAliases(mod: ModuleIR, components: Map<string, string>): void {
  for (const [alias, name] of mod.aliases) {
    const file = components.get(name);
    if (file) components.set(alias, file);
  }
}

/** The file a private component of a component file gets: named after the main component, so it never meets another file's. */
function privateComponentFile(mod: ModuleIR, c: ComponentIR, sourceRel: string, target: Target, main: ComponentIR | undefined): string {
  const noExt = stripExt(sourceRel);
  if (target === 'angular') return posix.join(posix.dirname(sourceRel), angularFileName(posix.basename(noExt)) + '.ts');
  const mainName = main?.name ?? pascal(posix.basename(noExt));
  const name = c === main || isExportedComponent(mod, c) || c.name.startsWith(mainName) ? c.name : mainName + c.name;
  return posix.join(posix.dirname(sourceRel), name + COMPONENT_EXT[target]);
}

/**
 * A component written in place must not provide a context: it would provide from its caller's instance, for everything
 * the caller renders. The layout knows the contexts the file declares; once the emitter has linked every provider to
 * its declaration (imported contexts, React 19's `<Theme value>` form), a private component that provides one gets its
 * own file after all.
 */
export function keepProvidersFiled(mod: ModuleIR, layout: ModuleLayout, target: Target): void {
  const main = mod.components.find((c) => c.name === layout.mainComponent);
  for (const c of mod.components) {
    if (!layout.inlined.has(c.name) || !c.provides.length) continue;
    layout.inlined.delete(c.name);
    layout.components.set(c.name, privateComponentFile(mod, c, layout.sourceRel, target, main));
  }
}

/**
 * Lays out a lowered module for a target. React Native keeps the source layout. `contextNamed` says whether a name the
 * module reads is a context (its own or an imported one): a private component that provides one keeps a file.
 */
export function layoutFor(mod: ModuleIR, sourceRel: string, target: Target, absSource: string, contextNamed?: (name: string) => boolean): ModuleLayout {
  const base: ModuleLayout = { ...emptyLayout(absSource, sourceRel, 'module'), defaultComponent: mod.defaultExport };
  if (isSheet(sourceRel)) return { ...base, kind: 'copy' };
  const noExt = stripExt(sourceRel);
  if (target === 'react-native') {
    for (const c of mod.components) base.components.set(c.name, sourceRel.replace(/\.(ts|js)$/, '.tsx'));
    return { ...base, modulePath: /\.(tsx|jsx)$/.test(sourceRel) ? sourceRel : noExt + '.ts' };
  }
  const ext = COMPONENT_EXT[target];
  if (target === 'angular') {
    // every component of the file in one .ts file, named the Angular way (crm-table.ts); plain modules keep their name
    if (!mod.components.length) return { ...base, modulePath: noExt + '.ts' };
    const file = posix.join(posix.dirname(sourceRel), angularFileName(posix.basename(noExt)) + '.ts');
    const main = mainComponentOf(mod, sourceRel);
    const inlined = inlinedComponents(mod, 'vue', (c) => c !== main && !standsAlone(mod, c), contextNamed);
    for (const c of mod.components) if (!inlined.has(c.name)) base.components.set(c.name, file);
    addAliases(mod, base.components);
    const defaultIsComponent = mod.components.some((c) => c.name === mod.defaultExport);
    return { ...base, modulePath: file, mainComponent: main?.name ?? null, inlined, defaultValue: mod.defaultExport && !defaultIsComponent ? mod.defaultExport : null };
  }
  if (mod.components.length === 0) {
    const runes = target === 'svelte' && mod.hooks.length > 0;
    return { ...base, modulePath: noExt + (runes ? '.svelte.ts' : '.ts'), runes };
  }
  const dir = posix.dirname(sourceRel);
  const main = mainComponentOf(mod, sourceRel);
  const mainName = main?.name ?? pascal(posix.basename(noExt));
  const inlined = inlinedComponents(mod, target === 'vue' ? 'vue' : 'svelte', (c) => c !== main && !standsAlone(mod, c), contextNamed);
  for (const c of mod.components) if (!inlined.has(c.name)) base.components.set(c.name, privateComponentFile(mod, c, sourceRel, target, main));
  addAliases(mod, base.components);
  const defaultIsComponent = mod.components.some((c) => c.name === mod.defaultExport);
  return {
    ...base,
    kind: 'sfc',
    modulePath: posix.join(dir, mainName + ext),
    mainComponent: main?.name ?? null,
    inlined,
    defaultValue: mod.defaultExport && !defaultIsComponent ? mod.defaultExport : null,
  };
}

/** The import specifier that reaches `to` from a file at `from` (both output paths). */
export function importPath(from: string, to: string): string {
  let target = to;
  // a folder's index from outside the folder is the folder; from inside it, `./index` (`./` names no file)
  if (target.endsWith('/index.ts') && posix.dirname(from) !== posix.dirname(target)) target = target.slice(0, -'/index.ts'.length);
  else if (target.endsWith('.svelte.ts')) target = target.slice(0, -3) + '.js';
  else if (/\.(ts|tsx)$/.test(target) && !target.endsWith('.d.ts')) target = stripExt(target);
  let rel = posix.relative(posix.dirname(from), target);
  if (!rel.startsWith('.')) rel = './' + rel;
  return rel;
}

/** Collects imports for one output file and prints them once each, in a stable order. */
export class ImportSet {
  private readonly entries = new Map<string, { defaultName: string | null; namespace: string | null; named: Map<string, string>; types: Map<string, string>; side: boolean }>();

  private entry(source: string) {
    let e = this.entries.get(source);
    if (!e) {
      e = { defaultName: null, namespace: null, named: new Map(), types: new Map(), side: false };
      this.entries.set(source, e);
    }
    return e;
  }

  named(source: string, imported: string, local = imported): void {
    this.entry(source).named.set(local, imported);
  }

  type(source: string, imported: string, local = imported): void {
    const e = this.entry(source);
    if (!e.named.has(local)) e.types.set(local, imported);
  }

  defaultImport(source: string, local: string): void {
    const entry = this.entry(source);
    // a file imported under two names: `import { default as Mark }` beside `import Logo`
    if (entry.defaultName !== null && entry.defaultName !== local) entry.named.set(local, 'default');
    else entry.defaultName = local;
  }

  namespace(source: string, local: string): void {
    this.entry(source).namespace = local;
  }

  side(source: string): void {
    this.entry(source).side = true;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Every local name these imports bind. */
  locals(): Set<string> {
    const out = new Set<string>();
    for (const e of this.entries.values()) {
      if (e.defaultName) out.add(e.defaultName);
      if (e.namespace) out.add(e.namespace);
      for (const k of e.named.keys()) out.add(k);
      for (const k of e.types.keys()) out.add(k);
    }
    return out;
  }

  /** Import declarations, keeping only names in `used` (when given); side-effect imports always stay. */
  declarations(used?: Set<string>): t.ImportDeclaration[] {
    const keep = (n: string): boolean => !used || used.has(n);
    const rank = (s: string): number => (s.startsWith('.') ? 2 : s.endsWith('.css') ? 3 : /^(vue|svelte)/.test(s) ? 0 : 1);
    const sources = [...this.entries.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    const out: t.ImportDeclaration[] = [];
    for (const source of sources) {
      const e = this.entries.get(source);
      if (!e) continue;
      const specifiers: (t.ImportSpecifier | t.ImportDefaultSpecifier | t.ImportNamespaceSpecifier)[] = [];
      if (e.defaultName && keep(e.defaultName)) specifiers.push(t.importDefaultSpecifier(t.identifier(e.defaultName)));
      for (const [local, imported] of [...e.named.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        if (keep(local)) specifiers.push(t.importSpecifier(t.identifier(local), t.identifier(imported)));
      }
      // `import * as x` sits with a default import, never with named ones: then it is a declaration of its own
      if (e.namespace && keep(e.namespace)) {
        const namespace = t.importNamespaceSpecifier(t.identifier(e.namespace));
        if (specifiers.some((sp) => t.isImportSpecifier(sp))) out.push(t.importDeclaration([namespace], t.stringLiteral(source)));
        else specifiers.push(namespace);
      }
      const typeSpecs: t.ImportSpecifier[] = [];
      for (const [local, imported] of [...e.types.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        if (keep(local) && !e.named.has(local)) typeSpecs.push(t.importSpecifier(t.identifier(local), t.identifier(imported)));
      }
      if (specifiers.length) out.push(t.importDeclaration(specifiers, t.stringLiteral(source)));
      if (typeSpecs.length) {
        const decl = t.importDeclaration(typeSpecs, t.stringLiteral(source));
        decl.importKind = 'type';
        out.push(decl);
      }
      if (e.side && !specifiers.length && !typeSpecs.length) out.push(t.importDeclaration([], t.stringLiteral(source)));
    }
    return out;
  }
}
