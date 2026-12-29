# Gate, SKILL.md and the MCP server

## Gate

`gate` runs the four gates of assisted mode on files that you, or an agent in your editor, wrote for one web target. Nothing is sent anywhere and no model is asked: it only judges.

```sh
npx antheo-morph gate src/components/Card.tsx --candidate morph-out/vue/Card.vue --target vue \
  --auto-steps --unmount --json
```

Options: `--candidate <file>` (once per file, at most 16), `--target vue|svelte|angular` (exactly one), and the render options of `verify`: `--export Name`, `--props '{...}'`, `--states idle,hover,active`, `--steps file.json` or `--auto-steps`, `--chrome path`. The unmount check always runs in `gate`: `--unmount` is accepted and changes nothing. In the API: `gate(sourceFile, candidateFiles, options)`, with `target`, `exportName`, `props`, `states`, `steps`, `autoSteps`, `executablePath`, `root` and `aliases`.

How a candidate is placed. morph compiles the React file for the target first. Each candidate then replaces the output file with the same file name (`Card.vue` replaces the compiler's `Card.vue`, wherever it sits in the output). A candidate whose name no output file has (the compiler refused that component whole) is added beside the first component file. Two candidates with one name, or a name that matches two output files, is an error.

The gates run in this order, and the first that fails ends the run. They are the same functions assisted mode uses (`src/ai/gate.ts`), not a copy:

1. `compiler`: the target's real compiler (Vue's and Svelte's compilers; the Angular compiler in strict mode with `strictTemplates`), and no `antheo-morph: not converted` mark left in any file.
2. `typecheck`: the strict type check of Vue and Svelte output (for Angular it is the same strict compile).
3. `browser`: React and the candidate render in the sandboxed browser of [Verification](verification.md#verification). Every state and every step must match React at 99% or more (threshold 0.1), no DOM fact may differ after a step, and the target's page may throw no error. What the page shows must also be React's, at rest and after every step (the content check, since 0.3.10): the text on screen, exactly (whitespace aside; a field's own text and text clipped to a pixel for screen readers aside), and every icon React draws (each rendered SVG of 16 px² or more), compared pixel by pixel inside its own box, where no more than 15% of its pixels may differ (the lower of pixelmatch's count in place and the best of every shift by up to 2 px, so the same icon a pixel off, or drawn a fraction of a pixel off, is the same icon). A wrong icon, a missing badge or a wrong digit is a few dozen pixels, under 1% of the page, which the 99% passes; this does not. Measured on the visual suite's correct conversions (December 2026): no text differs, and of 1,544 icon boxes 1,540 match at 0%, the rest at 8.6% at most; a wrong icon differs by 25%, a missing one by 32%.
4. `unmount`: after unmount, the candidate leaves nothing running that React does not leave.

Exit codes: 0 when all four pass; 3 when a gate fails; 1 for bad arguments, a missing file, or a check that could not run at all (no Chrome or `playwright-core`, for example), which is not a verdict on the candidate.

The text output names the failing gate, its reason, the located problems (`path:line: message`) and every score. `--json` prints this object, whose shape only gains fields (never renamed or removed) while `version` is 1:

| Field | Type | Meaning |
|---|---|---|
| `version` | `1` | the shape's version |
| `file` | string | the React original, absolute |
| `target` | `vue`, `svelte`, `angular` | |
| `candidates` | `{ file, replaces }[]` | each candidate and the output path it stood in for |
| `passed` | boolean | true only when all four gates passed |
| `failedGate` | `compiler`, `typecheck`, `browser`, `unmount` or null | the first gate that failed |
| `reason` | string or null | why it failed: the first located error, or the state or step and its score |
| `gates` | `{ gate, status, reason, details }[]` | the four gates in order; `status` is `pass`, `fail` or `not-run`; `details` holds up to 20 located problems |
| `score` | `{ minMatch, states, steps }` | `minMatch` is the lowest match (null when the browser did not run); `states` is `{ state, match, cluster }[]`; `steps` is `{ name, index, match, failure, stateMismatches, cluster }[]`; `cluster` (since 0.3.10) is the largest patch of differing pixels and its box, `{ pixels, x, y, width, height }` or null: where the shot differs most, not a verdict |
| `leaks` | `{ clean, beyondReact }` or null | what the candidate left running after unmount beyond React (null when not measured) |
| `steps` | step[] | the script that was compared, given or discovered |
| `discoveredSteps` | step[] or null | with `--auto-steps`, the script found on the React page |

What a pass proves is what [Assisted mode](assisted-mode.md#assisted-mode) says an accepted file proves: only the states and steps that were compared, at the bar of [Verification](verification.md#verification).

Measured (4 December 2026) through the CLI, on a fixture the compiler refuses on Vue (`tests/unit/gate-cli.test.ts`, `tests/visual/gate-cli.test.ts`): a correct hand-written Vue file passed all four gates with `--auto-steps --unmount` (exit 0; the 3 states and the discovered steps at 100%, nothing left running after unmount). A file that draws the card dark failed the browser gate (exit 3; idle 90.34%, lowest match 37.50%); one that leaves an interval running failed the unmount gate (exit 3, every render at 100%); one with a type error failed the type check gate (exit 3, its line named); one the Vue compiler rejects and one that keeps a "not converted" mark failed the compiler gate (exit 3). The candidates were written by hand for the tests: `gate` has not been run on a file written by an agent in an editor.

## SKILL.md: the loop for an agent in your editor

The package ships `SKILL.md` (in `node_modules/@antheo/morph/SKILL.md` once installed). It teaches an agent inside an AI editor (Claude Code, Codex, Cursor, Copilot, Windsurf, Antigravity and similar) a loop that needs no API key, because the agent is the model: run `convert --json`; if the result is `unsupported`, write the target file itself; run `gate --auto-steps --unmount`; fix and gate again at most three times; then stop and report the gate that fails. It tells the agent never to weaken or skip a gate. Copy it where your editor reads skills or instructions.

## MCP server

`antheo-morph mcp [--root dir]` serves five tools over the Model Context Protocol on standard input and output: `morph_convert` (compile a React, Vue, Svelte, Angular or [.morph](morph-file.md) file to any of the targets, React included; with `out`, write the files; each result says how much of it is [proved](proof.md) the same as the original), `morph_prove` (compare files you or an agent wrote with their original, part by part, with no browser: the lines that differ, on both sides), `morph_verify` (compare with React in the browser), `morph_gate` (the four gates on candidate files; it returns the object `gate --json` prints) and `morph_learn` (for a file that is refused: what a [rule](learns.md) has to say, then whether the rule the agent wrote is proved and kept; no model is called). `morph_convert` uses the rules a project keeps. It calls morph's own functions and nothing else: no shell, no other program, no network (verify and gate start the sandboxed browser of [Verification](verification.md#verification)).

- **Protocol.** One JSON-RPC 2.0 message per line; nothing but protocol messages on standard output (logs go to standard error); it exits when its input ends. It serves both MCP revisions in use: `2026-07-28` (no handshake; each request carries `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` in `params._meta`; `server/discover`; results carry `resultType`, and list results `ttlMs` and `cacheScope`) and `2025-11-25` (`initialize`, `notifications/initialized`, `ping`). A `_meta` version other than `2026-07-28` gets error `-32022` naming the versions served. Which editors still open with `initialize` was not confirmed, so both are answered.
- **Paths.** Every path argument is resolved inside the server's root (the folder it was started in, or `--root`) and refused outside it, through symbolic links too. A file is compiled against its own project folder when that folder is inside the root, else against the root itself, so its imports cannot reach outside the root either.
- **Arguments.** Each tool has a strict JSON schema (`additionalProperties: false`), and the server checks every argument itself: types, lengths, enum values, list sizes, no unknown key. An argument that does not match is a JSON-RPC error (`-32602`); a tool that runs and fails (a path outside the root, a missing file) is a tool result with `isError: true`.
- **Threads and cancelling.** The tools run in a thread of their own, so the server answers a `ping` and hears `notifications/cancelled` while a component compiles. A cancelled call gets no answer; it is stopped at its next step, what it opened (a browser, a temporary folder) is closed, and its place is free for the next call. One that has not stopped after 10 seconds is ended with its thread, unless another call is still going on there: then it waits for that call. If the thread gives no sign of life for a minute, the other call is lost in it too: both are ended, and the other gets an error that asks to call again. A call has no time limit of its own; cancelling is how one is stopped. The thread is kept between calls, because a second call is faster with the libraries already read. It ends after 5 minutes without a call, or after a call that leaves it holding more than 900 MB (what is only waiting to be collected does not count), which gives its memory back.
- **Limits.** A message over 256 KB is refused (`-32600`) and discarded; at most 2 tool calls run at once, and a third is answered at once with a tool error; `morph_convert` returns at most 1 MB of file text (pass `out` for more); `props` at most 64 KB, a steps file at most 256 KB.

Example settings for a client that starts servers from a command:

```json
{ "mcpServers": { "antheo-morph": { "command": "npx", "args": ["antheo-morph", "mcp", "--root", "."] } } }
```

Tested as a child process over stdio (`tests/unit/mcp-server.test.ts`): both openings, the tool list, a successful call, paths outside the root refused, an import out of the root refused, malformed and oversized messages, and the cap on concurrent calls. The thread is tested in `tests/unit/mcp-tool-thread.test.ts`, and stopping a verify in `tests/unit/cancel.test.ts`, with a stand-in for the browser. On 26 December 2026 Claude Code used it from its command line: `morph_convert` refused a file, it wrote a rule through `morph_learn`, the rule was proved and kept, and the file converted clean for Vue and Angular. No other editor has been tried.

---

[Back to the README](../README.md)
