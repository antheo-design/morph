import type { StepComparison, UnmountLeaks, VerifyResult } from '../types.js';
import { describeLeaks } from '../verify/leaks.js';

/** One line per framework for what an unmount left running (`verify --unmount`). */
export function leakLine(l: UnmountLeaks): string {
  const own = l.framework === 'react' ? l : l.beyondReact;
  if (l.clean) return `  unmount ${l.framework.padEnd(7)} leaves nothing${l.framework === 'react' ? '' : ' that React does not'}`;
  if (!own) return `  unmount ${l.framework.padEnd(7)} not compared (React could not be measured)`;
  return `  unmount ${l.framework.padEnd(7)} leaves running${l.framework === 'react' ? '' : ' (beyond React)'}: ${describeLeaks(own)}`;
}

/** The lines for one scripted step (`verify --steps`): its match, what changed, a failure, and each differing DOM fact. */
export function stepLines(c: StepComparison): string[] {
  const changed = c.changedMatch === null ? (c.changedInReact ? '' : '  (React shows no change)') : `, changed region ${(c.changedMatch * 100).toFixed(2)}%`;
  return [
    `  step ${String(c.index + 1).padStart(2)} ${c.step} ${c.target.padEnd(7)} ${(c.match * 100).toFixed(2)}% match${changed}${c.failure ? `  FAILED: ${c.failure}` : ''}`,
    ...c.state.map((m) => `    ${m.fact}: React ${m.react ?? 'missing'}, ${c.target} ${m.actual ?? 'missing'}`),
  ];
}

/** The text `verify` prints for a result: states, totals, steps, unmount leaks, diagnostics and the report path. */
export function verifyLines(result: VerifyResult): string[] {
  return [
    `${result.file} · ${result.exportName}`,
    ...result.comparisons.map((c) => `  ${c.state.padEnd(6)} ${c.target.padEnd(7)} ${(c.match * 100).toFixed(2)}% match${c.changedFromIdle === false ? '  (no visible change from idle)' : ''}`),
    `  lowest ${(result.minMatch * 100).toFixed(2)}% · ${result.blocked.length} blocked request(s) · ${result.pageErrors.length} page error(s)`,
    ...(result.steps ?? []).flatMap(stepLines),
    ...(result.leaks ?? []).map(leakLine),
    ...result.diagnostics.map((d) => `  [${d.severity}] ${d.code}: ${d.message}`),
    ...(result.reportPath ? [`  report: ${result.reportPath}`] : []),
  ];
}
