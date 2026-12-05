# Changelog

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
