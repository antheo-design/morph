# Command line and API

## Install and quick start

Needs Node 20 or later. Angular output needs the Node its packages ask for (Angular 22.2: `^22.22.3`, `^24.15.0` or 26 and later); on an older Node npm leaves some Angular packages out without an error, and Vue and Svelte still work.

```sh
npm i -D @antheo/morph

# what is in a file, without converting it
npx antheo-morph analyze src/components/Button.tsx

# convert; Vue and Svelte by default, Angular and React Native by name
# (Angular is held to the same checks as Vue and Svelte; only React Native is experimental)
npx antheo-morph convert src/components/Button.tsx --out morph-out
npx antheo-morph convert src/components/Button.tsx --target vue,svelte,angular --out morph-out

# convert a whole folder and write a report
npx antheo-morph batch src/components --out morph-out --report report.json

# a shadcn-format registry item into this Vue, Svelte or Angular project (prints the npm install line, never runs it)
npx antheo-morph add https://ui.shadcn.com/r/styles/new-york-v4/checkbox.json

# a folder of React components as shadcn-format registries for Vue, Svelte and Angular, with a scorecard
npx antheo-morph publish src/components --out registry-out

# is this Vue file, whoever wrote it, the same component? no browser needed
npx antheo-morph prove src/components/Button.tsx vue/Button.vue

# keep a component with everything it needs as one file, and convert that anywhere
npx antheo-morph save src/components/Button.tsx --out Button.morph
npx antheo-morph convert Button.morph --target vue,svelte --out morph-out

# a Vue, Svelte or Angular file to the other frameworks
npx antheo-morph convert Card.vue --target react,svelte --out morph-out

# every version on one page while you edit the React file
npx antheo-morph live src/components/Button.tsx

# render React and the output side by side and compare (Vue and Svelte by default, Angular with --target)
npx antheo-morph verify src/components/Button.tsx --states idle,hover,active --report-dir verify-out
npx antheo-morph verify src/components/Button.tsx --target vue,svelte,angular
```

`batch` and `publish` run every target unless you name some with `--target`. Since 0.3.1 there is one exception: when the optional Angular packages are not installed (npm leaves them out on a Node version Angular does not accept), a run that names no target leaves Angular out and says so in one line (`skippedTargets` in the JSON report, a note in the scorecard), where it used to count every file as `unsupported` on Angular. Name the target (`--target angular`) to run it anyway and see what to install.

Output goes to `<out>/<target>/`. Without `--out`, `convert` only prints the result. `convert` exits with 2 when the file is `unsupported`; `verify` exits with 3 when a target scores under 99 percent or leaks after unmount; `gate` exits with 3 when a gate fails. Other failures exit with 1. `--json` prints the full result for every command.

```ts
import { analyze, compile, batch, verify } from '@antheo/morph';

const result = await compile('src/components/Button.tsx', { targets: ['vue', 'svelte', 'angular'] });
for (const t of result.targets) console.log(t.target, t.status, t.validated, t.diagnostics);
```

