import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import type { RepairResult } from '../../ai/repair.js';
import { frameworkOf, proveConversion, proveMorph, type AnyTarget, type Compared } from '../../any/index.js';
import { compileMorph, type MorphFile } from '../../morph-file/index.js';
import { compileFile, worst } from '../../pipeline.js';
import { TARGETS, TIER_ONE, type Diagnostic, type Target, type TargetResult } from '../../types.js';
import { MorphError } from '../../utils/errors.js';
import { ANY_TARGETS, runAny } from '../any.js';
import { listed } from '../args.js';
import { attemptLines, diagnosticLines, madeWords, targetName, writeResult, writtenLines } from '../format.js';
import { problemLine, rulesFor, usedLines } from '../learn.js';
import { isMorphFile, readMorph } from '../morph-file.js';
import { convertedLines, proofLine } from '../proof.js';
import { compileOptionsOf, modelOf, readSteps, renderOptionsOf, theFile, type Command, type Run } from '../run.js';

export const command: Command = async (run) => {
  // everything that was typed is checked before any work
  const steps = run.values.steps === undefined ? {} : { steps: readSteps(run.values.steps) };
  const assist = run.values.ai ? { ...modelOf(run.values), verifyOptions: { ...renderOptionsOf(run.values), ...steps } } : null;
  const wanted = listed('target', run.values.target, ANY_TARGETS);
  const input = theFile(run);
  if (!/^\.(?:[cm]?[jt]s|[jt]sx|vue|svelte|morph)$/.test(extname(input))) throw new MorphError('bad-arguments', `${input} is not a component: convert takes a .tsx, .jsx, .vue, .svelte or .morph file, or the .ts file of an Angular component.`);
  const morph = isMorphFile(input) ? readMorph(input) : null;
  const framework = morph ? 'react' : (frameworkOf(input, readFileSync(resolve(input), 'utf8')) ?? 'react');
  return framework === 'react' ? fromReact(run, input, morph, wanted, assist) : fromAny(run, input, wanted);
};

/** A Vue, Svelte or Angular file goes through the neutral form (src/any). */
async function fromAny(run: Run, input: string, targets: AnyTarget[] | undefined): Promise<number> {
  const { values } = run;
  for (const flag of ['ai', 'bridge', 'fonts', 'extract-ui'] as const) if (values[flag]) throw new MorphError('bad-arguments', `--${flag} applies to React files.`);
  const { result, lines } = await runAny(input, { targets, ...(values.out ? { out: values.out } : {}), ...(values['no-typecheck'] ? { typecheck: false } : {}) });
  run.print(result, lines);
  return result.status === 'unsupported' ? 2 : 0;
}

type Assist = Pick<Parameters<typeof import('../../ai/repair.js').runRepair>[1], 'provider' | 'model' | 'verifyOptions'>;

