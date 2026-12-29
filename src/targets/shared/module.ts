import * as t from '@babel/types';
import type { Diagnostic, WebTarget } from '../../types.js';
import { classifyImport, unsupportedReason, type Project, resolveLocal } from '../../analyzer/deps.js';
import type { ModuleIR } from '../../ir/model.js';
import { transform } from '../../ir/rewrite.js';
import { containsJSX } from '../../ir/lower.js';
import { importPath, type ImportSet, type ModuleLayout } from './layout.js';
import type { TypeResolver } from '../../ir/types.js';
import type { TypeOracle } from '../../ir/oracle.js';
import { mapReactTypes, markReactTypes19, motionTypeAlias, reactAlias, type TypeImport } from './react-types.js';
import { carryNextFonts } from '../../fonts/index.js';
import { isCssModule, isSheet } from '../../analyzer/sheets.js';

/** Everything an emitter needs to place imports: the project, the layouts of every compiled file, diagnostics. */
export interface WebContext {
  target: WebTarget;
  project: Project;
  /** absolute source path of the module being emitted */
  sourceFile: string;
  sourceRel: string;
  layoutOf: (absSource: string) => ModuleLayout | null;
  diagnostics: Diagnostic[];
  /** sees through imported props types (Vue needs a props type it can resolve on its own) */
  types: TypeResolver;
  /** types the React code leaves to inference, from TypeScript's checker on the source */
  oracle?: TypeOracle;
  /** the lowered module of another file of the graph (Angular reads its children's props) */
  moduleOf?: (absSource: string) => ModuleIR | null;
  /** where a helper file written once per conversion goes (`motion-action.ts`): its name, unless a file of the output has it */
  helperPath?: (name: string) => string;
}

/** What next/image takes and an `<img>` has no use for. */
export const NEXT_IMAGE_ONLY = /^(?:priority|quality|placeholder|blurDataURL|loader|unoptimized|fill|sizes)$/;

/** Per-module facts the emitters share: names imported from react, next/font loaders, next/image and next/link. */
export interface ModuleFacts {
  reactNames: Set<string>;
  nextFonts: Map<string, string>;
  nextImage: string | null;
  nextLink: string | null;
  /** types the file declares or imports from its own project: the converted file has them under the same names */
  ownTypes?: Set<string>;
  /** Svelte: why each render helper kept as code is not a snippet (ModuleIR.snippetRefusals) */
  snippetRefusals?: Map<string, string>;
  /**
   * Angular: a module statement that builds markup, written without it (its elements as template-bank values, see
   * targets/angular/bank/helpers.ts), given the statement as the module holds it; null leaves it to the JSX refusal.
   * The statement returned is converted as any other (React types, imports) and must hold no JSX.
   */
  moduleMarkup?: (stmt: t.Statement) => t.Statement | null;
  /** Angular: why a render helper kept as code is not written as template-bank values, by name (said in its module-jsx error) */
  markupRefusals?: Map<string, string>;
}

export function moduleFacts(mod: ModuleIR): ModuleFacts {
  const facts: ModuleFacts = { reactNames: new Set(), nextFonts: new Map(), nextImage: null, nextLink: null, ownTypes: new Set(), ...(mod.snippetRefusals ? { snippetRefusals: mod.snippetRefusals } : {}) };
  for (const s of mod.moduleBody) {
    const decl = t.isExportNamedDeclaration(s) ? s.declaration : s;
    if (t.isTSInterfaceDeclaration(decl) || t.isTSTypeAliasDeclaration(decl)) facts.ownTypes?.add(decl.id.name);
  }
  for (const decl of mod.imports) {
    const source = decl.source.value;
    for (const s of decl.specifiers) {
      const imported = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : 'default';
      if (source === 'react' || source === 'react-dom') {
        facts.reactNames.add(s.local.name);
        // `type PointerEvent as ReactPointerEvent`: mapped by the name React gives it
        if (imported !== s.local.name && imported !== 'default') reactAlias(facts.reactNames, s.local.name, imported);
      }
      // a Framer type: mapped where it is used when the target's library names or shapes it differently
      else if (classifyImport(source) === 'motion' && (decl.importKind === 'type' || (t.isImportSpecifier(s) && s.importKind === 'type'))) motionTypeAlias(facts.reactNames, s.local.name, imported);
      else if (source.startsWith('next/font/')) facts.nextFonts.set(s.local.name, imported === 'default' ? '' : imported);
      else if (source === 'next/image' && imported === 'default') facts.nextImage = s.local.name;
      else if (source === 'next/link' && imported === 'default') facts.nextLink = s.local.name;
      else if (/^(\.|@\/|~\/)/.test(source) && (decl.importKind === 'type' || (t.isImportSpecifier(s) && s.importKind === 'type'))) facts.ownTypes?.add(s.local.name);
    }
  }
  if (mod.reactTypes19) markReactTypes19(facts.reactNames);
  return facts;
}

