import { runMcpServer } from '../../mcp/server.js';
import type { Command } from '../run.js';

/** Standard output is the protocol's from here on: nothing else may be printed. */
export const command: Command = async ({ values }) => {
  await runMcpServer(values.root ? { root: values.root } : {});
  return 0;
};
