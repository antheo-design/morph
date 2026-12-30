# Measured results

The numbers come from three sources, in this order of how much they should be trusted for your code: a library the maintainers wrote, and two libraries they did not.

**1. The maintainers' library.** A sweep of 380 real component files. Status includes every local file imported. Each cell is the count at the start of the hardening work and at this release.

| Target | Clean | Partial | Unsupported |
|---|---|---|---|
| Vue 3 | 80 to 258 | 141 to 85 | 159 to 37 |
| Svelte 5 | 147 to 265 | 71 to 81 | 162 to 34 |
| Angular | 28 to 245 | 18 to 79 | 334 to 56 |

Measured on 6 December 2026 on 0.3.4, every file finishing. Files whose output fails its own compiler: none on any of the three. **On 0.4.0 (25 December 2026)** the sweep gives Vue 246 / 97 / 37, Svelte 244 / 100 / 36 and Angular 232 / 86 / 62, again with no output that fails its own compiler; a second sweep on 27 December gave the same counts, and one on 29 December, with the last fixes of 0.4.0, gives Vue 247 / 97 / 36, Svelte 246 / 100 / 34 and Angular 239 / 81 / 60. The library has changed since 6 December. To tell the two causes apart, the files that were not clean were converted with the compiler of before 0.4.0 too: 12 of them on Vue, 10 on Svelte and 8 on Angular were clean there and are partial now, because 0.4.0 says where a function may read a newer value than React's, where effects run in another order, where an effect lists a function made anew, or where a memo's list leaves out something it reads. On 0.1 (4 December) the same sweep gave Vue 253 / 85 / 42, Svelte 263 / 81 / 36 and Angular 244 / 78 / 58. Version 0.3.3 as published gives Angular 243 / 79 / 58: it refuses two files that 0.1 converted, because a spread in their root element's style was written wrongly and the output failed the Angular compiler; 0.3.4 fixes it. The clean counts hold several files that an earlier sweep also counted clean and that were then found, by driving them in the browser, to behave differently from React: those were fixed, or carry a located warning and count as partial now.

What keeps the remaining files from converting, by how many files carry each cause: on all three targets markup built in script code (inside a component or at module level) is by far the largest; on Angular also render props. What keeps partial files partial: a callback ref that React calls again after every render (32 files of one family, on all three targets), type errors in the output (Vue 35, Svelte 20), `next/font/google` without `--fonts` (about 10), exit animations on Svelte (11), and on Angular a test of whether children were given (13).

**2. Outside test 1: shadcn/ui.** The 61 shadcn/ui components, converted without changes, now that Radix is mapped.

| Target | Clean | Partial | Unsupported |
|---|---|---|---|
| Vue 3 | 42 | 4 | 15 |
| Svelte 5 | 29 | 14 | 18 |
| Angular | 20 | 6 | 35 |

On 0.4.0 (29 December 2026): Vue 41 / 5 / 15, Svelte 30 / 16 / 15, Angular 30 / 8 / 23.

Almost every refused file here is refused for a library with no proven counterpart on that target (a `react-library` error): on Angular the Radix packages whose popup the Angular library places differently from Radix (popover, tooltip, the menus, select) and those it lacks or exposes differently (tabs, alert-dialog, slider); on all three the non-Radix libraries shadcn/ui uses (drawer, carousel, toast, calendar, command menu, resizable panels, charts).

**3. Outside test 2: Magic UI.** 81 animated components, converted without changes. Each cell is clean / partial / unsupported.

| Vue 3 | Svelte 5 | Angular |
|---|---|---|
| 45 / 23 / 13 | 44 / 20 / 17 | 43 / 16 / 22 |

One Magic UI file fails the Angular compiler: its React source has the same type error against the installed version of its library.

**Benchmark.** 41 everyday product components (Tailwind, variant maps, `forwardRef`, `...props`, controlled and uncontrolled state, Framer Motion) with interaction steps, each rendered beside React at rest, on hover, while pressed and through its steps. `same` means converted clean and at least 99 percent in every state and step. `noted` means the same, but converted `partial` with stated differences. `broken` means it failed to build, rendered blank or could not carry out a step React carries out.

| Target | Same | Noted | Broken |
|---|---|---|---|
| Vue 3 | 40 | 1 | 0 |
| Svelte 5 | 39 | 2 | 0 |
| Angular | 40 | 1 | 0 |

The noted cells: the toast on all three targets (a `motion-prop` warning: a layout change its component makes from an effect is not animated) and the motion button on Svelte (a spread onto a motion element). Each of them matched React at 100 percent in every state and step. On 0.1 the counts were Vue 41 and 0, Svelte 37 and 4, Angular 37 and 4: the toast on Vue was `same` then, before 0.2 converted layout animation and began to state that difference.

The benchmark also has `close` (renders, under 99 percent somewhere), `blocked` (not converted, or fails its compiler) and `unmeasured` (React itself renders nothing); those counts are in the benchmark output.

