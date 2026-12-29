import * as t from '@babel/types';
import type { Diagnostic, EmittedFile } from '../../types.js';
import type { ModuleIR } from '../../ir/model.js';
import type { TypeOracle } from '../../ir/oracle.js';
import type { Project } from '../../analyzer/deps.js';
import type { GraphNode } from '../../pipeline.js';
import { parseSource } from '../../analyzer/parse.js';
import { printProgram } from '../shared/markup.js';
import { howToLoad, placeFonts } from './fonts.js';
import { readOldCopies } from './old-copy.js';
import { pictureFile } from '../../analyzer/pictures.js';
import { placeMade } from './made.js';
import { placeEndRefs } from './ended-refs.js';
import { holdsFields, writeHeadless } from './libraries/headless.js';
import { dressSlots } from './libraries/slots.js';
import { writeOutParts } from './libraries/written.js';
import { leaveOutHead, writePageNames } from './page-names.js';
import { placeRefAttributes } from './ref-attributes.js';
import { placeStyles } from './style-elements.js';
import { writeWholeTexts } from './text-node.js';
import { ImportBook } from './imports.js';
import { lookOf } from './look/engine.js';
import { lookPass } from './look/index.js';
import { writeCells } from './look/write/cells.js';
import { DEFAULT_MACHINE } from './machine/index.js';
import { writeDropzones } from './libraries/dropzone.js';
import { emblaRefs, placeEmblas, takesRef } from './libraries/embla.js';
import { placeSwipers } from './libraries/swiper.js';
import { followRefs } from './motion/followed.js';
import { keepNarrowed } from './narrowed.js';
import { NATIVE_PASSES } from './passes.js';
import type { ElementPlan, NativeContext, NativeConversion, NativeMachine, NativePass } from './plan.js';
import { HelperFiles } from './runtime.js';
import { leaveOutSettled } from './settled.js';
import { jsxNameOf } from './tree.js';
import { unusedLines } from './unused.js';
import { nativeFiles, writeWebParts, type WebPartPlan } from './web/index.js';
import { withNewerFilters } from './ios-filters.js';
import { withOwnBuild } from './own-build.js';

export interface EmitNativeInput {
  nodes: GraphNode[];
  modules: Map<string, ModuleIR>;
  project: Project;
  oracle: TypeOracle;
  diagnostics: Diagnostic[];
  machine?: Partial<NativeMachine>;
  /** the passes to run, in order (tests run one alone) */
  passes?: readonly NativePass[];
  /** files whose components run in a web view (ladder.ts chooses them) */
  web?: readonly WebPartPlan[];
}

export interface EmitNativeResult {
  files: EmittedFile[];
  /** npm packages the output imports, with the range Expo's SDK pins ('*' for one the SDK does not) */
  packages: Map<string, string>;
}

/**
 * Writes a conversion for React Native: every file's own React source, changed by the passes' plan (plan.ts), then
 * printed. A file a pass fails on is reported and left out; the others are still written.
 */
