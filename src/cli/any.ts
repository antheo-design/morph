import { convertAny, type AnyResult, type AnyTarget, type AnyTargetResult } from '../any/index.js';
import type { FormSource } from '../form/types.js';
import { TARGETS } from '../types.js';
import { diagnosticLines, madeWords, targetName, writeResult, writtenLines } from './format.js';
import { nameOf, proofLine } from './proof.js';

/** What `convert --target` takes for a file that is not React's. */
export const ANY_TARGETS: readonly AnyTarget[] = ['react', ...TARGETS];

export interface AnyRun {
  result: AnyResult;
  lines: string[];
}

/** `convert` for a Vue, Svelte or Angular file. */
export async function runAny(file: string, options: { targets?: readonly AnyTarget[] | undefined; out?: string; typecheck?: boolean }): Promise<AnyRun> {
  const { out, targets, typecheck } = options;
  const result = await convertAny(file, { ...(targets ? { targets } : {}), ...(typecheck === undefined ? {} : { typecheck }) });
  const written = out === undefined ? [] : result.targets.flatMap((target) => writeResult(out, target.target, target));
  const lines = [
    `${result.file} (${nameOf(result.framework)}): ${result.status}`,
    ...result.targets.flatMap((target) => targetLines(target, result.framework)),
    ...writtenLines(out, written, result.targets),
  ];
  return { result, lines };
}

const targetLines = (made: AnyTargetResult, original: FormSource): string[] => [
  `  ${targetName(made.target)}: ${madeWords(made)}${made.proof ? `, ${proofLine(made.proof, original)}` : ''}`,
  ...diagnosticLines(made.diagnostics.filter((d) => d.severity !== 'info')).map((line) => `    ${line}`),
];
