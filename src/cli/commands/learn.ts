import { envSecrets, redact } from '../../ai/provider.js';
import { TARGETS } from '../../types.js';
import { MorphError } from '../../utils/errors.js';
import { listed } from '../args.js';
import { runLearn, runTeach } from '../learn.js';
import { modelOf, theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { values } = run;
  const targets = listed('target', values.target, TARGETS);
  if (values.rule !== undefined) {
    if (values.provider) throw new MorphError('bad-arguments', '--rule gives a rule that is written already, so --provider has nobody to ask.');
    const { result, lines } = await runTeach(theFile(run), theFile({ command: 'learn', input: values.rule }), targets ? { targets } : {});
    run.print(result, lines);
    return result.path === null ? 3 : 0;
  }
  const asked = values.provider === undefined ? {} : modelOf(values);
  const { result, lines } = await runLearn(theFile(run), { ...(targets ? { targets } : {}), ...asked, say: (line) => run.note(redact(line, envSecrets())) });
  run.print(result, lines);
  return !result.piece || result.kept || !values.provider ? 0 : 3;
};
