import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import * as t from '@babel/types';
import prettier from 'prettier';
import type { AnalyzeResult, CompileOptions, CompileResult, Diagnostic, EmittedFile, Status, Target, TargetResult, WebTarget } from './types.js';
import { turnsOnFilters } from './targets/native/ios-filters.js';
import { TARGETS } from './types.js';
import type { ProjectAnswers } from './analyzer/answers.js';
import { typesApart } from './analyzer/type-files.js';
import { writtenOut } from './written/index.js';
import { defaultHooksOut } from './written/exports.js';
import { formsOut } from './written/forms.js';
import { storesOut } from './written/stores.js';
import { WRITTEN_WEB } from './written/web-packages.js';
import { classesOut } from './written/classes.js';
import { createdOut } from './written/created.js';
import { legacyOut } from './written/legacy.js';
import { stepsOut } from './written/steps.js';
import { dataMarkupOut } from './written/data-markup.js';
import { attributesOut } from './written/attributes.js';
import { membersOut } from './written/members.js';
import { iconPackages } from './written/icons.js';
import { lazyOut } from './written/lazy.js';
import { patternsOut } from './written/patterns.js';
import { enumsOut } from './written/enums.js';
import { eventsOut } from './written/events.js';
import { headOut } from './written/head.js';
import { tagsOut } from './written/tags.js';
import { updatersOut } from './written/updaters.js';
import { spreadsOut } from './written/spreads.js';
import { styledOut } from './written/styled.js';
import { inputsApart } from './written/inputs.js';
import { javascriptTyped } from './written/javascript.js';
import { cssModulesOut } from './written/css-modules.js';
import { previousOut } from './written/previous.js';
import { sheetFilesOut } from './written/sheet-files.js';
import { isAliased, makeProject, reactTypesMajor, resolveLocal, type Project } from './analyzer/deps.js';
import { parseSource } from './analyzer/parse.js';
import { lowerModule, moduleDiagnostics } from './ir/lower.js';
import { liveHookArgs } from './ir/live-args.js';
import type { ComponentIR, HookIR, HookSignature, ModuleIR } from './ir/model.js';
import { emptyLayout, isExportedComponent, layoutFor, type ModuleLayout } from './targets/shared/layout.js';
import type { WebContext } from './targets/shared/module.js';
import { emitVue } from './targets/vue/emit.js';
import { emitSvelte } from './targets/svelte/emit.js';
import { VUE_SLOT_FILE, vueSlotFiles } from './targets/vue/slot.js';
import { fieldFiles } from './targets/shared/field-helpers.js';
import { markHeldFields } from './targets/shared/fields.js';
import { VUE_FIELD_SOURCES } from './targets/vue/fields.js';
import { SVELTE_FIELD_SOURCES } from './targets/svelte/fields.js';
import { VUE_MARKUP_ARGS_FILE, vueMarkupArgsFiles } from './targets/vue/markup-args.js';
import { MOTION_HELPER_FILE, motionHelperFiles } from './targets/svelte/motion.js';
// M2: the Svelte layout and drag actions, once per conversion that uses layout, layoutId or drag
import { LAYOUT_HELPER_FILE, layoutHelperFiles } from './targets/svelte/motion-layout.js';
import { VUE_LAYOUT_FILE, vueLayoutFiles } from './targets/vue/motion-layout.js';
import { MARKUP_MODULE_FILE, MARKUP_VIEW_FILE, markupHelperFiles } from './targets/svelte/markup-data/helper.js';
import { emitAngular } from './targets/angular/emit.js';
import { planBanks } from './targets/angular/bank/plan.js';
import { emitReactNative } from './targets/react-native/emit.js';
import { emitDownTheLadder } from './targets/native/ladder.js';
import { uncalledLines } from './targets/native/unused.js';
import { scoreFidelity } from './targets/react-native/fidelity.js';
import { styleInlinable, validateAngular, validateFiles } from './validate.js';
import { typecheckWeb } from './typecheck/index.js';
import { validateNative } from './native-check/diagnostics.js';
import { settleUntyped } from './native-check/untyped.js';
import { annotateIn, annotateParams, assertReactEventFields } from './ir/annotate.js';
import { resolveFalsyRenders } from './ir/falsy.js';
import { callGivenFunctions, callStartingFunctions } from './ir/starting-functions.js';
import { askInTemplate } from './targets/vue/asked-in-template.js';
import { noteQuestions } from './targets/shared/given-children.js';
import { markMarkupValues, pureModuleFunctions } from './ir/markup-values.js';
import { settleSnippetHelpers, useSnippetHelpers, type SnippetHelperUse } from './ir/helper-snippets.js';
import { foldForwardingRefs } from './ir/forward-refs.js';
import { keepRenderValues } from './ir/render-values.js';
import { showChangesInPlace } from './ir/changed-in-place.js';
import { hooksPassedOver, layoutEffectsFirst } from './ir/effect-order.js';
import { followEveryRender, followFunctionDeps, followHandedFunctions } from './ir/functions-made-anew.js';
import { nameCallbackTypes } from './ir/named-callbacks.js';
import { markToldWhileLeaving } from './ir/told-while-leaving.js';
import { snapshotNullableState } from './ir/snapshots.js';
import { dropSetterResults } from './ir/void-setters.js';
import { inlineLatestRefs } from './ir/latest-refs.js';
import { copyKeptProps } from './ir/kept-props.js';
import { settleEffectReturns } from './ir/effect-returns.js';
import { slotAsChild, slotsApart } from './ir/as-child.js';
import { claimRadix, markRadix, type RadixTarget } from './ir/radix.js';
import { claimUiSdk, markUiSdk } from './ir/ui-sdk.js';
import { prepareVueUiSdk } from './targets/vue/ui-sdk.js';
import { prepareSvelteUiSdk } from './targets/svelte/ui-sdk.js';
import { prepareAngularUiSdk } from './targets/angular/ui-sdk.js';
import { vueRadix } from './targets/vue/radix/index.js';
import { svelteRadix } from './targets/svelte/radix/index.js';
// M3 (headless Radix cores): the files of the Radix packages morph writes itself, once per conversion that uses one
import { SVELTE_CORES_FILE, svelteCoreFiles } from './targets/svelte/radix/index.js';
import { angularCoreFiles } from './targets/angular/radix/cores/index.js';
// R3 (Radix on Angular): radix-ng's map, and the IR step that prepares its parts before Angular emits
import { angularRadix, prepareAngularRadix } from './targets/angular/radix/index.js';
import { linkImportedCompounds } from './ir/compounds.js';
import { reportForeignComponents } from './targets/shared/foreign.js';
import { stubReactLibraries } from './targets/shared/react-libs.js';
import { sparesUnusedComponents } from './targets/shared/unused.js';
import { contextLookup } from './targets/shared/context.js';
import { isPlainState } from './ir/plain-state.js';
import { TypeResolver } from './ir/types.js';
import { TypeOracle } from './ir/oracle.js';
import { prunePickedKeys } from './ir/picked-keys.js';
import { movedSpaces } from './targets/vue/spaces.js';
import { dropFixedKeys } from './ir/fixed-keys.js';
import { keepSamePlace } from './ir/same-place.js';
import { checkpoint } from './utils/abort.js';
import { BoundedCache, contentKey, textBytes } from './utils/bounded-cache.js';
import { startCompile } from './utils/freshness.js';
import { readSourceFile, toPosix } from './utils/fs-safe.js';
import { MorphError, errorMessage, fileProblem } from './utils/errors.js';
import { buildAnalysis } from './analyzer/manifest.js';
import { bridgeResult, planBridge, type BridgePlan } from './bridge/index.js';
import { carriedFontFiles, prepareGoogleFonts } from './fonts/index.js';
// M6 (--extract-ui): the entry's reads of the app sliced into props before anything is lowered
import { extractUi } from './ir/extract-ui.js';
import { learnedSources, type Learned } from './learns/apply.js';
import { isCssModule, isSheet, plainSheet } from './analyzer/sheets.js';
import { angularPictures, isPictureFile, pictureFile, pictureOf, picturesOut } from './analyzer/pictures.js';