**Leak sweep.** 55 components (the 41 of the benchmark and 14 animated ones: canvases, shaders, timers) mounted, unmounted and compared with React, measured on 4 December 2026: Vue 55 of 55, Svelte 55 of 55 and Angular 55 of 55 leave nothing running that React does not leave. The React originals themselves leave something in 16 of the 55 (a listener or an observer of their own, or of a library they use); that is reported, and it is not counted against the output.

**shadcn/ui and Radix proof.** Twenty-two shadcn/ui components (twelve of them added on 3 December), copied into `tests/fixtures/radix/`, are rendered in React and in the converted output. Each cell shows the idle match, how many scripted steps matched at 99 percent or more, and whether unmount left anything running. Every cell was re-run on 3 December (afternoon) after verify's Tailwind build was fixed to build classes with `=` in their brackets (`data-[state=open]:…`), which it had silently left out for React and the targets alike: every cell proven before still passes with shadcn's state styles painted.

| Component | Vue (reka-ui) | Svelte (bits-ui) |
|---|---|---|
| Dialog | idle 100%, 7 steps at 100%, leak clean | idle 100%, 7 steps at 100%, leak clean; DOM differs: data-state on the title, description and close buttons |
| Tabs | idle 100%, 3 steps 99.59 to 100%, leak clean | idle 100%, 3 steps 99.59 to 100%, leak clean |
| Accordion | idle 100%, 3 steps at 100%, leak clean | idle 100%, 3 steps at 100%, leak clean; DOM differs: the open panel has no region role |
| Switch | idle 100%, 4 steps at 100%, leak clean | idle 100%, 4 steps at 100%, leak clean |
| Checkbox | idle 100%, 3 steps at 100%, leak clean | idle 100%, 3 steps at 100%, leak clean |
| DropdownMenu | idle 99.98%, 6 steps at 100%, leak clean; DOM differs: after a keyboard open focus is on the menu, not its first item | idle 99.98%, 6 steps at 100%, leak clean; DOM differs: the menu is not labelled by its trigger |
| Select | idle 100%, 5 steps at 100%, leak clean; DOM differs: data-state on the item indicator | not converted: refused (bits-ui keeps focus on the trigger where Radix moves it into the list; one step matched 56.52%) |
| Tooltip | idle 100%, 3 steps at 100%, leak clean; DOM differs: data-state sits on a different element | idle 100%, 3 steps at 100%, leak clean; DOM differs: data-state sits on a different element and reads instant-open |
| Slider | idle 100%, 5 steps at 100%, leak clean | idle 100%, 5 steps at 100%, leak clean (morph's own slider, not bits-ui's, whose PageUp, PageDown and Shift+Arrow steps differ from Radix) |
| Progress | idle 100%, 2 steps at 100%, leak clean | idle 100%, 2 steps at 100%, leak clean |
| Toggle | idle 100%, 4 steps at 100%, leak clean | idle 100%, 4 steps at 100%, leak clean |
| AspectRatio | idle 100%, 2 steps at 100%, leak clean | idle 100%, 2 steps at 100%, leak clean |
| Collapsible | idle 100%, 4 steps at 100%, leak clean | idle 100%, 4 steps at 100%, leak clean (morph's own collapsible: a closed content's children leave the page, as in Radix) |
| ToggleGroup | idle 100%, 5 steps at 100%, leak clean; DOM differs: the items are buttons with `aria-pressed` where Radix gives radios with `aria-checked` (a `radix-behaviour` warning) | idle 100%, 5 steps at 100%, leak clean |
| AlertDialog | idle 100%, 5 steps at 100%, leak clean | idle 100%, 5 steps at 100%, leak clean (morph's own alert dialog: focus on Cancel when it opens) |
| HoverCard | idle 100%, 3 steps at 100%, leak clean | gated: the open card matched 50.55% after a hover and 59.64% after a focus |
| ScrollArea | idle 100%, 3 steps at 100%, leak clean (a click inside the list first: 100%, after reka-ui's viewport was given no tabindex, as Radix's) | idle 100%, 3 steps at 100%, leak clean; DOM differs: the scrollbar carries no `data-state` (a `radix-behaviour` warning) |
| RadioGroup | idle 100%, 6 steps at 100% (arrow keys held as a person holds them), leak clean | idle 100%, 6 steps at 100%, leak clean |
| Direction | idle 100%, 5 steps at 100%, leak clean; DOM differs: the toggle group's items are buttons with `aria-pressed` (as in ToggleGroup) | idle 100%, 5 steps at 100%, leak clean (morph's own provider; the toggle group's items are radios, as in Radix) |
| Menubar | gated: after a click opens a menu Radix moves focus into it and reka-ui keeps it on the trigger, so ArrowRight leaves File open (0.00%) | gated: 76.01% from the first click; after ArrowRight bits-ui focuses the next menu's first item where Radix focuses the menu |
| NavigationMenu | gated: Enter, Escape, Tab, hover, leave and a click at 100%, but a click on the open trigger closes it in Radix and not in reka-ui (0.00%) | gated: the same, in bits-ui |
| ContextMenu | idle 100%, 10 steps at 100% (right clicks, held arrows, Enter, clicks, Escape), leak clean | idle 100%, 10 steps at 100%, leak clean; DOM differs: the trigger is a `div` where Radix's is a `span` (a `radix-behaviour` warning) |

A gated package keeps its map (checked against the type declarations by the map tests) but is refused on that target with a located `react-library` error that says what was measured (`VUE_GATED` in `src/targets/vue/radix/index.ts`, `BITS_GATED` in `src/targets/svelte/radix/packages.ts`), until its browser proof passes.

`tests/visual/radix.test.ts` requires, for each cell, no error-level diagnostic, zero type errors, a pixel match at threshold 0.1 with a 99 percent pass bar in idle and after each scripted step, and a clean unmount leak check.

**UI SDK proof (unreleased, 7 December 2026).** The UI SDK pilots, copied into `tests/fixtures/ui-sdk/`, rendered in React and in the converted output with scripted pointer and keyboard steps and agent actions (each one `createAgent().act(...)` on the page). Each cell is the lowest match over idle, every step and every agent action.

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| Menu (the pilot's `menuBehaviour` and panel keys; 10 steps, 4 agent actions) | 100% | 100% | 100% (noted: the element ref given to a part is a box with no setter) |
| Dropdown (the pilot's `selectBehaviour`; 9 steps, 3 agent actions) | 100% | 100% | 100% (noted, the same) |
| Command palette (the pilot's file as it ships; 13 steps, 2 agent actions) | 99.74% | 100% | 100% |

Every other component of the maintainers' library that rendered UI SDK parts at the end of 7 December (27 files), through `scripts/ui-sdk-proof.mjs`: its `Demo.tsx` when it has one, else the component itself, with a script found on the React page. Where a component scores short, it was measured on its version before its UI SDK conversion too, or converted statically, to tell what holds it back:

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| Toast | same | same | same (100%; its root element is now kept out of Angular's hostless form, which cannot carry a part's directive) |
| Expanding search | same | noted | blocked: module-level markup in its data (`module-jsx`), as before UI SDK |
| Feedback | same | same | close: a checkbox's checked state and focus, the same before UI SDK |
| Menu morph | close: focus not returned after Escape | close (94.85%) | close (84.15%); the same scores before UI SDK |
| Command palette, through its demo | broken: the demo's `{...props}` passes `items` as undefined (`props-spread`) | same | blocked: the demo's module-level icons (`module-jsx`) |
| Agent cursors, through its demo | broken: the demo reads a React context at run time (`react-api`) | broken: the same | blocked: the same, and module-level markup |
| Agent checkpoints, agent handoff, autonomy dial, catch-up, bridge board, context menu | blocked | blocked | blocked |
| The 15 generated menus (dropdown menu, dropdown, menu bar, in five effects) | blocked | blocked | blocked |

The blocked rows were blocked by the same constructs before their UI SDK conversion: markup held in script values (`jsx-in-script`, `jsx-in-expression`, `module-jsx`), a loop that counts while it renders (`loop-mutation`), markup passed as data (`slot-prop`), and, through their demos, React's runtime APIs. The agent pieces' own files convert clean on Vue and Svelte (checkpoints, cursors, handoff) and on Angular (cursors); their demos do not. Where the map itself refuses, it says so: the generated menus give `render` as a value (`asPart={(panel) => <MenuParts.Content render={panel} />}`) and onto the menu's own `Slot` component, and on Angular their parts and the context menu's sit in other components than their `Root`; the bridge board's `onAccess` callback takes three arguments, which an Angular output does not pass.

**UI SDK proof, the pieces converted after that (7 and 8 December 2026).** The other 87 files of the maintainers' library that import `@ui-sdk/react/primitive` and were not in the list above: the agent pieces, the blocks (ink blocks, grouped table, invite panel, invoice table, preferences), the interactions, the sliders, the kit's chat screen, context meter and settings, and ten widgets of the kit's shared app core (the eight app screens themselves are left out, they were being edited). The same script and rules: the `Demo.tsx` beside a component when it renders it, else the component with no props. Verdicts per target (same, noted, close, broken, blocked, unmeasured):

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| All 87 files | 16, 5, 12, 9, 40, 5 | 15, 13, 9, 5, 41, 4 | 9, 0, 8, 4, 64, 2 |

Where a file scored short, its version from before its UI SDK conversion (`git show <commit>^`, with the files it imports from the same commit) was measured in the browser, or compiled for the blocked ones, to tell what holds it back. "Broken" here is mostly a step React carries out that fails in the target, or a verify that ran past its 60 seconds; "unmeasured" is a component that does not render with no props (React itself throws).

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| Feature voting, What's new | same | same | same |
| Trial ended | noted | same | same |
| Forecast card | noted | noted | same |
| Sliders: editor, glow, gooey | same | noted | same |
| Newsletter | close (97.45%, the same before UI SDK) | noted | same |
| Account checkup, delivery tracker, revenue bridge, trend lens, two-factor, welcome tour, maintenance | same or noted (99.59% to 100%) | same or noted | blocked: `jsx-in-expression` (checkup, tracker), `module-jsx` (tour), `validation-failed` for the other four (below); all blocked before too (`angular-dynamic-tag`, `jsx-in-expression`) |
| Run trail, split morph, segmented control, tabs, confirm flow | same or noted (100%) | same or noted | blocked: `jsx-in-script`, `module-jsx`, `angular-spread`; run trail is new: it compiled before UI SDK, and is now refused for the Root's `onPress` taking more than one argument (`ui-sdk`) |
| Image compare | close (98.68%, the same before) | close (98.68%) | same |
| Wheel picker | same | close (98.24%; 98.25% before) | close (98.24%; 98.25% before) |
| Reaction bar | close (98.97%, the same before) | close (97.95%; 98.97% before) | close (97.95%; 98.97% before) |
| Hold morph | close (17.93%; 0% before) | close (97.71%; noted before) | close (87.79%; 85.12% before) |
| Form morph | close (0%; 8.58% before) | noted (close before) | close (88.51%; 89.32% before) |
| Confirm morph, publish morph | close (0%, 7.16%; the same before) | close (98.82%, 98.99%; noted 100% before) | blocked: `render-prop`, as before |
| Peek card | close (84.71%, the same before) | close (47.52%, the same) | blocked: `validation-failed`; close 84.71% before UI SDK |
| Type morph | broken (verify past 60 s; close 0% before) | broken (noted 99.09% before) | broken (close 89.64% before) |
| Smart scheduler | close (18.87%, the same before) | close (96.06%; same 100% before) | close (90.86%; 96.16% before) |
| Pricing | close (17.79%; 46.07% before) | close (47.04%; 45.59% before) | blocked: `module-jsx`, as before |
| API keys | close (88.16%, the same before) | same (99.65%) | close (88.16%, the same) |
| Lead radar | broken (the same before) | same (99.62%) | blocked: `jsx-in-expression`, as before |
| Invite panel | broken (the same before: a textbox the step types into is missing in Vue) | same | close (53.35%, the same before) |
| Invoice table | close (83.69%, the same before) | same | blocked: `angular-render-write`, as before |
| Preferences | broken (same 100% before: the radio buttons of a choice are missing in Vue) | same | blocked: `ui-sdk` (noted 100% before) |
| Build tier card | same | same | close (79.93%; blocked before) |
| Dispatch queue | broken (the tab labels are not found; blocked before: `react-library`) | noted | blocked: `ui-sdk`, `module-jsx`, `react-api` |
| Prompt dock | broken (the same before) | broken (the same) | blocked: `module-jsx`, `react-api`, as before |
| Cancel flow | broken (a step selects a radio by its React-generated id; blocked before: `react-library`) | broken (the same) | broken (the same) |
| Contribution graph, usage graph | broken (verify past 60 s, the same before) | broken (the same) | broken (the same) |
| Mood wheel, context meter, settings | unmeasured (no props: React itself throws) | unmeasured | unmeasured (mood wheel); blocked (context meter `validation-failed`, settings `ui-sdk`; settings compiled before) |
| 20 agent pieces through their demos (engine dial, eval board, MCP servers, memory ledger, model router, parallel attempts, proof chip, quick choice, redline edit, research run, scope check, search trail, shell feed, span cascade, starter prompts, step blueprint, stream reply, swarm map, thought fold, tool call card) | blocked | blocked | blocked |
| Grouped table, setup checklist, cd player, mood pals, pixel menu (two files), action bar, command bar, timeline feed, toggle checklist, chat screen, sliders steps | blocked | blocked | blocked |
| 10 app-core widgets (segmented, menu button, select field, date pick, dialog, side panel, form panel, sidebar, header, overlays) | blocked (`module-jsx`, `unknown-hook`; `ui-sdk` for date pick); segmented and menu button unmeasured | blocked (adds `ref-expression`) | blocked (adds `motion-hook`, `angular-dynamic-tag`) |

The blocked Vue and Svelte rows were blocked by the same constructs before UI SDK (`jsx-in-script`, `jsx-in-expression`, `module-jsx`, `slot-prop`, `map-statement`, `loop-mutation`, `react-useReducer`, `imperative-handle`); where UI SDK adds a code (grouped table, tool call card and the pixel menu add `ui-sdk`, `react-library` or `slot-prop` for a `render` that is a component or has children beside it) the file was blocked on the other codes first. No file that compiled to Vue or Svelte before is blocked now. The app-core widgets were not measured on their version before the conversion: their blocking codes (`module-jsx`, `unknown-hook`) are not UI SDK constructs, and only date pick adds a `ui-sdk` one.

What UI SDK changed, from the pre-conversion measurements:

- **Angular refuses a Root whose handler takes a second value.** Run trail (`onPress`), settings (`onSet`), preferences (`onChoose`) and, in the blocked rows, MCP servers, memory ledger, redline edit, search trail, step blueprint, swarm map, timeline feed, toggle checklist and dispatch queue (`onSettle`): the map says "Not converted to Angular", an honest refusal of the same kind as the bridge board's three-argument `onAccess`, and it is followed by an `angular-dynamic-tag` for the Root. Run trail, settings and preferences compiled to Angular before. Fixed in 0.3.6 (below).
- **Angular output declares an input and an output of one name.** When an option and its change handler share a name once `on` is dropped (`prep` and `onPrep`; `email`, `move`, `metric`, `code`), the emitted class has `readonly prep = input(...)` and `readonly prep = output(...)`, and Angular's validation fails with "Duplicate identifier". It hits peek card (compiled and scored 84.71% before) and maintenance, revenue bridge, trend lens and two-factor (blocked on `angular-dynamic-tag` before). A map bug, fixed in 0.3.6 (below).
- **Vue loses the radios of preferences.** Preferences' choice rows pass `render` as a vnode: `h(PrefParts.Option, { render: h('button', ..., [label]) })`. In Vue the buttons are not in the page (the step `click radio "Right away"` matches nothing); the version before UI SDK was 100%, and Svelte is the same as React. A map bug: Vue's part takes `render` as a slot, and `h()` gave it as a prop. Fixed in 0.3.6 (below).
- **Small drops.** Smart scheduler on Svelte (100% to 96.06%) and Angular (96.16% to 90.86%), pricing on Vue (46.07% to 17.79%), reaction bar on Svelte and Angular (98.97% to 97.95%), confirm morph, publish morph and hold morph on Svelte (noted to close, 97.71% to 98.99%), type morph on all three (verify now past 60 s). Measured again below: the scores move from run to run on the same output, and type morph is verify's time limit. Hold morph on Vue (0% to 17.93%), form morph on Svelte (close to noted) and pricing on Svelte (45.59% to 47.04%) went up.
- Everything else short here (API keys, newsletter, lead radar, invite panel, invoice table, image compare, prompt dock, contribution and usage graph, wheel picker) scored the same before UI SDK.

**Fixed in 0.3.6, measured again (8 December 2026).** The regressions above were fixed in the map (each with a test that fails on the code before; see the changelog), and the files they touched were measured again with the same script, before the fixes (at the commit of the measurement above) and after them:

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| Maintenance, revenue bridge, trend lens, two-factor | same (100%), unchanged | same (100%), unchanged | blocked (`validation-failed`, "Duplicate identifier") → **same, 100%** (all four were blocked before UI SDK too) |
| Peek card | close (84.71%), unchanged | close (47.52%), unchanged | blocked (`validation-failed`) → **close, 84.71%**, as before UI SDK |
| Run trail | same, unchanged | noted, unchanged | blocked (`ui-sdk`: `onPress` takes two values) → **same, 100%** |
| Preferences | broken (its radios missing) → **same, 100%** | same, unchanged | blocked (`ui-sdk`) → **noted, 100%**, as before UI SDK |
| Settings | unmeasured, unchanged | unmeasured, unchanged | blocked (`ui-sdk`, then a typed key handler that lost its type) → converts; unmeasured, as on Vue and Svelte (with no props React itself throws) |
| Type morph | broken (verify past 60 s) → close (0%) | broken → noted (99.09%) | broken → close (89.64%): each exactly its score before UI SDK |

Peek card was measured one target at a time: React and all three targets in one verify ran past verify's 60-second limit on this machine while another heavy job was running (on 7 December the same verify finished in 50 s). Type morph's verify ran past 60 s in two runs and finished in 42 s in the third, with the scores above: the limit, not the map.

What is left of the smaller drops, and why each is not a map bug or is not fixed:

- **Smart scheduler.** The one short step is ArrowRight on the time wheel, whose spring is in flight when the step is shot. On the same output it scored, on Svelte, 96.06%, 90.81% and 92.70% in three runs (100% in the one run before UI SDK), and on Angular 90.86%, 100% and 90.75% (96.16% before). The keys moved into the primitive's slot listener (`on: { keydown }`), so the wheel starts from another listener than React's own handler; the step after it and the DOM facts match. A difference of timing in flight, not of state; not fixed.
- **Pricing on Vue.** 17.79%, 45.67% and 42.01% on the same output (46.07% before UI SDK): the worst step is a different one in each run (Previous plan, Yearly), mid-transition. What is wrong in every run, before UI SDK too, is the seats field: typing 47 into it leaves 7 on Vue and Svelte.
- **Reaction bar on Svelte and Angular** (97.95%, three runs alike; 98.97% before). After Add reaction, React and Vue match exactly; on Svelte 440 pixels differ, all in the tray's row of emojis after the first: the tray's staggered entrance is at another point when the step is shot. The tray, the bar and every DOM fact match. Not traced further; not fixed.
- **Confirm, publish and hold morph on Svelte.** The Cancel step, mid-fold, scored 100% and 98.82% for confirm morph on the same output, 98.99% twice for publish morph and 97.71% and 99.11% for hold morph. The fold's last frames, not its end state (the step after Cancel matches). Not fixed.
- **Type morph** is the 60-second limit above.

The raw results of these runs are `.benchmark/ui-sdk-proof-fix-before.json`, `ui-sdk-proof-fix-after-1.json`, `ui-sdk-proof-fix-after-2.json` and `ui-sdk-proof-fix-peek-<target>.json` in the maintainers' working copy (the folder is not published).

**The kit's eight app screens (8 December 2026).** The entry components of the kit's whole apps (CRM, files, inbox, invoices, month calendar, project board, revenue dashboard, team directory: `CrmApp.tsx`, `Files.tsx` and so on, with no props, as the script does), measured with the same script after the fixes above, and their versions from before their UI SDK conversion (the kit as it was at the parent of the first UI SDK commit on it, `17b7b37a^`, app-core included) measured the same way:

| | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| All eight, after the conversion | blocked | blocked | blocked |
| All eight, before it | blocked | blocked | blocked |

They are blocked by the same constructs before and after UI SDK, none of them UI SDK's: markup built in script code by the shared app frame (`frameCommands`, `jsx-in-script`), markup in expressions and module data (`jsx-in-expression`, `module-jsx`), markup passed as data (`slot-prop`), React 19's `useEffectEvent` (`unknown-hook`; `hook-return` on the revenue dashboard), and on Angular spreads, refs and dynamic tags as well. UI SDK adds one code on five of them (CRM, invoices, month calendar, project board, team directory; not files, inbox or the revenue dashboard): the shared date picker's trigger gives `render` a value chosen at run time (`<DateParts.Trigger render={…}>` with a condition), which no target's part can be given (`ui-sdk`, with `react-library` for the React adapter imports that then stay). No screen that converted before is refused now, and none converts on either side: the screens are measured here so the record has them, and they are a measure of morph's general reach (app-frame markup in script, `useEffectEvent`), not of the UI SDK map. Raw results: `.benchmark/ui-sdk-proof-kit-apps.json` and `ui-sdk-proof-kit-apps-pre.json`.

**The site's generated menus (0.3.8, 13 December 2026).** The 17 menus generated from one template (`src/components/creative/menus`: Dropdown, DropdownMenu and Menubar with the Dissolve, Glitch, Particles and Pixels effects; `pixel-menu`'s dropdown and pixel-menu) were refused on every target on 0.3.7. On 0.3.8 the six dropdowns convert on all three targets (partial: Vue's `ref-prop` warning for the trigger ref handed to the panel, which places the panel; and Svelte's narrower DOM attribute types in pixel-menu's core). Rendered beside React (`tests/site/visual/menus-site.test.ts`, the six options given as props and the highlight given a colour pixelmatch sees): at rest, opening from a click, two arrow keys walking the rows, choosing with Enter, and an agent's `open` through UI SDK's agent bridge, each step after an effect given 4.5 s of virtual time.

| Dropdown | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| Dropdown | 100% in all 6 | 100% in all 6 | 100% in all 6 |
| DissolveDropdown | 100% in all 6 | 100% in all 6 | 100% in all 6 |
| GlitchDropdown | 100% in all 6 | 100% in all 6 | 100% in all 6 |
| ParticlesDropdown | 100% in all 6 | 100% in all 6 | 100% in all 6 |
| PixelsDropdown | 100% in all 6 | 100% in all 6 | 100% in all 6 |
| pixel-menu PixelSelect | 100% in all 6 | 100% in all 6 | 100% in all 6 |

No DOM fact differs from React's after any step (focus, `aria-expanded`, `aria-selected`, `data-state`, the accessible names) and no page logs an error. Not compared with the same files on 0.3.7, which refused them. Measured 1.5 s into the effects instead of 4.5 s, every cell is the same but ParticlesDropdown on Vue, whose particles are a few frames off React's while they fly (opening 15.99%, the agent's open 15.94%; 100% once the effect hands over). Before the last two fixes of 0.3.8 the effect dropdowns did not open on Vue (63.82%: the hook read the Vue Ref's `.current`) and threw NG0950 on Angular (0.91%).

The five menubars are refused on every target, each reason located: on Vue and Svelte their rows hand their children to a function (`labelFrom(children, textValue)`) and their trigger and rows read the forwarded ref as a value (`assignRef(forwardedRef, el)`); on Angular their parts sit in exported components the caller places inside the root, and their children are read as a value. With the glass hook and the panel converted and these not yet said, they rendered on Vue and Svelte but did not open (66.70 to 67.30% on opening, 0 to 49% on the keys), which is why they are said. The five DropdownMenus and pixel-menu stay refused for their own `Slot` (`isValidElement`, `cloneElement`, given to a part's `render`) and, for pixel-menu, React's `Children`.

Over the 109 files of the maintainers' library that render UI SDK parts (each compiled with the real compilers, on 0.3.7 and on 0.3.8 on 13 December 2026), blocked files go from 46 to 40 on Vue, 48 to 42 on Svelte and 62 to 56 on Angular: the six dropdowns, on each target. No file that converted on 0.3.7 is blocked or less clean on 0.3.8. `jsx-in-script`, the most frequent cause on every target on 0.3.7 (27, 27 and 28 files), is in 10, 10 and 22. The eleven other menus keep their refusals under the reasons above.

**Module markup and element values (0.3.9, 14 December 2026).** Two shapes of markup held in script values, worked on side by side: markup at module level a component reads through its own code (a pick from a module table, a component factory, word-span builders), and render helpers reached through script values (a literal default parameter, a test of a helper's result kept in a local, a local built from the component's own helper, a component picked from a helper's arguments on Angular, tree helpers on Vue). Each file they unblock, rendered beside React with its own defaults, at rest and after its steps (`tests/site/visual/module-markup-site.test.ts`, `element-values-site.test.ts`):

| File | Vue 3 | Svelte 5 | Angular |
|---|---|---|---|
| SpanCascade (select a span, ArrowDown, ArrowUp) | 100% in all 4 | 100% in all 4 | 100% in all 4 |
| MemoryLedger (8 steps found on the React page) | 100% in all 9 | 100% in all 9 | refused (`module-jsx`) |
| StarterPrompts (5 steps found on the React page) | 100% in all 6 | 100% in all 6 | refused (`module-jsx`) |
| SelectField (open, ArrowDown twice, Enter) | 100% in all 5 | 100% in all 5 | refused (`motion-hook`) |
| ProofChip (5 steps found on the React page) | 99.37% to 99.50% | refused (`validation-failed`) | refused (`module-jsx`, `angular-render-write`) |
| SwarmMap (fold a branch, select a row) | 100% in all 3 | converted before | 100% in all 3 |
| QuickChoice (pick an option, next question) | converted before | 100% in all 3 | 100% in all 3 |
| MoodPals (ArrowRight twice) | 100% in all 3 | 100% in all 3 | refused (`validation-failed`, as on 0.3.8) |
| ToggleChecklist (open the list) | 100% in both | 100% in both | 100% in both |
| StepsSlider (ArrowRight, End) | 100% in all 3 | 100% in all 3 | refused (`validation-failed`) |
| SplitMorph (open the split) | converted before | converted before | 100% at rest, 97.97% open |

No DOM fact differs from React's after any step and no page logs an error. SplitMorph's open step on Angular: the Confirm button appears under the pointer that clicked, and Angular's page shows its hover style (a 1.03 scale, a deeper fill) where React's waits for the pointer to move. Four of these files first converted with no error but rendered other than React (SelectField's list never opened, ProofChip was blank on Vue, StarterPrompts went blank after Shuffle on Vue, MemoryLedger's fields never took the focus on Vue), as did MoodPals on Vue (NaN attributes): each was an output fault, fixed in 0.3.9 before these were measured. Not compared with the same files on 0.3.8, which refused them.

Over the 109 files of the maintainers' library that render UI SDK parts (each compiled with the real compilers on 0.3.8 and on 0.3.9, 14 December 2026), blocked files go from 40 to 31 on Vue, 42 to 34 on Svelte and 56 to 51 on Angular; clean files from 44 to 47, 34 to 36 and 33 to 36. No file that converted on 0.3.8 is blocked or less clean on 0.3.9.
**The gate's content check (0.3.10, 14 December 2026).** A hand-written Vue file for the site's engine dial, run through `gate` as an agent in an editor would: correct, it passes all four gates at 100%; with the speed bar's clock swapped for the wallet it passed on 0.3.9 (lowest match 99.96%), with the cost bar's icon missing it passed (99.77%), and with the quality note wrong it failed only by luck (the meter's `aria-valuetext`). On 0.3.10 all three fail the browser gate: the swapped icon at 25% of its box, the missing one at 32%, the note on its text. Over the visual suite's correct conversions (every visual and site test, run with the check on): no text differs, and of 1,544 icon boxes 1,540 match at 0%, the other four at 8.6% (one icon caught mid-transition), under the 15% limit. Two cases set the method: ConfirmMorph and PublishMorph on Vue draw their bin a whole pixel to the right of React's (21% and 32% of the box in place, 0% at that shift), and a Radix dialog's close icon on Svelte sits a fraction of a pixel off (8.6% in place with pixelmatch's anti-aliasing test, 17% without it): each icon is judged at the lower of the two. Patch size alone was measured first and dropped: correct conversions make patches of 175 to 730 pixels (a word placed a fraction of a pixel off, a switch knob a frame later), a wrong icon 60. Where the check differed from React on the suite, it was a deliberate sabotage of a test (a label, a URL, a dead button), the radix tooltip's screen-reader copy and a React textarea's value written into its text (both now left out), or a real fault: ProofChip on Vue printed a function's code in its chevron (fixed in 0.3.10). The check costs nothing measurable (ConfirmMorph on Vue with three steps: 36.8 s with it and without it).

**Tests.** 6,300 tests: unit, integration, visual (React against each target in a headless browser) and security. On the 0.4.0 tree (30 December 2026, in the maintainers' monorepo) all of them pass. The 312 tests of the files that start a browser ran three files at a time. Four of those files had failures beside the others: two count the temp folders on the machine, one waited too long for a picture, and one compared two of its four steps. All four passed when run again one after the other. Proof changed once more after that, so every test that uses it ran again on the final sources. Earlier releases had 1,422 tests. On the 0.3.10 tree (14 December 2026, the test build compiled afresh from the final sources) one full run passed 1,419. The other three are security tests that count every headless Chromium on the machine, and two other jobs on the test machine were running Playwright browsers (a local server and a render bench): run again alone, two pass, and one (an abandoned verify leaves no Chromium behind) still counts a browser of those jobs, none of morph's; 0.3.10 changes nothing in how verify starts or closes its browsers, and the test passed on 0.3.9. On the 0.3.9 tree (14 December 2026, in the maintainers' monorepo, the test build compiled afresh from the final sources) all 1,413 pass, in two runs on the same tree: the unit and integration tests (1,110 of 1,110) and the visual, security and site tests (338 of 338; the 35 site integration tests are in both). On the 0.3.8 tree (13 December 2026, in the maintainers' monorepo) one full run of the 1,375 then present passed 1,365. Three of the other ten were real, faults of this release's first fixes, each fixed and passing when run again: a hook's latest-value ref read in a timeout inside its effect read the effect's value on Angular (cross-requests), an element ref in a library hook's options was boxed on Vue (motion-dom-hooks: motion-v's `useScroll` takes the Ref), and `Children.map(children)` was said to hand the children to a function (vue-kept-values). Six were the new menus test's own pattern for Vue's known `ref-prop` type error, which missed `HTMLElement`: the six pass when run again, 100% in every state and step. One verify stopped at its 60 s limit on a machine running other jobs (the Hold Morph on Svelte, passing alone). After those fixes the unit and integration tests (the site's too) ran again on the final tree: 1,095 of 1,095 pass, and the 12 dropdown cases on Vue and Angular were rendered again, 100% in every state and step. The one test added after the full run (a function written at the element of a component that only calls it) passes. On the 0.3.7 tree (9 December 2026, in the maintainers' monorepo) one full run passed 1,329. The other 13 failed for the machine, not the code, and each passed when run again on its own: 11 visual Radix cases whose React page did not build because another process held the system temp folder (esbuild: "Cannot read directory"), one verify stopped at its 60 s limit with the machine's processor at 97% (the Menu Morph on Svelte: 60.4 s and 63.4 s alone, both passing), and one layoutId underline shot mid-flight on Vue (88.28% in the full run; its file passed 6 of 6 alone). On the 0.3.6 tree (8 December 2026) one full run of the 1,320 then present passed 1,316, the other four passing when run again. A standalone clone of the public repository runs fewer: about 100 of the tests read the maintainers' own components and are left out there.

**When these were measured.** All on 6 December 2026 unless a line says otherwise. The benchmark of 41 components was run again on 0.4.0 on 29 December 2026: the same counts as before on Vue and Svelte, and on Angular one more is the same; the visual tests passed on 29 December, and shadcn/ui was converted again that day; the other measurements here that compare pages in a browser have not been taken again on 0.4.0. The maintainers' library: on 0.3.4. shadcn/ui in the tables above and Magic UI: on 0.3.3, and Angular again on 0.3.4 with the same counts (the only change between the two versions is in the Angular target). The benchmark: on 0.3.3. A second run on 0.3.4 gave the same counts, but in it one accordion step timed out in React itself, so that step and the two after it were not compared in that run. The leak sweep and the shadcn/ui and Radix proof table are from 0.1 (3 and 4 December) and have not been run again as measurements; the tests behind the proof table are part of the suite and pass on 0.3.4.

How to read these numbers: the figures for the maintainers' own library are the best case, because the compiler was built against that code. The two outside libraries show what to expect on code written by other people. A file marked `partial` converts with warnings, and those warnings must be read: each one names a difference from React. Run `batch` on your own components to get your number; it takes a folder and prints the same clean, partial and unsupported counts, with the top causes.

---

[Back to the README](../README.md)