`compile` options: `targets`, `validate` (run the real compilers, default on), `typecheck` (strict type check of Vue, Svelte, React and React Native output, default on, needs `validate`; see [React Native](#react-native-what-is-checked)), `root` and `aliases` (imports may not leave the root; aliases default to `tsconfig` `paths`), and `signal` (an `AbortSignal`). `verify`, `gate`, `repair`, `batch` and `publish` take a `signal` too: once it aborts, the call rejects with the signal's reason, and the browser, the local server and the temporary folder it opened are closed. A compile is stopped between its steps, not in the middle of one. `compile` returns diagnostics and does not throw on unconvertible code. It rejects only for input problems: a file that is not valid TSX, a missing file, a path outside the root, or an entry file over 512 KB. An imported file that is too large or cannot be parsed is a located error on that file, and an import graph over 400 local files stops at 400 with a `graph-too-large` error; the files already read still convert.

`webViews: false` (`--no-web-view`) refuses a component that has no native form on a phone, where Morph otherwise runs it in a labelled web view with the warning `web-view`.

Packages your code imports (anything other than the framework runtime and its motion and icon packages) are resolved from your own project, its `node_modules` and its `tsconfig` `paths`, both for the type check of the Vue and Svelte output and for the Angular compile. Pass `root` when the project is not the nearest folder with a `tsconfig.json` or `package.json`. The `tsconfig` is read for `paths` (keys ending in `*` and exact keys), `baseUrl` and `extends`. A component written `const Card: FC<Props> = ...` (also `React.FC`, `FunctionComponent`) takes its props type from the annotation.

### Proved beside the status

`convert` reads each result back and compares it with your source, part by part: `12 of 12 parts proved the same as the React file`. A part that is not the same is listed with its place in both files. The status (`clean`, `partial`, `unsupported`) stays what the compiler and its checks said, so a `clean` result can still have a part listed. Read those: they are what to look at first. `--no-proof` leaves the comparison out, and `--extract-ui` does too, because it changes what the component takes on purpose.

`prove <file> <other file> [more files]` does the same for files Morph did not write: a port by hand, by a colleague or by a model. It takes any two frameworks Morph reads, brings the local files each one imports, and ends with exit code 0 only when every part is proved, with 3 otherwise. [Proof](proof.md#proof) says what a proof means and what it says nothing about.

```ts
import { prove } from '@antheo/morph';

const { verdict, components } = await prove('Button.tsx', 'Button.vue');
```

### One file for a component

`save` writes a component and the local files it imports as one `.morph` file, `open` says what is in one (with `--out` it writes it back as a React project, and never over a file that says something else unless you pass `--overwrite`), and `convert` takes one like any source file. [The .morph file](morph-file.md) has the format.

### React Native: what is checked

React Native has no compiler that refuses a file, and a phone drops most mistakes without a word. So the output is held to checks of morph's own, which read it and never run it:

| What | Codes | When it is found |
|---|---|---|
| names declared twice, never declared or read too early, files that are not there, hooks in the wrong place | `rn-scope`, `rn-missing-file`, `rn-hook`, `rn-syntax` | `unsupported` |
| what a phone does not have (`document`, `window.innerWidth`, `classList`), and style values React Native drops (`oklch()`, `2rem`) | `rn-phone-name`, `rn-phone-prop`, `rn-phone-module`, `rn-colour`, `rn-style-value`, `rn-style-name`, `rn-class-name` | `unsupported`; `partial` where the code still runs (`className` without NativeWind or Uniwind) |
| text outside `Text`, HTML tags | `rn-text`, `rn-web-tag` | `unsupported`; `partial` where only a caller could pass text (`rn-text-maybe`) |
| strict TypeScript, without a browser's types | `type-error` | `partial` |

The type check needs React Native's own types. They come from the project's `node_modules` when it has `react-native`. A web project usually has none, so name a folder that does:

```bash
MORPH_NATIVE_KIT=/path/to/expo-app npx antheo-morph convert src/Card.tsx --target react-native
```

With neither, or with `--no-typecheck` (`typecheck: false`), the other three checks still run, the output carries the warning `rn-not-type-checked`, and it is never `clean`: morph does not call output clean that nobody checked. These checks say nothing about how the output looks on a phone.

An optional assisted mode, `--ai --provider <name>` on `convert` and `verify`, asks a model to write what the compiler refused, and keeps its file only if it passes every gate (see [Assisted mode](assisted-mode.md#assisted-mode) and [Providers](assisted-mode.md#providers)). It sends your component's source to the provider you name, and only when you give the option. `gate` runs the same gates on a file you or an agent in your editor wrote, with no model and no key ([Gate](gate.md#gate), [SKILL.md](gate.md#skillmd-the-loop-for-an-agent-in-your-editor), [MCP server](gate.md#mcp-server)). `add` fetches a shadcn-format registry item you name, over HTTPS from public addresses only ([Add](registry.md#add)). `--fonts` downloads `next/font/google` files from Google Fonts (see [Fonts](what-converts.md#fonts-nextfont)). Everything else here runs offline.

---

[Back to the README](../README.md)
