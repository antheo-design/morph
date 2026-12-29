/**
 * Every command and every option of `antheo-morph`, in one place. What a command takes, what `--help` says of it, which
 * mistakes are caught and what is suggested instead all come from here, so none of them can say something else.
 * It holds no code of the compiler: `--help` and a typing mistake are answered without loading it.
 */
export const REACT_NATIVE = 'react-native';
export const WEB_NAMES = ['vue', 'svelte', 'angular'] as const;
export const TARGET_NAMES = [...WEB_NAMES, REACT_NATIVE] as const;

export interface OptionSpec {
  /** what stands after it, for an option that takes a value */
  value?: string;
  /** it can be given more than once */
  many?: true;
  /** what it does, where a command does not say it in words of its own */
  help: string;
}

export const OPTIONS = {
  target: { value: 'names', help: '' },
  out: { value: 'folder', help: '' },
  json: { help: 'print the whole result as JSON, for scripts and agents' },
  overwrite: { help: 'replace files that are there with other contents' },
  'no-typecheck': { help: "leave out the strict type check of the output (each framework's own compiler still runs)" },
  'no-proof': { help: 'leave out the comparison with the original file, part by part' },
  'no-web-view': { help: 'React Native: refuse what cannot be native, instead of running it in a labelled web view' },
  'ios-filters': { help: "React Native: the app turns on React Native's newer filters, with which iOS draws blur() on any box" },
  'own-build': { help: 'React Native: the app is built by you and not opened in Expo Go, so that Web Audio plays' },
  bridge: { help: 'where the compiler refuses a Vue, Svelte or Angular target, write a thin wrapper that mounts the React original (status bridged; the project then needs react and react-dom)' },
  'extract-ui': { help: "slice the component from its app first: what it reads from a router, a store or a server action becomes props, listed in <Component>.contract.ts (never clean)" },
  fonts: { help: 'fetch the files of next/font/google fonts from Google Fonts and write them with the output' },
  'file-timeout': { value: 'ms', help: 'the longest one file may take (default 180000); a slower one is reported as compile-timeout' },
  include: { value: 'a,b', help: 'only these sub-folders' },
  exclude: { value: 'a,b', help: 'all but these sub-folders' },
  corpus: { value: 'folders.json', help: 'the sub-folders to take, as a JSON list' },
  report: { value: 'file.json', help: 'write the whole report there' },
  summary: { value: 'file.json', help: 'write a short report there, one line for each file, made to be kept in git' },
  export: { value: 'Name', help: 'which component of the file, when it has more than one' },
  props: { value: 'json', help: `the props to show it with, such as '{"label":"Hi"}'` },
  states: { value: 'idle,hover,active', help: 'the states to compare (default: all three)' },
  steps: { value: 'steps.json', help: "a list of the user's actions (click, hover, focus, type, press, leave, wait); each is followed by a picture that is compared" },
  'auto-steps': { help: 'find such a list by trying the switches, tabs, buttons, fields and sliders of the React page' },
  unmount: { help: 'also remove each component, and report the timers, listeners and frames it leaves running and React does not' },
  'report-dir': { value: 'folder', help: 'write the pictures and a page that shows them there' },
  chrome: { value: 'path', help: 'the Chrome to use (default: the one that is installed)' },
  ai: { help: "assisted mode: where a conversion is not clean, send the component's source to the model you name, at most 3 times. What it writes is kept only when it passes the compiler, the type check, the browser and the unmount check" },
  provider: { value: 'name', help: 'who is asked (default anthropic): anthropic, openai, gemini, openrouter or xai with your API key in ANTHROPIC_API_KEY and so on, ollama without one, or claude-cli, codex-cli, gemini-cli: your own installed program, with its own sign-in' },
  model: { value: 'id', help: "the model (default: the provider's usual one)" },
  rule: { value: 'rule.json', help: 'judge the rule in this file, which you or your agent wrote' },
  candidate: { value: 'file', many: true, help: 'a file to judge; once for each file. It takes the place of the output file with the same name' },
  'base-url': { value: 'https://...', help: 'where the registry will be served from; shared files are then named by that address' },
  verify: { help: 'also compare every clean component with React in Chrome and put the result in the scorecard' },
  port: { value: 'n', help: 'the port to listen on (default: a free one)' },
  phone: { value: 'folder', help: 'also write it as an Expo app there, and let a phone on the same network join with a code (experimental)' },
  root: { value: 'folder', help: 'every path must be inside it (default: this folder)' },
} as const satisfies Record<string, OptionSpec>;