async function fromReact(run: Run, input: string, morph: MorphFile | null, wanted: AnyTarget[] | undefined, assist: Assist | null): Promise<number> {
  const { values } = run;
  if (wanted?.includes('react')) throw new MorphError('bad-arguments', `${input} is React already. It converts to ${TARGETS.join(', ')}.`);
  const targets = (wanted as Target[] | undefined) ?? [...TIER_ONE];
  if (morph) for (const flag of ['ai', 'bridge', 'fonts', 'extract-ui'] as const) if (values[flag]) throw new MorphError('bad-arguments', `--${flag} needs the project a component is in, and a .morph file comes without one.`);
  const { rules, problems } = morph ? { rules: [], problems: [] } : await rulesFor(input);
  for (const p of problems) run.note(problemLine(p));
  const options = compileOptionsOf(values);
  const result = morph ? await compileMorph(morph, { targets, ...options }) : await compileFile(input, { targets, ...options, ...(rules.length ? { rules } : {}) });

  const shown: { target: TargetResult; note: string[] }[] = [];
  for (const target of result.targets) shown.push(assist && target.status !== 'clean' ? await assisted(input, target, { ...assist, ...options }) : { target, note: [] });
  const results = shown.map((s) => s.target);
  const status = worst(results.map((t) => t.status));
  // --extract-ui changes what the component takes, on purpose: the file it came from is no longer what it has to equal
  const proofs: (Compared | null)[] = values['no-proof'] || values['extract-ui'] ? results.map(() => null) : await (morph ? proveMorph(morph, results) : proveConversion(input, results, { rules }));

  // what is said of the file itself is the same for every target, and is said once
  const everywhere = sharedBy(results);
  const lines = [`${result.file}: ${status}`, ...diagnosticLines(everywhere).map((line) => `  ${line}`)];
  const written: string[] = [];
  for (const [i, { target, note }] of shown.entries()) {
    const proof = proofs[i] ?? null;
    lines.push(`  ${targetName(target.target)}: ${madeWords(target)}${target.fidelity && target.status !== 'unsupported' ? `, fidelity ${target.fidelity.score}/100` : ''}${proof ? `, ${proofLine(proof, 'react')}` : ''}`);
    lines.push(...diagnosticLines(own(target, everywhere)).map((line) => `    ${line}`));
    if (proof) lines.push(...convertedLines(proof, ['react', target.target]).map((l) => `    ${l}`));
    lines.push(...usedLines(target.diagnostics), ...note);
    if (values.out) written.push(...writeResult(values.out, target.target, target));
  }
  lines.push(...writtenLines(values.out, written, results), ...nextLines(input, results, values));
  run.print({ ...result, status, targets: results.map((t, i) => ({ ...t, proof: proofs[i] ?? null })) }, lines);
  return status === 'unsupported' ? 2 : 0;
}

const same = (a: Diagnostic, b: Diagnostic): boolean => a.code === b.code && a.message === b.message && a.file === b.file && a.line === b.line;
const toSay = (t: TargetResult): Diagnostic[] => t.diagnostics.filter((d) => d.severity !== 'info');

function sharedBy([first, ...others]: TargetResult[]): Diagnostic[] {
  if (!first || !others.length) return [];
  return toSay(first).filter((d) => others.every((o) => toSay(o).some((x) => same(x, d))));
}

const own = (t: TargetResult, everywhere: Diagnostic[]): Diagnostic[] => toSay(t).filter((d) => !everywhere.some((e) => same(e, d)));

/** Assisted mode: a model-written result takes the place of the compiler's only when it passed every gate. */
async function assisted(input: string, target: TargetResult, options: Assist & Parameters<typeof compileFile>[1]): Promise<{ target: TargetResult; note: string[] }> {
  const { runRepair } = await import('../../ai/repair.js');
  const r: RepairResult = await runRepair(input, { ...options, target: target.target });
  // the attempts rejected before the accepted one, each with the gate that stopped it
  if (r.accepted) return { target: r.result, note: r.attempts.length > 1 ? ['    assisted mode attempts:', ...attemptLines(r)] : [] };
  if (r.skipped) return { target, note: [`    assisted mode: ${r.skipped}`] };
  return { target, note: r.triggered ? ["    assisted mode: no attempt passed every gate; the compiler's output is kept unchanged", ...attemptLines(r)] : [] };
}

/** What can be done about a file that was refused, for someone who does not know Morph yet. */
function nextLines(input: string, results: TargetResult[], values: Run['values']): string[] {
  const refused = results.filter((t) => t.status === 'unsupported');
  // a file that cannot be read has to be mended, and nothing else helps
  if (!refused.length || values.ai || refused.some((t) => t.diagnostics.some((d) => d.code === 'parse-error'))) return [];
  const web = refused.some((t) => t.target !== 'react-native');
  const ways: [string, string][] = [
    [`antheo-morph learn ${input}`, 'shows the smallest piece Morph refuses, for you or your agent to write a rule for'],
    ...(web && !values.bridge ? [['--bridge', 'mounts the React original in Vue, Svelte or Angular until then'] as [string, string]] : []),
  ];
  const wide = Math.max(...ways.map(([typed]) => typed.length));
  return ['What you can do:', ...ways.map(([typed, does]) => `  ${typed.padEnd(wide)}  ${does}`)];
}
