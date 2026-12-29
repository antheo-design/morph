import { analyzeFile } from '../../analyze.js';
import { counted } from '../words.js';
import { diagnosticLine } from '../format.js';
import { theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const result = analyzeFile(theFile(run));
  const errors = result.diagnostics.filter((d) => d.severity === 'error');
  run.print(result, [
    result.file,
    `  components: ${result.components.map((c) => c.name).join(', ') || '(none)'}`,
    `  hooks: ${result.hooks.join(', ') || '(none)'}`,
    `  local files: ${result.graph.length}`,
    `  diagnostics: ${result.diagnostics.length} (${counted(errors.length, 'error')})`,
    ...errors.map((d) => `    ${diagnosticLine(d)}`),
  ]);
  return 0;
};
