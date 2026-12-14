# Verification

`verify` answers whether the converted component looks and behaves like the React one.

```sh
npx antheo-morph verify src/components/Switch.tsx \
  --states idle,hover,active \
  --steps steps.json \
  --unmount \
  --report-dir verify-out
```

It renders React and each web target you ask for (Vue and Svelte by default, Angular with `--target`) in a sandboxed headless Chromium and compares screenshots with pixelmatch (threshold 0.1). The pass bar is 99 percent. A blank render scores 0 (`verify-blank`), because two empty pages match perfectly and prove nothing. A hover or press counts only if it visibly changes the React render. A component that fills its parent, such as a background, needs `fill: true` in the API.

**States.** `idle`, `hover` and `active`, with a virtual clock stepped between them. The clock covers everything a page can read time from: timers, frames, `performance.now`, `Date`, event `timeStamp`s, `document.timeline`, `performance.timeOrigin`, idle callbacks, observers, CSS and Web Animations. An image's load or error event reaches the page at the next step after it arrives, and a CSS background image is decoded and painted before the step it appears on ends. Chrome rasterizes on the CPU. Random numbers (`Math.random`, `crypto.getRandomValues`, `crypto.randomUUID`) come from one fixed seed on every page, reset right before the component mounts. That makes each page's own sequence repeatable from run to run. It also means a framework runtime's draws at load (react-dom draws some) do not shift the component's numbers. Two pages draw the same values only when their code asks for random numbers in the same order, which a faithful conversion does. Measured on the build workspace: after the reset, React, Vue, Svelte and Angular made the same 4,794 calls, the first of them from the component's own code, none from the framework during mount. The same page therefore gives the same pixels in every run: a spinning 3D ring of 20 photos measured 100.00% ten runs in a row, with byte-identical screenshots. With GPU rasterization it had measured 98.87% to 100% between runs, from photos rasterized differently.

**Interaction steps.** A JSON script of up to 24 actions (`click`, `right-click`, `hover`, `leave`, `focus`, `type`, `press`, `drag`, `wait`), each followed by a screenshot that is compared with React's after the same step. Targets are found by ARIA role and name, exact text or a CSS selector, inside the component's root. A `press` sends key down and key up in the same virtual instant; with `"hold": <ms>` the key stays down for that virtual time first, as a person's finger does, so timers a key-down starts run while the key is down (Radix's roving focus checks a radio item in such a timer only while the arrow key is down). `right-click` presses and releases the right button, so the browser fires `contextmenu`. `drag` presses the left button on its target's centre, moves in even steps (`"moves"`, default 5) to an offset (`"to": { "dx": 80, "dy": 0 }`) or to another target's centre (`"to": { "role": "region", "name": "Tray" }`), with `"duration"` virtual ms (default 160) spread between the moves, and releases; it is real pointer input, so pointer capture works and Chromium also fires HTML5 drag and drop (`dragstart`, `drop`, `dragend`) from it.

```json
[
  { "name": "focus the switch", "action": "focus", "target": { "role": "switch", "name": "Email notifications" } },
  { "name": "toggle on", "action": "press", "key": "Space", "wait": 300 },
  { "name": "toggle off", "action": "click", "target": { "role": "switch", "name": "Email notifications" } },
  { "name": "type a topic", "action": "type", "target": { "role": "textbox", "name": "Topics" }, "text": "motion", "clear": true }
]
```

For each step, verify compares the whole screenshot, then the region the step changed in React (so a target that ignores a small change cannot hide behind a mostly identical page), then DOM facts: focus, `aria-expanded`, `aria-selected`, `aria-checked`, `aria-pressed`, `aria-current`, `aria-valuenow`, `aria-valuetext`, `data-state`, `open` and input values. A step's score is the lower of the first two. The script is checked before anything renders (`bad-step` names the step). If a step cannot be carried out in a target, that step and every later one score 0 for that target (`step-missing`, `step-failed`, `step-blank`).

**Discovered steps.** With `--auto-steps` (API: `autoSteps: true` or `{ maxSteps }`, default 12, at most 24) and no `--steps`, verify writes the script itself, on a separate React page only: it scans the visible, enabled controls in the page's body (switches, checkboxes, radios, tabs, buttons, comboboxes, text fields, sliders, menu items, options, `<summary>`) and tries a click, `Space` on switches and checkboxes, `ArrowRight` on tabs and sliders, typed text in fields and `ArrowDown` on a native select. A candidate is kept only if it ran without an error and changed React's render or its DOM facts. Each kept step waits until React's render stops moving (a spring, a transition), up to 2 s of virtual time. Controls a kept step reveals (a menu's items, a dialog's buttons, a disclosure's content) are tried next, at most two of them, then `Escape`. Targets are `{ role, name }`, else exact text, else a selector of tags, `:nth-of-type` and the `type`, `role`, `name`, `placeholder` and `aria-label` attributes, never a class, an id or a generated value, and each is confirmed to name that one control on the React page. The result's `discoveredSteps` then run through the steps runner exactly as a script given by hand, so a discovered step is judged by the same rules and is never easier to pass. Discovery is deterministic: the same component gives the same steps on every run, because the page runs on the virtual clock with seeded random numbers and candidates are taken in document order. It cannot know what a control is for: it finds what a click, a key or typed text changes, not a flow that needs a particular value, a drag or a hover. A component that moves on its own is judged on its DOM facts alone during discovery.

**Leak check.** With `--unmount`, verify unmounts each framework's component the framework's own way and counts what is still running: animation frame loops, intervals, pending timeouts, listeners left on `window`, `document`, `body` and other things that outlive the component, and Resize, Intersection and Mutation observers. A target fails (`unmount-leak`) only when it leaves something that React does not leave for the same component. If React itself leaves something, that is a `react-unmount-leak` warning and the conversion is not blamed.

**Content check.** With `content: true` in the API (the gate and assisted mode turn it on), verify also compares what the page shows, at rest and after every step: the text on screen against React's (`contentStart` and each step's `content`, a `content text` mismatch), and each icon React draws, its own box compared pixel by pixel (a `content icon` mismatch when more than 15% of it differs at its best shift of up to 2 px). A wrong icon or digit is under 1% of the page, which the 99% bar passes; this does not. Each comparison also reports its largest patch of differing pixels and its box (`cluster`), to say where it differs most.

Verify runs inside a sandbox: only the local page origin is reachable, WebSockets are blocked, pages are served with `connect-src 'none'`, and inputs, pages and runs have size and time limits. Untrusted code never runs in Node.

Needs: the optional `playwright-core` and an installed Chrome or Edge (or `--chrome <path>`). Text is drawn in the system fonts on every side, except fonts the conversion carries: a `next/font/local` file it carries, and with `--fonts` a `next/font/google` file it downloaded, load on the React page and on every target page (without `--fonts`, a Google font is a generic family on both sides, so verify cannot see that difference; the `next-font` warning says it). Only the component's own CSS is loaded, not app-global CSS.

---

[Back to the README](../README.md)
