import type { Obligation, ProofReport } from '../form/proof-types.js';
import type { At } from '../form/types.js';
import { type FileProof, targetName } from './file.js';

/**
 * A proof as text for a terminal: the verdict first, then every difference with its place in both files, then what
 * could not be decided, then what the proof takes for granted or says nothing about.
 */
export function proofLines(proof: FileProof): string[] {
  const name = targetName(proof.target);
  const all = [...proof.reports, ...proof.used];
  const of = (verdict: Obligation['verdict']): [ProofReport, Obligation][] => all.flatMap((r) => r.obligations.filter((o) => o.verdict === verdict).map((o): [ProofReport, Obligation] => [r, o]));
  const [differs, open] = [of('differs'), of('open')];
  const outside = together(proof.reports.flatMap((r) => r.outside));
  const lines = [headline(proof, name)];
  for (const r of proof.reports) lines.push(`  ${r.component.padEnd(Math.max(...proof.reports.map((x) => x.component.length)))}  ${r.verdict.padEnd(7)}  ${tally(r)}`);
  if (differs.length) lines.push('', 'Not the same:', ...differs.flatMap((x) => row(x, name)));
  if (open.length) lines.push('', 'Not decided:', ...open.flatMap((x) => row(x, name)));
  if (outside.length) lines.push('', 'Taken for granted, or not looked at:', ...outside.map((s) => `  ${s}`));
  const { convert, read, prove } = proof.ms;
  lines.push('', `${convert ? `Converted in ${time(convert)}, read` : 'Read'} in ${time(read)}, compared in ${time(prove)}.`);
  return lines;
}

function headline({ file, verdict, problem, conversion }: FileProof, name: string): string {
  if (problem) return `OPEN: nothing was proved about ${file}. ${problem}`;
  // what the compiler said of its own output does not count for the proof, and somebody who reads both should not wonder
  const said = conversion && conversion !== 'clean' ? ` Morph calls this conversion ${conversion}.` : '';
  if (verdict === 'proved') return `PROVED: ${file} and its ${name} files do the same.${said}`;
  if (verdict === 'differs') return `DIFFERS: ${file} and its ${name} files do not do the same.${said}`;
  return `OPEN: not everything in ${file} could be compared with its ${name} files, so it is not proved.${said}`;
}

function tally({ obligations }: ProofReport): string {
  const count = (v: Obligation['verdict']): number => obligations.filter((o) => o.verdict === v).length;
  const [differs, open] = [count('differs'), count('open')];
  const rest = [differs && `${differs} ${differs === 1 ? 'is' : 'are'} not`, open && `${open} ${open === 1 ? 'is' : 'are'} not decided`].filter(Boolean);
  return `${count('proved')} of ${obligations.length} parts are the same${rest.length ? `, ${rest.join(', ')}` : ''}`;
}

function row([report, o]: [ProofReport, Obligation], name: string): string[] {
  const place = (at: At | null): string => (at ? `${at.file}:${at.line}` : 'nothing there');
  const wide = Math.max(name.length, 'React'.length);
  return [`  ${report.component}: ${sentence(o.reason ?? 'no reason was given.')}`, `    What has to hold: ${o.what}.`, `    ${'React'.padEnd(wide)}  ${place(o.react)}`, `    ${name.padEnd(wide)}  ${place(o.output)}`];
}

/** One line for sentences that only differ in the place they end with. */
function together(sentences: readonly string[]): string[] {
  const places = new Map<string, string[]>();
  for (const s of new Set(sentences)) {
    const [, text = s, place] = /^(.*\.) \(([^()]+:\d+)\)$/.exec(s) ?? [];
    places.set(text, [...(places.get(text) ?? []), ...(place ? [place] : [])]);
  }
  return [...places].map(([text, at]) => (at.length ? `${text} (${at.join(', ')})` : text));
}

const sentence = (s: string): string => s.replace(/^[a-z]/, (c) => c.toUpperCase());
const time = (ms: number): string => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