/** The targets that map Radix primitives to a library of their own (ir/radix); any other refuses every Radix import. */
const RADIX_MAPS: Partial<Record<Target, RadixTarget>> = { vue: vueRadix, svelte: svelteRadix, angular: angularRadix };

/** The most files one entry may pull in through local imports. */
const MAX_GRAPH = 400;

export interface GraphNode {
  file: string;
  rel: string;
  code: string;
  /** local imports, resolved */
  deps: string[];
  css: boolean;
  /** a sheet as it is written, where that is not the CSS in `code`: Sass that could not be read, or that only Sass reads */
  raw?: string;
  /** a JSON file the code imports (`import data from './items.json'`): plain data, written beside the output as it is */
  data?: boolean;
  /** a picture, a sound or a font the code imports for its address: no code and no text, so `code` is empty */
  picture?: boolean;
  /** a file written for a phone that holds the address of this picture; a page in a web view gets the picture itself */
  addressOf?: string;
}

/** Follows local imports from the entry; the result is in dependency order (dependencies first). */
export function buildGraph(entry: string, project: Project): { nodes: GraphNode[]; diagnostics: Diagnostic[] } {
  // every conversion starts here: what is cached about the disk is checked again on its first use from now on
  startCompile();
  const diagnostics: Diagnostic[] = [];
  const seen = new Map<string, GraphNode>();
  const order: GraphNode[] = [];
  const visiting = new Set<string>();
  let tooLarge = false;
  const visit = (file: string): void => {
    if (seen.has(file) || visiting.has(file)) return;
    const rel = toPosix(relative(project.root, file));
    if (seen.size >= MAX_GRAPH) {
      if (!tooLarge) diagnostics.push({ code: 'graph-too-large', severity: 'error', message: `${toPosix(relative(project.root, entry))} pulls in more than ${MAX_GRAPH} local files; the rest are not converted.`, file: rel });
      tooLarge = true;
      return;
    }
    if (isPictureFile(file)) {
      const picture: GraphNode = { file, rel, code: '', deps: [], css: false, data: true, picture: true };
      seen.set(file, picture);
      order.push(picture);
      return;
    }
    visiting.add(file);
    // a file that cannot be read or parsed (too large, not code) is a located error; the files that import it convert
    // without it
    let code: string;
    let raw: string | undefined;
    let ast: ReturnType<typeof parseSource> | null = null;
    try {
      code = project.rewritten?.get(file) ?? readSourceFile(project.root, file);
      if (isSheet(file)) {
        const plain = plainSheet(file, code, project.root);
        if ('why' in plain) diagnostics.push({ code: 'sheet-unread', severity: 'warning', message: `The styles of ${rel.split('/').at(-1)} are not known: ${plain.why}. What they give is left out.`, file: rel });
        if ('why' in plain || file.endsWith('.sass')) raw = code;
        code = 'css' in plain ? plain.css : '';
      } else if (!file.endsWith('.json')) ast = parseSource(code, file);
    } catch (error) {
      visiting.delete(file);
      if (!(error instanceof MorphError)) throw error;
      diagnostics.push(fileProblem(error, rel));
      return;
    }
    const node: GraphNode = { file, rel, code, deps: [], css: isSheet(file), ...(raw === undefined ? {} : { raw }), ...(file.endsWith('.json') ? { data: true } : {}) };
    if (ast) {
      const sources: string[] = [];
      for (const stmt of ast.program.body) {
        const source = t.isImportDeclaration(stmt) || t.isExportAllDeclaration(stmt) || (t.isExportNamedDeclaration(stmt) && stmt.source) ? stmt.source?.value : undefined;
        if (source) sources.push(source);
      }
      // import('./designs/moon-cat') with a literal path: the file is part of the output too (a lazy loader map)
      t.traverseFast(ast.program, (n) => {
        if (t.isCallExpression(n) && t.isImport(n.callee) && t.isStringLiteral(n.arguments[0])) sources.push(n.arguments[0].value);
        // a type named inline: `import('./types').Size`
        if (t.isTSImportType(n) && t.isStringLiteral(n.argument)) sources.push(n.argument.value);
      });
      for (const source of sources) {
        const resolved = resolveLocal(file, source, project) ?? pictureOf(file, source, project);
        if (resolved) {
          node.deps.push(resolved);
          visit(resolved);
        } else if (source.startsWith('.') || isAliased(source, project)) {
          diagnostics.push({ code: 'unresolved-import', severity: 'error', message: `Could not resolve ${source}.`, file: rel });
        }
      }
    }
    visiting.delete(file);
    seen.set(file, node);
    order.push(node);
  };
  visit(resolve(entry));
  return { nodes: order, diagnostics };
}

/** The module that declares an export (`name` in `file`), following `export … from` barrels, with its own name there. */
function declaringModule(modules: Map<string, ModuleIR>, file: string, name: string, project: Project, depth = 0): { mod: ModuleIR; file: string; name: string } | null {
  const mod = modules.get(file);
  if (!mod || depth > 8) return null;
  const own = name === 'default' ? mod.defaultExport !== null : mod.components.some((c) => c.name === name) || mod.aliases.has(name) || mod.exportedNames.has(name);
  if (own) return { mod, file, name };
  for (const re of mod.reexports) {
    const source = re.source ? resolveLocal(file, re.source.value, project) : null;
    if (!source) continue;
    if (t.isExportAllDeclaration(re)) {
      const found = name === 'default' ? null : declaringModule(modules, source, name, project, depth + 1);
      if (found) return found;
      continue;
    }
    for (const s of re.specifiers) {
      if (!t.isExportSpecifier(s) || (t.isIdentifier(s.exported) ? s.exported.name : s.exported.value) !== name) continue;
      return declaringModule(modules, source, s.local.name, project, depth + 1);
    }
  }
  return null;
}

/** The component of the conversion that a tag names: one of the file, or one it imports. */
function componentNamed(tag: string, file: string, mod: ModuleIR, modules: Map<string, ModuleIR>, project: Project): ComponentIR | null {
  const own = mod.components.find((c) => c.name === (mod.aliases.get(tag) ?? tag));
  if (own) return own;
  for (const decl of mod.imports) {
    for (const s of decl.specifiers) {
      if (s.local.name !== tag || t.isImportNamespaceSpecifier(s)) continue;
      const source = resolveLocal(file, decl.source.value, project);
      const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const found = source ? declaringModule(modules, source, name, project) : null;
      return found?.mod.components.find((c) => c.name === (found.name === 'default' ? found.mod.defaultExport : found.name)) ?? null;
    }
  }
  return null;
}

/** A custom hook by the name a file calls it: its own or one it imports. */
function hookNamed(called: string, mod: ModuleIR, modules: Map<string, ModuleIR>, project: Project): HookIR | null {
  const own = mod.hooks.find((h) => h.name === called);
  if (own) return own;
  for (const decl of mod.imports) {
    for (const s of decl.specifiers) {
      if (s.local.name !== called || t.isImportNamespaceSpecifier(s)) continue;
      const source = resolveLocal(mod.file, decl.source.value, project);
      const name = t.isImportDefaultSpecifier(s) ? 'default' : t.isIdentifier(s.imported) ? s.imported.name : s.imported.value;
      const found = source ? declaringModule(modules, source, name, project) : null;
      return found?.mod.hooks.find((h) => h.name === (found.name === 'default' ? found.mod.defaultExport : found.name)) ?? null;
    }
  }
  return null;
}

