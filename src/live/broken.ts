import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { localCandidates, type Project, resolveLocal } from '../analyzer/deps.js';
import { importsOf } from '../morph-file/packages.js';
import type { AnalyzeResult, Diagnostic } from '../types.js';
import { toPosix } from '../utils/fs-safe.js';

/**
 * What is wrong with a component's files as they stand in the middle of an edit: one of them is not there, or cannot be read. No
 * version of the component can run then, whatever could be converted of the rest.
 */
export function brokenBy({ graph, diagnostics }: Pick<AnalyzeResult, 'graph' | 'diagnostics'>, { root }: Pick<Project, 'root'>): string | null {
  const read = new Set(graph);
  const wrong = diagnostics.find((d: Diagnostic) => d.severity === 'error' && (d.code === 'unresolved-import' || (d.file !== undefined && !read.has(d.file))));
  return wrong ? placed(wrong, root) : null;
}

/** `Counter.tsx, line 6: Unexpected token (column 15)`: where first, in the words of the person's own project. */
export function placed(wrong: Diagnostic, root: string): string {
  const message = [root, toPosix(root)].reduce((text, folder) => text.replaceAll(`${folder}\\`, '').replaceAll(`${folder}/`, ''), wrong.message);
  const said = wrong.file === undefined ? message : message.replaceAll(wrong.file.replaceAll('/', '\\'), wrong.file);
  return wrong.file === undefined || said.includes(wrong.file) ? said : `${wrong.file}${wrong.line === undefined ? '' : `, line ${wrong.line}`}: ${said}`;
}

/**
 * Every file an edit of which may change the component, absolute: the ones it is made of, the ones it names that could not be
 * read, and for each import nothing was found for, every place one is looked for in.
 */
export function watchedFiles(graph: AnalyzeResult['graph'], project: Project): string[] {
  const files = graph.map((rel) => resolve(project.root, rel));
  const all = new Set(files);
  for (const file of files) {
    if (/\.(?:css|json)$/.test(file)) continue;
    for (const source of importsOf({ file, rel: file, code: readFileSync(file, 'utf8'), deps: [], css: false })) {
      const found = resolveLocal(file, source, project);
      for (const place of found ? [found] : localCandidates(file, source, project)) all.add(resolve(place));
    }
  }
  return [...all];
}
