<h1 align="center">Antheo Morph</h1>

<p align="center">
  <b>React components in. Vue 3, Svelte 5, Angular and React Native out.</b><br />
  Each result is checked by the target's own compiler and compared with the original, part by part.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@antheo/morph"><img alt="npm version" src="https://img.shields.io/npm/v/@antheo/morph.svg" /></a>
  <a href="#licence"><img alt="Licence: FSL-1.1-MIT" src="https://img.shields.io/badge/licence-FSL--1.1--MIT-blue.svg" /></a>
  <img alt="6,300 tests" src="https://img.shields.io/badge/tests-6%2C300-brightgreen.svg" />
  <img alt="Targets: Vue 3, Svelte 5, Angular, React Native (experimental)" src="https://img.shields.io/badge/targets-Vue%203%20%C2%B7%20Svelte%205%20%C2%B7%20Angular%20%C2%B7%20React%20Native%20(experimental)-8A2BE2.svg" />
</p>

<p align="center">
  <img src="assets/playground.gif" alt="A React button and a shadcn/ui checkbox are converted to Vue 3, Svelte 5, Angular and React Native, then a Svelte component to React and the others. Under each result a line says how many of its parts match the original" width="900" />
</p>
<p align="center"><sub>The compiler running in a browser: a button, the shadcn/ui checkbox from its own registry, and a Svelte component. The line under each result is <a href="docs/proof.md">Proof</a>: how many parts match the original. The command line does the same, and also runs the checks that need your project.</sub></p>

## Overview

`@antheo/morph` is a compiler. You give it the React component you already have (function components, TypeScript, Tailwind, Framer Motion, Radix, shadcn/ui) and it writes the same component in Vue 3, Svelte 5 and Angular, using each framework's own features. There is no new authoring format to learn, and the output needs no runtime package from this project.

What sets it apart is that it does not guess:

- **Exact, or refused.** A file that converts is `clean`. A file with a known difference from React is `partial`, and every difference is a located warning. A file that has no faithful form is `unsupported`, with the exact line. Nothing is emitted as if it worked.
- **Checked by the real tools.** Every output file goes through the target's own compiler (`@vue/compiler-sfc`, `svelte/compiler`, Angular's `ngc`) and a strict type check.
- **Compared with the original, with no browser.** `convert` reads its own output back with a second, separate reader and compares it with your React file: every state, handler, effect and piece of markup. It prints how many parts are proved the same, and the line of each one that is not. See [Proof](docs/proof.md).
- **Compared in a browser when you want the pixels.** `verify` renders the React original and the converted component side by side in a sandboxed headless Chromium and compares them pixel by pixel: at rest, on hover, while pressed and through scripted interactions. The pass bar is 99 percent. It also checks that nothing is left running after unmount.

## New in 0.4

