import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { localCandidates, type Project } from '../analyzer/deps.js';
import type { EmittedFile } from '../types.js';
import { AMBIENT, baseOptions, createVirtualHost, key, MORPH_ROOT, messageOf, resolveWithProject } from './host.js';
import type { TypeProblem } from './index.js';

/**
 * React: what `tsc` says of the written files in a new project, strict, with the JSX of React's own types. They stand in a
 * virtual folder as the files of a conversion do (./index.ts). What they import by an alias of the project is looked for
 * among them, since the project itself has the file in the framework it was written in. Given `only`, it answers for those
 * files and reads of the others what they import: a large project is not checked again for a question about one file.
 */
export function typecheckReact(files: readonly EmittedFile[], project: Project, only?: ReadonlySet<string>): TypeProblem[] {
  const root = join(MORPH_ROOT, '.typecheck-virtual', Math.random().toString(36).slice(2));
  const place = (path: string): string => key(resolve(root, path));
  const virtual = new Map(files.filter((f) => f.kind !== 'report').map((f) => [place(f.path), f.contents]));
  const ambient = place('__ambient.d.ts');
  virtual.set(ambient, AMBIENT);
  const options: ts.CompilerOptions = { ...baseOptions(project.root), jsx: ts.JsxEmit.ReactJSX };
  const host = createVirtualHost(options, root, virtual, undefined, project.root);
  resolveWithProject(host, options, root, project.root, (name, containingFile) => {
    if (name.startsWith('.')) return undefined;
    // a Vue project may have React without its types: they are then the ones that come with Morph
    if (/^react(?:-dom)?(?:\/|$)/.test(name)) return ts.resolveModuleName(name, containingFile, options, host).resolvedModule;
    const from = join(project.root, relative(root, containingFile));
    const found = localCandidates(from, name, project).map((path) => place(relative(project.root, path))).find((path) => virtual.has(path));
    return found === undefined ? undefined : { resolvedFileName: found, extension: endingOf(found), isExternalLibraryImport: false };
  });
  const asked = only && [...only].map(place);
  const program = ts.createProgram({ rootNames: asked ? [...asked, ambient] : [...virtual.keys()].filter((f) => /\.tsx?$/.test(f)), options, host });
  const diagnostics = asked
    ? asked.flatMap((file) => [...program.getSyntacticDiagnostics(program.getSourceFile(file)), ...program.getSemanticDiagnostics(program.getSourceFile(file))])
    : [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  return diagnostics.filter((d) => d.category === ts.DiagnosticCategory.Error).map((d): TypeProblem => {
    const file = d.file ? key(d.file.fileName) : '';
    const inside = file.startsWith(`${key(root)}/`);
    const line = inside && d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : null;
    return { path: inside ? file.slice(key(root).length + 1) : file || '(project)', line, message: messageOf(d) };
  });
}

const endingOf = (path: string): ts.Extension => (path.endsWith('.tsx') ? ts.Extension.Tsx : path.endsWith('.json') ? ts.Extension.Json : path.endsWith('.d.ts') ? ts.Extension.Dts : ts.Extension.Ts);
