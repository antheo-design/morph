# Assisted mode and providers

## Assisted mode

Assisted mode asks a model to write the file the compiler could not convert. It is off unless you ask for it (`--ai --provider <name> [--model id]` on `convert` and `verify`, or `repair()` in the API; the providers are listed under [Providers](#providers)). With it off, nothing is sent anywhere and nothing changes.

**What it sends.** When it runs, it sends the React component's source file, the generated file and the compiler's diagnostics to the provider you name, over that provider's HTTPS API (Ollama: your own machine by default; a CLI provider: your installed CLI, which sends it on to its vendor). The key comes from `apiKey` in the API or from the environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`) and is never written into a message or a report.

**When it runs.** Only for a Vue, Svelte or Angular target whose conversion has a blocking error (`convert`), or whose output scores under 99% (`verify`). At most 3 attempts. Never for React Native, which has no browser check.

**What a model-written file must pass.** Every gate, in this order. Passing more gates than the compiler's own output, or scoring higher, is not enough.

1. The target's real compiler (Angular: the Angular compiler in strict mode, `strictTemplates`), with no code left that the compiler marked as not converted.
2. The strict type check (Vue and Svelte; for Angular it is the same strict compile).
3. The browser harness against the React original: 99% or more in every state and after every step (`--export`, `--props`, `--states`, `--steps`), no DOM fact (focus, `aria-*`, `data-state`, values) different after a step, and no error on the target's page. The same text on screen and the same icons as React's, at rest and after every step (the content check of [Gate](gate.md#gate), since 0.3.10). Without a script of yours (`steps`), the script is discovered on the React page as `verify --auto-steps` does (`autoSteps: true` is the default here; `verifyOptions.autoSteps: false` turns it off), once, and that same script then judges every attempt, so a model's file is proved on behaviour as well as on looks.
4. The unmount check: it leaves nothing running that React does not.

**What you get.** If an attempt passes every gate, that file replaces the compiler's, the target gets the status `assisted` and an `assisted` warning that says a model wrote it, which gates it passed, how many states and steps were compared and the lowest match. The compiler's refusal moves into that warning. An assisted file is never counted as `clean` or `partial`, and a file's overall status ranks `assisted` below `partial`. If no attempt passes, the result is exactly what the compiler produced, and each attempt names the gate that rejected it and why. Review an assisted file as you would hand-written code: only the states and steps that were compared (yours, or the discovered script) were judged, and the browser check's bar is the one in [Verification](verification.md#verification) (99% of the screenshot, so a difference smaller than 1% of it can pass a state; a step is also judged on the region it changed). The check also cannot see a DOM attribute that changes neither the pixels nor the DOM facts verify compares. In one measured case, a stand-in file that wrote `data-card-background="white"` where React writes `"black"` was accepted, because the stylesheet never reads that attribute.

The file a model writes is the component that holds the compiler's marks, or else the first component. On Vue and Svelte, a component the compiler refused whole (a class component, which gets no file at all) is asked for as a new file where the emitter would have put it.

Measured: the gates were proven with hand-written stand-in files in place of a model, on a fixture the compiler refuses on all three targets. A correct conversion was accepted on Vue, Svelte (through `batch`, counted `assisted`) and Angular at 100% in 3 states and 1 step, unmount clean. A Vue file that compiles but draws the card dark was rejected by the browser gate (lowest match 37.5%), one that renders exactly but leaves an interval running by the unmount gate, one that fails the type check by the type check, and a Vue file and an Angular file the compilers reject by the compiler gate. The CLI path was also run on two real project files the compiler refuses on Vue, with a local stand-in server in place of a model on the Ollama provider's endpoint. `card/shiny-card.tsx` (an early return; its stylesheet inlined in the component) took two attempts: one that drops the content slot was rejected by the browser gate at 97.52%, and the correct file was then accepted at 100%. `webgl-error-boundary.tsx` (a class component, so a new file) took two attempts: one with a type error was rejected by the type check, and the correct file was then accepted at 100%. Assisted mode has not been run against a real model.

## Providers

Assisted mode (`--ai --provider <name> [--model id]`, or `provider` in `repair()`) can ask these providers. None is asked unless you name it.

| Provider | How it is reached | Key | Default model |
|---|---|---|---|
| `anthropic` | `https://api.anthropic.com/v1/messages` | `ANTHROPIC_API_KEY` | `claude-opus-5-5` |
| `openai` | `https://api.openai.com/v1/chat/completions` | `OPENAI_API_KEY` | none: `--model` is required |
| `ollama` | your own server, `http://127.0.0.1:11434/api/chat` by default | none | none: `--model` is required |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` (Google AI Studio) | `GEMINI_API_KEY`, sent in the `x-goog-api-key` header | `gemini-4-hydrogen` |
| `openrouter` | `https://openrouter.ai/api/v1/chat/completions` | `OPENROUTER_API_KEY`, sent as `Authorization: Bearer` | none: `--model` is required (`provider/model`) |
| `xai` | `https://api.x.ai/v1/chat/completions` (Grok) | `XAI_API_KEY`, sent as `Authorization: Bearer` | `grok-4.7` |
| `claude-cli` | your installed Claude Code: `claude -p` | none (its own sign-in) | the CLI's own |
| `codex-cli` | your installed Codex CLI: `codex exec -` | none (its own sign-in) | the CLI's own |
| `gemini-cli` | your installed Gemini CLI: `gemini -p` | none (its own sign-in) | the CLI's own |

Keys come only from the environment or from `apiKey` in the API. They travel only in request headers, never in a URL or a message, and every key a provider reads from the environment is replaced by `[redacted]` in every error and log morph writes. A Gemini reply whose prompt was blocked (`promptFeedback.blockReason`) or that stopped without text, and an OpenRouter reply that carries an `error` object (OpenRouter can send one with status 200), are errors, never an empty answer. Gemini parts marked `thought` are left out (the pages read did not state the exact rule for thought parts); a reply with only such parts is an error.

**The CLI providers.** `claude-cli`, `codex-cli` and `gemini-cli` run your own installed, unmodified official CLI as a separate program, for personal use on your own machine. morph starts the program with an argument list and no shell, in a fresh empty folder (so no project's hooks or MCP settings there run), and writes the prompt to its standard input only, never into an argument. The arguments are fixed: `claude -p "<a fixed instruction>" --output-format text --tools "" --disallowedTools "mcp__*" --no-session-persistence` (built-in and MCP tools off); `codex exec --sandbox read-only --skip-git-repo-check --ephemeral --color never -`; `gemini -p "<a fixed instruction>" --output-format text`; plus `--model` when you give one. A run is stopped, with every process it started, after 10 minutes (`timeoutMs` in the API), and one that prints more than 4 MB is stopped too. A CLI that is not on `PATH` is an error that names what to install. On Windows, morph looks the program up through `PATH` and `PATHEXT` as `cmd` does: an `.exe` is started directly; an npm `.cmd` shim is read only to find the JavaScript file it starts, which morph runs with Node; any other script needs a shell, which morph never uses, so it is an error that says so.

morph never reads, locates, copies or logs a CLI's login, token or credential files, and passes no flag that changes how the CLI signs in (it does not pass Claude Code's `--bare`, which does not use the subscription sign-in). The CLI signs in its own way; sign in by running it once yourself. Each vendor's terms apply to your use of its CLI, and you should check them. What was found in the vendors' own pages on 4 December 2026:

- **Anthropic** (Claude Code's legal and compliance page): sign-in with a Claude subscription is meant for ordinary use of Claude Code and Anthropic's own applications; other programs may not offer Claude sign-in or route requests through a subscription's credentials on their users' behalf; it does not stop a person from signing in to the unmodified Claude Code program with their own subscription. The page does not say in so many words whether another program running `claude -p` for you counts as ordinary use.
- **Google** (Gemini CLI's terms and privacy page, last updated 10 April 2026): using Gemini CLI's Google sign-in through third-party software is called a violation that can lead to suspension of the account. Whether running the unmodified `gemini` program from another program counts was **not confirmed**. Gemini CLI's pages also say that on 18 June 2026 unpaid and Google One accounts were moved from Gemini CLI to Antigravity CLI (`agy`), and that Gemini CLI now serves Gemini Code Assist Standard and Enterprise. `gemini-cli` runs `gemini` only, not `agy`.
- **OpenAI** (Codex docs): nothing explicit was found about driving `codex` from another program with a ChatGPT sign-in; the docs recommend API keys for automation.

For CI, hosted servers and anything other than your own local use, use an API key provider (`anthropic`, `openai`, `gemini`, `openrouter`, `xai`) or `ollama`.

Tested without any real provider, CLI or outside host (`tests/unit/provider.test.ts`): the HTTPS providers against a stand-in `fetch`, the CLI providers against a stand-in program the test starts in place of the vendor's. No provider has been run against its real service in these tests.

---

[Back to the README](../README.md)
