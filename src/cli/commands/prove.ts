import { statSync } from 'node:fs';
import type { FormSource } from '../../form/types.js';
import { PROOF_TARGETS } from '../../proof/index.js';
import { listed, oneOf } from '../args.js';
import { runProve, runProveFile } from '../proof.js';
import { theFile, type Command } from '../run.js';

/** Every framework a file can be read from. */
const WRITTEN_IN: readonly FormSource[] = ['react', 'vue', 'svelte', 'angular', 'react-native'];

export const command: Command = async (run) => {
  const input = theFile(run);
  const [folder, second] = run.others;
  // a React file by itself, or with a folder of converted files: each target is converted, or read from the folder
  if ((folder === undefined && /\.[jt]sx$/.test(input)) || (folder !== undefined && second === undefined && statSync(folder, { throwIfNoEntry: false })?.isDirectory())) {
    const targets = listed('target', run.values.target, PROOF_TARGETS);
    const { result, lines } = await runProveFile(input, { ...(folder === undefined ? {} : { folder }), targets });
    run.print(result, lines);
    return result.every((p) => p.verdict === 'proved') ? 0 : 3;
  }
  const framework = oneOf('target', 'prove', run.values.target, WRITTEN_IN);
  for (const file of run.others) theFile({ command: 'prove', input: file });
  const { result, lines } = await runProve(input, run.others, framework ? { framework } : {});
  run.print(result, lines);
  return result.verdict === 'proved' ? 0 : 3;
};
