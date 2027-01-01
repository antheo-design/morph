import { proveFiles, type Compared, type ComparedPart, type ProveOptions, type ProveResult } from '../any/index.js';
import type { FormSource } from '../form/types.js';
import { diagnosticLine } from './format.js';
import { PROOF_TARGETS, proofLines, proveFile, type FileProof, type ProofTarget } from '../proof/index.js';

const NAMES: Record<FormSource, string> = { react: 'React', 'react-native': 'React Native', vue: 'Vue', svelte: 'Svelte', angular: 'Angular' };
export const nameOf = (framework: FormSource): string => NAMES[framework];

const partsOf = ({ components }: Compared): ComparedPart[] => components.flatMap((c) => c.parts);

/** What was compared with the original, without ever calling an undecided part proved. */
export function proofLine(proof: Compared, original: FormSource): string {
  const parts = partsOf(proof);
  const count = (v: ComparedPart['verdict']): number => parts.filter((p) => p.verdict === v).length;
  if (!parts.length) return `nothing of it was compared with the ${nameOf(original)} file`;
  const [proved, differs, open] = [count('proved'), count('differs'), count('open')];
  return `${proved} of ${parts.length} parts proved the same as the ${nameOf(original)} file${differs ? `, ${differs} not the same` : ''}${open ? `, ${open} not decided` : ''}`;
}

const place = (at: ComparedPart['original']): string | null => (at ? `${at.file}:${at.line}` : null);

/** One part that was not proved: what does not hold, why, and where that is on both sides. */
function partLines({ what, verdict, reason, original, output, rule }: ComparedPart, component: string, sides: readonly [FormSource, FormSource]): string[] {
  const where = [original, output].flatMap((at, i) => (at ? [`${nameOf(sides[i]!)} ${place(at)}`] : []));
  return [`${component}: ${verdict === 'differs' ? 'not the same' : 'not decided'}: ${what}`, ...(reason ? [`  ${reason}`] : []), ...(rule ? [`  The learned rule ${rule} was used here.`] : []), ...(where.length ? [`  ${where.join(', ')}`] : [])];
}

/** The parts with one of the verdicts, a few lines each. */
export function unprovedLines({ components }: Compared, sides: readonly [FormSource, FormSource], verdicts: readonly ComparedPart['verdict'][] = ['differs', 'open']): string[] {
  return verdicts.flatMap((v) => components.flatMap((c) => c.parts.filter((p) => p.verdict === v).flatMap((p) => partLines(p, c.component, sides))));
}

/** What `convert` says of a result: every part that is not the same, and what could not be decided where a learned rule wrote it. */
export function convertedLines(proof: Compared, sides: readonly [FormSource, FormSource]): string[] {
  const byRule = { ...proof, components: proof.components.map((c) => ({ ...c, parts: c.parts.filter((p) => p.rule !== undefined) })) };
  return [...unprovedLines(proof, sides, ['differs']), ...unprovedLines(byRule, sides, ['open'])];
}

/** `prove`: files that anyone wrote against the component they stand for. */
export async function runProve(original: string, files: readonly string[], options: ProveOptions = {}): Promise<{ result: ProveResult; lines: string[] }> {
  const result = await proveFiles(original, files, options);
  const { file, framework, output, diagnostics } = result;
  const verdict = { proved: 'the same', differs: 'NOT the same', open: 'not decided' }[result.verdict];
  const outside = [...new Set(result.components.flatMap((c) => c.outside))];
  const lines = [
    `${file} (${nameOf(framework)}) and ${output.files.join(', ')} (${nameOf(output.framework)}): ${verdict}`,
    `  ${proofLine(result, framework)}`,
    ...diagnostics.map((d) => `  ${diagnosticLine(d)}`),
    ...unprovedLines(result, [framework, output.framework]).map((l) => `  ${l}`),
    ...(outside.length ? ['  What this says nothing about:', ...outside.map((s) => `    ${s}`)] : []),
  ];
  return { result, lines };
}

/** `prove` with a React file alone: it is converted in memory, or its converted files are taken from a folder, one target after the other. */
export async function runProveFile(input: string, { targets = PROOF_TARGETS, folder }: { targets?: readonly ProofTarget[] | undefined; folder?: string } = {}): Promise<{ result: FileProof[]; lines: string[] }> {
  const result: FileProof[] = [];
  for (const target of targets) result.push(await proveFile(input, target, folder === undefined ? {} : { output: folder }));
  return { result, lines: result.flatMap((p, i) => [...(i ? [''] : []), ...proofLines(p)]) };
}
