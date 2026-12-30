import { basename, relative, resolve } from 'node:path';
import ts from 'typescript';
import { makeProject, type Project } from '../analyzer/deps.js';
import { formDifference } from '../form/equal.js';
import type { FormUnit } from '../form/types.js';
import { buildGraph, convertGraph, type GraphNode } from '../pipeline.js';
import { readReactFile } from '../readers/react/index.js';
import { TARGETS, type Diagnostic, type ProjectOptions, type TargetResult } from '../types.js';
import { MorphError } from '../utils/errors.js';
import { toPosix } from '../utils/fs-safe.js';
import { projectCompilerOptions } from '../utils/tsconfig.js';
import { packageVersion } from '../utils/version.js';
import { noAnswers, Recorder } from './answers.js';
import { gatherAssets } from './assets.js';
import { compileUnpacked, reactOf, type ConvertOptions } from './convert.js';
import { openMorph, printMorph, type MorphFile } from './file.js';
import { unixLines } from './json.js';
import { importsOf, packagesOf } from './packages.js';
import { isSafePath, notInMorph } from './paths.js';

export interface SavedMorph {
  /** the .morph file; null when the component cannot be kept exactly */
  text: string | null;
  /** why not, each with the file and line it is about */
  refused: Diagnostic[];
  /** what a person should know about a file that was saved */
  notes: Diagnostic[];
}

/**
 * Saves a React component, with the local files it imports, as one .morph file. The text is opened again before it is given
 * back: its forms have to be equal to the ones that were read, and converting it has to give, for every target, exactly the
 * files that the React written from those forms gives beside the project (`webViews: false`: compared without web views). When something cannot be kept that well nothing is
 * saved, and what it is gets named. A target that only the source itself converts to is a note.
 */
export async function saveMorph(entry: string, options: ProjectOptions = {}, { webViews = true }: Pick<ConvertOptions, 'webViews'> = {}): Promise<SavedMorph> {
  const file = resolve(entry);
  const project: Project = { ...makeProject(file, options), ...(webViews ? {} : { nativeOnly: true }) };
  const { nodes: found, diagnostics } = buildGraph(file, project);
  const nodes = found.map((n) => ({ ...n, code: unixLines(n.code) }));
  const refused = diagnostics.filter((d) => d.severity === 'error');
  const own = nodes.find((n) => n.file === file);
  if (!refused.length && (!own || own.css || own.data)) refused.push(refusal('morph-not-code', `${toPosix(entry)} is not a file of React code.`, own?.rel));
  for (const n of nodes) {
    const not = notInMorph(n.rel);
    if (!isSafePath(n.rel)) refused.push(refusal('morph-path', `The name ${n.rel} does not work as a file name on every system, so a .morph file cannot hold it.`, n.rel));
    else if (not) refused.push(refusal('morph-path', `The component imports ${n.rel}, ${not}. Move what it needs from there to a file of its own.`, n.rel));
  }
  if (refused.length || !own) return { text: null, refused, notes: [] };

  const units = readAll(nodes, refused);
  if (refused.length) return { text: null, refused, notes: [] };
  const { assets, notes, leftOut } = gatherAssets(nodes, project.root);
  const morph: MorphFile = {
    entry: own.rel,
    savedBy: packageVersion(),
    units,
    others: nodes.flatMap((n): MorphFile['others'] => ((n.css || n.data) && !n.picture ? [{ path: n.rel, kind: n.css ? 'style' : 'data', text: n.code }] : [])),
    assets,
    project: { paths: aliasesOf(project, nodes), lib: libOf(project.root) },
    packages: packagesOf(nodes, project),
    answers: noAnswers(),
  };

  try {
    const opened = openMorph(printMorph(morph));
    for (const [i, unit] of units.entries()) {
      const problem = formDifference(unit, opened.units[i]!);
      if (problem) refused.push(refusal('morph-not-exact', `${unit.file} would come back different from a .morph file: ${problem}.`, unit.file));
    }
    // the project is asked about the React a reader of the file will have, so that is written from the opened file and not
    // from the forms in hand
    const written = await reactOf(opened);
    refused.push(...written.refused.map((u) => refusal(u.code, u.message, u.at.file, u.at.line)));
    if (refused.length) return { text: null, refused, notes };
    const recorder = new Recorder(project, { codes: new Map(nodes.flatMap((n) => (written.react.has(n.rel) ? [[n.file, written.react.get(n.rel)!] as const] : []))), pathOf: (f) => toPosix(relative(project.root, f)) });
    const besideProject = await everyTarget(file, nodes.map((n) => ({ ...n, code: written.react.get(n.rel) ?? n.code })), { ...project, answers: recorder });
    notes.push(...worseThanSource(await everyTarget(file, nodes, project), besideProject));
    const text = printMorph({ ...morph, answers: recorder.saved() });
    const problem = await differenceOf(openMorph(text), besideProject, leftOut, webViews);
    return problem ? { text: null, refused: [refusal('morph-not-exact', problem, own.rel)], notes } : { text, refused: [], notes };
  } catch (error) {
    if (!(error instanceof MorphError)) throw error;
    return { text: null, refused: [refusal(error.code, error.message, own.rel)], notes };
  }
}