/**
 * Each module's pure functions kept as code (ModuleIR.pureFunctions), dependencies first so a call of an imported one
 * counts; returned per file with the pure functions it imports under their local names: the calls a template may read
 * as many times as it needs.
 */
function settlePureFunctions(modules: Map<string, ModuleIR>, project: Project): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [file, mod] of modules) {
    const imported = new Set<string>();
    for (const decl of mod.imports) {
      const source = decl.importKind === 'type' ? null : resolveLocal(file, decl.source.value, project);
      if (!source) continue;
      for (const s of decl.specifiers) {
        if (!t.isImportSpecifier(s) || s.importKind === 'type') continue;
        const found = declaringModule(modules, source, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value, project);
        if (found?.mod.pureFunctions?.has(found.name)) imported.add(s.local.name);
      }
    }
    mod.pureFunctions = pureModuleFunctions(mod, imported);
    out.set(file, new Set([...mod.pureFunctions, ...imported]));
  }
  return out;
}

/**
 * Svelte: each module's render helpers kept as code become snippets with predicates (ir/helper-snippets
 * settleSnippetHelpers), dependencies first; then each module's components use them, its own and the ones it imports
 * straight from the declaring file, which it then imports the predicates of. Every other read of one is reported.
 */
function snippetHelpers(modules: Map<string, ModuleIR>, project: Project): Diagnostic[] {
  for (const mod of modules.values()) settleSnippetHelpers(mod);
  const out: Diagnostic[] = [];
  for (const [file, mod] of modules) {
    const uses: SnippetHelperUse = new Map();
    for (const [name, s] of mod.snippetHelpers?.shows ?? []) uses.set(name, { shows: s.name, arity: s.arity });
    const taken = new Set([...mod.moduleJsx.moduleNames, ...mod.imports.flatMap((d) => d.specifiers.map((s) => s.local.name))]);
    const from = new Map<string, { decl: t.ImportDeclaration; imported: string; local: string }>();
    for (const decl of mod.imports) {
      const source = decl.importKind === 'type' ? null : resolveLocal(file, decl.source.value, project);
      if (!source) continue;
      for (const s of decl.specifiers) {
        if (!t.isImportSpecifier(s) || s.importKind === 'type') continue;
        const found = declaringModule(modules, source, t.isIdentifier(s.imported) ? s.imported.name : s.imported.value, project);
        // a helper re-exported through another file: that file exports no predicate
        const shows = found && found.file === source ? found.mod.snippetHelpers?.shows.get(found.name) : undefined;
        if (!shows) continue;
        let local = shows.name;
        for (let i = 2; taken.has(local); i++) local = `${shows.name}${i}`;
        taken.add(local);
        uses.set(s.local.name, { shows: local, arity: shows.arity });
        from.set(s.local.name, { decl, imported: shows.name, local });
      }
    }
    const r = useSnippetHelpers(mod, uses);
    for (const name of r.used) {
      const f = from.get(name);
      if (f && !f.decl.specifiers.some((sp) => sp.local.name === f.local)) f.decl.specifiers.push(t.importSpecifier(t.identifier(f.local), t.identifier(f.imported)));
    }
    for (const l of r.leftover) {
      out.push({
        code: 'module-jsx',
        severity: 'error',
        message: `${l.comp} reads the render helper ${l.name} outside markup (in script code, an element's attribute or an argument): Svelte declares it as a snippet, which markup renders or passes as a component's prop but no function returns as a value, so this read is not converted.`,
        file: toPosix(relative(project.root, mod.file)),
        target: 'svelte',
        ...(l.line ? { line: l.line } : {}),
      });
    }
  }
  return out;
}

/** Lowers every module of a graph in dependency order, so each sees the hooks it imports. */
export function lowerGraph(nodes: GraphNode[], project: Project, target?: Target): Map<string, ModuleIR> {
  const modules = new Map<string, ModuleIR>();
  const signatures = new Map<string, HookSignature>();
  // VS6: props types declared in files already lowered (lowerModule's heritageMembers)
  const heritageTypes = new TypeResolver(modules, project);
  const reactTypes = project.answers ? project.answers.reactTypes(() => reactTypesMajor(project.root)) : reactTypesMajor(project.root);
  for (const node of nodes) {
    if (node.css || node.data) continue;
    const importsByLocal = new Map<string, { file: string; name: string }>();
    const ast = parseSource(node.code, node.file);
    for (const stmt of ast.program.body) {
      if (!t.isImportDeclaration(stmt)) continue;
      const resolved = resolveLocal(node.file, stmt.source.value, project);
      if (!resolved) continue;
      for (const s of stmt.specifiers) {
        const name = t.isImportSpecifier(s) ? (t.isIdentifier(s.imported) ? s.imported.name : s.imported.value) : 'default';
        importsByLocal.set(s.local.name, { file: resolved, name });
      }
    }
    const mod = lowerModule(node.code, {
      file: node.file,
      importedHook: (local) => {
        const imp = importsByLocal.get(local);
        return imp ? (signatures.get(`${imp.file}#${imp.name}`) ?? null) : null;
      },
      // VS6: a props type imported from a file lowered before this one (the graph lists dependencies first)
      heritageMembers: (type) => heritageTypes.membersWhileLowering(type, node.file, importsByLocal),
      heritageIsClosed: (type) => heritageTypes.isClosedWhileLowering(type, node.file, importsByLocal),
      // VS6: on Svelte a markup prop that code reads too is a snippet (a value that code can test)
      ...(target === 'svelte' ? { heritageNodesReadByCode: true } : {}),
      // M4: Vue and Svelte draw a block's one read value of markup on its own (ir/lower soleMarkupMember)
      ...(target === 'vue' || target === 'svelte' ? { soleMarkupMembers: true } : {}),
      // a component that passes its props on whole: a framework's component names those it takes. Vue and Svelte listen
      // to a spread's listeners in their own way, Angular's spreadProps in React's
      ...(target === 'vue' || target === 'svelte' ? { propsApart: 'listeners too' as const } : target === 'angular' ? { propsApart: 'props' as const } : {}),
    });
    if ((reactTypes ?? 0) >= 19) mod.reactTypes19 = true;
    // `<Card.Header>` with `Card` imported from a module that declares the compound: the part, imported by name
    linkImportedCompounds(mod, (local) => {
      const imp = importsByLocal.get(local);
      const found = imp ? declaringModule(modules, imp.file, imp.name, project) : null;
      if (!found) return null;
      let source = toPosix(relative(dirname(node.file), found.file)).replace(/\.(tsx|ts|jsx|js|mts)$/, '');
      if (!source.startsWith('.')) source = `./${source}`;
      return { mod: found.mod, name: found.name, source };
    });
    // arguments stay live: the module's hooks read them where used, and its calls of live hooks pass them so
    const live = liveHookArgs(mod, (local) => {
      const imp = importsByLocal.get(local);
      return imp ? (signatures.get(`${imp.file}#${imp.name}`)?.params ?? null) : null;
    });
    for (const hook of mod.hooks) signatures.set(`${node.file}#${hook.name}`, { name: hook.name, returnShape: hook.returnShape, file: node.file, params: live.get(hook.name) ?? [], ...(hook.markupMembers ? { markup: hook.markupMembers } : {}) });
    // hooks re-exported through barrels, or as another name of their own file, keep their signature under that name
    const lists = mod.moduleBody.filter((s): s is t.ExportNamedDeclaration => t.isExportNamedDeclaration(s) && !s.declaration);
    for (const re of [...lists, ...mod.reexports]) {
      const resolved = re.source ? resolveLocal(node.file, re.source.value, project) : node.file;
      if (!resolved) continue;
      if (t.isExportAllDeclaration(re)) {
        for (const [key, sig] of signatures) if (key.startsWith(`${resolved}#`)) signatures.set(`${node.file}#${key.slice(resolved.length + 1)}`, sig);
      } else {
        for (const s of re.specifiers) {
          if (!t.isExportSpecifier(s)) continue;
          const sig = signatures.get(`${resolved}#${s.local.name}`);
          const exported = t.isIdentifier(s.exported) ? s.exported.name : s.exported.value;
          if (sig) signatures.set(`${node.file}#${exported}`, sig);
        }
      }
    }
    modules.set(node.file, mod);
  }
  return modules;
}

