import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import type { EmittedFile } from '../types.js';
import { MORPH_ROOT, createVirtualHost, key, projectModuleResolver } from '../typecheck/host.js';
import { declaredGlobals, phoneDeclarations } from './phone.js';

/** The emitted files of one conversion as a TypeScript program that knows a phone's globals and no browser's. */
export interface NativeProgram {
  checker: ts.TypeChecker;
  program: ts.Program;
  /** the checked files, by emitted path; JSON data and stylesheets are left out */
  sources: Map<string, ts.SourceFile>;
  /** the emitted path of every file of the output TypeScript has read, JSON data included */
  paths: ReadonlyMap<ts.SourceFile, string>;
  /** the paths of the emitted code and data, as a bundler would find them */
  files: ReadonlySet<string>;
  /** the folder whose node_modules gave React Native its types; null when there was none */
  typesRoot: string | null;
}

/** The options a React Native project compiles with (Expo's and React Native's own base tsconfig), strict and without the DOM. */
const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  customConditions: ['react-native'],
  lib: ['lib.esnext.d.ts'],
  types: [],
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noUnusedLocals: true,
  isolatedModules: true,
  resolveJsonModule: true,
  allowImportingTsExtensions: true,
  esModuleInterop: true,
  forceConsistentCasingInFileNames: true,
  skipLibCheck: true,
  noEmit: true,
};

/** Type packages of the class runtimes a React Native project may have: with one, `className` is a real prop. */
const CLASS_RUNTIMES = ['nativewind', 'uniwind', 'react-native-css', 'react-native-css-interop', 'twrnc'];

const packagesOf = (root: string, name: string): boolean => existsSync(join(root, 'node_modules', name, 'package.json'));

/** Whether the project styles native elements from `className` (NativeWind, Uniwind or the runtime below them). */
export function hasClassRuntime(root: string | null): boolean {
  return root !== null && CLASS_RUNTIMES.some((name) => packagesOf(root, name));
}

/**
 * `className` is declared on every native element, so that its type error does not hide the next one on the same
 * element (TypeScript reports the first unknown prop only). names.ts reports it, once per file.
 */
const CLASS_NAMES = `import 'react-native';
declare module 'react-native' {
${['ViewProps', 'TextProps', 'PressableProps', 'ImagePropsBase', 'SwitchProps', 'TouchableWithoutFeedbackProps', 'InputAccessoryViewProps'].map((i) => `  interface ${i} { className?: string }`).join('\n')}
  interface FlatListProps<ItemT> { className?: string }
}
`;

const PAGE = 'morph-native/sdk-page';

/**
 * A primitive of UI SDK is code for a page, and its elements are stand-ins. Expo's own tsconfig knows the browser's types;
 * here an element, an event and a document have what the stand-ins answer and no more, so that anything else is a finding.
 */
const PAGE_TYPES = `import type { PageDocument, PageElement, PageEvent, PageWindow } from './${PAGE}';
declare global {
  interface Element extends PageElement {}
  interface Event extends PageEvent {}
  interface KeyboardEvent { readonly key: string; readonly code: string; readonly repeat: boolean; readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean }
  interface MouseEvent { readonly clientX: number; readonly clientY: number; readonly pageX: number; readonly pageY: number; readonly button: number; readonly buttons: number; readonly detail: number; readonly altKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean }
  interface PointerEvent extends MouseEvent { readonly pointerId: number; readonly pointerType: string; readonly isPrimary: boolean }
  interface Document extends PageDocument {}
  interface Window extends PageWindow {}
  interface CSSStyleDeclaration { [property: string]: any }
  var Node: { new (): Element; prototype: Element };
  var Element: { new (): Element; prototype: Element };
  var HTMLElement: { new (): HTMLElement; prototype: HTMLElement };
}
`;

/** The names React Native's own types declare for the whole program, per types root. */
const nativeGlobals = new Map<string, Set<string>>();

function globalsOf(typesRoot: string | null): Set<string> {
  if (!typesRoot) return new Set();
  let names = nativeGlobals.get(typesRoot);
  if (!names) {
    const file = join(typesRoot, 'node_modules', 'react-native', 'src', 'types', 'globals.d.ts');
    names = existsSync(file) ? declaredGlobals(readFileSync(file, 'utf8')) : new Set();
    nativeGlobals.set(typesRoot, names);
  }
  return names;
}

/** What each installed type file's imports resolve to: the same for every program of this process. */
const installed = new Map<string, ts.ResolvedModuleWithFailedLookupLocations>();

let programs = 0;