const refusal = (code: string, message: string, file?: string, line?: number): Diagnostic => ({ code, severity: 'error', message, ...(file ? { file } : {}), ...(line ? { line } : {}) });

/**
 * Targets the source converts to and the React written from its forms does not. The other comparisons hold forms against
 * forms; this one asks the source itself, so it also sees a component that was read as something harder than it is.
 */
export function worseThanSource(source: readonly TargetResult[], written: readonly TargetResult[]): Diagnostic[] {
  return written.flatMap((w, i): Diagnostic[] => {
    const lost = w.diagnostics.find((d) => d.severity === 'error');
    if (!lost || source[i]!.diagnostics.some((d) => d.severity === 'error')) return [];
    return [{ code: 'morph-target-lost', severity: 'warning', message: `The source converts to ${w.target} and this .morph file does not: ${lost.message}`, ...(lost.file ? { file: lost.file } : {}) }];
  });
}

/** The forms of the code files. What a file does that has no form is a refusal with its place. */
function readAll(nodes: readonly GraphNode[], refused: Diagnostic[]): FormUnit[] {
  const code = nodes.filter((n) => !n.css && !n.data);
  const files = new Map(code.map((n) => [n.rel, n.code]));
  return code.map((n) => {
    const { unit } = readReactFile({ file: n.rel, code: n.code, files });
    for (const u of unit.unread) refused.push(refusal(u.code, u.message, u.at.file, u.at.line));
    return unit;
  });
}

/** What converting the opened file does otherwise than converting beside the project did, or null. `leftOut`: files a note says are not carried. */
async function differenceOf(opened: MorphFile, besideProject: readonly TargetResult[], leftOut: ReadonlySet<string>, webViews: boolean): Promise<string | null> {
  const { result, unanswered } = await compileUnpacked(opened, [...TARGETS], { validate: false, typecheck: false, webViews });
  for (const [i, a] of besideProject.entries()) {
    const b = result.targets[i]!;
    const files = a.files.filter((f) => f.kind !== 'asset' || !leftOut.has(f.path));
    const other = files.find((f, j) => b.files[j]?.path !== f.path || b.files[j]?.contents !== f.contents)?.path ?? b.files[files.length]?.path;
    if (other) return `${other} for ${a.target} would come out different from a .morph file than from the project.`;
    if (said(a) !== said(b)) return `What is said about ${a.target} would be different from a .morph file than from the project.`;
  }
  return unanswered[0] === undefined ? null : `The .morph file would have no answer on ${unanswered[0]}.`;
}

const said = (r: TargetResult): string => r.diagnostics.map((d) => [d.code, d.severity, d.file, d.line, d.message].join('|')).sort().join('\n');

async function everyTarget(entry: string, nodes: GraphNode[], project: Project): Promise<TargetResult[]> {
  const out: TargetResult[] = [];
  for (const target of TARGETS) out.push((await convertGraph(entry, target, nodes, project, { validate: false, typecheck: false })).result);
  return out;
}

/** The import aliases the code uses, as a tsconfig has them, from the folder of the project. */
function aliasesOf(project: Project, nodes: readonly GraphNode[]): Map<string, string> {
  const imports = nodes.flatMap(importsOf);
  const out: [string, string][] = [];
  for (const [prefix, to] of Object.entries(project.aliases)) {
    const inside = toPosix(relative(project.root, to));
    if (imports.some((from) => from.startsWith(prefix))) out.push([`${prefix}*`, `${inside}${inside && /[\\/]$/.test(to) ? '/' : ''}*`]);
  }
  for (const [name, to] of Object.entries(project.exact)) if (imports.includes(name)) out.push([name, toPosix(relative(project.root, to))]);
  return new Map(out.sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The libraries of the language the project's tsconfig names, which output is checked against: `dom`, `es2023`. */
function libOf(root: string): string[] | null {
  const lib = projectCompilerOptions(ts, root)?.lib;
  return lib ? lib.map((l) => basename(l).replace(/^lib\.|\.d\.ts$/g, '')) : null;
}
