import { readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { localCandidates, makeProject, type Project } from '../analyzer/deps.js';
import { instrument, type Instrumented, type InstrumentTarget } from '../capsule/instrument/index.js';
import { outsideOf } from '../capsule/instrument/outside.js';
import { codeText } from '../form/text.js';
import type { FormReader, FormUnit, Unread } from '../form/types.js';
import { compileFile } from '../pipeline.js';
import { readerOf } from '../readers/index.js';
import { readReact } from '../readers/react/index.js';
import type { AnalyzeResult, Diagnostic, EmittedFile, ProjectOptions, Status } from '../types.js';
import { MorphError } from '../utils/errors.js';
import { bytesOf, toPosix, writeInside } from '../utils/fs-safe.js';
import { ANGULAR_RUNTIME } from '../capsule/instrument/angular.js';
import { compileAngular } from '../targets/angular/ngc.js';
import { angularComponentFile, componentFile, nextFontNames } from '../verify/runner.js';
import { brokenBy, placed, watchedFiles } from './broken.js';
import type { FrameSource } from './bundle.js';

/**
 * A component file as Live and Teleport run it: converted, read back, and written as copies whose state can be packed.
 * The person's own files are never written to; the copies of converted files go into `folder`, which is ours.
 */
export interface LiveComponent {
  /** as its file exports it */
  name: string;
  /** the files to watch, absolute: an edit of any of them may change it, one that is not there yet among them */
  files: string[];
  /** by `Component/state` (or `useHook/state`), the code of its first value */
  firsts: ReadonlyMap<string, string>;
  frames: LiveFrame[];
  given: Given;
}

/** What the component is shown with. */
export interface Given {
  props: Readonly<Record<string, unknown>>;
  /** props that are functions: a call of one is told, not answered */
  calls: readonly string[];
  children: string | null;
}

export interface LiveFrame {
  framework: InstrumentTarget;
  /** what the converter said of this target; React is always clean */
  status: Status;
  diagnostics: Diagnostic[];
  /** null when there is nothing to show: `problem` or the diagnostics say why */
  source: FrameSource | null;
  /** what is wrong with the component's own files, so that nothing can be made of them; null when they are whole */
  problem: string | null;
  /** the converted files as the person would get them, without what Live adds */
  files: EmittedFile[];
  /** state that will not travel from or to this version */
  staying: Instrumented['skipped'];
}

export interface LiveComponentOptions extends ProjectOptions {
  targets: readonly InstrumentTarget[];
  folder: string;
  exportName?: string;
  props?: Readonly<Record<string, unknown>>;
  /** props that are functions, by name; found from the component's own props when left out */
  calls?: readonly string[];
  signal?: AbortSignal;
}

const CODE = /\.(vue|svelte|[cm]?[jt]sx?)$/;

/**
 * React's own version is ready first, since nothing has to be converted for it; each other one as soon as it is converted.
 * `each` hears of them one by one.
 */
export async function prepareComponent(file: string, options: LiveComponentOptions, each: (frame: LiveFrame, firsts: LiveComponent['firsts']) => void | Promise<void> = () => {}): Promise<LiveComponent> {
  const entry = resolve(file);
  const project = makeProject(entry, options);
  const targets = options.targets.filter((t): t is Exclude<InstrumentTarget, 'react'> => t !== 'react');
  const frames: LiveFrame[] = [];
  let source: Source | null = null;
  let problem: string | null = null;
  let files: string[] = [entry];
  const add = async (framework: InstrumentTarget, { status, diagnostics, files }: Pick<LiveFrame, 'status' | 'diagnostics' | 'files'>, code: ReadonlyMap<string, string>, output: FormUnit[], at: string | null, place: (done: ReadonlyMap<string, string>) => FrameSource['instead'] | Promise<FrameSource['instead']>): Promise<void> => {
    const { react, name, firsts, props, calls, children, nextFonts, outside } = source as Source;
    const done = instrument(framework, code, react, output);
    // what a reader could not read has no state we know of
    const unread = output.flatMap((unit) => unit.unread.map((u: Unread) => ({ owner: '', name: '', why: `${u.message} (${u.at.file}, line ${u.at.line})` })));
    let instead: ReadonlyMap<string, string> = new Map();
    // what stops one framework's compiler is that version's problem; the others go on
    let own = problem;
    try {
      if (at !== null) instead = await place(done.files);
    } catch (e) {
      if (!(e instanceof MorphError)) throw e;
      own ??= e.message;
    }
    const typed = diagnostics.some((d) => d.code === 'angular-types');
    const frame: LiveFrame = { framework, status: typed && status === 'clean' ? 'partial' : status, diagnostics, files, problem: own, source: at === null || own !== null ? null : { framework, file: at, exportName: name, instead, props, calls, children, nextFonts, resets: done.resets, boxes: done.boxes, project }, staying: [...done.skipped, ...outside, ...unread] };
    frames.push(frame);
    await each(frame, firsts);
  };

  await compileFile(entry, {
    root: options.root,
    aliases: options.aliases,
    targets,
    typecheck: false, // it says something about the code, and nothing on the page waits for it
    signal: options.signal,
    progress: {
      analysed: (analysis) => {
        source = sourceOf(analysis, project, options);
        problem = brokenBy(analysis, project);
        files = watchedFiles(analysis.graph, project);
        if (!options.targets.includes('react')) return undefined;
        return add('react', { status: 'clean', diagnostics: [], files: [] }, source.own, source.react, entry, (done) => done);
      },
      ready: async ({ target, files, validated, ...result }) => {
        const framework = target as Exclude<InstrumentTarget, 'react'>;
        const read = await readerOf(framework);
        // what is converted without a file it needs is no version of the component: the one before the edit stays
        const path = validated && problem === null ? fileOf(framework, files, source as Source) : null;
        const code = new Map(files.filter((f) => CODE.test(f.path)).map((f) => [f.path, f.contents]));
        const folder = join(options.folder, framework);
        return add(framework, { ...result, files }, code, read && path ? readAll(read, code) : [], path && join(folder, path), async (done) => {
          const written = files.map((f) => ({ ...f, contents: done.get(f.path) ?? bytesOf(f) }));
          if (framework === 'angular') result.diagnostics.push(...(await writeCompiled(written, folder, project.root)));
          else for (const f of written) writeInside(folder, f.path, f.contents);
          return new Map();
        });
      },
    },
  });
  const { name, firsts, props, calls, children } = source as unknown as Source;
  return { name, files, firsts, frames, given: { props, calls, children } };
}

/** The file of a converted component that the page script starts from. */
function fileOf(framework: Exclude<InstrumentTarget, 'react'>, files: EmittedFile[], { name, file }: Source): string | null {
  // Angular's compiler has run before the bundler sees anything
  if (framework === 'angular') return angularComponentFile(files, name)?.replace(/\.ts$/, '.js') ?? null;
  return componentFile(files, name, framework === 'vue' ? '.vue' : '.svelte', file);
}

/**
 * Angular's templates are compiled by its own compiler, all files together. Only what comes out is written: a bundler that
 * finds `motion.directive.ts` beside the JavaScript takes that one, and then the directive has no inputs.
 *
 * A type that does not fit stops an Angular build and not the page: the version runs, and what the compiler says comes back
 * as a note. A component the compiler made nothing of cannot run, which is thrown.
 */
export async function writeCompiled(files: { path: string; kind: EmittedFile['kind']; contents: string | Buffer }[], folder: string, root: string): Promise<Diagnostic[]> {
  const code = files.filter((f): f is EmittedFile => typeof f.contents === 'string');
  const { outputs, problems } = await compileAngular([...code, ANGULAR_RUNTIME], true, root);
  const isMade = (f: EmittedFile): boolean => !/^@(Component|Directive)\(/m.test(f.contents) || /\u0275\u0275define(Component|Directive)\(/.test(outputs.get(f.path.replace(/\.ts$/, '.js')) ?? '');
  const broken = code.find((f) => f.path.endsWith('.ts') && !isMade(f));
  if (broken) {
    const why = problems.find((p) => p.path === broken.path) ?? problems[0];
    throw new MorphError('angular-compile', why ? `${why.path}: ${why.message}` : `Angular's compiler made nothing of ${broken.path}.`);
  }
  for (const f of files) if (!outputs.has(f.path.replace(/\.ts$/, '.js'))) writeInside(folder, f.path, f.contents);
  for (const [path, contents] of outputs) writeInside(folder, path, contents);
  // the lines are those of the file with Live's own additions in it, so they are not said
  return problems.map((p) => ({ code: 'angular-types', severity: 'warning', target: 'angular', message: `An Angular build stops at ${p.path}: ${p.message.replace(/^line \d+: /, '')}` }));
}

/** What every version starts from. */
interface Source extends Pick<FrameSource, 'props' | 'calls' | 'children' | 'nextFonts'> {
  name: string;
  /** the entry, as the converted files name it */
  file: string;
  /** the project's files the component is made of, by absolute path */
  own: Map<string, string>;
  react: FormUnit[];
  firsts: LiveComponent['firsts'];
  /** state no version can hand on, which is the same for all of them */
  outside: LiveFrame['staying'];
}

function sourceOf(analysis: AnalyzeResult, project: Project, options: LiveComponentOptions): Source {
  const wrong = analysis.diagnostics.find((d) => d.severity === 'error');
  const name = options.exportName ?? (analysis.components.find((c) => c.isDefault) ?? analysis.components.find((c) => c.exported) ?? analysis.components[0])?.name;
  if (!name) throw new MorphError('no-component', wrong ? placed(wrong, project.root) : `${analysis.file} has no component to show.`);
  const { own, react } = ownForms(analysis, project);
  const props = { ...options.props };
  const children = typeof props.children === 'string' ? props.children : null;
  delete props.children;
  const calls = options.calls ?? callsOf(react, name).filter((call) => !(call in props));
  return { name, file: analysis.file, own, react, firsts: firstsOf(react), props, calls, children, nextFonts: nextFontNames(project.root, analysis.graph), outside: outsideIn(react, project) };
}

/** The React files a component is made of, by absolute path, and what they say. */
export function ownForms({ graph }: Pick<AnalyzeResult, 'graph'>, project: Project): { own: Map<string, string>; react: FormUnit[] } {
  const own = new Map(graph.filter((rel) => /\.[cm]?[jt]sx?$/.test(rel)).map((rel) => [resolve(project.root, rel), readFileSync(join(project.root, rel), 'utf8')]));
  return { own, react: readAll(readReact, own) };
}

/** What no version of a component can hand on, with the file of a variable as the person's project names it. */
export function outsideIn(react: readonly FormUnit[], project: Project): LiveFrame['staying'] {
  const inside = join(project.root, 'index.tsx');
  return outsideOf(react, (from) => localCandidates(inside, from, project).length > 0).map((stays) => (isAbsolute(stays.owner) ? { ...stays, owner: toPosix(relative(project.root, stays.owner)) } : stays));
}

function firstsOf(react: readonly FormUnit[]): Map<string, string> {
  const firsts = new Map<string, string>();
  for (const of of react.flatMap((unit) => [...unit.components, ...unit.hooks])) {
    for (const step of of.steps) if (step.kind === 'cell' || step.kind === 'reducer') firsts.set(`${of.name}/${step.name}`, step.init ? codeText(step.init) : '');
  }
  return firsts;
}

function readAll(read: FormReader, files: ReadonlyMap<string, string>): FormUnit[] {
  return [...files].map(([file, code]) => read({ file, code, files }));
}

/** The props of a component that are functions a parent gives, from their types and their names. */
function callsOf(react: readonly FormUnit[], name: string): string[] {
  const component = react.flatMap((unit) => unit.components).find((c) => c.name === name);
  return (component?.props ?? []).filter((prop) => !prop.markup && (prop.type?.type === 'TSFunctionType' || /^on[A-Z]/.test(prop.name))).map((prop) => prop.name);
}