/** The generic family fallback a next/font family most likely means. */
function genericFamily(family: string): string {
  if (/mono|code/i.test(family)) return 'monospace';
  if (/serif/i.test(family) && !/sans/i.test(family)) return 'serif';
  if (/display|playfair|fraunces|garamond|baskerville|lora|merriweather|georgia|times/i.test(family)) return 'serif';
  return 'sans-serif';
}

/**
 * What a next/font loader call becomes outside Next: an object with the same shape whose class sets the family through
 * a Tailwind arbitrary value, with the generic family as fallback. The font file itself is not loaded.
 */
export function nextFontObject(loaderName: string): { className: string; family: string } {
  const family = loaderName.replace(/_/g, ' ');
  const generic = genericFamily(family);
  return { className: family ? `font-['${family.replace(/ /g, '_')}',${generic}]` : '', family: family ? `'${family}', ${generic}` : generic };
}

function nextFontExpression(loaderName: string): t.ObjectExpression {
  const font = nextFontObject(loaderName);
  return t.objectExpression([
    t.objectProperty(t.identifier('className'), t.stringLiteral(font.className)),
    t.objectProperty(t.identifier('style'), t.objectExpression([t.objectProperty(t.identifier('fontFamily'), t.stringLiteral(font.family))])),
    t.objectProperty(t.identifier('variable'), t.stringLiteral('')),
  ]);
}

/** Svelte names for Framer Motion's hooks, from the framework-free `motion` package. */
export const SVELTE_MOTION_HOOKS: Record<string, string> = {
  useMotionValue: 'motionValue',
  useSpring: 'springValue',
  useTransform: 'transformValue',
  useMotionTemplate: 'transformValue',
  useAnimate: 'animate',
  useInView: 'inView',
  useScroll: 'scroll',
};

// Vue: `@lucide/vue`, the package lucide-vue-next became (that one stopped at 1.0.0); the same component names, props
// and icon data as lucide-react of the same version
const LUCIDE: Record<WebTarget, string> = { vue: '@lucide/vue', svelte: '@lucide/svelte', angular: '@lucide/angular' };

function diag(ctx: WebContext, code: string, severity: Diagnostic['severity'], message: string, node?: t.Node | null): void {
  const line = node?.loc?.start.line;
  ctx.diagnostics.push({ code, severity, message, file: ctx.sourceRel, target: ctx.target, ...(line ? { line } : {}) });
}

/**
 * Adds one original import to the set for a file at `outPath`, mapping packages to the target's and local files to
 * their output layout. React imports vanish (React types are mapped where they are used).
 */
/**
 * M3: imports of a file the conversion writes itself (the Svelte Radix cores' barrel), by that file's path in the output:
 * each component file imports it by its own relative path (an emitter adds such an import to a module's imports).
 */
export const OUTPUT_IMPORTS = new WeakMap<t.ImportDeclaration, string>();