export type Flag = keyof typeof OPTIONS;
/** The options of one run, as they were typed. */
export type Values = { -readonly [F in Flag]?: (typeof OPTIONS)[F] extends { many: true } ? string[] : (typeof OPTIONS)[F] extends { value: string } ? string : boolean };

export interface CommandSpec {
  group: 'Convert' | 'Check' | 'See and keep' | 'Agents and rules';
  /** what stands after the command, for each way to use it */
  usage: readonly string[];
  /** one line, for the list of commands */
  short: string;
  about: readonly string[];
  /** its options; a text says what the option is here, `true` leaves it at the usual one */
  takes: Partial<Record<Flag, string | true>>;
  /** options it cannot do without */
  needs?: readonly Flag[];
  /** options that do something only with `--ai` */
  withAi?: readonly Flag[];
  /** what its exit codes mean, beside 1 for an error */
  exits: string;
  examples: readonly string[];
  /** the frameworks `--target` takes; the first are the usual ones */
  targets?: readonly string[];
}

const RENDER = { export: true, props: true, states: true, steps: true, chrome: true } as const;
const ASSIST = { ai: true, provider: true, model: true } as const;
const PHONE = { 'no-web-view': true, 'ios-filters': true, 'own-build': true } as const;
const NAMED = 'vue, svelte and angular';

