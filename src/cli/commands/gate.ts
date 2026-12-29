import { gateLines, runGate } from '../../gate.js';
import { WEB_TARGETS } from '../../types.js';
import { MorphError } from '../../utils/errors.js';
import { listed } from '../args.js';
import { renderOptionsOf, scriptOf, theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { values } = run;
  const targets = listed('target', values.target, WEB_TARGETS);
  const target = targets?.[0];
  if (!target || targets.length !== 1) throw new MorphError('bad-arguments', 'gate needs exactly one --target: vue, svelte or angular.');
  const how = { target, ...renderOptionsOf(values), ...scriptOf(values) };
  const result = await runGate(theFile(run), values.candidate ?? [], how);
  run.print(result, gateLines(result));
  return result.passed ? 0 : 3;
};