export function addOriginalImport(decl: t.ImportDeclaration, set: ImportSet, outPath: string, ctx: WebContext): void {
  const source = decl.source.value;
  // (M3: a file of the output, not of the source: see OUTPUT_IMPORTS)
  const written = OUTPUT_IMPORTS.get(decl);
  if (written !== undefined) {
    for (const s of decl.specifiers) {
      if (!t.isImportSpecifier(s)) continue;
      const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      set.named(importPath(outPath, written), imported, s.local.name);
    }
    return;
  }
  const resolved = resolveLocal(ctx.sourceFile, source, ctx.project);
  const kind = resolved ? (isSheet(source) ? 'css' : 'local') : classifyImport(source);
  const isType = (s: t.Node): boolean => decl.importKind === 'type' || (t.isImportSpecifier(s) && s.importKind === 'type');
  switch (kind) {
    case 'react':
    case 'next-font':
      return;
    case 'css': {
      // Angular components name their stylesheets in styleUrl instead
      if (ctx.target === 'angular') return;
      if (resolved) {
        const layout = ctx.layoutOf(resolved);
        // its rules are in the importing component's own <style>
        if (layout?.kind === 'inlined-style') return;
        const path = importPath(outPath, layout?.modulePath ?? source);
        // the classes of a CSS module, which Vite gives as a default export
        for (const s of isCssModule(source) ? decl.specifiers : []) {
          if (t.isImportSpecifier(s)) set.named(path, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value, s.local.name);
          else set.defaultImport(path, s.local.name);
        }
        if (!decl.specifiers.length || !isCssModule(source)) set.side(path);
      } else set.side(source);
      return;
    }
    case 'next-web':
      diag(ctx, source === 'next/image' ? 'next-image' : 'next-link', 'warning', `${source} becomes a plain <${source === 'next/image' ? 'img' : 'a'}> (no Next.js optimisation or client routing).`, decl);
      return;
    case 'next-app':
      diag(ctx, 'next-app-api', 'error', `${source} is a Next.js app API (routing, server or headers), outside a UI component's scope.`, decl);
      return;
    case 'unsupported':
      diag(ctx, 'unsupported-dependency', 'error', `${unsupportedReason(source)} is app-level or React-only and is not converted.`, decl);
      return;
    case 'react-lib':
      diag(ctx, 'react-library', 'error', `${source} is a React-only library with no automatic ${ctx.target === 'vue' ? 'Vue' : ctx.target === 'svelte' ? 'Svelte' : 'Angular'} counterpart.`, decl);
      return;
    case 'motion': {
      if (ctx.target === 'angular') {
        diag(ctx, 'angular-motion', 'error', 'Framer Motion is not converted for Angular yet.', decl);
        return;
      }
      for (const s of decl.specifiers) {
        if (!t.isImportSpecifier(s)) continue;
        const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
        if (ctx.target === 'vue') {
          if (isType(s)) set.type('motion-v', imported, s.local.name);
          else set.named('motion-v', imported, s.local.name);
        } else if (isType(s)) set.type('motion', imported, s.local.name);
        else if (SVELTE_MOTION_HOOKS[imported]) set.named('motion', SVELTE_MOTION_HOOKS[imported] ?? imported, s.local.name);
        // (MotionValue is a class motion exports too: `progress: MotionValue<number>` keeps its type)
        else if (imported === 'animate' || imported === 'motionValue' || imported === 'stagger' || imported === 'spring' || imported === 'MotionValue') set.named('motion', imported, s.local.name);
      }
      return;
    }
    case 'icons': {
      for (const s of decl.specifiers) {
        if (t.isImportSpecifier(s)) {
          const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
          // @lucide/angular: one attribute component per icon (<svg lucideClock>), named LucideClock
          if (ctx.target === 'angular') {
            if (isType(s)) set.type(LUCIDE.angular, imported, s.local.name);
            else set.named(LUCIDE.angular, `Lucide${imported.replace(/^Lucide/, '').replace(/Icon$/, '')}`, s.local.name);
            continue;
          }
          if (isType(s)) set.type(LUCIDE[ctx.target], imported === 'LucideIcon' && ctx.target === 'vue' ? 'LucideIcon' : imported, s.local.name);
          else set.named(LUCIDE[ctx.target], imported, s.local.name);
        }
      }
      return;
    }
    case 'local': {
      const layout = resolved ? ctx.layoutOf(resolved) : null;
      if (!layout) {
        diag(ctx, 'unresolved-import', 'error', `Could not resolve ${source}.`, decl);
        return;
      }
      for (const s of decl.specifiers) {
        if (t.isImportNamespaceSpecifier(s)) {
          set.namespace(importPath(outPath, layout.modulePath), s.local.name);
          continue;
        }
        const imported = t.isImportDefaultSpecifier(s) ? 'default' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
        const componentName = imported === 'default' ? layout.defaultComponent : imported;
        // Angular components are named classes in plain modules: imported as written
        const componentFile = componentName && ctx.target !== 'angular' ? layout.components.get(componentName) : undefined;
        if (componentFile && !isType(s)) {
          set.defaultImport(importPath(outPath, componentFile), s.local.name);
        } else if (componentFile) {
          // a component imported for its type (`type Button`, read as `typeof Button`): the component file's default
          set.type(importPath(outPath, componentFile), 'default', s.local.name);
        } else if (imported === 'default' && layout.defaultValue) {
          set.named(importPath(outPath, layout.modulePath), layout.defaultValue, s.local.name);
        } else if (imported === 'default') {
          set.defaultImport(importPath(outPath, layout.modulePath), s.local.name);
        } else if (isType(s) || ctx.types.isTypeOnly(imported, resolved ?? '')) {
          set.type(importPath(outPath, layout.modulePath), imported, s.local.name);
        } else {
          set.named(importPath(outPath, layout.modulePath), imported, s.local.name);
        }
      }
      if (decl.specifiers.length === 0) set.side(importPath(outPath, layout.modulePath));
      return;
    }
    case 'agnostic':
    case 'unknown': {
      if (kind === 'unknown') diag(ctx, 'unknown-dependency', 'info', `${source} is kept as-is; check it works outside React.`, decl);
      for (const s of decl.specifiers) {
        if (t.isImportDefaultSpecifier(s)) set.defaultImport(source, s.local.name);
        else if (t.isImportNamespaceSpecifier(s)) set.namespace(source, s.local.name);
        else {
          const imported = t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
          if (isType(s)) set.type(source, imported, s.local.name);
          else set.named(source, imported, s.local.name);
        }
      }
      if (decl.specifiers.length === 0) set.side(source);
      return;
    }
  }
}

