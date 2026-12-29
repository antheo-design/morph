import { runSave } from '../morph-file.js';
import { theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { result, lines } = await runSave(theFile(run), run.values.out ? { out: run.values.out } : {});
  run.print({ ...result, text: undefined }, lines);
  return result.path === null ? 2 : 0;
};
