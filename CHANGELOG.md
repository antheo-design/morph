# Changelog

## 0.3.7 (9 December 2026)

- **Fix: an element handed to a render prop as it is.** A component that keeps its element in a variable, renders it, and also hands it to an optional render prop (`const root = <div ref={rootRef}>…</div>; return part ? <>{part(root)}</> : root;`) was refused on every target (`jsx-in-script`: "root holds elements and is read here as a value"), and its Angular output did not compile ("Property 'root' does not exist"). The site's Morphs (Hold, Confirm, Type, Publish, Form and Menu Morph) took this form on 8 December, so that their UI SDK part binds the shell's root and an agent sees a Morph at rest. Morph now converts it, the element keeping its state, refs, motion and children: on Vue it is a functional component, through a `markup-args.ts` helper written once; on Svelte a snippet; on Angular the component's `<ng-template>`, given as a markup value that `[morphNode]` renders. Without the render prop the element renders in place, as before. Details: [What converts](docs/what-converts.md#elements-passed-to-a-render-prop).
- **Fix: `render={root}` on a UI SDK part.** A part given such an element (`part={(root) => <Parts.Box render={root} />}`) now binds it, as React's part merges its props into it. On Vue and Svelte the part's `render` slot or snippet renders the value with the part's props, which the element binds first, so its own win. On Angular the part is the `[morphNode]` that renders the value, and the slot's `…Of` directive binds the part to the element that view renders (`markupPart` in the runtime). Until 0.3.6 any value given to `render` was written as an attribute (`[attr.render]` on Angular, `:render` on Vue) with no error, and the part rendered an empty element of its own. A value that is not an element a render prop hands over is now a located `ui-sdk` error.
- **Fix: a render function's element parameter.** `part={(root) => <section>{root}</section>}` printed the element as text on every target. It now renders as markup (`<component :is>`, `{@render root()}`, `[morphNode]`).
- **Fix (Svelte, the browser build): a render function's untyped parameter.** Where the parameter has no type (the playground's worker has no type checker), its snippet was written `{#snippet part(root => {)}`, which Svelte refuses. It is `{#snippet part(root)}` now; typed parameters are written as before.
- **Proof.** `tests/unit/element-values.test.ts` covers the pattern: it fails on 0.3.6 and passes on all three targets, through their compilers and Angular's strict templates. `tests/site/visual/morphs-site.test.ts` renders the six Morphs beside React in a real browser on Vue, Svelte and Angular: at rest and after an agent's `open`, which finds each Morph through its part's element, 99.71% or more in 15 of the 16 cases that render (Confirm and Publish Morph on Angular are still refused for their trigger icon, as before), and 96.90% for the open Menu Morph on Svelte, the same gap a click showed before the Morphs took this form. Their diagnostics before and after differ only by the errors this fixes. The suite has 1,342 tests (see [Measured results](docs/measured-results.md)).

## 0.3.6 (8 December 2026)

