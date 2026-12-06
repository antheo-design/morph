# Measured results

The numbers come from three sources, in this order of how much they should be trusted for your code: a library the maintainers wrote, and two libraries they did not.

**1. The maintainers' library.** A sweep of 380 real component files. Status includes every local file imported. Each cell is the count at the start of the hardening work and at this release.

| Target | Clean | Partial | Unsupported |
|---|---|---|---|
| Vue 3 | 80 to 258 | 141 to 85 | 159 to 37 |
| Svelte 5 | 147 to 265 | 71 to 81 | 162 to 34 |
| Angular | 28 to 245 | 18 to 79 | 334 to 56 |

Measured on 6 December 2026 on 0.3.4, every file finishing. Files whose output fails its own compiler: none on any of the three. On 0.1 (4 December) the same sweep gave Vue 253 / 85 / 42, Svelte 263 / 81 / 36 and Angular 244 / 78 / 58. Version 0.3.3 as published gives Angular 243 / 79 / 58: it refuses two files that 0.1 converted, because a spread in their root element's style was written wrongly and the output failed the Angular compiler; 0.3.4 fixes it. The clean counts hold several files that an earlier sweep also counted clean and that were then found, by driving them in the browser, to behave differently from React: those were fixed, or carry a located warning and count as partial now.

What keeps the remaining files from converting, by how many files carry each cause: on all three targets markup built in script code (inside a component or at module level) is by far the largest; on Angular also render props. What keeps partial files partial: a callback ref that React calls again after every render (32 files of one family, on all three targets), type errors in the output (Vue 35, Svelte 20), `next/font/google` without `--fonts` (about 10), exit animations on Svelte (11), and on Angular a test of whether children were given (13).

**2. Outside test 1: shadcn/ui.** The 61 shadcn/ui components, converted without changes, now that Radix is mapped.

| Target | Clean | Partial | Unsupported |
|---|---|---|---|
| Vue 3 | 42 | 4 | 15 |
| Svelte 5 | 29 | 14 | 18 |
| Angular | 20 | 6 | 35 |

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
| Angular | 39 | 2 | 0 |

The noted cells: the toast on all three targets (a `motion-prop` warning: a layout change its component makes from an effect is not animated), the alert on Angular (a test of whether children were given) and the motion button on Svelte (a spread onto a motion element). Each of them matched React at 100 percent in every state and step. On 0.1 the counts were Vue 41 and 0, Svelte 37 and 4, Angular 37 and 4: the toast on Vue was `same` then, before 0.2 converted layout animation and began to state that difference.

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

**Tests.** 1,291 tests: unit, integration, visual (React against each target in a headless browser) and security. On the 0.3.5 tree (6 December 2026, in the maintainers' monorepo) all 1,291 passed in one run. A standalone clone of the public repository runs fewer: about 60 of the tests read the maintainers' own components and are left out there.

**When these were measured.** All on 6 December 2026 unless a line says otherwise. The maintainers' library: on 0.3.4. shadcn/ui and Magic UI: on 0.3.3, and Angular again on 0.3.4 with the same counts (the only change between the two versions is in the Angular target). The benchmark: on 0.3.3. A second run on 0.3.4 gave the same counts, but in it one accordion step timed out in React itself, so that step and the two after it were not compared in that run. The leak sweep and the shadcn/ui and Radix proof table are from 0.1 (3 and 4 December) and have not been run again as measurements; the tests behind the proof table are part of the suite and pass on 0.3.4.

How to read these numbers: the figures for the maintainers' own library are the best case, because the compiler was built against that code. The two outside libraries show what to expect on code written by other people. A file marked `partial` converts with warnings, and those warnings must be read: each one names a difference from React. Run `batch` on your own components to get your number; it takes a folder and prints the same clean, partial and unsupported counts, with the top causes.

---

[Back to the README](../README.md)
