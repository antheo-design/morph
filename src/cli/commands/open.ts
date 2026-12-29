import { runOpen } from '../morph-file.js';
import { theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { out, overwrite } = run.values;
  const { result, lines } = await runOpen(theFile(run), { ...(out ? { out } : {}), ...(overwrite ? { overwrite } : {}) });
  run.print(result, lines);
  return 0;
};
