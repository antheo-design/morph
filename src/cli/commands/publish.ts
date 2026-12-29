import { join } from 'node:path';
import { publishFolder, type PublishResult } from '../../registry/publish.js';
import { WEB_TARGETS } from '../../types.js';
import { folders, listed } from '../args.js';
import { theFolder, timeoutOf, type Command } from '../run.js';
import { counted } from '../words.js';

export const command: Command = async (run) => {
  const { values } = run;
  const targets = listed('target', values.target, WEB_TARGETS);
  const [include, exclude] = [folders(values.include), folders(values.exclude)];
  const result = await publishFolder(theFolder(run), {
    out: values.out ?? '',
    ...(targets ? { targets } : {}),
    ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
    ...(values.verify ? { verify: true } : {}),
    ...(include ? { include } : {}),
    ...(exclude ? { exclude } : {}),
    ...(values['no-typecheck'] ? { typecheck: false } : {}),
    ...timeoutOf(values['file-timeout']),
    ...(values.chrome ? { chrome: values.chrome } : {}),
    ...(values.json ? {} : { onProgress: (m: string) => process.stderr.write(`\r${m.slice(0, 78).padEnd(78)}`) }),
  });
  if (!values.json) process.stderr.write(`\r${''.padEnd(78)}\r`);
  run.print(result, publishLines(result));
  if (!result.registries.some((r) => r.items.length)) return 2;
  const failed = result.scorecard.components.some((c) => Object.values(c.targets).some((t) => t.verify && (t.verify.error || t.verify.lowestMatch < 0.99 || t.verify.leakFree === false || t.verify.pageErrors > 0)));
  return failed ? 3 : 0;
};

/** The scorecard's totals, what has no item, and where everything went. */
function publishLines(r: PublishResult): string[] {
  const card = r.scorecard;
  const lines = [`${counted(card.components.length, 'component file')} from ${card.folder}, published under ${r.out}`];
  for (const t of card.targets) {
    const row = card.totals[t];
    if (!row) continue;
    const shared = r.registries.find((x) => x.target === t)?.shared.length ?? 0;
    lines.push(`  ${t.padEnd(8)} clean ${row.counts.clean}  partial ${row.counts.partial}  unsupported ${row.counts.unsupported}  items ${row.published}${shared ? ` (+${shared} shared)` : ''}${row.verified ? `  verified ${row.verified.passed}/${row.verified.run}` : ''}`);
  }
  for (const c of card.components) {
    for (const t of card.targets) {
      const tc = c.targets[t];
      if (tc && !tc.published) lines.push(`  no item: ${c.file} on ${t}: ${tc.reason ?? tc.status}`);
      const v = tc?.verify;
      if (v) lines.push(`  verify ${c.file} on ${t}: ${v.error ?? `lowest match ${(v.lowestMatch * 100).toFixed(2)}%, ${v.leakFree === null ? 'leaks not measured' : v.leakFree ? 'no leaks' : 'leaks'}`}`);
    }
  }
  return [...lines, ...card.notes.map((n) => `  note: ${n}`), `  scorecard: ${join(r.out, 'SCORECARD.md')} and scorecard.json`];
}
