import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { readFolderList, runBatch, summarizeReport } from '../../batch.js';
import { TARGETS, type BatchReport, type Target } from '../../types.js';
import { folders, listed } from '../args.js';
import { problemLine, rulesFor } from '../learn.js';
import { compileOptionsOf, modelOf, renderOptionsOf, theFolder, timeoutOf, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { values } = run;
  const targets = listed('target', values.target, TARGETS);
  const timeout = timeoutOf(values['file-timeout']);
  // a refused web target is offered to the model, and kept only when it passes every gate
  const assist = values.ai ? { assist: { ...modelOf(values), verifyOptions: renderOptionsOf(values) } } : {};
  const include = values.corpus !== undefined ? readFolderList(values.corpus) : folders(values.include);
  const exclude = folders(values.exclude);
  const input = theFolder(run);
  const { rules, problems } = await rulesFor(input, true);
  for (const p of problems) run.note(problemLine(p));
  const options = { ...(rules.length ? { rules } : {}), ...(include ? { include } : {}), ...(exclude ? { exclude } : {}), ...(targets ? { targets } : {}), ...(values.out ? { outDir: values.out } : {}), ...compileOptionsOf(values), ...timeout, ...assist };
  const report = await runBatch(input, options, values.json ? undefined : (done, total, file) => process.stderr.write(`\r${done}/${total} ${file.slice(-60).padEnd(60)}`));
  if (!values.json) process.stderr.write('\n');
  if (values.report) writeFileSync(resolve(values.report), `${JSON.stringify(report, null, 2)}\n`);
  // small enough for git: one line per file, so a re-run shows as a readable diff
  if (values.summary) {
    const { entries, ...head } = summarizeReport(report);
    const lines = entries.map((e) => `    ${JSON.stringify(e)}`).join(',\n');
    writeFileSync(resolve(values.summary), `${JSON.stringify(head, null, 2).replace(/\n}$/, ',')}\n  "entries": [\n${lines}\n  ]\n}\n`);
  }
  run.print(report, [...batchLines(report, targets ?? TARGETS), ...(values.out ? [`written to ${resolve(values.out)}`] : [])]);
  return 0;
};

type Counts = { clean: number; partial: number; unsupported: number; bridged?: number; assisted?: number };

function batchLines({ totals, skippedTargets = [], topCauses }: BatchReport, asked: readonly Target[]): string[] {
  if (!totals.files) return ['0 files: there is no .tsx or .jsx file in this folder.'];
  const row = (name: string, c: Counts): string => {
    const cell = (what: string, n: number | undefined): string => (n === undefined ? '' : `  ${what} ${String(n).padStart(4)}`);
    return `  ${name.padEnd(13)}${cell('clean', c.clean).slice(1)}${cell('partial', c.partial)}${cell('unsupported', c.unsupported)}${cell('bridged', c.bridged)}${cell('assisted', c.assisted)}`;
  };
  // a target the run left out (Angular without its optional packages) is one line that says so, not a row of zeros
  const leftOut = new Map(skippedTargets.map((s) => [s.target, s.reason]));
  const ran = asked.filter((target) => !leftOut.has(target));
  return [
    `${totals.files} files`,
    ...ran.map((target) => row(target, totals.byTarget[target])),
    ...(ran.length > 1 ? [row(leftOut.size ? 'all that ran' : 'all targets', totals.allTargets)] : []),
    ...[...leftOut].map(([target, reason]) => `  ${target.padEnd(13)} ${reason}`),
    `  output failing its compiler: ${ran.map((target) => `${target} ${totals.validationFailures[target]}`).join(', ')}`,
    ...(topCauses.length ? ['top causes:', ...topCauses.slice(0, 12).map((c) => `  ${String(c.files).padStart(4)} files  [${c.severity}] ${c.code}`)] : []),
  ];
}