| | |
|---|---|
| **[Proof](docs/proof.md)** | `convert` says for each result what is proved the same as your React, what is not, and what could not be decided. `prove A.tsx A.vue` does it for a file somebody wrote by hand. |
| **[React Native](docs/react-native.md)** (experimental) | The output is your React file, changed only where a phone needs it: `View`, `Text`, `Pressable`, native styles from Tailwind and CSS, Reanimated for Framer Motion and CSS transitions, gestures, Expo modules for browser calls. What has no native form runs in a labelled web view. |
| **[Live](docs/live.md)** | `live Switch.tsx` shows every version side by side. Save the file and all of them change, with their state kept. |
| **[Teleport](docs/live.md#on-a-phone-experimental)** (experimental) | Hand a running component, with its state, from one framework to another or to an Expo app on a phone, and back. |
| **[Any](docs/any.md)** | `convert` takes a Vue, Svelte or signal-based Angular file too, and writes React and the other targets from it. |
| **[Learns](docs/learns.md)** | Where morph refuses, the agent in your editor (over [MCP or `SKILL.md`](docs/gate.md)) or a model with your API key writes a conversion rule. The rule is data, it is kept only when Proof accepts it, and it works offline from then on. |
| **[The .morph file](docs/morph-file.md)** | `save` puts one component, with all a conversion needs, in one text file that converts anywhere. |

## Why morph

- **One design system, several frameworks.** Write and maintain the components once, in React, and ship the same components to teams on Vue, Svelte and Angular.
- **Components you want but cannot use.** shadcn/ui, Magic UI and most animated component libraries are React only. `add` brings one of their components into a Vue, Svelte or Angular project with one command.
- **Moving off React, a piece at a time.** Convert a component, see exactly where it differs, and keep the React original mounted through bridge mode where no conversion exists yet.

Why not ask an AI to rewrite the component? You can, and morph helps you do it. The trouble with an AI rewrite is that it looks right and nobody checks it. morph is the checking: its own output and any file a model writes go through the same four checks, and a file that fails is refused with the line and the score.

## Example

React in:

```tsx
import { useState } from 'react';

export function Counter({ label, step = 1 }: { label: string; step?: number }) {
  const [count, setCount] = useState(0);
  const doubled = count * 2;
  return (
    <button type="button" className="rounded bg-black px-3 py-1 text-white" onClick={() => setCount((c) => c + step)}>
      {label}: {count} ({doubled})
    </button>
  );
}
```

Vue 3 out (`Counter.vue`):

```vue
<script setup lang="ts">
import { computed, ref } from 'vue';
type Props = {
  label: string;
  step?: number;
};
const { label, step = 1 } = defineProps<Props>();
const count = ref(0);
const doubled = computed(() => count.value * 2);
function handleClick() {
  count.value = count.value + step;
}
</script>

<template>
  <button type="button" class="rounded bg-black px-3 py-1 text-white" @click="handleClick">
    {{ label }}: {{ count }} ({{ doubled }})
  </button>
</template>
```

<details>
<summary>Svelte 5 out (<code>Counter.svelte</code>)</summary>

```svelte
<script lang="ts">
type Props = {
  label: string;
  step?: number;
};
let { label, step = 1 }: Props = $props();
let count = $state(0);
const doubled = $derived(count * 2);
</script>

<button
  type="button"
  class="rounded bg-black px-3 py-1 text-white"
  onclick={() => count = count + step}
>{label}: {count} ({doubled})</button>
```

</details>

<details>
<summary>Angular out (<code>counter.ts</code>)</summary>

```ts
import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
@Component({
  selector: 'ui-counter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    style: 'display: contents',
  },
  template: `<button
    type="button"
    class="rounded bg-black px-3 py-1 text-white"
    (click)="count.update((c) => c + step())"
  >
    <ng-container>{{ label() }}</ng-container>: <ng-container>{{ count() }}</ng-container> (<ng-container>{{ doubled() }}</ng-container>)
  </button>`,
})
export class Counter {
  public readonly label = input.required<string>();
  public readonly step = input<number>(1);
  protected readonly count = signal(0);
  protected readonly doubled = computed(() => this.count() * 2);
}
```

</details>

## Quick start

Needs Node 20 or later.

```sh
npm i -D @antheo/morph

# convert one component (Vue and Svelte by default; add Angular by name)
npx antheo-morph convert src/components/Button.tsx --out morph-out
npx antheo-morph convert src/components/Button.tsx --target vue,svelte,angular --out morph-out

# render it beside React in a headless browser and compare
npx antheo-morph verify src/components/Button.tsx --auto-steps

# convert a whole folder and get your own numbers
npx antheo-morph batch src/components --out morph-out --report report.json

# bring a shadcn/ui component into this Vue, Svelte or Angular project (0.3.2 and later)
npx antheo-morph add https://ui.shadcn.com/r/styles/new-york-v4/checkbox.json
```

Two things to know:

- `verify` needs an installed Chrome or Edge.
- Angular output needs the Node version Angular's own packages ask for: 22.22.3 or later in the 22 line, 24.15 or later in the 24 line, or 26 and later. On an older Node, npm leaves those optional packages out without an error; Vue and Svelte still work, and asking for Angular gives a message that says what is missing.

More in [Command line and API](docs/cli-and-api.md). To build from source, see [Development](docs/development.md).

From code:

```ts
import { compile } from '@antheo/morph';

const result = await compile('src/components/Button.tsx', { targets: ['vue', 'svelte', 'angular'] });
for (const t of result.targets) console.log(t.target, t.status, t.validated, t.diagnostics);
```

## Commands

| Command | What it does |
|---|---|
| `analyze <file>` | says what is in a component, without converting it |
| `convert <file>` | converts one component and the local files it imports |
| `batch <folder>` | converts a folder and writes a report |
| `prove <file> [output]` | compares a component with its converted file, part by part, with no browser; without a file it converts in memory and proves every target |
| `live <file>` | shows every version side by side while you edit, with state kept; `--phone <folder>` adds an Expo app |
| `learn <file>` | gives you or your agent the question, and keeps the rule that answers it only when Proof accepts it |
| `save <file>`, `open <file.morph>` | writes a component to one `.morph` file, and gives the React files back |
| `verify <file>` | renders React and each target in a headless browser and compares them |
| `gate <file> --candidate <file>` | runs the four checks on a file you or an agent wrote by hand |
| `add <url-or-file>` | converts a shadcn-format registry item into your Vue, Svelte or Angular project |
| `publish <folder>` | writes shadcn-format registries for Vue, Svelte and Angular, with a scorecard |
| `mcp` | serves convert, prove, verify, gate and learn to an AI editor over the Model Context Protocol |

Every command takes `--json`. Exit codes: 2 when a file is `unsupported`, 3 when a check fails, 1 for any other failure. Details: [Command line and API](docs/cli-and-api.md).

## How results are reported

| Status | Meaning |
|---|---|
| `clean` | converted with nothing lost; passes the target's compiler and the type check |
| `partial` | works, with warnings that each state a difference from React |
| `unsupported` | an error names exactly what has no faithful form, or the output failed its compiler |
| `bridged` | opt-in: a thin wrapper mounts the React original inside the target. Not a conversion |
| `assisted` | opt-in: a model wrote the file the compiler refused, and it passed every check |

The four checks, in order: the target's compiler, a strict type check, the browser comparison with React, and the unmount check. More in [How results are reported](docs/results.md) and [Verification](docs/verification.md).

## What converts

- **React itself:** function components, hooks, context, refs and `forwardRef`, compound components, controlled and uncontrolled state.
- **Styling:** Tailwind classes, CSS and JSON imports, variant maps, `clsx` and `tailwind-merge`.
- **Radix UI and shadcn/ui:** mapped to reka-ui on Vue, bits-ui on Svelte and radix-ng on Angular. Where a library behaves differently from Radix, morph writes the part itself or refuses it and says why.
- **UI SDK:** a component built on your own UI SDK primitive (`definePrimitive`, rendered with `createParts`) comes out on `@ui-sdk/vue`, `@ui-sdk/svelte` or `@ui-sdk/angular` with the same parts, keys, focus and agent actions. See [UI SDK components](#ui-sdk-components).
- **Framer Motion:** mapped to motion-v on Vue and to the `motion` package on Svelte and Angular, including `layout`, `layoutId` and `drag`.
- **Markup built in code:** lists filled in loops, render helpers, helpers that call themselves, tables of elements.
- **`next/font`:** local fonts carried over, Google fonts on request.

Each of these has shapes it does not cover, and they are listed where the feature is described: [What converts](docs/what-converts.md).

When the compiler refuses a file, three opt-in modes can still get you there:

- **[Bridge mode](docs/bridge-mode.md)** mounts the React original inside a thin target wrapper.
- **[Extract-UI mode](docs/extract-ui.md)** slices a component that reads its app (router, store, server action) into a pure UI component with a typed contract.
- **[Assisted mode](docs/assisted-mode.md)** asks a model to write the file, and keeps it only if it passes all four checks.

## UI SDK components

A component on [UI SDK](https://ui-sdk.dev) keeps its behaviour in a primitive: plain code over `@ui-sdk/core` that holds the keys, the focus, the dismissal, the state and the actions an agent can run. morph copies that primitive as it is, and renders its parts with the target's own adapter:

| React | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| `createParts(primitive, { trigger: 'button' })` | the same, from `@ui-sdk/vue/primitive` | the same, from `@ui-sdk/svelte/primitive` | one directive per part: `usePrimitive` on the root, `usePart` on each slot |
| `<Parts.Root open={open} onOpenChange={setOpen}>` | `<Parts.Root :open="open" :onOpenChange="setOpen">` | `<Parts.Root {open} onOpenChange={…}>` | `<ng-container partsRoot [open]="open()" (openChange)="…">` |
| `<Parts.Trigger render={<button …/>} />` | `<template #render="{ props }">` with `<button v-bind="props" …>` | `{#snippet render({ props })}` with `<button {...props} …>` | `<button partsTrigger …>` |
| `createAgent()` from `@ui-sdk/react/agent` | from `@ui-sdk/vue/agent` | from `@ui-sdk/svelte/agent` | from `@ui-sdk/angular/agent` |

The element you render keeps its own classes, styles, ref and handlers, and they merge with the part's as React merges them: your attributes win, and your handler runs first, so calling `preventDefault()` in it skips the part's. So the same keys move the same focus, the same Escape closes the same layer, and an agent's `open`, `select` or `setValue` does the same thing in every framework.

The pilots, a menu, a dropdown and a command palette, match React in a real browser on Vue, Svelte and Angular at 99.74% or more: at rest, after every pointer and keyboard step, and after every agent action. On the maintainers' own library, its UI SDK components measured in the browser on 8 December 2026 score as they did before they moved to UI SDK, or better, apart from a few steps shot mid-animation, which [Measured results](docs/measured-results.md) lists. What the map does not convert is a `ui-sdk` error that says why. The details and the limits: [UI SDK in What converts](docs/what-converts.md#ui-sdk-vue-svelte-and-angular).

## Use it from your AI editor

You do not need an API key to use a model with morph. The agent already in your editor does the writing, and morph does the judging:

1. `convert --json` tells the agent what was refused and where.
2. The agent writes a candidate file.
3. `gate --auto-steps --unmount` runs the four checks and names the failing check, line and score.

[`SKILL.md`](SKILL.md) teaches that loop to any agent, and `antheo-morph mcp` exposes it as tools. With [`morph_learn`](docs/learns.md) the same agent writes a rule for what the compiler refuses, and morph keeps it only when it is proved. For CI there are key-based providers (Anthropic, OpenAI, Gemini, xAI Grok, OpenRouter, local Ollama) and providers that run your own installed `claude`, `codex` or `gemini` command line. morph never reads a sign-in token. Details: [Gate, SKILL.md and the MCP server](docs/gate.md), [Assisted mode and providers](docs/assisted-mode.md).

## Registries

`add` takes a shadcn-format registry item, by URL or file, and converts it into your project. It detects the framework from your `package.json`, rewrites the aliases, and prints the `npm install` line for the target's packages without running it. Remote items are fetched over HTTPS from public addresses only, with size and time limits.

`publish` goes the other way: one folder of React components becomes a registry per target, plus a scorecard of what converted. Details: [Registries: add and publish](docs/registry.md).

## Measured results

Each cell is clean / partial / unsupported.

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| The maintainers' own library, 380 files | 247 / 97 / 36 | 246 / 100 / 34 | 239 / 81 / 60 |
| shadcn/ui, 61 components, unchanged | 41 / 5 / 15 | 30 / 16 / 15 | 30 / 8 / 23 |
| Magic UI, 81 components, unchanged | 45 / 23 / 13 | 44 / 20 / 17 | 43 / 16 / 22 |

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| Benchmark: of 41 product components, the same as React in every state and step | 40, and 1 with a noted difference | 39, and 2 with a noted difference | 40, and 1 with a noted difference |
| Unmount sweep: of 55 components, those that leave nothing running that React does not | 55 | 55 | 55 |

How to read this: the first row is the best case, because the compiler was built against that code. The two outside libraries show what to expect on code written by other people. The first two rows are from 29 December 2026, on 0.4.0. The library itself has changed since 0.3.4, and 0.4.0 also warns where earlier versions said nothing, so it has fewer clean files than 0.3.4 gave (258, 265 and 245). Magic UI is from 6 December, on 0.3.3. The benchmark was run again in a browser on 0.4.0 on 29 December. The unmount sweep is from 0.1 (4 December) and has not been run again. The test suite has 6,264 tests, and all of them passed on 0.4.0 on 29 December (see Measured results). React Native has [its own table](docs/react-native.md#how-much-converts). Full tables and method: [Measured results](docs/measured-results.md).

Run `batch` on your own components to get your own number.

## Known limits

- React-only libraries other than Radix (cmdk, vaul, react-query, react-hook-form, react-router, recharts and similar) are refused as conversions to Vue, Svelte and Angular. [Bridge mode](docs/bridge-mode.md) can mount the React original inside the target instead. React Native keeps or maps many of them ([the list](docs/react-native.md#what-becomes-what)).
- zustand, Redux and jotai stores, styled-components and Emotion convert since 0.4, in the usual ways of writing them; a file that uses them in another way is refused and says so. Next.js app APIs (the router, route and search params, server actions) are refused by default, and [Extract-UI mode](docs/extract-ui.md) can slice them out.
- Class components with state and lifecycle methods convert since 0.4. An error boundary does not on Vue, Svelte and Angular, and neither do most uses of `cloneElement` and `Children.map`. An `async` server component is refused by default; Extract-UI mode can turn the data it awaits into a prop.
- Angular covers fewer Radix packages than Vue and Svelte: the six mapped to radix-ng, plus slider and alert-dialog, which morph writes itself since 0.2. Your own components may offer `asChild` since 0.4.
- React Native output is experimental: it has been run on a simulated phone only, never on a real one, and `verify` does not compare it in a browser. It is called clean only when its types were checked against a real React Native: the project's own, or the one in the folder `MORPH_NATIVE_KIT` names ([what is checked](docs/cli-and-api.md#react-native-what-is-checked)).
- A passing `verify` means the component matched React in the states and steps that were run, not in every situation. Since 0.2, `--auto-steps` finds and runs the interactions a click, a key or typing reaches; a state behind a drag or a timer still needs a steps file.
- The key-based providers and the vendor command lines are new in 0.3 and have been tested with stand-ins only. The MCP server has been used by one real agent, Claude Code, which taught morph a rule with `morph_learn`; no other agent has been tried. `add` has been run against the real registries: on 0.3.1, three items from `ui.shadcn.com` and `magicui.design` into a Vue project (two clean, one partial with located warnings).

The full list: [Known limits](docs/known-limits.md).

## Documentation

| Page | What is in it |
|---|---|
| [Command line and API](docs/cli-and-api.md) | every command, option and exit code |
| [What converts](docs/what-converts.md) | React, Radix and shadcn/ui, animation, markup built in code, fonts |
| [How results are reported](docs/results.md) | statuses and every diagnostic code |
| [Proof](docs/proof.md) | what is compared, what the three verdicts mean, and what a proof does not say |
| [React Native](docs/react-native.md) | what becomes what on a phone, and what is checked |
| [Live and Teleport](docs/live.md), [Any](docs/any.md), [Learns](docs/learns.md), [The .morph file](docs/morph-file.md) | what is new in 0.4 |
| [Verification](docs/verification.md) | the browser comparison, steps, `--auto-steps`, the unmount check |
| [Bridge mode](docs/bridge-mode.md), [Extract-UI mode](docs/extract-ui.md), [Assisted mode](docs/assisted-mode.md) | the three opt-in modes |
| [Gate, SKILL.md and the MCP server](docs/gate.md) | morph inside an AI editor |
| [Registries](docs/registry.md) | `add` and `publish` |
| [Measured results](docs/measured-results.md), [Known limits](docs/known-limits.md) | what was measured, and what does not work |
| [Development](docs/development.md) | building, testing, optional dependencies |
| [Changelog](CHANGELOG.md) | every release since 0.1 |

## Contributing

Issues and pull requests are welcome. Before a pull request, run `npm run build` and `npm test`. The project's own rules are short: no skipped tests, no `any`, no weakened checks, and a difference from React is a located warning, never silence. See [Development](docs/development.md).

## Licence

[FSL-1.1-MIT](LICENSE), the Functional Source License, from version 0.3.2. In plain words:

- **Free to use.** Use morph, change it and share it for anything that is not a competing use: your own projects, your company's products, client work, teaching and research.
- **Not for resale.** You may not offer morph, or something that does substantially the same job, to others as a commercial product or service.
- **Keep the notice.** Any copy you pass on keeps the copyright notice and the licence.
- **It opens up with time.** Each version becomes MIT-licensed two years after its release.
- **What morph writes is yours.** The licence covers morph itself. The Vue, Svelte and Angular files it writes into your project, helper files included, are yours to ship and sell as part of your work: see [LICENSE-OUTPUT.md](LICENSE-OUTPUT.md).

Versions 0.3.1 and earlier were released under the MIT licence and stay under it. This summary is not the licence; the [LICENSE](LICENSE) file is.

The direct dependencies are under MIT, Apache-2.0, ISC or 0BSD licences. One test fixture, `tests/fixtures/fonts/local/Geist-Regular.ttf`, is a third-party font under the SIL Open Font License 1.1 (see the notice beside it). It is used only by tests and is not part of the published package.
