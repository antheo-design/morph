import { parseArgs } from 'node:util';
import { MorphError } from '../utils/errors.js';
import { commandNames, isCommand, OPTIONS, specOf, takersOf, type CommandName, type Flag, type OptionSpec, type Values } from './table.js';
import { joined, nearest } from './words.js';

export type Asked =
  | { kind: 'help'; of: CommandName | null; asked: boolean }
  | { kind: 'version' }
  | { kind: 'run'; command: CommandName; input: string; others: string[]; values: Values };

const wrong = (message: string): MorphError => new MorphError('bad-arguments', message);
const flags = Object.keys(OPTIONS) as Flag[];
const isFlag = (name: string): name is Flag => Object.hasOwn(OPTIONS, name);

/** What was typed after `antheo-morph`, or an error that says what is wrong with it and what was likely meant. */
export function readArgs(argv: readonly string[]): Asked {
  const options = Object.fromEntries(flags.map((flag) => {
    const spec: OptionSpec = OPTIONS[flag];
    return [flag, { type: spec.value ? ('string' as const) : ('boolean' as const), ...(spec.many ? { multiple: true } : {}) }];
  }));
  // the checks are made here and not by parseArgs, whose words are about code and not about commands
  const { tokens } = parseArgs({ args: [...argv], allowPositionals: true, strict: false, tokens: true, options: { ...options, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  const words = tokens.flatMap((k) => (k.kind === 'positional' ? [k.value] : []));
  const given = tokens.flatMap((k) => (k.kind === 'option' ? [k] : []));
  const has = (name: string): boolean => given.some((g) => g.name === name);

  let [command, ...rest] = words;
  // "help convert" and "convert --help" are the same question
  const asking = command === 'help';
  if (asking) [command, ...rest] = rest;
  if (command !== undefined && !isCommand(command)) {
    const meant = nearest(command, commandNames);
    if (/\.(tsx|jsx|vue|svelte|morph)$/.test(command)) throw wrong(`Say what to do with ${command}, such as "antheo-morph convert ${command}".`);
    throw wrong(`There is no command "${command}".${meant ? ` Did you mean "${meant}"?` : ` The commands are ${joined(commandNames)}.`}`);
  }
  if (has('version') && !command) return { kind: 'version' };
  if (asking || has('help') || command === undefined) return { kind: 'help', of: command ?? null, asked: asking || has('help') };

  const values: Record<string, string | boolean | string[]> = {};
  for (const { name, rawName, value, inlineValue } of given) {
    if (!isFlag(name)) {
      const takes = Object.keys(specOf(command).takes);
      const meant = rawName.startsWith('--') ? (nearest(name, takes) ?? nearest(name, flags)) : null;
      throw wrong(`Unknown option ${rawName}.${meant ? ` Did you mean --${meant}?` : ` "antheo-morph ${command} --help" lists what ${command} takes.`}`);
    }
    if (specOf(command).takes[name] === undefined) throw wrong(`--${name} applies to ${joined(takersOf(name))}, not ${command}.`);
    const spec: OptionSpec = OPTIONS[name];
    if (!spec.value) {
      if (value !== undefined) throw wrong(`--${name} takes no value.`);
      values[name] = true;
      continue;
    }
    // `--out --json`: what follows is the next option, and not a folder with that name
    if (value === undefined || (!inlineValue && value.startsWith('--'))) throw wrong(`--${name} needs a value: --${name} <${spec.value}>.`);
    if (spec.many) (values[name] = (values[name] as string[] | undefined) ?? []).push(value);
    else values[name] = value;
  }
  const { withAi = [] } = specOf(command);
  if (!values.ai) for (const flag of withAi) if (values[flag] !== undefined) throw wrong(`--${flag} does something in ${command} only together with --ai.`);

  const [input, ...others] = rest;
  if (command === 'mcp') {
    if (input !== undefined) throw wrong('mcp takes no file: --root names the folder it serves.');
  } else if (input === undefined) throw wrong(`${command} needs ${NEEDS[command]}: antheo-morph ${command} ${specOf(command).usage[0]}`);
  if (others.length && command !== 'prove') throw wrong(`${command} takes one ${command === 'batch' || command === 'publish' ? 'folder' : 'file'} at a time, and "${others[0]}" is another.${command === 'convert' ? ' batch converts a whole folder.' : ''}`);
  for (const flag of specOf(command).needs ?? []) {
    const spec: OptionSpec = OPTIONS[flag];
    const own = specOf(command).takes[flag];
    if (values[flag] === undefined) throw wrong(`${command} needs --${flag} <${spec.value}>: ${typeof own === 'string' ? own : spec.help}.`);
  }
  return { kind: 'run', command, input: input ?? '', others, values: values as Values };
}

const NEEDS: Record<Exclude<CommandName, 'mcp'>, string> = {
  convert: 'a file', batch: 'a folder', add: 'an address or a file', publish: 'a folder', prove: 'a file', verify: 'a file', gate: 'a file', analyze: 'a file', live: 'a file', save: 'a file', open: 'a .morph file', learn: 'a file',
};

/** A list typed with commas or spaces: PowerShell makes `--target vue,svelte` into "vue svelte" when it is not quoted. */
export function listed<T extends string>(flag: Flag, value: string | undefined, allowed: readonly T[]): T[] | undefined {
  if (value === undefined) return undefined;
  const parts = [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  if (!parts.length) throw wrong(`--${flag} needs a value: ${joined(allowed, 'or')}.`);
  return parts.map((part) => {
    const word = allowed.find((a) => a === part);
    if (word !== undefined) return word;
    const meant = nearest(part, allowed);
    throw wrong(`Unknown value "${part}" for --${flag}.${meant ? ` Did you mean ${meant}?` : ''} It takes ${joined(allowed, 'or')}.`);
  });
}

/** The one value of a list that may hold only one, or undefined when the option was not given. */
export function oneOf<T extends string>(flag: Flag, command: CommandName, value: string | undefined, allowed: readonly T[]): T | undefined {
  const all = listed(flag, value, allowed);
  if (all && all.length > 1) throw wrong(`${command} takes one --${flag}: ${joined(allowed, 'or')}.`);
  return all?.[0];
}

/** Folder names with commas between them; a name can hold a space. */
export const folders = (value: string | undefined): string[] | undefined => value?.split(',').map((s) => s.trim()).filter(Boolean);