function relDiag(d: Diagnostic, root: string): Diagnostic {
  if (!d.file) return d;
  const file = d.file.includes(':') || d.file.startsWith('/') ? toPosix(relative(root, d.file)) : d.file;
  return { ...d, file };
}

function dedupe(list: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return list.filter((d) => {
    const key = `${d.code}|${d.severity}|${d.file ?? ''}|${d.line ?? ''}|${d.target ?? ''}|${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function statusOf(diagnostics: Diagnostic[]): Status {
  if (diagnostics.some((d) => d.severity === 'error')) return 'unsupported';
  if (diagnostics.some((d) => d.severity === 'warning')) return 'partial';
  return 'clean';
}

/** A file's status from its targets' statuses: the worst of them. */
export function worst(statuses: Status[]): Status {
  if (statuses.includes('unsupported')) return 'unsupported';
  // bridge mode: a wrapper around the React original is not a conversion, and ranks below any
  if (statuses.includes('bridged')) return 'bridged';
  // assisted mode (X6): a model wrote it and it passed every gate; not the compiler's conversion, so below partial
  if (statuses.includes('assisted')) return 'assisted';
  if (statuses.includes('partial')) return 'partial';
  return 'clean';
}

/** A line comment that only disables React hook lint rules: the whole line, or the end of a line of code. */
const REACT_HOOKS_LINT = /^[ \t]*\/\/ eslint-disable(?:-next-line|-line)? react-hooks\/[\w-]+(?:, ?react-hooks\/[\w-]+)*[ \t]*\r?\n|[ \t]*\/\/ eslint-disable-line react-hooks\/[\w-]+(?:, ?react-hooks\/[\w-]+)*[ \t]*$/gm;

const PRETTIER_PARSER: Record<string, string> = { '.vue': 'vue', '.ts': 'typescript', '.tsx': 'typescript' };

/** Svelte has no Prettier parser built in: format each <script> block as TypeScript, leave the markup as printed. */
async function formatSvelte(file: EmittedFile): Promise<EmittedFile> {
  let contents = file.contents;
  const blocks = [...contents.matchAll(/(<script[^>]*>)([\s\S]*?)(<\/script>)/g)];
  for (const block of blocks.reverse()) {
    const [whole, open, body, close] = block;
    if (body === undefined || open === undefined || close === undefined || block.index === undefined) continue;
    try {
      const formatted = await prettier.format(body, { parser: 'typescript', singleQuote: true, printWidth: 120, trailingComma: 'all' });
      contents = contents.slice(0, block.index) + open + '\n' + formatted + close + contents.slice(block.index + whole.length);
    } catch {
      // left as printed; svelte/compiler reports the real problem in validateFiles
      continue;
    }
  }
  return { ...file, contents };
}

/** Shared modules are emitted again for every entry that imports them: format each distinct output once. */
const formatted = new BoundedCache<string>(32 * 2 ** 20, textBytes);

async function format(file: EmittedFile): Promise<EmittedFile> {
  const key = contentKey(file.path, file.contents);
  const known = formatted.get(key);
  if (known) return { ...file, contents: known.value };
  const done = await formatOnce(file);
  formatted.set(key, done.contents);
  return done;
}

async function formatOnce(file: EmittedFile): Promise<EmittedFile> {
  if (file.path.endsWith('.svelte')) return formatSvelte(file);
  const ext = file.path.endsWith('.svelte.ts') ? '.ts' : (file.path.match(/\.[a-z]+$/)?.[0] ?? '');
  const parser = PRETTIER_PARSER[ext];
  if (!parser) return file;
  try {
    // (A6) Prettier would format an Angular component's inline template too, and Angular keeps one space of any white
    // space inside a text node: the line breaks it adds around text, in an @if or @for body as well (`@if (x) {\n
    // {{ word() }}\n}`), even with strict white space, put spaces into the DOM's text that React's has not. So each
    // `template:` literal stays as the emitter printed it (one line per child only where no text is beside them, which
    // Angular drops): it is set aside while the file is formatted, its `styles` and code included, and put back.
    const held: string[] = [];
    const source = parser === 'typescript' && file.contents.includes('@Component(')
      ? file.contents.replace(/template: `((?:\\[\s\S]|[^`\\])*)`/g, (_whole, body: string) => {
          held.push(body);
          return `template: \`__morphTemplate${held.length - 1}__\``;
        })
      : file.contents;
    const options = { parser, singleQuote: true, printWidth: 120, trailingComma: 'all', vueIndentScriptAndStyle: false } as const;
    let contents = await prettier.format(source, options);
    if (parser === 'vue' && movedSpaces(source, contents)) contents = await prettier.format(source, { ...options, htmlWhitespaceSensitivity: 'strict' });
    if (held.length) contents = contents.replace(/__morphTemplate(\d+)__/g, (_whole, i: string) => held[Number(i)] ?? '');
    return { ...file, contents };
  } catch {
    // unformattable output is caught, with the real reason, by the target compiler in validateFiles
    return file;
  }
}