/**
 * Builds the program. The files stand in a folder that exists only in memory, inside the types root, so `react-native`
 * and `react` resolve from there; other packages from the converted project, then from morph's own packages (the class
 * helpers it depends on). Parsed library and package types are shared by every program of the process.
 */
export function nativeProgram(files: readonly EmittedFile[], typesRoot: string | null, projectRoot: string | null): NativeProgram {
  const root = join(typesRoot ?? MORPH_ROOT, '.morph-native-virtual', String(++programs));
  const virtual = new Map<string, string>();
  const names = new Map<string, string>();
  const data = new Map<string, string>();
  for (const f of files) {
    if (!/\.(tsx?|json)$/.test(f.path)) continue;
    if (f.path.endsWith('.json')) data.set(f.path, key(join(root, f.path)));
    virtual.set(key(join(root, f.path)), f.contents);
    // the page of a web view is read for its types and runs in a browser: it is not checked as native code
    if (/\.tsx?$/.test(f.path) && f.kind !== 'web') names.set(f.path, key(join(root, f.path)));
  }
  const ambient = [key(join(root, 'morph-phone.d.ts'))];
  const hasPage = files.some((f) => f.path.replace(/\\/g, '/').endsWith(`${PAGE}.ts`));
  virtual.set(ambient[0] ?? '', phoneDeclarations(hasPage ? new Set([...globalsOf(typesRoot), 'Node', 'Element', 'HTMLElement']) : globalsOf(typesRoot)));
  if (typesRoot) {
    const classes = key(join(root, 'morph-class-names.d.ts'));
    virtual.set(classes, CLASS_NAMES);
    ambient.push(classes);
  }
  if (hasPage) {
    const page = key(join(root, 'morph-page.d.ts'));
    virtual.set(page, PAGE_TYPES);
    ambient.push(page);
  }

  const host = createVirtualHost(OPTIONS, root, virtual);
  // Expo's types for react-native-web let any browser style and `className` pass on every element
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (file, language, onError, create) =>
    /\/expo\/types\/react-native-web\.d\.ts$/.test(file.replace(/\\/g, '/')) ? ts.createSourceFile(file, 'export {};', language) : getSourceFile(file, language, onError, create);

  const cache = ts.createModuleResolutionCache(root, (f) => f, OPTIONS);
  const fromProject = projectRoot && projectRoot !== typesRoot ? projectModuleResolver(projectRoot, root) : null;
  const rootKey = `${key(root)}/`;
  host.resolveModuleNameLiterals = (literals, containingFile, redirected, options, containingSourceFile) =>
    literals.map((literal) => {
      const name = literal.text;
      const mode = ts.getModeForUsageLocation(containingSourceFile, literal, options);
      if (!key(containingFile).startsWith(rootKey)) {
        const id = `${containingFile}\u0000${name}\u0000${mode ?? ''}`;
        let hit = installed.get(id);
        if (!hit) installed.set(id, (hit = ts.resolveModuleName(name, containingFile, options, host, cache, redirected, mode)));
        return hit;
      }
      const own = ts.resolveModuleName(name, containingFile, options, host, cache, redirected, mode);
      if (own.resolvedModule || name.startsWith('.')) return own;
      const theirs = fromProject?.(name, containingFile);
      if (theirs) return { resolvedModule: theirs };
      return typesRoot ? ts.resolveModuleName(name, join(MORPH_ROOT, 'output.ts'), options, host, undefined, redirected, mode) : own;
    });

  const program = ts.createProgram({ rootNames: [...ambient, ...names.values()], options: OPTIONS, host });
  const sources = new Map<string, ts.SourceFile>();
  const paths = new Map<ts.SourceFile, string>();
  for (const [path, file] of [...names, ...data]) {
    const source = program.getSourceFile(file);
    if (!source) continue;
    paths.set(source, path);
    if (names.has(path)) sources.set(path, source);
  }
  return { checker: program.getTypeChecker(), program, sources, paths, files: new Set(files.map((f) => f.path.replace(/\\/g, '/'))), typesRoot };
}

/** 1-based line of a node in its file. */
export function lineOf(node: ts.Node): number {
  const source = node.getSourceFile();
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

/** Whether a declaration comes from one of the emitted files, not from a library or the phone's declarations. */
export function isOwn(program: NativeProgram, node: ts.Node): boolean {
  return program.paths.has(node.getSourceFile());
}

/** The emitted path of the file a node stands in. */
export function pathOf(program: NativeProgram, node: ts.Node): string {
  return program.paths.get(node.getSourceFile()) ?? '';
}