/** Rewrites `export { X } from './y'` and `export * from './y'` to the target's layout. */
export function rewriteReexport(stmt: t.ExportNamedDeclaration | t.ExportAllDeclaration, outPath: string, ctx: WebContext): t.Statement[] {
  const source = stmt.source?.value;
  if (!source) return [];
  const resolved = resolveLocal(ctx.sourceFile, source, ctx.project);
  const layout = resolved ? ctx.layoutOf(resolved) : null;
  if (!layout) {
    const kind = classifyImport(source);
    if (kind === 'react' || kind === 'react-lib' || kind === 'unsupported' || kind === 'next-app') {
      diag(ctx, 'reexport', 'warning', `A re-export from ${source} is dropped.`, stmt);
      return [];
    }
    return [stmt];
  }
  if (t.isExportAllDeclaration(stmt)) {
    const out: t.Statement[] = [t.exportAllDeclaration(t.stringLiteral(importPath(outPath, layout.modulePath)))];
    if (layout.kind === 'sfc') {
      for (const [name, file] of layout.components) {
        out.push(t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier('default'), t.identifier(name))], t.stringLiteral(importPath(outPath, file))));
      }
    }
    return out;
  }
  const out: t.Statement[] = [];
  const values: [string, string][] = [];
  const types: [string, string][] = [];
  for (const s of stmt.specifiers) {
    if (!t.isExportSpecifier(s)) continue;
    const local = s.local.name === 'default' && layout.defaultValue ? layout.defaultValue : s.local.name;
    const exported = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
    const componentName = local === 'default' ? layout.defaultComponent : local;
    const file = componentName && ctx.target !== 'angular' ? layout.components.get(componentName) : undefined;
    const typeOnly = stmt.exportKind === 'type' || s.exportKind === 'type' || (resolved !== null && ctx.types.isTypeOnly(local, resolved));
    if (file && !typeOnly) {
      out.push(t.exportNamedDeclaration(null, [t.exportSpecifier(t.identifier('default'), t.identifier(exported))], t.stringLiteral(importPath(outPath, file))));
    } else (typeOnly ? types : values).push([local, exported]);
  }
  out.unshift(...exportsFrom(values, types, importPath(outPath, layout.modulePath)));
  return out;
}