- **New: UI SDK components come through with their behaviour and their agent actions.** A component built on UI SDK (your own primitive written with `definePrimitive` from `@ui-sdk/core`, rendered with `createParts` from `@ui-sdk/react/primitive`) converts to the same component on `@ui-sdk/vue`, `@ui-sdk/svelte` and `@ui-sdk/angular`. The primitive is framework-free code and is copied as it is: its keys, focus, dismissal, its controlled state and the actions an agent can run through `createAgent()` are the same code in every framework. On Vue and Svelte the parts stay parts (`createParts` from the target's adapter); `render={<button … />}` becomes the part's `render` slot or snippet, and the element keeps its own attributes, ref and handlers, merged as React merges them. Angular has no `createParts`, so each `createParts` call becomes one directive per part (`usePrimitive` on the root, `usePart` on each slot) and each part becomes the element it renders with its directive on it. `@ui-sdk/react/agent` becomes the target's `agent` entry. What the map does not convert is a located `ui-sdk` error with the reason, never a silent change: `render` as a function or onto a component, props beside `render`, UI SDK's ready-made React components, React's `usePrimitive` / `usePart` hooks, and on Angular a part outside its root's own template. Details: [What converts](docs/what-converts.md#ui-sdk-vue-svelte-and-angular).
- **Angular: a value and its callback of one name.** UI SDK writes a value beside the callback that asks to change it (`code` and `onCode`, `move` and `onMove`, `prep` and `onPrep`). Dropping `on` gave the input and the output one class member, and Angular's compiler refused the file ("Duplicate identifier"). A value and its change (an option the primitive controls, or a string, number or boolean one) are now Angular's own pair, `code` and `codeChange`, the names `model()` gives and `[(code)]` binds; any other callback keeps its public name and its member takes another (`prepEvent`), as a component's output does.
- **Angular: a callback with several values.** A Root whose handler reads more than one value (`onSet(key, on)`, `onChoose(id, option)`, a change's details) was refused. Its output now carries every value as a tuple typed from the primitive, and each handler takes it by its own names (`(set)="save($event[0], $event[1])"`).
- **Angular: parts in render helpers.** A part written in a helper the component calls inside its Root is inside it (the helper is written in place), and a helper that renders itself (a tree of rows) is shown from the file's template bank with the part's directive on it. The bank's `MorphNode` now shows each view with the injector of the place it is shown, so the part finds its Root there.
- **Angular: a function typed by its declaration** (`const onKeys: KeyHandler = (e) => …`) keeps that type on its class member; its parameter was left untyped and the strict compile refused it.
- **Vue: a part in render-function code.** A part written in a helper Vue writes with `h()` was given `render` as a prop, which the part ignores, so its element (a choice's radio buttons) was missing. It is now the part's `render` slot, the element merging the part's props as React does (`mergeProps`).
- **Svelte: no dead value behind a dependency list.** A value React reads only in a `useMemo` dependency list (`const key = JSON.stringify(rows.map(…))`) stayed declared as an unread `$derived`. A `$derived` runs nothing until it is read, so it now goes when nothing reads it, as Vue's `computed` already did.
- **Proof.** The pilots (the menu and the dropdown on the pilot's own primitives and keys, and the command palette as it ships) match React in a real browser on all three targets, at rest, after every pointer and keyboard step and after every agent action: 100%, and 99.74% for the palette on Vue (`tests/visual/ui-sdk.test.ts`, `scripts/ui-sdk-proof.mjs`). With the fixes above, measured on 8 December 2026: maintenance, revenue bridge, trend lens and two-factor go from refused to 100% on Angular, run trail to 100%, peek card to 84.71% and preferences to 100% (noted) as before their conversion to UI SDK, and preferences to 100% on Vue. The kit's eight app screens are blocked on all three targets before their UI SDK conversion and after it, by the same constructs, none of them UI SDK's. The rest, file by file, with what holds each back: [Measured results](docs/measured-results.md). The benchmark sample run before and after the map gave the same results.
- **verify: one copy of UI SDK per page.** `@ui-sdk/*` resolves to morph's copy in every bundle, as the frameworks do, so the component's `@ui-sdk/core` and its adapter's are one module (the agent bridge's registry and the layer stack are page-wide).

## 0.3.5 (6 December 2026)

- **Fix (`add`): the `cn` package stays a package.** shadcn/ui items import `cn` from the npm package `cn` since September 2026, and shadcn's `utils` item is now `export { cn } from "cn"`. Up to 0.3.4 `add` rewrote that import to `@/lib/utils`. For an item that depends on `utils` this made `lib/utils.ts` export from itself: a helper file that does not work, reported only as a type warning. Now the import is left as the item wrote it, the install line names `cn`, and morph itself depends on `cn` so the type check can read it.
- **Why not swap it for clsx with tailwind-merge.** They are not the same function: of 95,520 combinations of the class lists in shadcn/ui and Magic UI components, 20 merged differently (cn 0.5.2 against clsx 2.1.1 with tailwind-merge 3.7.3). The earlier docs said the two were the same; that was wrong. An item that imports `@/lib/utils` and brings no file for it still gets the clsx and tailwind-merge helper, as before.

## 0.3.4 (6 December 2026)

- **Fix (Angular): a root element that spreads part of an object prop.** A component whose root element spreads a member of an object prop into its style (`style={{ ...props.style }}`) was written with a name the Angular class does not have. The output failed the Angular compiler, so the file was refused, not converted wrongly. A regression of 0.2, found by measuring the maintainers' library again: two of its 380 files were refused for it in 0.3.3 and are clean again. The same check for a loop row's value is corrected too; no known file was affected by that one.
- **Measured again.** The library sweep, shadcn/ui, Magic UI and the benchmark were run again on 6 December 2026, for the first time since 0.1. The README and `docs/measured-results.md` carry the new counts and say what each was measured on.

## 0.3.3 (6 December 2026)

- **New provider: `xai` (Grok).** `--ai --provider xai` asks a Grok model through xAI's API (`https://api.x.ai/v1/chat/completions`), with the key from `XAI_API_KEY` and `grok-4.7` unless you name a model. Like every provider, its file is kept only if it passes all four checks. A reply with no text is an error, never an empty answer, and the key is redacted from every message. Tested with a stand-in for the API, not against the real service.

## 0.3.2 (5 December 2026)

- **Licence.** From this version morph is under the Functional Source License, FSL-1.1-MIT: free to use, change and share for anything but a competing commercial product or service, and each version becomes MIT-licensed two years after its release. Versions 0.3.1 and earlier were released under MIT and stay under it.
- **What morph writes stays yours.** `LICENSE-OUTPUT.md` says the files morph generates into your project, helper files included, are not restricted by that licence.
- No change to the compiler: the code is that of 0.3.1.

## 0.3.1 (5 December 2026)

Not released on npm on its own: its changes went out in 0.3.2.

- **Fixed: a first `batch` on a Node version Angular does not accept.** npm leaves the optional Angular packages out there without an error, and `batch` then counted every file as `unsupported` on Angular, with `validation-failed`, and reported no file clean on all targets. That read as "morph could not convert my components" when Vue and Svelte were clean. A `batch` or `publish` that names no target now leaves Angular out when its packages are not installed and says so in one line. A run that names the target runs it as before and says what to install.
- **Fixed: components exported at the bottom of a file (`export { Button }`, `export default Button`, `export { Panel as Card }`).** The lowerer now backfills `exported` and `isDefault` onto pending components and hooks before analysis. Previously a registry item that exports this way, as the official `ui.shadcn.com` items do (`button.json`, `switch.json`), reported `exported: false` and failed `antheo-morph add` with "has no component file to convert" (and affected `--bridge`, `--ai`, and default export selection in `verify`). The live runs are listed at the end of this entry.
- **Fixed: unquoted `--target vue,svelte,angular` on Windows PowerShell.** Comma-separated flag lists (`--target`, `--states`) now split on commas or whitespace so PowerShell's array-to-space expansion no longer fails with `Unknown value "vue svelte angular"`.
- **Fixed: UTF-8 BOM in JSON files.** `package.json`, `tsconfig.json`, registry item JSON, and `--steps` files now strip a leading UTF-8 BOM before `JSON.parse`.
- **Fixed: `docs/` and `CHANGELOG.md` shipped in the npm tarball** so relative documentation links in `README.md` work locally inside `node_modules/@antheo/morph/`.
- **Fixed:** IPv6 documentation CIDR check (`3fff::/20`) in the SSRF guard now matches `/20` exactly instead of `/12`.
- The batch report has an optional `skippedTargets` field. It is absent when every target ran.
- Found by installing 0.3.0 from npm into an empty project and by running `add` against real registries.
- `add` run live on this release: `checkbox` (clean) and `button` (partial, with located warnings) from `ui.shadcn.com`, and `marquee` (clean) from `magicui.design`, into a Vue project.

## 0.3.0 (5 December 2026)

The launch layer: ways to use morph from an AI editor, from a registry and from CI.

- **`gate`** runs the four checks (compiler, strict type check, browser comparison with React, unmount check) on a candidate file you or an agent wrote by hand. It exits 0 only when all four pass, and names the failing check, line and score when one does not. See [Gate](docs/gate.md).
- **Assisted mode proves behaviour by default.** Without a steps file, `--ai` now discovers the interactions on the React page and judges every attempt against them.
- **More providers.** `gemini` and `openrouter` over HTTPS with a key from the environment, and `claude-cli`, `codex-cli` and `gemini-cli`, which run your own installed command line with the prompt on stdin. Keys are redacted from every error. morph never reads a sign-in token. See [Assisted mode and providers](docs/assisted-mode.md).
- **`SKILL.md`** teaches any agent the loop: convert, write a candidate, gate, at most three tries.
- **`mcp`** serves `morph_convert`, `morph_verify` and `morph_gate` over the Model Context Protocol on stdio, with every path held inside the served folder.
- **`add`** converts a shadcn-format registry item, by URL or file, into a Vue, Svelte or Angular project. Remote items are fetched over HTTPS from public addresses only, with size, file and depth limits, and paths from the item are checked before anything is written. See [Registries](docs/registry.md).
- **`publish`** turns a folder of React components into a registry per target, with a scorecard.
- **Browser build.** The compiler's browser build works again from current source, with Extract-UI as an option.
- **Fixed:** an Angular component written on its root element dropped a template value that only a child's binding read, and failed Angular's compiler. Found by the first full test run since 0.1.

Not verified in this release: no provider, vendor command line, outside registry or MCP client has been run against the real service; the tests use stand-ins.

## 0.2.0 (4 December 2026)

Six additions to what converts and how it is proven.

- **`verify --auto-steps`** writes the steps itself: it finds the controls on the React page, tries them, and replays the ones that change the page on every target. A state behind a drag or a timer still needs a steps file. See [Verification](docs/verification.md).
- **Framer Motion `layout`, `layoutId` and `drag`** convert on Vue, Svelte and Angular through the `motion` package's own engines. See [What converts](docs/what-converts.md#animation).
- **Radix parts written by morph**, with no library behind them, where the target's library differs from Radix: collapsible, direction, slider and alert-dialog on Svelte; slider and alert-dialog on Angular.
- **Markup built in script code:** lists filled in loops, render helpers that call themselves, and module tables of elements. See [What converts](docs/what-converts.md#markup-held-in-script-values).
- **Angular child components with no wrapper element** (`<li uiRow>` in place of `<ui-row>`), and React's text nodes on Angular. A child that spreads its rest props keeps its host element.
- **`--extract-ui`**, off by default, slices a component that reads its app into a UI component with a typed contract. The result is never `clean`. See [Extract-UI mode](docs/extract-ui.md).

## 0.1.0 (4 December 2026)

The first release.

- **The compiler:** React function components to Vue 3, Svelte 5 and Angular, each in the framework's own idiom (Vue `<script setup>`, Svelte runes, Angular signals with `OnPush`). React Native output is a separate, experimental path.
- **Three statuses and located diagnostics:** `clean`, `partial` and `unsupported`. Every output file goes through the target's own compiler and a strict type check.
- **`verify`:** React and each target rendered side by side in a sandboxed headless Chromium and compared with pixelmatch at threshold 0.1, with a 99 percent pass bar, in fixed states and through scripted steps, with DOM facts compared after each step and an unmount leak check.
- **Radix UI and shadcn/ui** mapped to reka-ui, bits-ui and radix-ng, and **Framer Motion** mapped to motion-v and `motion`.
- **Bridge mode** and **assisted mode** (Anthropic, OpenAI, Ollama) for files the compiler refuses.
- **`next/font`:** local fonts carried over, Google fonts with `--fonts`.
- **`batch`** with a report, and a security model for untrusted input: imports held inside the project root, size limits, a sandboxed browser with no network.

Measured on this release: see [Measured results](docs/measured-results.md).
