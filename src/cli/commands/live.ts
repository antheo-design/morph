import { listed } from '../args.js';
import { LIVE_TARGETS, runLive } from '../live.js';
import { jsonObject, portOf, theFile, type Command } from '../run.js';

export const command: Command = async (run) => {
  const { values } = run;
  const targets = listed('target', values.target, LIVE_TARGETS);
  const ended = new AbortController();
  const end = (): void => ended.abort();
  const options = {
    ...(targets ? { targets } : {}),
    ...(values.export ? { exportName: values.export } : {}),
    ...(values.props ? { props: jsonObject('props', values.props) } : {}),
    ...portOf(values.port),
    ...(values.phone === undefined ? {} : { phone: values.phone }),
  };
  const input = theFile(run);
  process.once('SIGINT', end).once('SIGTERM', end);
  await runLive(input, { ...options, say: (line) => run.print(null, line), signal: ended.signal });
  return 0;
};