/**
 * `export { a } from` and `export type { T } from` for one source. A type re-exported as a value breaks any tool that
 * compiles a file on its own (Vite, esbuild per file, isolatedModules): the browser then asks for an export that is not there.
 */
export function exportsFrom(values: [string, string][], types: [string, string][], source: string): t.Statement[] {
  const out: t.Statement[] = [];
  const specs = (names: [string, string][]) => names.map(([local, exported]) => t.exportSpecifier(t.identifier(local), t.identifier(exported)));
  if (values.length) out.push(t.exportNamedDeclaration(null, specs(values), t.stringLiteral(source)));
  if (types.length) {
    const decl = t.exportNamedDeclaration(null, specs(types), t.stringLiteral(source));
    decl.exportKind = 'type';
    out.push(decl);
  }
  return out;
}

function isFunctionDecl(decl: t.Node | null | undefined): boolean {
  if (t.isFunctionDeclaration(decl)) return true;
  return t.isVariableDeclaration(decl) && decl.declarations.some((d) => t.isArrowFunctionExpression(d.init) || t.isFunctionExpression(d.init));
}

/**
 * Module-level statements for a web target: next/font loaders become plain objects, React types become the target's,
 * and anything still tied to React is reported.
 */
export function transformModuleBody(stmts: t.Statement[], ctx: WebContext, facts: ModuleFacts, typeImports: TypeImport[]): t.Statement[] {
  const out: t.Statement[] = [];
  // F5: names the module binds, so the import of a carried font takes a free one
  const fontNames = new Set<string>(facts.nextFonts.size ? [...facts.nextFonts.keys(), ...stmts.flatMap((s) => Object.keys(t.getOuterBindingIdentifiers(s)))] : []);
  for (const original of stmts) {
    // `declare module 'react' { … }` adds to React's own types (a tag of JSX, a property of a style); the output has none of them
    if (t.isTSModuleDeclaration(original) && t.isStringLiteral(original.id, { value: 'react' })) continue;
    let stmt = t.cloneNode(original, true);
    const taken = containsJSX(stmt) ? (facts.moduleMarkup?.(original) ?? null) : null;
    if (taken && !containsJSX(taken)) stmt = taken;
    if (containsJSX(stmt)) {
      const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
      const names = decl ? Object.keys(t.getOuterBindingIdentifiers(decl)) : [];
      // a React value read in code (types do not count)
      const reactRead = new Set<string>();
      const visit = (n: t.Node): void => {
        if (t.isIdentifier(n) && facts.reactNames.has(n.name)) reactRead.add(n.name);
        if (t.isMemberExpression(n) && !n.computed && t.isIdentifier(n.object) && facts.reactNames.has(n.object.name) && t.isIdentifier(n.property)) reactRead.add(`${n.object.name}.${n.property.name}`);
        for (const key of t.VISITOR_KEYS[n.type] ?? []) {
          if (key === 'typeAnnotation' || key === 'returnType' || key === 'typeParameters' || key === 'typeArguments') continue;
          const value: unknown = Reflect.get(n, key);
          for (const child of Array.isArray(value) ? value : [value]) if (t.isNode(child) && !child.type.startsWith('TS')) visit(child);
        }
      };
      visit(stmt);
      // the React values it reads, by name (a namespace read by its member: `React.forwardRef`)
      const shown = [...reactRead].filter((n) => ![...reactRead].some((m) => m.startsWith(`${n}.`)));
      const factory = isFunctionDecl(decl) && shown.some((n) => /(^|\.)(forwardRef|memo|use[A-Z]\w*)$/.test(n));
      // Svelte: a render helper is a snippet with a predicate of whether it renders, where it has both (ir/helper-snippets)
      const refused = names.map((n) => facts.snippetRefusals?.get(n)).find((r) => r !== undefined);
      // Angular: a render helper is a function returning template-bank values, where its values can be followed
      const banked = names.map((n) => facts.markupRefusals?.get(n)).find((r) => r !== undefined);
      const why = banked && !factory
        ? `Angular would keep it as a function whose elements are values of the file's template bank, but ${banked}`
        : refused && !shown.length
        ? `Svelte would declare it as a snippet of the file's main component, with a test of whether it renders, but ${refused}`
        : shown.length
        ? `it calls React's ${shown.map((n) => `\`${n}\``).join(', ')} outside a component${factory ? ' (a function that makes components at run time, which a template-based target cannot do: write each component it makes as a component of its own)' : ' (a value made of elements or a test of one, which a template has no value for)'}`
        : t.isExportNamedDeclaration(stmt)
          ? 'it is exported, so other files read it as a value, and elements have no value outside a template'
          : 'module code reads it as a value, or it builds elements in statements';
      diag(ctx, 'module-jsx', 'error', `JSX outside a component (${names.join(', ') || 'a module statement'}) is not converted: ${why}.`, original);
      // the names stay declared, so the code that mentions them still compiles; the error above says what is missing
      out.push(...unconvertedStub(stmt));
      continue;
    }
    const reactUsed = new Set<string>();
    // F5 (src/fonts): a next/font call whose font files the conversion reaches becomes a generated module's font object
    const fonts = facts.nextFonts.size ? carryNextFonts(stmt, facts.nextFonts, { diagnostics: ctx.diagnostics, sourceFile: ctx.sourceFile, projectRoot: ctx.project.root, outPath: ctx.layoutOf(ctx.sourceFile)?.modulePath ?? ctx.sourceRel, taken: fontNames, project: ctx.project }) : null;
    if (fonts) out.push(...fonts.imports);
    stmt = transform(stmt, (n, parent) => {
      if (t.isCallExpression(n) && t.isIdentifier(n.callee) && facts.nextFonts.has(n.callee.name)) {
        const notCarried = fonts?.refused.get(n);
        diag(ctx, 'next-font', 'warning', `next/font ${n.callee.name} becomes a CSS font-family with a generic fallback; the font file is not loaded.${notCarried ? ` Not carried: ${notCarried}.` : ''}`, original);
        return nextFontExpression(facts.nextFonts.get(n.callee.name) ?? '');
      }
      // a React type is not a runtime use: a type reference, a qualified name, or an interface's `extends` clause
      const typeOnly = parent && (t.isTSTypeReference(parent) || t.isTSQualifiedName(parent) || t.isTSExpressionWithTypeArguments(parent) || t.isTSTypeQuery(parent));
      if (t.isIdentifier(n) && facts.reactNames.has(n.name) && parent && !typeOnly && !(t.isMemberExpression(parent) && parent.property === n && !parent.computed)) {
        reactUsed.add(n.name);
      }
      return null;
    }) as t.Statement;
    stmt = mapReactTypes(stmt, ctx.target, facts.reactNames, typeImports);
    stmt = rewriteImportTypes(stmt, ctx);
    if (reactUsed.size) {
      const names = [...reactUsed].map((n) => `\`${n}\``).join(', ');
      diag(ctx, 'react-runtime', 'error', `Module-level code reads React's ${names} at run time (outside a component or hook), which has no counterpart in ${ctx.target === 'vue' ? 'Vue' : ctx.target === 'svelte' ? 'Svelte' : 'Angular'}.`, original);
    }
    out.push(stmt);
  }
  return out;
}

