import { resolve } from 'node:path';
import type { RepairResult } from '../../ai/repair.js';
import { WEB_TARGETS } from '../../types.js';
import { counted } from '../words.js';
import { runVerify } from '../../verify/runner.js';
import { listed } from '../args.js';
import { attemptLines, verifyLines, writeResult } from '../format.js';
import { modelOf, renderOptionsOf, scriptOf, theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { values } = run;
  const targets = listed('target', values.target, WEB_TARGETS);
  const [render, given] = [renderOptionsOf(values), scriptOf(values)];
  const model = values.ai ? modelOf(values) : null;
  const input = theFile(run);
  const result = await runVerify(input, { ...render, ...given, ...(values.unmount ? { unmount: true } : {}), ...(values.fonts ? { fonts: true } : {}), ...(targets ? { targets } : {}), ...(values['report-dir'] ? { reportDir: values['report-dir'] } : {}) });
  const lines = verifyLines(result);
  const { discoveredSteps: found } = result;
  if (found) lines.splice(1, 0, `  auto-steps: ${counted(found.length, 'step')} discovered on the React page${found.length ? `: ${found.map((s) => s.name).join(', ')}` : ''}`);

  let lowest = result.minMatch;
  const repairs: RepairResult[] = [];
  if (model && result.minMatch < 0.99) {
    // assisted mode for each target under 99% on its own; the run passes only if every target ends at 99% or more
    lowest = 1;
    const { runRepair } = await import('../../ai/repair.js');
    // it replays the very script that was compared, discovered or given
    const script = given.steps ?? found;
    for (const target of new Set(result.comparisons.map((c) => c.target))) {
      const own = Math.min(...result.comparisons.filter((c) => c.target === target).map((c) => c.match));
      if (own >= 0.99) {
        lowest = Math.min(lowest, own);
        continue;
      }
      const r = await runRepair(input, { target, ...model, verify: true, verifyOptions: { ...render, ...(script?.length ? { steps: script } : {}) } });
      repairs.push(r);
      lowest = Math.min(lowest, r.accepted ? (r.finalScore ?? 0) : own);
      lines.push(`  ${target} assisted mode: ${r.accepted ? `a model-written result passed every gate (lowest match ${((r.finalScore ?? 0) * 100).toFixed(2)}%); status assisted` : r.skipped ? r.skipped : r.triggered ? "no attempt passed every gate; the compiler's output is kept unchanged" : 'not started (the output already passes the browser gate)'}`, ...attemptLines(r));
      if (r.accepted && values.out) writeResult(values.out, target, r);
    }
    if (values.out && repairs.some((r) => r.accepted)) lines.push(`  assisted files written to ${resolve(values.out)}`);
  }
  run.print(repairs.length ? { ...result, repairs } : result, lines);
  // a target that leaves running what React does not fails the run, like a low match does
  const leaks = (result.leaks ?? []).some((l) => l.framework !== 'react' && !l.clean) || result.diagnostics.some((d) => d.code === 'unmount-failed');
  return lowest >= 0.99 && !leaks ? 0 : 3;
};