export async function emitNative(input: EmitNativeInput): Promise<EmitNativeResult> {
  const { modules, project, oracle, diagnostics, web = [] } = input;
  const pages = new Set(web.map((part) => part.node.file));
  // what only a page needs is written there
  const needed = nativeFiles(input.nodes, pages);
  const nodes = pages.size ? input.nodes.filter((n) => needed.has(n.file) && !pages.has(n.file)) : input.nodes;
  const passes = input.passes ?? NATIVE_PASSES;
  const machine: NativeMachine = { ...DEFAULT_MACHINE, ...input.machine };
  const files: EmittedFile[] = [];
  const helpers = new HelperFiles();
  const conversion: NativeConversion = {
    project,
    machine,
    files: new Map(),
    css: nodes.filter((n) => n.css).map(({ file, rel, code }) => ({ file, rel, code })),
    packageRules: new Set(),
    rules: [],
    packages: new Map(),
    write: (file) => void files.push(file),
    replaceHelper: (piece, code) => helpers.replace(piece, code),
    hasHelper: (piece) => helpers.has(piece),
  };
  const books = new Map<NativeContext, ImportBook>();
  const isUnused = unusedLines(input.nodes);
  const names = (word: string): boolean => nodes.some(({ code }) => code.includes(word));
  const codes = nodes.map(({ code }) => code);
  const hasFields = holdsFields(codes);
  const carousels = { refs: emblaRefs(codes), isTaken: takesRef(codes, emblaRefs(codes)) };
  for (const node of nodes) {
    const ir = modules.get(node.file);
    // a JSON file is data the output imports as it is
    if (node.picture) files.push(...pictureFile(node, diagnostics, 'react-native'));
    else if (node.data) files.push({ path: node.rel, contents: node.code, kind: 'module' });
    if (node.css || node.data || !ir) continue;
    const ctx = contextFor(node, ir, { conversion, oracle, diagnostics, helpers, books, isUnused, names, hasFields, carousels });
    conversion.files.set(node.file, ctx);
  }

  const failed = new Set<NativeContext>();
  const guard = async (pass: NativePass, ctx: NativeContext, run: () => void | Promise<void>): Promise<void> => {
    if (failed.has(ctx)) return;
    try {
      await run();
    } catch (error) {
      failed.add(ctx);
      ctx.report('emit-failed', 'error', `The React Native writer failed on this file (${pass.name}): ${error instanceof Error ? error.message : String(error)}`);
      if (process.env.MORPH_DEBUG && error instanceof Error) console.error(error.stack);
    }
  };
  for (const pass of passes) await pass.begin?.(conversion);
  for (const pass of passes) for (const ctx of conversion.files.values()) await guard(pass, ctx, () => pass.analyse?.(ctx));
  for (const pass of passes) for (const ctx of conversion.files.values()) await guard(pass, ctx, () => pass.apply?.(ctx));
  for (const pass of passes) pass.finish?.(conversion);
  for (const ctx of conversion.files.values()) if (!failed.has(ctx)) followRefs(ctx);

  for (const ctx of books.keys()) if (!failed.has(ctx)) placePreludes(ctx);
  // every hook is in its place now
  if (passes.includes(lookPass)) writeCells(conversion, lookOf(conversion));
  for (const [ctx, book] of books) {
    if (failed.has(ctx)) continue;
    const { program } = ctx.ast;
    // React Native has no server and client halves
    program.directives = program.directives.filter((d) => d.value.value !== 'use client');
    // in JavaScript nothing refuses a comparison that can never hold, and one that is there may be the author's
    if (/\.[mc]?tsx?$/.test(ctx.file)) {
      leaveOutSettled(program);
      keepNarrowed(program);
    }
    program.body = book.write(program.body, ctx);
    // a pass may have put markup in a file that had none, which only a .tsx may hold
    const path = ctx.out.endsWith('.ts') && holdsMarkup(program.body) ? `${ctx.out}x` : ctx.out;
    files.push({ path, contents: `${program.directives.map((d) => `'${d.value.value}';\n`).join('')}${printProgram(program.body)}`, kind: ctx.ir.components.length ? 'component' : 'module' });
  }
  await writeWebParts(conversion, input.nodes, web, { files, helperPath: (piece, from) => helpers.path(piece, from) });
  files.push(...helpers.files(conversion.packages));
  return { files, packages: conversion.packages };
}

const holdsMarkup = (body: readonly t.Statement[]): boolean => body.some((statement) => {
  let found = false;
  t.traverseFast(statement, (n) => void (found ||= t.isJSXElement(n) || t.isJSXFragment(n)));
  return found;
});

interface Shared {
  conversion: NativeConversion;
  oracle: TypeOracle;
  diagnostics: Diagnostic[];
  helpers: HelperFiles;
  books: Map<NativeContext, ImportBook>;
  isUnused: (file: string, line: number) => boolean;
  /** whether a file of the conversion has a word in it */
  names: (word: string) => boolean;
  /** Headless UI's Field is in some file, whose label and `disabled` are those of the control in it */
  hasFields: boolean;
  /** the names of the refs of Embla carousels, and whether some element takes one */
  carousels: { refs: ReadonlySet<string>; isTaken: boolean };
}

