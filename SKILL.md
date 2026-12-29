---
name: antheo-morph
description: Convert a React component to Vue 3, Svelte 5 or Angular with @antheo/morph, and when the compiler refuses it, teach it a proved rule or write the conversion yourself and prove it with `antheo-morph gate` (compiler, strict type check, browser match against React, unmount check). No API key needed.
---

# Converting a React component with antheo-morph

You (the agent in the editor) write what the compiler cannot; morph judges it. A file counts as converted only when
the compiler's own output is `clean`, or when `gate` exits 0 on your file. Install morph in the project once
(`npm install --save-dev @antheo/morph`) so that `npx antheo-morph` runs that copy. The browser gate needs
`playwright-core` and an installed Chrome or Edge.

## The loop

1. Convert and read the result:
   `npx antheo-morph convert src/Card.tsx --target vue --out morph-out --json`
   - exit 0: status `clean` or `partial`. For `clean`, stop. For `partial`, read every warning; each states a
     difference from React. If one matters, go to step 2 with the file it names.
   - exit 2: status `unsupported`. Read each error diagnostic (`code`, `file`, `line`, `message`). Try "Teach it a rule"
     below first: a rule also converts every other file with the same code. Else go to step 2.
   - A component on UI SDK (`definePrimitive` from `@ui-sdk/core`, parts from `createParts`) comes out on the target's
     own UI SDK adapter with the primitive copied as it is. A `ui-sdk` error names the part and why it was not
     converted: write that part by hand on the target's adapter and keep the primitive unchanged.
2. Write the candidate: edit the generated file under `morph-out/<target>/` (its path is the JSON's `files[].path`),
   or write it from scratch with the same file name. Use only the target framework and the packages the generated
   files already import. Convert the code behind every `antheo-morph: not converted` comment and remove the comment.
3. Prove it, after every edit. It needs no browser and takes seconds:
   `npx antheo-morph prove src/Card.tsx morph-out/vue/Card.vue`
   It compares every state, handler, effect and piece of markup with the React file. Fix each part that is `not the
   same`; it names the line in both files. A part that is `not decided` is not proved: check it yourself and say so.
4. Gate it:
   `npx antheo-morph gate src/Card.tsx --candidate morph-out/vue/Card.vue --target vue --auto-steps --unmount --json`
   - More than one file: repeat `--candidate`. Each replaces the generated file with the same name.
   - Props the component needs to render: `--props '{"title":"Hi"}'`. A named export: `--export Card`.
   - A script of the user's instead of `--auto-steps`: `--steps steps.json`.
5. Exit 3: read `failedGate`, `reason` and `gates[].details` in the JSON, fix the candidate, gate again.
6. At most three gate runs per file. After the third failure, stop. Report the file, the gate that fails, its reason
   and the scores, and keep the compiler's own output. Do not start a fourth try under another name.

## Teach it a rule

A rule says how code Morph refuses is written as other React code that does exactly the same. You write it. Morph proves
it and keeps it in `.morph/rules`, and from then on converts such code by itself.

1. Get the question: `npx antheo-morph learn src/Card.tsx --target vue`. It prints how a rule is written and the
   smallest piece that is refused. No model is called.
2. Write the rule, one JSON object, in a file outside `.morph/rules`, such as `rule.json`. Make it as general as it is right.
3. Have it judged: `npx antheo-morph learn src/Card.tsx --target vue --rule rule.json`
   - exit 0: kept. Delete `rule.json`, convert the file again, and tell the user to commit `.morph/rules`.
   - exit 3: not kept. The output says why. Correct the rule and try again, at most three times in all. Then go to step 2 of the loop.

Never write into `.morph/rules` yourself, and never change the React file so that a rule fits it. A rule that is not
proved is not used, wherever it came from. It cannot teach a new library or move code between files.

## Exit codes

| Command | 0 | 1 | 2 | 3 |
| - | - | - | - | - |
| `convert` | clean or partial | bad arguments, missing file, crash | unsupported | |
| `verify` | 99% or more everywhere, no leak | bad arguments, missing file, crash | | a match under 99%, or a leak |
| `learn` | a rule was kept, none is needed, or the question was printed | bad arguments, missing file, crash | | the rule was not kept |
| `prove` | every part the same | bad arguments, missing file, crash | | a part is not the same, or not decided |
| `gate` | all four gates pass | bad arguments, missing file, a check that could not run | | a gate fails |

## The four gates (in order; the first failure stops the run)

1. `compiler`: the target's real compiler (`@vue/compiler-sfc`, `svelte/compiler` in runes mode, `ngtsc` strict) and no
   `antheo-morph: not converted` mark in any output file.
2. `typecheck`: the strict type check (vue-tsc's, svelte-check's; Angular's strict compile covers it). `details` lists
   `path:line: message`.
3. `browser`: React and your file render in a sandboxed headless Chrome. Every state (idle, hover, active) and every
   step must match React at 99% or more (pixelmatch threshold 0.1), no DOM fact may differ after a step, no page error,
   and the page must show React's text and React's icons (each icon compared in its own box): a wrong digit or icon fails
   here even when the pixel score passes. The reason names the text where it first differs, or the icon's box.
4. `unmount`: after unmount, nothing may keep running (frames, timers, listeners, observers) that React does not leave.
   `gate` always runs it.

## Rules

- Never weaken, skip or work around a gate: no lower threshold, no removed state or step, no hidden element, no
  different props than the ones the user gave, no edit to the React original, no `@ts-ignore`, no `any`.
- A passing gate covers only the states and steps it compared. Say which ones in your report.
- When a gate keeps failing, report it plainly. Do not call the file converted.

## MCP

`npx antheo-morph mcp --root .` serves the same steps as tools: `morph_convert`, `morph_prove`, `morph_verify`,
`morph_gate`, `morph_learn` (the file alone gives the question; with `rule`, your rule is judged). `morph_convert` also takes a Vue, Svelte, Angular or .morph file, and `react` as a target (paths relative to the root; anything outside it is refused). `morph_gate` returns the same JSON as `gate --json`.
