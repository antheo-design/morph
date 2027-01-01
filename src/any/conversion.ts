import { isAbsolute, join, posix, relative } from 'node:path';
import type { FormSource, FormUnit } from '../form/types.js';
import { applyRules, compiledRules } from '../learns/rewrite.js';
import type { Rule } from '../learns/rule.js';
import type { MorphFile } from '../morph-file/file.js';
import type { Diagnostic, EmittedFile, ProjectOptions, TargetResult } from '../types.js';
import { MorphError } from '../utils/errors.js';
import { toPosix } from '../utils/fs-safe.js';
import { compared, type Compared, type ComparedPart } from './proof.js';
import { formsOf, sourceOf, type Source } from './source.js';

export interface ProveOptions extends ProjectOptions {
  /** what the other files are written in, when their names and imports do not tell */
  framework?: FormSource;
  /** the folder the other files may import from, when it is not their own project's */
  outputRoot?: string;
}

export interface ProveResult extends Compared {
  /** the original component's file, from its project's root, and what it is written in */
  file: string;
  framework: FormSource;
  /** the files that were compared with it */
  output: { files: string[]; framework: FormSource };
  /** files that could not be read or found; nothing is called proved while there is an error among them */
  diagnostics: Diagnostic[];
}

/**
 * Compares files in one framework with the component they are to stand for, in another: whoever or whatever wrote them.
 * Each file brings the local files it imports. Nothing is run and no browser is opened.
 */
export async function proveFiles(original: string, files: readonly string[], options: ProveOptions = {}): Promise<ProveResult> {
  const { framework: named, outputRoot, ...project } = options;
  const beside = outputRoot === undefined ? {} : { root: outputRoot };
  const source = spoken(sourceOf(original, project));
  const others = files.map((f) => (named ? sourceOf(f, beside, named) : spoken(sourceOf(f, beside))));
  const [first] = others;
  if (!first) throw new MorphError('nothing-to-prove', `Name the files to compare with ${source.entry}.`);
  const { framework } = first;
  const odd = others.find((o) => o.framework !== framework);
  if (odd) throw new MorphError('two-frameworks', `${first.entry} and ${odd.entry} are not written in the same framework. Compare one framework at a time.`);
  if (framework === source.framework) throw new MorphError('same-framework', `${source.entry} and ${first.entry} are written in the same framework. Proof compares a component with the same one in another framework.`);

  const units = await formsOf(source);
  const { files: written, own } = calledAs(units.find((u) => u.file === source.entry), first.entry, merged(others));
  const proof = own(await compared(units, framework, written));
  if (!proof) throw new MorphError('no-reader', `Morph cannot read ${framework} files yet.`);
  const diagnostics = [source, ...others].flatMap((s) => s.diagnostics);
  const unread = diagnostics.some((d) => d.severity === 'error');
  return { ...proof, verdict: unread && proof.verdict === 'proved' ? 'open' : proof.verdict, file: source.entry, framework: source.framework, output: { files: others.map((o) => o.entry), framework }, diagnostics };
}

/**
 * Each result of a conversion compared with the component it was made from, as its owner wrote it; null where there is nothing
 * to compare: a refused component, or a wrapper around the React one. A learned rule is not taken at its word: what it wrote is
 * held against the source like the rest, and a part that is not proved where one was used names it.
 */
export async function proveConversion(file: string, results: readonly TargetResult[], options: ProjectOptions & { rules?: readonly Rule[] } = {}): Promise<(Compared | null)[]> {
  const { rules = [], ...project } = options;
  const source = sourceOf(file, project, 'react');
  let own: FormUnit[] | undefined;
  let uses: readonly RuleUse[] | undefined;
  const proofs: (Compared | null)[] = [];
  for (const r of results) {
    const proof = comparable(r) ? await compared((own ??= await formsOf(source)), r.target, r.files) : null;
    proofs.push(proof && r.diagnostics.some((d) => d.code === 'rule') ? withRules(proof, (uses ??= usesOf(source, rules))) : proof);
  }
  return proofs;
}

/** The same for a component that was opened from a .morph file, which holds it in the neutral form already. */
export async function proveMorph(morph: Pick<MorphFile, 'units'>, results: readonly TargetResult[]): Promise<(Compared | null)[]> {
  const proofs: (Compared | null)[] = [];
  for (const r of results) proofs.push(comparable(r) ? await compared(morph.units, r.target, r.files) : null);
  return proofs;
}

const comparable = ({ status }: TargetResult): boolean => status !== 'unsupported' && status !== 'bridged';

interface RuleUse {
  file: string;
  rule: string;
  line: number;
  lastLine: number;
}

/** Where the rules are used on the files of a component, on the lines of the source. */
function usesOf(source: Source, rules: readonly Rule[]): RuleUse[] {
  const sides = compiledRules(rules);
  return [...source.code].flatMap(([file, text]) => (applyRules(text, file, sides)?.used ?? []).map((u) => ({ file, ...u })));
}

function withRules(proof: Compared, uses: readonly RuleUse[]): Compared {
  const ruled = (part: ComparedPart): ComparedPart => {
    const { original: at, verdict } = part;
    const use = verdict === 'proved' || !at ? undefined : uses.find((u) => u.file === at.file && u.line <= at.line && at.line <= u.lastLine);
    return use ? { ...part, rule: use.rule } : part;
  };
  return { ...proof, components: proof.components.map((c) => ({ ...c, parts: c.parts.map(ruled) })) };
}

/** A `.tsx` file is React by its name. One that takes its parts from React Native is React Native. */
function spoken(source: Source): Source {
  return source.framework === 'react' && /\bfrom\s*['"]react-native['"]/.test(source.code.get(source.entry) ?? '') ? { ...source, framework: 'react-native' } : source;
}

/**
 * A Vue or Svelte component has the name of its file, and whoever wrote one may have named the file as they liked. When the
 * original file holds one component, the first file stands for it whatever its name is: it is read under the original's
 * name, and `own` puts the name it has back into what is said about it.
 */
function calledAs(original: FormUnit | undefined, entry: string, files: EmittedFile[]): { files: EmittedFile[]; own: (proof: Compared | null) => Compared | null } {
  const as = { files, own: (proof: Compared | null) => proof };
  const [only, ...more] = original?.components.filter((c) => c.exported) ?? [];
  const extension = /\.(?:vue|svelte)$/.exec(entry)?.[0];
  if (!only || more.length || !extension) return as;
  const name = posix.join(posix.dirname(entry), `${only.name}${extension}`);
  if (name === entry || files.some((f) => f.path === name)) return as;
  return {
    files: files.map((f) => (f.path === entry ? { ...f, path: name } : f)),
    own: (proof) => proof && { ...proof, components: proof.components.map((c) => ({ ...c, parts: c.parts.map((p) => (p.output?.file === name ? { ...p, output: { ...p.output, file: entry } } : p)) })) },
  };
}

/** The files of several components as one set. Two projects may each have an `src/Button.vue`, so paths start at the first one's root. */
function merged(sources: readonly Source[]): EmittedFile[] {
  const root = sources[0]!.project.root;
  const files = new Map<string, EmittedFile>();
  for (const { project, code, beside } of sources) {
    const add = (kind: EmittedFile['kind']) => (contents: string, path: string): void => {
      const from = relative(root, join(project.root, path));
      const name = isAbsolute(from) ? path : toPosix(from);
      files.set(name, { path: name, contents, kind });
    };
    code.forEach(add('module'));
    beside.forEach(add('style'));
  }
  return [...files.values()];
}