/**
 * A stand-in for a module-level declaration built from markup: same names (and export), a function where the original
 * was one, returning nothing, with a comment saying it was not converted.
 */
function unconvertedStub(stmt: t.Statement): t.Statement[] {
  const exported = t.isExportNamedDeclaration(stmt);
  const decl = t.isExportNamedDeclaration(stmt) ? stmt.declaration : stmt;
  if (!decl) return [];
  const isFunction = t.isFunctionDeclaration(decl) || (t.isVariableDeclaration(decl) && decl.declarations.every((d) => t.isArrowFunctionExpression(d.init) || t.isFunctionExpression(d.init)));
  // a generic function keeps its type parameters, so a call that passes type arguments (`make<number>(…)`) still compiles
  const typeParams = (name: string): t.TSTypeParameterDeclaration | null => {
    if (t.isFunctionDeclaration(decl) && t.isTSTypeParameterDeclaration(decl.typeParameters)) return decl.typeParameters;
    if (!t.isVariableDeclaration(decl)) return null;
    const init = decl.declarations.find((d) => t.isIdentifier(d.id, { name }))?.init;
    return (t.isArrowFunctionExpression(init) || t.isFunctionExpression(init)) && t.isTSTypeParameterDeclaration(init.typeParameters) ? init.typeParameters : null;
  };
  const out: t.Statement[] = [];
  for (const name of Object.keys(t.getOuterBindingIdentifiers(decl))) {
    const rest = t.restElement(t.identifier('_args'));
    rest.typeAnnotation = t.tsTypeAnnotation(t.tsArrayType(t.tsUnknownKeyword()));
    const id = t.identifier(name);
    id.typeAnnotation = t.tsTypeAnnotation(t.tsAnyKeyword());
    const value = isFunction ? t.arrowFunctionExpression([rest], t.nullLiteral()) : t.nullLiteral();
    const generic = isFunction ? typeParams(name) : null;
    // names only: a bound or default may name types the stub no longer imports
    if (t.isArrowFunctionExpression(value) && generic) value.typeParameters = t.tsTypeParameterDeclaration(generic.params.map((p) => t.tsTypeParameter(null, null, p.name)));
    const declaration: t.Declaration = t.variableDeclaration('const', [t.variableDeclarator(isFunction ? t.identifier(name) : id, value)]);
    const statement: t.Statement = exported ? t.exportNamedDeclaration(declaration) : declaration;
    t.addComment(statement, 'leading', ` antheo-morph: not converted: ${name} builds elements outside a component `, false);
    out.push(statement);
  }
  return out;
}

