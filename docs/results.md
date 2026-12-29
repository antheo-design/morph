# How results are reported

Every file gets a status for every target.

| Status | Meaning |
|---|---|
| `clean` | converted with nothing lost, passes the target's compiler and the type check |
| `partial` | works, with warnings that each state a difference from React |
| `unsupported` | an error-level diagnostic says exactly what has no faithful form, or the output failed its compiler |
| `bridged` | only with bridge mode (`--bridge`, `bridge: true`): the compiler refused the file, and a thin wrapper in the target mounts the React original with react-dom instead (see [Bridge mode](bridge-mode.md#bridge-mode)). Not a conversion: never counted as `clean` or `partial` |
| `assisted` | only with assisted mode (`--ai`, `repair()`, `batch`'s `assist`): the compiler refused the file, and a model wrote the target file, which passed every gate: compiler, strict type check, browser harness against React, unmount check (see [Assisted mode](assisted-mode.md#assisted-mode)). Not the compiler's conversion: never counted as `clean` or `partial` |

A status covers the file and every local file it imports. A diagnostic has a `code`, a `severity` (`error`, `warning`, `info`), a message and, where it has one, a file, line and target. `error` means the construct was not converted. `warning` means the output works but differs in the way the message says. `info` changes nothing visible. TypeScript errors in Vue and Svelte output appear as `type-error` warnings with file and line, so a file is never silently `clean`.

The codes you will meet most:

| Code | Severity | Meaning |
|---|---|---|
| `react-library` | error, warning | a React-only library (cmdk, vaul, react-hook-form, recharts and similar), or a Radix package or part outside the map, has no counterpart in the target; a warning when only an imported file uses it and the converted file does not render it |
| `radix-prop` | error | a Radix prop that morph's map of `reka-ui` / `bits-ui` does not cover, or a form that cannot be written (`asChild` decided at run time, a ref, several children under `asChild`) |
| `radix-behaviour`, `radix-data`, `radix-css-var`, `radix-state` | warning | a documented difference of `reka-ui` or `bits-ui` from Radix; see the Radix section |
| `async-component` | error | an `async` function component (a React Server Component that awaits while it renders); no target renders a component that waits. Load the data outside it and pass it in as props |
| `as-child` | error, warning | Radix `Slot` / `asChild` cannot be carried over: on Svelte when the merged attributes include a style, a ref or markup, or the component has no `child` snippet prop; on Angular when the attributes cannot be put on the caller's element (error) or a ref would hold nothing (warning) |
| `hook-markup` | error, info | a hook returns markup: info when it is moved to where it is rendered, error when the component reads it as a value |
| `suspense` | info | `<Suspense>` renders its children and its fallback is left out |
| `angular-svg-child` | error | a component is rendered inside `<svg>` and its host cannot be an SVG `<g>`: it is also rendered outside `<svg>`, it is exported, or it comes from another file. An Angular host element is not an SVG element, so the browser draws nothing from it |
| `angular-svg-host` | info | a component of the same file rendered only inside `<svg>` and not exported gets an SVG `<g>` host (selector `g[uiName]`, written `<svg:g uiName>` by its parent); the drawing is React's, but the DOM has one `<g>` more than React renders |
| `graph-too-large` | error | the import graph passed 400 local files; the rest are not converted |
| `server-action` | error | a `'use server'` file |
| `unsupported-dependency` | error | an app-level or React-only dependency is not converted, or one that is (Redux, zustand, jotai, styled-components, Emotion) is used in a way morph does not read |
| `unresolved-import` | error | an import could not be resolved |
| `class-component` | error, warning | a class that cannot be written as a function (an error boundary, for one); the message says why. A warning names what its function does otherwise |
| `lazy` | info | a `lazy` component is imported with the file that shows it, not loaded later |
| `convert-failed` | error | a fault of morph itself on this file. Please report it |
| `react-runtime` | error | module-level code reads a React runtime API (`createContext` outside the supported shapes, `cloneElement`, `lazy` with a path worked out at run time) |
| `module-jsx` | error | JSX outside a component that has no place in the target: a render helper that cannot take the target's form (see Markup held in script values), markup that reads a function's parameters, or (Angular) markup held in module-level data |
| `angular-dynamic-tag` | error | Angular: a tag or component chosen at run time that has no `@switch` or `ngComponentOutlet` form (see Markup held in script values) |
| `angular-children-twice` | warning | Angular: a component renders `children` in more than one place; the content shows once |
| `angular-host-element` | warning | Angular: a class that counts or crosses element positions (`*:`, `[&>…]`, `first:`, `peer`) where a component's host element sits between: a child that keeps its `display: contents` host (see Known limits); a hostless child has none |
| `angular-hostless` | info | Angular: the component is its root element (selector `li[uiRow]`, written `<li uiRow …>` by every caller, no `<ui-row>` element around it); the class says so in a leading comment too. See Known limits, *Angular host elements* |
| `angular-host-form` | error | Angular: a component in a host form whose printed root cannot be the host (it carries a directive or a template reference a host cannot take); not converted |
| `angular-projected-read` | error / warning | Angular: markup is projected into a component that also reads that prop; projected content leaves the input unset, so the component sees no value there. An error (not converted) where that test decides whether the prop's own slot shows (`{icon && <i>{icon}</i>}`, `header !== undefined && <div>{header}</div>`): the markup would never render. A warning where the prop is read elsewhere (`data-icon={icon ? '' : undefined}`, script code) |
| `svelte-version` | info | the Svelte output exports snippets from a module script, which needs Svelte 5.5.0 or later |
| `jsx-in-script` | error | elements are built imperatively in statements or read as values and have no template form |
| `jsx-in-expression` | error | markup inside an expression or data a template cannot carry (Angular: data holding markup passed to a component that does not render it as a template) |
| `map-statement` | error | statements in a `.map` callback that a template loop cannot render |
| `render-prop` | error | a render prop of a shape the target cannot take |
| `slot-prop` | error | markup passed as a prop to a component that does not render that prop as a slot (Svelte) |
| `render-statement` | error, warning | a statement in the render body cannot become a template branch or derived value |
| `children-value` | error | Svelte: a component reads `children` as text or data (or hands them to a function) although its type is not `string` / `number`, or a component typed with text children is given markup or passes its children on as a value. A Svelte component's children are a snippet unless typed as text. Pass the text as a prop |
| `children-in-script` | error, warning | Vue: a component hands its children to a function in script code (error: the function gets the slot, not React's text or element), or reads them there otherwise (warning: that code sees nothing) |
| `forward-ref` | error, warning, info | where a forwarded ref goes: info for the element a parent's ref reaches, warning for a ref passed on to another component that cannot be followed, error (Vue, Svelte) when script code reads the forwarded ref as a value (`assignRef(forwardedRef, el)`) |
| `hook-args-once` | warning | a custom hook gets reactive arguments and reads them once (Vue, Svelte) |
| `motion-prop` | warning | a Framer Motion prop is not converted, or not played as React plays it (see Animation) |
| `motion-hook` | error, info | a Framer Motion hook has no counterpart or is written in a shape that has none (see Animation); info for `useReducedMotion`, which reads the media query once |
| `motion-value` | error | Svelte: `motion` is held as a value, so the element picked at run time would not animate; write the choice in the markup |
| `motion-spread` | error, warning | Svelte: `{...props}` on a `motion` element carries Framer Motion props, which would become plain attributes (error when it surely does, warning when its type may) |
| `animate-presence` | info, warning | how `AnimatePresence` is carried; a warning for `mode="popLayout"`, and on Angular for children that cannot be timed |
| `presence-initial` | warning | an `initial={false}` placement the target cannot match (Svelte: children declared in another file, or an initial animation that differs) |
| `motion-exit` | warning | Svelte: an exit that differs from React's or is never played, with the reason |
| `wheel-passive` | warning | Svelte: an `onWheel` handler that may call `preventDefault()`, which React's passive listener ignores and Svelte's `onwheel` honours |
| `memo-comparator` | info | a `memo` comparator is not carried over |
| `inner-html` | warning | `dangerouslySetInnerHTML` was converted; review it |
| `type-error` | warning | a TypeScript error in Vue, Svelte, React or React Native output |
| `validation-failed` | error | an emitted file failed the target's real compiler |

Each code also appears in the CLI output as `[severity] code file:line: message`. `compile-timeout` and `compile-crash` are reported by `batch` when one file takes over `fileTimeoutMs` (default 180000) or its worker dies; that file counts as `unsupported` for every target and the batch goes on.

---

[Back to the README](../README.md)