function contextFor(node: GraphNode, ir: ModuleIR, shared: Shared): NativeContext {
  const { conversion, oracle, diagnostics, helpers, books, isUnused, names, hasFields, carousels } = shared;
  // the module's own tree belongs to the lowering; the passes get a tree of their own to change
  const ast = parseSource(node.code, node.file);
  const swipers = placeSwipers(ast, names);
  const emblas = placeEmblas(ast, carousels.refs, carousels.isTaken);
  if (swipers.rules) conversion.packageRules.add(swipers.rules);
  const { fonts, rules } = placeFonts(ast);
  if (rules) conversion.rules.push(rules);
  conversion.rules.push(...placeStyles(ast));
  const copies = readOldCopies(ast, node.code);
  placeRefAttributes(ast, node.code);
  writePageNames(ast, node.code);
  writeOutParts(ast, node.code, conversion.css.map((sheet) => sheet.code).join('\n'));
  writeHeadless(ast, node.code, hasFields);
  writeDropzones(ast, node.code);
  dressSlots(ast, node.code);
  const heads = leaveOutHead(ast, node.code);
  placeEndRefs(ast, node.code);
  writeWholeTexts(ast, node.code);
  const out = node.rel.replace(/\.(tsx|ts|jsx|js|mts|mjs)$/, /\.(tsx|jsx)$/.test(node.rel) ? '.tsx' : '.ts');
  const book = new ImportBook(ast, out);
  const elements = new Map<number, ElementPlan>();
  const ctx: NativeContext = {
    conversion,
    project: conversion.project,
    machine: conversion.machine,
    file: node.file,
    rel: node.rel,
    out,
    code: node.code,
    ast,
    ir,
    oracle,
    elements,
    writes: [],
    plan(element) {
      const start = element.openingElement.start;
      if (start === null || start === undefined) throw new Error('only an element of the source has a plan');
      let plan = elements.get(start);
      if (!plan) {
        plan = { start, source: jsxNameOf(element.openingElement.name), host: null, isText: false, look: null, motion: null, attrs: new Map(), wraps: [], layers: [], inSentence: false, scroll: null, children: null, spaced: false, hidden: null, runs: [] };
        elements.set(start, plan);
      }
      return plan;
    },
    report(code, severity, message, at) {
      const line = at?.loc?.start.line;
      if (severity !== 'info' && line && isUnused(node.file, line)) {
        severity = 'info';
        message = `${message} Nothing that was converted uses it.`;
      }
      const drawn = (conversion.project.iosFilters ? withNewerFilters(message) : null) ?? (conversion.project.ownBuild ? withOwnBuild(message) : null);
      if (drawn) [severity, message] = ['info', drawn];
      diagnostics.push({ code, severity, message, file: node.rel, target: 'react-native', ...(line ? { line } : {}) });
    },
    use: (from, name, options) => book.use(from, name, options),
    helper: (piece, name, options) => book.use(helpers.path(piece, out), name, options),
    helperPath: (piece) => helpers.path(piece, out),
    imports: new Map(),
    told: new Set(),
    placed: new Set(),
    prelude: { module: [], component: new Map() },
  };
  for (const { severity, message, at } of [...swipers.notes, ...emblas]) ctx.report('native-library', severity, message, at);
  for (const font of fonts) ctx.report('native-font', 'info', howToLoad(font), font.at);
  for (const copy of copies) ctx.report('native-copy', 'info', "document.execCommand('copy') and the hidden field it copies from are a copy with expo-clipboard here.", copy);
  for (const head of heads) ctx.report('native-page-head', 'info', 'An app has no head: what is set there (the colour of the browser\'s bar, an icon, a description) is left out. The bar at the top of the phone is set with expo-status-bar.', head);
  books.set(ctx, book);
  placeMade(ctx);
  return ctx;
}

/** Puts what the passes asked for at the top of components and hooks, and at module level after the imports. */
function placePreludes(ctx: NativeContext): void {
  const { module, component } = ctx.prelude;
  const { program } = ctx.ast;
  const left = new Set(component.keys());
  t.traverseFast(program, (n) => {
    if (!t.isFunction(n) || n.start === null || n.start === undefined) return;
    const statements = component.get(n.start);
    if (!statements || !left.has(n.start)) return;
    left.delete(n.start);
    // `const Card = () => <div/>`: the markup becomes the return of a body
    if (!t.isBlockStatement(n.body)) n.body = t.blockStatement([t.returnStatement(n.body)]);
    n.body.body.unshift(...statements);
  });
  if (left.size) throw new Error(`no function at offset ${[...left].join(', ')} to put statements in`);
  const at = program.body.findIndex((s) => !t.isImportDeclaration(s));
  program.body.splice(at === -1 ? program.body.length : at, 0, ...module);
}