/** `import('@/x/types').Size` in a type: the path to that file's output, as for any import. */
export function rewriteImportTypes<T extends t.Node>(node: T, ctx: WebContext): T {
  return transform(node, (n) => {
    if (!t.isTSImportType(n) || !t.isStringLiteral(n.argument)) return null;
    const resolved = resolveLocal(ctx.sourceFile, n.argument.value, ctx.project);
    const layout = resolved ? ctx.layoutOf(resolved) : null;
    if (!layout) return null;
    n.argument = t.stringLiteral(importPath(ctx.layoutOf(ctx.sourceFile)?.modulePath ?? ctx.sourceRel, layout.modulePath));
    return null;
  }) as T;
}

/** Names an AST uses as identifiers (over-approximate: property keys count), for trimming unused imports. */
export function namesIn(nodes: t.Node[], into: Set<string> = new Set()): Set<string> {
  for (const node of nodes) {
    t.traverseFast(node, (n) => {
      if (t.isIdentifier(n) || t.isJSXIdentifier(n)) into.add(n.name);
    });
  }
  return into;
}

/** Types of the language itself that are made of others. */
const MADE_OF = new Set(['Record', 'Partial', 'Required', 'Readonly', 'Pick', 'Omit', 'Exclude', 'Extract', 'NonNullable', 'Array', 'ReadonlyArray']);
const WORDS = /^TS(?:Union|Array|Tuple|Parenthesized|Literal|String|Number|Boolean|Null|Undefined|Any|Unknown|Object|BigInt|IndexedAccess|TypeOperator|NamedTuple)(?:Type|Keyword|Member)?$/;

/**
 * Whether a type names only the file's own types, keywords and literals (`SortKey`, `'a' | 'b'`, `Item[]`), and with
 * `values` also those of what the file has at its top (`keyof typeof LABELS`).
 */
export function ownTypeOnly(type: t.TSType, own: Set<string> | undefined, values?: ReadonlySet<string>): boolean {
  let ok = true;
  t.traverseFast(type, (n) => {
    if (!ok || !t.isNode(n) || !n.type.startsWith('TS')) return;
    if (t.isTSTypeReference(n)) ok = t.isIdentifier(n.typeName) && (n.typeParameters ? MADE_OF.has(n.typeName.name) : !!own?.has(n.typeName.name));
    else if (t.isTSTypeQuery(n)) ok = t.isIdentifier(n.exprName) && !n.typeParameters && !!values?.has(n.exprName.name);
    else ok = t.isTSTypeParameterInstantiation(n) || WORDS.test(n.type);
  });
  return ok;
}