export const COMMANDS = {
  convert: {
    group: 'Convert',
    usage: ['<file.tsx>', '<file.vue | file.svelte | component.ts>', '<file.morph>'],
    short: 'one component to Vue, Svelte, Angular or React Native',
    about: [
      'Converts a component and the local files it imports, checks the output with the real compiler and type checker of each framework, and compares it with the original part by part. Without --out it only says how it went.',
      'A Vue, Svelte or Angular file works too, and can also become React.',
    ],
    takes: { target: 'vue, svelte, angular, react-native; for a file that is not React also react (default vue,svelte)', out: 'write the files there, in one folder for each target', 'no-typecheck': true, 'no-proof': true, bridge: true, 'extract-ui': true, fonts: true, ...PHONE, ...ASSIST, ...RENDER, json: true },
    withAi: ['provider', 'model', 'export', 'props', 'states', 'steps', 'chrome'],
    exits: '0: converted, clean or partial. 2: a target is unsupported.',
    examples: ['src/Card.tsx', 'src/Card.tsx --target vue,svelte,angular --out morph-out', 'src/Card.tsx --target react-native --out phone', 'Card.vue --target react,svelte --out morph-out'],
    targets: [...TARGET_NAMES, 'react'],
  },
  batch: {
    group: 'Convert',
    usage: ['<folder>'],
    short: 'every component in a folder, with a count of clean, partial and unsupported',
    about: ['Converts every .tsx and .jsx file in a folder and counts how it went for each target, with the most frequent causes. One file that fails or takes too long never stops the others.'],
    takes: { target: 'vue, svelte, angular, react-native (default: all of them)', out: 'write the files there, in one folder for each target', include: true, exclude: true, corpus: true, report: true, summary: true, 'no-typecheck': true, 'file-timeout': true, bridge: true, 'extract-ui': true, fonts: true, ...PHONE, ...ASSIST, states: true, chrome: true, json: true },
    withAi: ['provider', 'model', 'states', 'chrome'],
    exits: '0: the folder was gone through, whatever the counts are.',
    examples: ['src/components --target vue', 'src/components --out morph-out --report report.json'],
    targets: TARGET_NAMES,
  },
  add: {
    group: 'Convert',
    usage: ['<https address | item.json>'],
    short: 'a shadcn-style registry item, converted into this project',
    about: [
      'Fetches a registry item and the items it depends on, converts them, and writes them where the project keeps its components. Nothing is written when a file is there with other contents or when a file cannot be converted. The npm install line is printed and never run.',
    ],
    takes: { target: "vue, svelte or angular (default: what this project's package.json says)", out: "the folder to write in (default: where the project's @/* alias points)", overwrite: true, 'no-typecheck': true, bridge: true, ...ASSIST, json: true },
    withAi: ['provider', 'model'],
    exits: '0: written. 2: a file cannot be converted.',
    examples: ['https://ui.shadcn.com/r/styles/new-york-v4/checkbox.json', './card.json --target svelte --out src/lib'],
    targets: WEB_NAMES,
  },
  publish: {
    group: 'Convert',
    usage: ['<folder> --out <folder>'],
    short: 'a folder of React components as a registry for each framework',
    about: ['Converts a folder and writes a shadcn-style registry for each target, with a scorecard that says what is clean, partial and unsupported. A component that cannot be converted gets no item.'],
    takes: { out: 'where the registries and the scorecard go', target: `${NAMED} (default: all three)`, 'base-url': true, verify: true, include: true, exclude: true, 'no-typecheck': true, 'file-timeout': true, chrome: true, json: true },
    needs: ['out'],
    exits: '0: items were written. 2: none was. 3: with --verify, a component does not match or leaves something running.',
    examples: ['src/components --out registry', 'src/components --out registry --target vue --base-url https://example.com/r --verify'],
    targets: WEB_NAMES,
  },
  prove: {
    group: 'Check',
    usage: ['<file.tsx> [folder of converted files]', '<file> <file in another framework> [more files]'],
    short: 'compare a component with its conversion, without a browser',
    about: [
      'Matches every piece of state, handler, effect and markup of a component with the same one in another framework, whoever wrote it: Morph, a person or a model. What is not the same is named with its place on both sides; what could not be decided is never called proved. It runs nothing and writes nothing.',
      'With a React file alone it is converted in memory first, and each target is proved.',
    ],
    takes: { target: `for a React file alone or a folder: ${NAMED} (default: all three). For files: what the others are written in, when their names do not tell`, json: true },
    exits: '0: every part is proved. 3: not every part.',
    examples: ['src/Card.tsx', 'src/Card.tsx morph-out', 'src/Card.tsx vue/Card.vue'],
    targets: ['react', ...TARGET_NAMES],
  },
  verify: {
    group: 'Check',
    usage: ['<file.tsx>'],
    short: 'compare the picture with React in Chrome, pixel by pixel',
    about: ['Shows the React original and each conversion in a closed-off Chrome and compares them at rest, hovered, pressed, and after every step of a script.'],
    takes: { target: `${NAMED} (default vue,svelte)`, ...RENDER, 'auto-steps': true, unmount: true, fonts: true, 'report-dir': true, ...ASSIST, out: 'with --ai: write what a model wrote and every check passed', json: true },
    withAi: ['provider', 'model', 'out'],
    exits: '0: every target matches 99% or more. 3: one does not, or leaves something running.',
    examples: ['src/Switch.tsx --auto-steps --unmount', `src/Card.tsx --props '{"title":"Hi"}' --report-dir morph-report`],
    targets: WEB_NAMES,
  },
  gate: {
    group: 'Check',
    usage: ['<file.tsx> --candidate <file> --target <name>'],
    short: 'judge files that you or an agent wrote, with the same four checks',
    about: ["Puts files you wrote through the target's compiler, the strict type check, the comparison with React in Chrome (99% in every state and step) and the check of what is left running."],
    takes: { candidate: true, target: 'vue, svelte or angular: what the files are written for', ...RENDER, 'auto-steps': true, unmount: 'accepted, and always on here', json: true },
    needs: ['candidate', 'target'],
    exits: '0: all four pass. 3: one fails. 1: a check could not run.',
    examples: ['src/Card.tsx --candidate Card.vue --target vue --auto-steps'],
    targets: WEB_NAMES,
  },
  analyze: {
    group: 'Check',
    usage: ['<file.tsx>'],
    short: 'what a component is made of',
    about: ['Lists the components, props, hooks, imports and web features of a file, without converting it.'],
    takes: { json: true },
    exits: '0: read.',
    examples: ['src/Card.tsx --json'],
  },
  live: {
    group: 'See and keep',
    usage: ['<file.tsx>'],
    short: 'every version side by side in your browser, as you edit',
    about: ['Shows the component in React and in each target on one page, on this computer only. Save the file and every version changes in place; what you do in one version the others follow, so typed text, open menus and counts stay. Ctrl+C ends it.'],
    takes: { target: 'vue, svelte, angular, or several (default vue)', export: true, props: true, port: true, phone: true },
    exits: '0: ended by you.',
    examples: ['src/Switch.tsx', 'src/Switch.tsx --target vue,svelte,angular', 'src/Switch.tsx --phone ./switch-phone'],
    targets: [...WEB_NAMES, 'react'],
  },
  save: {
    group: 'See and keep',
    usage: ['<file.tsx>'],
    short: 'a component and all it imports as one .morph file',
    about: ['Keeps a React component and the local files it imports in one file, beside it or at --out. That file converts to every target without the project it came from.'],
    takes: { out: 'the .morph file, or a folder that exists', json: true },
    exits: '0: saved. 2: it cannot be kept exactly.',
    examples: ['src/Card.tsx', 'src/Card.tsx --out Card.morph'],
  },
  open: {
    group: 'See and keep',
    usage: ['<file.morph>'],
    short: 'what is in a .morph file, or the React project in it',
    about: ['Says what a .morph file holds. With --out it is written there as an ordinary React project.'],
    takes: { out: 'write it there as React', overwrite: true, json: true },
    exits: '0: read.',
    examples: ['Card.morph', 'Card.morph --out card'],
  },
  learn: {
    group: 'Agents and rules',
    usage: ['<file.tsx>', '<file.tsx> --rule <rule.json>'],
    short: 'teach Morph to convert code it refuses',
    about: [
      'Finds the smallest piece of a file that is refused and prints the question a rule has to answer, without the names, texts and comments of your project. You or the agent you work with write the rule, and --rule has it judged: it is kept in .morph/rules only when both its sides are proved the same for any code it may stand for. From then on convert and batch use it by themselves, offline.',
      'With --provider the question is sent to that model with your API key. learn never starts a claude, codex or gemini for you.',
    ],
    takes: { target: 'vue, svelte, angular, react-native (default vue,svelte)', rule: true, provider: 'send the question there: anthropic, openai, gemini, openrouter, xai (with your API key) or ollama', model: true, json: true },
    exits: '0: a rule was kept, or none is needed. 3: none was kept.',
    examples: ['src/Invoice.tsx', 'src/Invoice.tsx --rule rule.json'],
    targets: TARGET_NAMES,
  },
  mcp: {
    group: 'Agents and rules',
    usage: ['[--root <folder>]'],
    short: 'the same steps as tools for Claude, Codex, Cursor and others',
    about: ['Serves morph_convert, morph_prove, morph_verify, morph_gate and morph_learn over the Model Context Protocol, on standard input and output.'],
    takes: { root: true },
    exits: '0: the other side closed it.',
    examples: ['--root .'],
  },
} as const satisfies Record<string, CommandSpec>;

export type CommandName = keyof typeof COMMANDS;
export const commandNames = Object.keys(COMMANDS) as CommandName[];
export const isCommand = (name: string): name is CommandName => Object.hasOwn(COMMANDS, name);
export const specOf = (name: CommandName): CommandSpec => COMMANDS[name];
/** The commands that take an option, in the order of the list. */
export const takersOf = (flag: Flag): CommandName[] => commandNames.filter((name) => specOf(name).takes[flag] !== undefined);
