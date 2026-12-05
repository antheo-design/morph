import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { EmittedFile } from '../../types.js';
import { projectModuleResolver } from '../../typecheck/host.js';

/** The package's own folder: Angular and TypeScript types resolve from its node_modules, offline. */
const MORPH_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export interface AngularCompileResult {
  /** one message per problem, `path: message`, paths relative to the emitted files */
  problems: { path: string; message: string }[];
  /** emitted JavaScript by output path (`foo.ts` → `foo.js`), when asked to emit */
  outputs: Map<string, string>;
}

let ngc: Promise<typeof import('@angular/compiler-cli')> | null = null;

/** Declaration files every compile reads, parsed once (by path and language version). */
const declarations = new Map<string, ts.SourceFile>();

/**
 * Compiles emitted Angular files with the real Angular compiler (ngtsc), in memory: strict TypeScript and strict
 * template type-checking, and (with `emit`) full ahead-of-time output a bundler can load without the JIT compiler.
 * The files sit in a virtual folder inside the package, so `@angular/*` resolves from its own node_modules. With
 * `projectRoot` (the folder of the React project the output came from), the output's other package imports resolve
 * from that project first (its node_modules, its tsconfig `paths`), as they will once the files are copied into it.
 */
export async function compileAngular(files: EmittedFile[], emit = false, projectRoot?: string): Promise<AngularCompileResult> {
  // Angular is an experimental target and an optional dependency: a missing install says what to add
  ngc ??= import('@angular/compiler-cli').catch(() => {
    ngc = null;
    throw new Error('Angular output needs the optional dependencies @angular/compiler-cli, @angular/core, @angular/common and @angular/compiler (npm install them).');
  });
  const { NgtscProgram } = await ngc;
  // a turn of the event loop first: a compile holds the thread for seconds, and compiles queued back to back (verify
  // runs sharing a process) would otherwise chain into one long stall in which no I/O, page or timer of theirs runs
  await new Promise<void>((resolve) => setImmediate(resolve));
  const root =join(MORPH_ROOT, '.ng-virtual', Math.random().toString(36).slice(2));
  const virtual = new Map<string, string>();
  for (const f of files) virtual.set(resolve(root, f.path).replace(/\\/g, '/'), f.contents);
  const key = (p: string): string => resolve(p).replace(/\\/g, '/');
  const outDir = join(root, '.out');
  const options: ts.CompilerOptions & Record<string, unknown> = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    // the library the React code was written against (ES2024: findLast, toSorted, Object.groupBy); an Angular project
    // with the default ES2022 library is told what it needs where the output uses more (see libraryNeeds)
    lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: [],
    strict: true,
    skipLibCheck: true,
    // data the React code imports (`import data from './path.json'`), as an Angular CLI project reads it
    resolveJsonModule: true,
    allowSyntheticDefaultImports: true,
    experimentalDecorators: true,
    useDefineForClassFields: false,
    noEmitOnError: false,
    sourceMap: false,
    declaration: false,
    outDir,
    rootDir: root,
    strictTemplates: true,
    strictInjectionParameters: true,
    strictInputAccessModifiers: true,
    compilationMode: 'full',
  };
  const host = ts.createCompilerHost(options, true);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  const directoryExists = host.directoryExists?.bind(host);
  host.readFile = (f) => virtual.get(key(f)) ?? readFile(f);
  host.fileExists = (f) => virtual.has(key(f)) || fileExists(f);
  host.directoryExists = (d) => [...virtual.keys()].some((k) => k.startsWith(key(d) + '/')) || (directoryExists ? directoryExists(d) : true);
  host.getSourceFile = (f, language, onError, create) => {
    const k = key(f);
    const text = virtual.get(k);
    if (text !== undefined) return ts.createSourceFile(f, text, language, true);
    if (!k.endsWith('.d.ts') || !k.includes('/node_modules/')) return getSourceFile(f, language, onError, create);
    // installed declaration files (TypeScript's lib, @angular/*, the project's packages) are parsed once per process: re-parsing
    // them was most of every compile (2.5-3.5 s → 0.8-1.1 s per compile measured), time in which this thread runs nothing
    const version = typeof language === 'object' ? `${language.languageVersion}|${language.impliedNodeFormat ?? ''}` : String(language);
    let sf = declarations.get(`${k}|${version}`);
    if (!sf) {
      sf = getSourceFile(f, language, onError, create);
      if (sf) declarations.set(`${k}|${version}`, sf);
    }
    return sf;
  };
  if (projectRoot !== undefined) {
    // (resolveModuleNames, not the literal form: Angular's own resolver of decorator imports asks the host by that name)
    const fromProject = projectModuleResolver(projectRoot, root);
    const cache = ts.createModuleResolutionCache(root, (f) => f, options);
    host.resolveModuleNames = (names, containingFile) => names.map((name) => fromProject(name, containingFile) ?? ts.resolveModuleName(name, containingFile, options, host, cache).resolvedModule);
  }
  const outputs = new Map<string, string>();
  host.writeFile = (f, text) => {
    const rel = key(f).slice(key(outDir).length + 1);
    if (rel.endsWith('.js')) outputs.set(rel, text);
  };
  const rootNames = files.filter((f) => f.path.endsWith('.ts')).map((f) => resolve(root, f.path));
  const program = new NgtscProgram(rootNames, options, host);
  await program.loadNgStructureAsync();
  const diagnostics = [
    ...program.getTsOptionDiagnostics(),
    ...program.getNgOptionDiagnostics(),
    ...program.getTsSyntacticDiagnostics(),
    ...program.getTsSemanticDiagnostics(),
    ...program.getNgStructuralDiagnostics(),
    ...program.getNgSemanticDiagnostics(),
  ].filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (emit) program.emit();
  const problems = diagnostics.map((d) => {
    const file = 'file' in d && d.file ? d.file.fileName : '';
    const path = file ? key(file).slice(key(root).length + 1) : '';
    const line = 'file' in d && d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : null;
    return { path: path || '(project)', message: `${line ? `line ${line}: ` : ''}${ts.flattenDiagnosticMessageText(d.messageText, '\n').split('\n')[0] ?? ''}` };
  });
  return { problems, outputs };
}

/** JavaScript library calls newer than ES2022, Angular's default `lib`, by the edition that brings them. */
const NEWER_LIBRARY: [RegExp, string][] = [
  [/\.(findLast|findLastIndex|toSorted|toReversed|toSpliced)\(/, 'ES2023'],
  [/\b(?:Object|Map)\.groupBy\(|\bPromise\.withResolvers\(|\.(?:isWellFormed|toWellFormed)\(/, 'ES2024'],
];

/** The newest ES library edition emitted code calls (`ES2023` for `findLastIndex`), with the calls; null within ES2022. */
export function libraryNeeds(code: string): { edition: string; calls: string[] } | null {
  let edition: string | null = null;
  const calls = new Set<string>();
  for (const [re, ed] of NEWER_LIBRARY) {
    const all = new RegExp(re.source, 'g');
    for (const m of code.matchAll(all)) {
      calls.add(m[0].replace(/^\./, '').replace(/\($/, ''));
      edition = ed;
    }
  }
  return edition ? { edition, calls: [...calls].sort() } : null;
}
