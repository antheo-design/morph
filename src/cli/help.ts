import { COMMANDS, commandNames, OPTIONS, specOf, type CommandName, type Flag, type OptionSpec } from './table.js';
import { wrapped } from './words.js';

const WIDTH = 110;

/** `--help`: what Morph is for, how to start, and one line for each command. */
export function generalHelp(version: string): string {
  const wide = Math.max(...commandNames.map((name) => name.length)) + 2;
  const groups = [...new Set(commandNames.map((name) => COMMANDS[name].group))];
  return `antheo-morph ${version}: React components to Vue 3, Svelte 5, Angular and React Native, compared with the original part by part.

Start here
  antheo-morph convert src/Card.tsx                    how it converts to Vue and Svelte; nothing is written
  antheo-morph convert src/Card.tsx --out morph-out    the same, and the files are written
  antheo-morph live src/Card.tsx                       React and Vue side by side in your browser, as you edit
${groups.map((group) => `\n${group}\n${commandNames.filter((name) => COMMANDS[name].group === group).map((name) => `  ${name.padEnd(wide)}${specOf(name).short}\n`).join('')}`).join('')}
Targets
  vue, svelte      the usual two
  angular          ask for it with --target; it needs the optional @angular packages
  react-native     experimental: ask for it with --target, and expect more of the code to need a hand

What a result is called
  clean            everything was converted, and every check passed
  partial          it was converted, and the warnings say what is different
  unsupported      some of it could not be converted; the reason and the line are named

"antheo-morph <command> --help" shows what a command takes, with examples.
Everything runs on this computer. Only --ai and learn --provider (the model you name), --fonts (Google Fonts) and add (the
address you give) use the network.
`;
}

/** `<command> --help`: its uses, its options and what its exit codes mean. */
export function commandHelp(name: CommandName): string {
  const { usage, about, takes, needs = [], withAi = [], exits, examples } = specOf(name);
  const flags = Object.keys(takes) as Flag[];
  const written = (flag: Flag): string => {
    const spec: OptionSpec = OPTIONS[flag];
    return `--${flag}${spec.value ? ` <${spec.value}>` : ''}`;
  };
  // an option with a long value has its text on the next line, so that one does not push all the others to the right
  const wide = Math.min(24, Math.max(...flags.map((flag) => written(flag).length)));
  const options = flags.map((flag) => {
    const own = takes[flag];
    const text = `${needs.includes(flag) ? 'needed: ' : ''}${withAi.includes(flag) && flag !== 'out' ? 'with --ai: ' : ''}${typeof own === 'string' ? own : OPTIONS[flag].help}`;
    const indent = ' '.repeat(wide + 4);
    const head = written(flag);
    return `  ${head.length > wide ? `${head}\n${indent}` : `${head.padEnd(wide)}  `}${wrapped(text, WIDTH - wide - 4, indent)}`;
  });
  return `antheo-morph ${name}: ${specOf(name).short}

Usage
${usage.map((u) => `  antheo-morph ${name} ${u}${/--/.test(u) && name !== 'gate' && name !== 'publish' ? '' : ' [options]'}`).join('\n')}

${about.map((a) => wrapped(a, WIDTH, '')).join('\n\n')}

Options
${options.join('\n')}

Exit codes
  ${wrapped(`${exits}${/\b1: /.test(exits) ? '' : ' 1: an error, such as a file that is not there.'}`, WIDTH, '  ')}

Examples
${examples.map((e) => `  antheo-morph ${name} ${e}`).join('\n')}
`;
}