/** Whether a source file other than `except` in the stylesheet's folder imports it. */
function importedElsewhere(cssFile: string, except: string): boolean {
  const dir = dirname(cssFile);
  const name = basename(cssFile);
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return true;
  }
  for (const entry of entries) {
    const file = join(dir, entry);
    if (file === except || !/\.(tsx|ts|jsx|js|mjs)$/.test(entry)) continue;
    try {
      if (readFileSync(file, 'utf8').includes(name)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * A stylesheet that belongs to one component file (imported by that file alone, here and in its folder, with one
 * exported component that brings it everywhere) moves into that file's `<style>`, when the target's compiler takes it.
 */
function foldStyles(nodes: GraphNode[], modules: Map<string, ModuleIR>, layouts: Map<string, ModuleLayout>, target: WebTarget, project: Project): void {
  for (const css of nodes) {
    // (the bundler makes the names of a CSS module, for the file that imports it)
    if (!css.css || css.raw !== undefined || isCssModule(css.rel)) continue;
    const importers = nodes.filter((n) => !n.css && n.deps.includes(css.file));
    const host = importers.length === 1 ? importers[0] : undefined;
    const layout = host ? layouts.get(host.file) : undefined;
    const mod = host ? modules.get(host.file) : undefined;
    const own = layouts.get(css.file);
    if (!host || !layout || !mod || !own || layout.kind !== 'sfc') continue;
    if (mod.components.filter((c) => isExportedComponent(mod, c)).length > 1) continue;
    const elsewhere = (): boolean => importedElsewhere(css.file, host.file);
    if (/@import\b/.test(css.code) || (project.answers ? project.answers.sheetIsShared(css.file, elsewhere) : elsewhere()) || !styleInlinable(target, css.code)) continue;
    layout.styles.push({ file: css.rel, code: css.code });
    layouts.set(css.file, { ...own, kind: 'inlined-style', modulePath: layout.modulePath });
  }
}

/** Two source files must never write the same output file (a private component named like another file's, say). */
function separatePaths(layouts: Map<string, ModuleLayout>): void {
  const owner = new Map<string, string>();
  for (const layout of layouts.values()) {
    if (layout.kind !== 'sfc') continue;
    for (const [name, path] of layout.components) {
      let free = path;
      for (let i = 2; owner.has(free) && owner.get(free) !== layout.source; i++) free = path.replace(/(\.[a-z]+)$/, `${i}$1`);
      owner.set(free, layout.source);
      if (free === path) continue;
      layout.components.set(name, free);
      if (layout.modulePath === path) layout.modulePath = free;
    }
  }
}

/** Emits one target for an already lowered graph. */
export async function emitTarget(
  target: Target,
  nodes: GraphNode[],
  project: Project,
  validate: boolean,
  typecheck = true,
  signal?: AbortSignal,
): Promise<TargetResult> {
  const modules = lowerGraph(nodes, project, target);
  // asks TypeScript on the React source; the program is built on the first question
  const sources = nodes.filter((n) => !n.css).map((n) => n.file);
  const oracle = project.answers?.types(target, sources, project) ?? new TypeOracle(project, sources);
  for (const mod of modules.values()) for (const comp of mod.components) for (const p of comp.props) if (p.readAt) oracle.standsFor(mod.file, comp.name, p.local, p.readAt);
  // an effect written as an expression returns its value only when React's types say it may be a cleanup function
  for (const mod of modules.values()) settleEffectReturns(mod, oracle);
  if (target !== 'react-native') for (const mod of modules.values()) {
    callStartingFunctions(mod, oracle);
    callGivenFunctions(mod, oracle);
  }
  // Radix's Slot picked by `asChild` (`asChild ? Slot.Root : 'button'`): the element holds the test (ir/as-child)
  if (target !== 'react-native') for (const mod of modules.values()) slotAsChild(mod);
  if (target === 'angular') for (const mod of modules.values()) slotsApart(mod);
  // Radix primitives, recognised by their import; a target with a map of them converts each part (ir/radix)
  const radixMap = RADIX_MAPS[target];
  const radixDiagnostics: Diagnostic[] = [];
  if (target !== 'react-native') {
    for (const mod of modules.values()) {
      // before anything is said of an element: what React keeps under a condition is one element (ir/same-place)
      keepSamePlace(mod);
      markRadix(mod);
      if (radixMap) claimRadix(mod, radixMap, radixDiagnostics, target);
    }
  }
  // UI SDK (@ui-sdk/react createParts over a definePrimitive), recognised by its imports: each part converts to the
  // target's adapter, or the module is refused, located (ir/ui-sdk)
  if (target !== 'react-native') {
    for (const mod of modules.values()) {
      markUiSdk(mod);
      claimUiSdk(mod, target, radixDiagnostics, oracle);
      if (target === 'vue') prepareVueUiSdk(mod);
      else if (target === 'svelte') prepareSvelteUiSdk(mod);
      else prepareAngularUiSdk(mod, radixDiagnostics);
    }
  }
  // R3: each claimed part becomes the element Radix renders, for every module before any is emitted (targets/angular/radix)
  if (target === 'angular') for (const mod of modules.values()) prepareAngularRadix(mod, angularRadix.packages, radixDiagnostics);
  // a ref that only mirrors a prop for callbacks (`latest.current = onChange`): Vue, Svelte and Angular callbacks read the
  // prop (or the live argument) as it is now
  if (target !== 'react-native') for (const mod of modules.values()) inlineLatestRefs(mod);
  // the props a ref or a state keeps are those of one render
  if (target === 'vue' || target === 'svelte') for (const mod of modules.values()) copyKeptProps(mod, target, (name) => hookNamed(name, mod, modules, project));
  // the native writer keeps React as it is, so what the lowering cannot put in a template does not matter to it. The one
  // it took over from (targets/react-native) still answers to MORPH_NATIVE=old, for apps that have its output already
  const nativeSource = target === 'react-native' && process.env.MORPH_NATIVE !== 'old';
  const diagnostics: Diagnostic[] = [...radixDiagnostics];
  if (!nativeSource) for (const mod of modules.values()) diagnostics.push(...moduleDiagnostics(mod));
  // `{count && <Badge/>}` renders a falsy number in React: each web target gets the branch that renders it
  if (target !== 'react-native') {
    for (const mod of modules.values()) resolveFalsyRenders(mod, oracle);
  }
  // a module table read by a computed key: the entries the key's type cannot name are left out (ir/picked-keys)
  if (target !== 'react-native') for (const mod of modules.values()) prunePickedKeys(mod, oracle);
  // a key that is always the same, on a part that always stands in the same place, says nothing
  if (target !== 'react-native') for (const mod of modules.values()) dropFixedKeys(mod);
  // markup held in a module's data (ModuleIR.markupValues) is printed by Vue and Svelte; Angular holds it in a template
  // bank where every receiver renders it as markup, and refuses it, located, otherwise (targets/angular/bank/plan)
  if (target === 'angular') planBanks(modules, project, oracle, diagnostics);
  if (target === 'react-native' && !nativeSource) {
    for (const mod of modules.values()) {
      if (!mod.markupValues?.length) continue;
      const names = mod.markupValues.map((v) => v.name).join(', ');
      const message = `The file's data holds markup (${names}), which React Native output does not print yet: not converted; each value is declared null.`;
      diagnostics.push({ code: 'module-jsx', severity: 'error', message, file: toPosix(relative(project.root, mod.file)), target });
      // the data still names each value: each is declared, empty, so the file compiles and renders nothing there
      const placeholders = mod.markupValues.map((v) => {
        const decl = t.variableDeclaration('const', [t.variableDeclarator(t.identifier(v.name), t.nullLiteral())]);
        t.addComment(decl, 'trailing', ' markup not converted (see the module-jsx error)', true);
        return decl;
      });
      mod.moduleBody.unshift(...placeholders);
      mod.markupValues = [];
    }
  }
  // markup a prop's data holds in a component's markup (ComponentIR.markupValues): Vue and Svelte print it; the Angular
  // emitter prints it as templates of the component where the receiver tells markup apart, and reports it otherwise
  // (targets/angular/markup-values)
  // a value React's types say may be an element (`{tab.icon}`) renders as markup: Vue and Svelte print it (ir/markup-values)
  // Vue also renders as markup what a pure module function kept as code returns (vue/render-fn renderHelperValue),
  // called in the file that declares it or in one that imports it from the conversion
  // Svelte declares them as exported snippets, each with a predicate of whether it renders anything (ir/helper-snippets)
  if (target === 'svelte') diagnostics.push(...snippetHelpers(modules, project));
  const pureCalls = target === 'vue' ? settlePureFunctions(modules, project) : new Map<string, Set<string>>();
  if (target === 'vue' || target === 'svelte') for (const [file, mod] of modules) markMarkupValues(mod, oracle, pureCalls.get(file) ?? new Set());
  // a callback ref that fills an element ref and hands the element to the parent's ref: that element is forwarded
  if (target !== 'react-native') for (const mod of modules.values()) foldForwardingRefs(mod);
  if (target !== 'react-native') for (const mod of modules.values()) markHeldFields(mod);
  // React runs layout effects before any other, wherever they are written
  if (target !== 'react-native') {
    for (const mod of modules.values()) {
      diagnostics.push(...hooksPassedOver(mod, (name) => hookNamed(name, mod, modules, project), target).map((d) => ({ ...d, file: toPosix(relative(project.root, mod.file)) })));
      // (Svelte's writer moves them itself: there the values they follow have to stay where they are)
      if (target !== 'svelte') layoutEffectsFirst(mod);
    }
  }
  // a callback whose type is a name of the file (`onPick: Pick`): Angular reads off the type whether it can be an output
  if (target === 'angular') nameCallbackTypes(modules.values());
  // what a component tells its parent while it goes away: an output of Angular is no longer heard then
  if (target === 'angular') markToldWhileLeaving(modules.values(), { component: (tag, mod) => componentNamed(tag, mod.file, mod, modules, project), hook: (name, mod) => hookNamed(name, mod, modules, project) });
  // an effect that lists a function its parent makes anew: said before the lists of the parts change
  if (target !== 'react-native') {
    for (const [file, mod] of modules) diagnostics.push(...followHandedFunctions(mod, (tag) => componentNamed(tag, file, mod, modules, project), target).map((d) => ({ ...d, file: toPosix(relative(project.root, mod.file)) })));
  }
  // a handler that reads a value after it set it, or after it waited, reads the value of its render, as in React
  if (target !== 'react-native') for (const mod of modules.values()) followEveryRender(mod);
  if (target !== 'react-native') for (const mod of modules.values()) diagnostics.push(...[...followFunctionDeps(mod, target), ...keepRenderValues(mod, target, oracle)].map((d) => ({ ...d, file: toPosix(relative(project.root, mod.file)) })));
  if (target !== 'react-native') for (const mod of modules.values()) dropSetterResults(mod);
  // a list that code pushes to, and a ref that is shown, are looked into (after the values of a render: a ref has the newest)
  if (target !== 'react-native') for (const mod of modules.values()) diagnostics.push(...showChangesInPlace(mod, target, oracle).map((d) => ({ ...d, file: toPosix(relative(project.root, mod.file)) })));
  // state that may be null, tested and read again in a callback: read once into a const, so the test still narrows it
  if (target === 'vue' || target === 'svelte') for (const mod of modules.values()) snapshotNullableState(mod);
  // state read from a store (`useSyncExternalStore(sub, () => dir)`) has the type React's checker gave the read
  for (const mod of modules.values()) {
    for (const fn of [...mod.components, ...mod.hooks]) {
      for (const item of fn.items) if (item.kind === 'state' && !item.type && item.typeFrom) item.type = oracle.typeOfExpression(mod.file, item.typeFrom.loc);
      if (target === 'vue' || target === 'svelte') for (const item of fn.items) if (item.kind === 'state' || item.kind === 'reducer') item.plain = isPlainState(item, oracle.mayHoldObject(mod.file, fn.name, item.name));
    }
  }
  // a component from a package morph does not map (`<Swiper>` from a binding it cannot see) never converts
  if (target !== 'react-native') for (const mod of modules.values()) diagnostics.push(...reportForeignComponents(mod, project, target));
  // a React-only library's bindings become placeholders of the same names; a file imported only for values that do
  // not read the library is not refused for it
  if (target !== 'react-native') {
    const entry = nodes[nodes.length - 1]?.file ?? '';
    stubReactLibraries(modules, nodes.map((n) => ({ file: n.file, code: n.code, isCode: !n.css && !n.data })), entry, project, target, diagnostics);
  }
  const layouts = new Map<string, ModuleLayout>();
  for (const node of nodes) {
    const mod = modules.get(node.file);
    if (node.css || !mod) {
      layouts.set(node.file, emptyLayout(node.file, node.rel, 'copy'));
      continue;
    }
    // a provider of a context another file declares is known before any file is emitted
    const contexts = contextLookup(mod, { moduleOf: (f) => modules.get(f) ?? null, sourceFile: node.file, project });
    layouts.set(node.file, layoutFor(mod, node.rel, target, node.file, (name) => contexts(name) !== null));
  }
  if (target === 'vue' || target === 'svelte') foldStyles(nodes, modules, layouts, target, project);
  separatePaths(layouts);
  // a helper file written once per conversion takes its own name unless a file of the output already has it
  const taken = new Set<string>();
  for (const layout of layouts.values()) {
    taken.add(layout.kind === 'copy' ? layout.sourceRel : layout.modulePath);
    for (const path of layout.components.values()) taken.add(path);
  }
  const helperPath = (name: string): string => {
    let free = name;
    for (let i = 2; taken.has(free); i++) free = name.replace(/(\.[a-z]+)$/, `${i}$1`);
    return free;
  };
  const types = new TypeResolver(modules, project);
  if (target === 'vue') for (const mod of modules.values()) mod.components.forEach(askInTemplate);
  if (target !== 'react-native') noteQuestions([...modules.values()].flatMap((mod) => mod.components));
  const native = nativeSource
    ? await emitDownTheLadder({
        nodes,
        modules,
        project,
        oracle,
        finish: async (written) => {
          await checkpoint(signal);
          return Promise.all(written.map(format));
        },
        check: validate ? (written) => settleUntyped(validateNative(written, project, typecheck, uncalledLines(written, nodes.at(-1)?.rel ?? '')), nodes, project) : null,
      })
    : null;
  let files: EmittedFile[] = native?.files ?? [];
  diagnostics.push(...(native?.diagnostics ?? []));
  for (const node of nativeSource ? [] : nodes) {
    const mod = modules.get(node.file);
    const layout = layouts.get(node.file);
    if (!layout) continue;
    if (node.picture) {
      files.push(...pictureFile(node, diagnostics, target));
      continue;
    }
    if (node.css || !mod) {
      // a JSON file is data the output imports as it is (every web target's bundler and TypeScript read it)
      if (layout.kind !== 'inlined-style') files.push({ path: node.rel, contents: node.raw ?? node.code, kind: node.data ? 'module' : 'style' });
      continue;
    }
    try {
      if (target === 'react-native') {
        files.push(...emitReactNative(mod, node, { project, diagnostics, layouts }));
      } else {
        // parameters React typed from their context keep that type once moved into script code
        if (target === 'vue' || target === 'svelte') {
          annotateParams(mod, node.file, oracle);
          assertReactEventFields(mod);
        }
        // what a hook said it gives back typed the functions in it; its output has no such note
        else for (const hook of mod.hooks) if (hook.returnType) annotateIn(hook.returns, node.file, oracle);
        const ctx: WebContext = { target, project, sourceFile: node.file, sourceRel: node.rel, layoutOf: (f) => layouts.get(f) ?? null, moduleOf: (f) => modules.get(f) ?? null, diagnostics, types, oracle, helperPath };
        files.push(...(target === 'vue' ? emitVue(mod, layout, ctx) : target === 'svelte' ? emitSvelte(mod, layout, ctx) : emitAngular(mod, layout, ctx)));
      }
    } catch (error) {
      diagnostics.push({ code: 'emit-failed', severity: 'error', message: `The ${target} emitter failed on this file: ${errorMessage(error)}`, file: node.rel, target });
      if (process.env.MORPH_DEBUG && error instanceof Error) console.error(error.stack);
    }
  }
  // an error in a declaration of an imported file that nothing the converted file uses reaches does not refuse it
  if (target !== 'react-native') sparesUnused(diagnostics, nodes, project);
  // the Svelte motion action, once for every component of the conversion that animates
  if (target === 'svelte') files.push(...motionHelperFiles(diagnostics, helperPath(MOTION_HELPER_FILE)));
  // M2: the Svelte layout and drag actions (motion's animateLayout and drag), once for every component that uses them
  if (target === 'svelte') files.push(...layoutHelperFiles(diagnostics, helperPath(LAYOUT_HELPER_FILE)));
  // M2: the Vue layout and drag directives (motion's animateLayout and drag), once for every component that uses them
  if (target === 'vue') files.push(...vueLayoutFiles(diagnostics, helperPath(VUE_LAYOUT_FILE)));
  // the Svelte types and renderer of elements held as data, once for every component of the conversion that holds them
  if (target === 'svelte') files.push(...markupHelperFiles(diagnostics, helperPath(MARKUP_MODULE_FILE), helperPath(MARKUP_VIEW_FILE)));
  // Radix's Slot for Vue, once for every component of the conversion that renders one
  if (target === 'vue') files.push(...vueSlotFiles(diagnostics, helperPath(VUE_SLOT_FILE)));
  // what makes a field behave as React's controlled and default ones, once for every component that has one
  if (target === 'vue' || target === 'svelte') files.push(...fieldFiles(diagnostics, target === 'vue' ? VUE_FIELD_SOURCES : SVELTE_FIELD_SOURCES, helperPath));
  // the Vue helper that passes an element a component built to a render prop, once for every component that does
  if (target === 'vue') files.push(...vueMarkupArgsFiles(diagnostics, helperPath(VUE_MARKUP_ARGS_FILE)));
  // M3: the Svelte and Angular cores of the Radix packages a converted file uses (targets/*/radix/cores)
  if (target === 'svelte') files.push(...svelteCoreFiles(diagnostics, helperPath(SVELTE_CORES_FILE)));
  if (target === 'angular') files.push(...angularCoreFiles(diagnostics, helperPath));
  // F5: the font module of each next/font call whose files the output carries (src/fonts)
  if (target !== 'react-native') files.push(...carriedFontFiles(diagnostics));
  // (what only a style sheet names is the style sheet's: Angular's build takes that as it is)
  if (target === 'angular') {
    const imported = new Set(nodes.flatMap((n) => (n.css ? [] : n.deps)));
    files.push(...angularPictures(files.filter((f) => nodes.some((n) => n.picture && n.rel === f.path && imported.has(n.file))), diagnostics));
  }
  // pictures are no code: nothing below reads or changes them
  const pictures = files.filter((f) => f.kind === 'asset');
  if (pictures.length) files = files.filter((f) => f.kind !== 'asset');
  // a lint directive for React's hook rules (`// eslint-disable-next-line react-hooks/exhaustive-deps`) has no rule to
  // silence in Vue or Svelte code
  if (target === 'vue' || target === 'svelte') files = files.map((f) => ({ ...f, contents: f.contents.replace(REACT_HOOKS_LINT, '') }));
  if (!native) files = await Promise.all(files.map(format));
  await checkpoint(signal);
  // JSON data is checked as JSON; the target's compiler reads it through the import of the file that uses it
  const isData = (f: EmittedFile): boolean => f.path.endsWith('.json');
  const dataProblems = (): Diagnostic[] =>
    files.filter(isData).flatMap((f): Diagnostic[] => {
      try {
        JSON.parse(f.contents);
        return [];
      } catch (error) {
        return [{ code: 'validation-failed', severity: 'error', message: `${f.path} is not valid JSON: ${errorMessage(error)}`, file: f.path, target }];
      }
    });
  // a file already refused for this target is not run through Angular's compiler (seconds per file, and the status is
  // unsupported either way); its result is then not validated
  const refused = target === 'angular' && diagnostics.some((d) => d.severity === 'error' && (d.target === undefined || d.target === target));
  const validation = validate && !refused ? (target === 'angular' ? await validateAngular(files, project.root) : [...(native ? native.validation : target === 'react-native' ? validateNative(files, project, typecheck) : validateFiles(files.filter((f) => !isData(f)), target)), ...dataProblems()]) : [];
  await checkpoint(signal);
  // output its compiler accepts is then type-checked as vue-tsc / svelte-check would (Angular's check is already strict)
  const typed: Diagnostic[] = [];
  if (typecheck && validate && !validation.length && (target === 'vue' || target === 'svelte')) {
    for (const p of await typecheckWeb(files, target, project.root)) {
      typed.push({ code: 'type-error', severity: 'warning', message: `${p.path}${p.line ? `: line ${p.line}` : ''}: ${p.message.split('\n')[0]}`, file: p.path, target });
    }
  }
  const all = dedupe([...diagnostics, ...validation, ...typed].map((d) => relDiag({ ...d, target }, project.root)));
  const result: TargetResult = { target, status: statusOf(all), files: [...files, ...pictures], diagnostics: all, validated: validate && !refused && !validation.some((d) => d.severity === 'error') };
  // counts what the old writer cannot do; the new one says it with a diagnostic for each place
  if (target === 'react-native' && !nativeSource) result.fidelity = scoreFidelity(nodes, modules, all);
  return result;
}

/** The errors of a graph in what the converted file (its last) does not use are warnings (targets/shared/unused.ts). */
function sparesUnused(diagnostics: Diagnostic[], nodes: readonly GraphNode[], project: Project): void {
  const byName = new Map(nodes.flatMap((n): [string, string][] => [[n.rel, n.file], [n.file, n.file]]));
  sparesUnusedComponents(diagnostics, nodes.map((n) => ({ file: n.file, code: n.code, isCode: !n.css && !n.data })), nodes[nodes.length - 1]?.file ?? '', project, (f) => byName.get(f) ?? null);
}

/** What a graph became on one target. `still`: what was said of the graph and is true of what was emitted. */
interface Converted {
  result: TargetResult;
  still: (said: readonly Diagnostic[]) => Diagnostic[];
}

type ConvertOptions = Pick<CompileOptions, 'validate' | 'typecheck' | 'signal'>;

/** A graph converted for one target. A step that fails on code it does not know refuses the file by name; it does not end the compile. */
export async function convertGraph(entry: string, target: Target, nodes: GraphNode[], project: Project, options: ConvertOptions = {}): Promise<Converted> {
  try {
    return await convertedGraph(entry, target, nodes, project, options);
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (process.env.MORPH_DEBUG && error instanceof Error) console.error(error.stack);
    const failed: Diagnostic = { code: 'convert-failed', severity: 'error', message: `The conversion to ${target} failed on this file, which is a fault of Morph: ${errorMessage(error)}`, file: toPosix(relative(project.root, entry)), target };
    return { result: { target, status: 'unsupported', files: [], diagnostics: [failed], validated: false }, still: (said) => [...said] };
  }
}

/**
 * The files of a graph as one target, every step of a conversion taken: what the target needs of the source beforehand is
 * written into it (pictures as addresses, markup made by calls, legacy code, styles made while the app runs), then it is emitted.
 */
async function convertedGraph(entry: string, target: Target, nodes: GraphNode[], project: Project, options: ConvertOptions): Promise<Converted> {
  const isWeb = target !== 'react-native';
  // a phone keeps the source as it is, so what no code of the app runs has to be left out of it here
  const isNative = !isWeb && process.env.MORPH_NATIVE !== 'old';
  const isRewritten = isWeb || isNative;
  // a package that is a few lines of React over a page is converted with the project's own files
  const found: Diagnostic[] = [];
  const pictured = picturesOut(nodes, project, target, found) ?? { nodes, project };
  const loaded = (isWeb ? lazyOut(pictured.nodes, pictured.project, found) : null) ?? pictured;
  const said = (isRewritten ? createdOut(loaded.nodes, loaded.project) : null) ?? loaded;
  const current = (isRewritten ? legacyOut(said.nodes, said.project) : null) ?? said;
  const hooked = (isWeb ? classesOut(current.nodes, current.project, found) : null) ?? current;
  const listed = (target === 'svelte' ? enumsOut(hooked.nodes, hooked.project) : null) ?? hooked;
  const parted = (isWeb ? membersOut(listed.nodes, listed.project) : null) ?? listed;
  const flat = (isWeb ? patternsOut(parted.nodes, parted.project) : null) ?? parted;
  const headed = (isWeb ? headOut(flat.nodes, flat.project) : null) ?? flat;
  const tagged = (isWeb ? tagsOut(headed.nodes, headed.project) : null) ?? headed;
  const dressed = (isRewritten ? styledOut(tagged.nodes, tagged.project) : null) ?? { ...tagged, left: [] };
  const typesOf = (of: Project, some: readonly GraphNode[]): TypeOracle => {
    const files = some.filter((node) => !node.css).map((node) => node.file);
    return of.answers?.types(target, files, of) ?? new TypeOracle(of, files);
  };
  const formed = (isWeb ? formsOut(dressed.nodes, dressed.project, typesOf, found) : null) ?? dressed;
  const named = (isWeb ? defaultHooksOut(formed.nodes, formed.project) : null) ?? formed;
  const before = (isWeb ? previousOut(named.nodes, named.project, found) : null) ?? named;
  const stored = (isWeb ? storesOut(before.nodes, before.project) : null) ?? before;
  const plain = (isRewritten ? writtenOut(stored.nodes, stored.project, isWeb ? new Map([...WRITTEN_WEB, ...iconPackages(stored.nodes, stored.project)]) : undefined) : null) ?? stored;
  const updated = (isWeb ? updatersOut(plain.nodes, plain.project, typesOf) : null) ?? plain;
  const stepped = (isWeb ? stepsOut(updated.nodes, updated.project) : null) ?? updated;
  const drawn = (isWeb ? dataMarkupOut(stepped.nodes, stepped.project) : null) ?? stepped;
  const sheeted = isWeb ? { ...drawn, nodes: sheetFilesOut(drawn.nodes, drawn.project) ?? drawn.nodes } : drawn;
  const classed = (target === 'angular' ? cssModulesOut(sheeted.nodes, sheeted.project, found) : null) ?? sheeted;
  const whole = (isNative ? inputsApart(classed.nodes, classed.project) : null) ?? classed;
  const own = (isNative ? typesApart(entry, whole.nodes, whole.project) : null) ?? whole;
  const typed = isWeb ? javascriptTyped(own.nodes, own.project) : null;
  const asked = typed ?? own;
  const evented = (isWeb ? eventsOut(asked.nodes, asked.project, target as WebTarget, typesOf) : null) ?? asked;
  const spread = (isWeb ? spreadsOut(evented.nodes, evented.project, typesOf) : null) ?? evented;
  const { nodes: last, project: lastProject } = (isWeb ? attributesOut(spread.nodes, spread.project, typesOf) : null) ?? spread;
  if (isWeb) sparesUnused(found, nodes, project);
  const result = await emitTarget(target, last, lastProject, options.validate ?? true, options.typecheck ?? true, options.signal);
  for (const { file, line, what } of dressed.left) result.diagnostics.push({ target, severity: 'warning', code: isWeb ? 'global-style' : 'native-style', message: `${what}: what a style for the whole page says here is only known when the app runs, so it is left out: put it on the outermost element of the screen.`, file, line });
  if (typed?.names.size) {
    const before = new Map([...typed.names].map(([from, to]) => [to, from]));
    result.diagnostics = result.diagnostics.map((d) => (d.file && before.has(d.file) ? { ...d, file: before.get(d.file)! } : d));
  }
  const foundHere = found.map((d) => relDiag({ ...d, target }, project.root));
  // why a class cannot be a function was said there, so that it is one is not said again
  const isExplained = (d: Diagnostic): boolean => d.code === 'class-component' && foundHere.some((f) => f.code === d.code && f.severity === 'error' && f.file === d.file);
  result.diagnostics = dedupe([...foundHere, ...result.diagnostics.filter((d) => !isExplained(d))]);
  result.status = statusOf(result.diagnostics);
  // what a file that is only asked for types could not find is of no matter when none of these types need it
  const isGone = (d: Diagnostic): boolean => own.nodes !== nodes && d.code === 'unresolved-import' && !own.nodes.some((n) => n.rel === d.file && n.code.includes(/resolve (.*)\.$/.exec(d.message)?.[1] ?? ''));
  return { result, still: (all) => all.filter((d) => !isGone(d)) };
}

/**
 * Analyzes and compiles one component file (and the local files it imports) to every requested target. `answers`: what
 * was saved of the project the files come from, when they are not in it (src/morph-file).
 */
export async function compileFile(file: string, options: CompileOptions = {}, answers?: ProjectAnswers): Promise<CompileResult> {
  const entry = resolve(file);
  const made = makeProject(entry, options);
  const iosFilters = options.iosFilters ?? (options.targets?.includes('react-native') === true && turnsOnFilters(made.root));
  const project: Project = { ...made, ...(answers ? { answers } : {}), ...(options.webViews === false ? { nativeOnly: true } : {}), ...(iosFilters ? { iosFilters: true } : {}), ...(options.ownBuild ? { ownBuild: true } : {}) };
  const { nodes, diagnostics: graphDiagnostics } = buildGraph(entry, project);
  const analysis: AnalyzeResult = buildAnalysis(entry, nodes, project, graphDiagnostics);
  await options.progress?.analysed?.(analysis);
  const targets: TargetResult[] = [];
  const add = async (result: TargetResult): Promise<void> => {
    targets.push(result);
    await options.progress?.ready?.(result);
  };
  // the file itself could not be read or parsed: nothing to convert, and the diagnostics say why
  if (!nodes.some((n) => n.file === entry)) {
    for (const target of options.targets ?? TARGETS) await add({ target, status: 'unsupported', files: [], diagnostics: graphDiagnostics.map((d) => ({ ...d, target })), validated: false });
    return { file: toPosix(relative(project.root, entry)), status: 'unsupported', analysis, targets };
  }
  // X6: next/font/google behind the fonts option only, fetched before any file is emitted (src/fonts/google.ts)
  if (options.fonts) await prepareGoogleFonts(nodes.map((n) => ({ file: n.file, code: n.code })), project, analysis, options.fonts === true ? {} : options.fonts);
  // M6 (--extract-ui, opt-in): the entry's component sliced from its app (router, store, server) before it is lowered
  const extracted = options.extractUi ? extractUi(entry, nodes, project) : null;
  let bridge: BridgePlan | undefined;
  let learned: Learned<GraphNode> | null | undefined;
  for (const target of options.targets ?? TARGETS) {
    await checkpoint(options.signal);
    let { result, still } = await convertGraph(entry, target, nodes, project, options);
    // a refused file is tried once more with what was learned; the result counts when it is no longer refused
    if (result.status === 'unsupported' && options.rules?.length) {
      if (learned === undefined) learned = learnedSources(nodes, project, options.rules);
      const again = learned && (await convertGraph(entry, target, learned.nodes, learned.project, options));
      const second = again && learned?.located(again.result);
      if (learned && second && second.status !== 'unsupported') {
        result = { ...second, diagnostics: [...second.diagnostics, ...learned.notes.map((d) => ({ ...d, target }))] };
        ({ still } = again);
      }
    }
    result.diagnostics = dedupe([...still(graphDiagnostics).map((d) => ({ ...d, target })), ...result.diagnostics]);
    // M6: the slice's warning (or why it did not slice) and its contract file, in every target
    if (extracted) {
      result.diagnostics = dedupe([...extracted.diagnostics.map((d) => ({ ...d, target })), ...result.diagnostics]);
      if (extracted.contract) result.files.push(extracted.contract);
    }
    result.status = statusOf(result.diagnostics);
    // bridge mode (opt-in): a refused web target gets a wrapper that mounts the React original (src/bridge)
    if (options.bridge && result.status === 'unsupported' && target !== 'react-native') {
      bridge ??= planBridge(entry, project, analysis);
      await add(await bridgeResult(result, bridge, toPosix(relative(project.root, entry)), project, options.validate ?? true, options.typecheck ?? true));
      continue;
    }
    await add(result);
  }
  return { file: toPosix(relative(project.root, entry)), status: worst(targets.map((r) => r.status)), analysis, targets };
}

