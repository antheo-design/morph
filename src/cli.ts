#!/usr/bin/env node
import { readArgs } from './cli/args.js';
import { commandHelp, generalHelp } from './cli/help.js';
import { check, type Command } from './cli/run.js';
import type { CommandName } from './cli/table.js';
import { cleanup } from './utils/cleanup.js';
import { errorMessage } from './utils/errors.js';
import { legible } from './utils/legible.js';
import { envSecrets, redact } from './ai/provider.js';
import { packageVersion } from './utils/version.js';

/** Each command is loaded when it is asked for: the compiler is large, and `--help` or a typing mistake needs none of it. */
const LOAD: Record<CommandName, () => Promise<{ command: Command }>> = {
  convert: () => import('./cli/commands/convert.js'),
  batch: () => import('./cli/commands/batch.js'),
  add: () => import('./cli/commands/add.js'),
  publish: () => import('./cli/commands/publish.js'),
  prove: () => import('./cli/commands/prove.js'),
  verify: () => import('./cli/commands/verify.js'),
  gate: () => import('./cli/commands/gate.js'),
  analyze: () => import('./cli/commands/analyze.js'),
  live: () => import('./cli/commands/live.js'),
  save: () => import('./cli/commands/save.js'),
  open: () => import('./cli/commands/open.js'),
  learn: () => import('./cli/commands/learn.js'),
  mcp: () => import('./cli/commands/mcp.js'),
};

async function main(argv: string[]): Promise<number> {
  const asked = readArgs(argv);
  if (asked.kind === 'version') {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }
  if (asked.kind === 'help') {
    process.stdout.write(asked.of ? commandHelp(asked.of) : generalHelp(packageVersion()));
    return asked.asked ? 0 : 1;
  }
  check(asked);
  const { command } = await LOAD[asked.command]();
  return command({
    ...asked,
    print: (data, text) => {
      // pictures are for the report folder: as JSON they would be megabytes of numbers
      const json = (): string => JSON.stringify(data, (key, value: unknown) => (key === 'png' ? undefined : value), 2);
      process.stdout.write(`${legible(asked.values.json ? json() : typeof text === 'string' ? text : text.join('\n'))}\n`);
    },
    note: (line) => void process.stderr.write(`${legible(line)}\n`),
  });
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch(async (error: unknown) => {
    process.stderr.write(`antheo-morph: ${legible(redact(errorMessage(error), envSecrets()))}\n`);
    await cleanup.runAll().catch(() => undefined);
    process.exitCode = 1;
  });
