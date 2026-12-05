# Bridge mode

Bridge mode is a safety net for a component morph refuses. It is off unless you ask for it (`--bridge` on `convert` and `batch`, `bridge: true` in the options). With it off, nothing changes.

With it on, a Vue, Svelte or Angular target the compiler refuses gets a thin wrapper in that framework. The wrapper mounts your original React component, unchanged, with `react-dom/client`'s `createRoot`. It renders the component again when the wrapper's props change, and unmounts it when the wrapper is destroyed. This is not a conversion. The file gets its own status, `bridged`, and a `bridged` warning. A bridged file never counts as `clean` or `partial`, and `batch` gives bridged files a count of their own. The errors that refused the native conversion stay in the result as errors, and the `bridged` warning repeats them. Class components are covered too. The compiler converts only function components, so an exported class component (a `React.Component` subclass with `render`) is always refused. Bridge mode wraps it like any other component, with its props read from its constructor's props type.

What you pay for it:

- **React's runtime** (`react` and `react-dom`) is in your bundle. Install both in the Vue, Svelte or Angular project.
- **One extra element.** React renders inside a `div` (Vue, Svelte) or the component's own element (Angular), styled `display: contents`. Layout is the same as React's, but the DOM is not identical to the React component rendered alone. Selectors that count or match elements, such as `:first-child`, `>` or `+`, see the wrapper.
- **No server rendering.** The bridged part renders only in the browser, after the wrapper mounts.
- **Context does not cross.** Context, providers and stores of the host framework do not reach React, and React context does not leave the wrapper.

What crosses from the host framework into React:

- **Data and callbacks.** Props of plain values pass as they are. Function props such as `onChange` pass as functions. In Vue, a listener written `@change` arrives as `onChange`, as React names it.
- **Text, not markup.** A host framework's markup is not a React node. A prop typed as markup that also takes text (`ReactNode`, `children` too) accepts text, numbers and booleans only, and its type in the wrapper says so (`bridge-prop-text`). In Vue a default slot of text becomes `children`, and any other slot content throws. In Svelte a snippet passed as `children` throws. In Angular `children` is an input of text, and text projected between the wrapper's tags takes its place, as a Vue slot does. The projected content is kept alive in a holder that React's root replaces, so it never shows on the page. An element projected there throws. Measured with a host page in each framework: text the host changes reaches React (100%), text the host clears reaches React (100%), and an element throws the documented error on all three.
- **Left out.** An optional render prop, a ref, a prop that takes markup only, or data that holds markup is left out of the wrapper's props, and React renders as if it was not passed (`bridge-prop-dropped`).
- **Refused.** If such a prop is required, the component is not bridged. A `bridge-boundary` error names the prop, the file and the line.
- **Angular inputs.** The Angular wrapper takes as inputs only the props your own source declares. Props inherited from a library's types, such as React's HTML attributes, are not inputs (`bridge-prop-dropped`). If one of those is required, the file is not bridged. A props type that is a union whose members take different props (`{ as: 'button'; onPress } | { as?: 'div' }`) is refused for Angular, because separate inputs cannot keep that pairing. Vue and Svelte keep the union.
- **Refs do not cross.** The wrapper exposes no ref or imperative handle of the React component.

What a bridged target writes:

- the wrapper, where the target's own output would go (`Card.vue`, `Card.svelte`, `card.component.ts`);
- a declaration of the React module's types, so your Vue, Svelte or Angular type check sees the component's props without compiling React's JSX. Through a path alias it is `card.react.d.ts`, a `declare module '@/components/card'` block. For a sibling import it is `card.d.ts`.

The wrapper imports the original from where it lives. When a tsconfig path alias covers the file, it uses that alias (`@/components/card/Card`). Otherwise it imports `./Card` and expects to sit beside the original. Your project must:

1. install `react` and `react-dom`;
2. resolve the import: the same alias in your bundler and tsconfig, or the wrapper placed beside the original;
3. build the original `.tsx` with React's JSX. In Vite, add `@vitejs/plugin-react` for those files, or `esbuild: { jsx: 'automatic', jsxImportSource: 'react' }` when the project has no JSX of its own. Vue projects compile their own TSX for Vue: keep the React files out of that and let the declaration file type the import. Angular CLI projects set `"jsx": "react-jsx"` in the tsconfig that compiles the original.

Each wrapper passes the target's real compiler before it is written, and Vue and Svelte wrappers also pass the strict type check. If one fails, the target stays `unsupported` with a `bridge-invalid` error.

Measured (3 December 2026) on the 380-file corpus's refused files, running the bridge step over each refused file and target: Vue 45 of 52 bridged, Svelte 42 of 49, Angular 63 of 74. The rest stay refused: 5 files export no component (helpers and stages), 2 have a required prop whose data holds React markup, and on Angular 1 has a required ref and 3 wrappers fail the Angular compiler (`bridge-invalid`). In the browser (`verify`, threshold 0.1, steps that include a prop changed by the host page, unmount leak check), bridged `ToggleChecklist`, `ShinyCard` and `Preferences` (Vue, Angular) and `ToggleChecklist`, `ShinyCard` and `ExpandingSearch` (Svelte) matched React at 99.4% to 100% on every step, with nothing left running after unmount. On `ExpandingSearch` the host's prop change showed no visible change in React, so that step proves nothing there. The only thing left on the page is the one `selectionchange` listener React's runtime keeps, which React rendered alone keeps too.

---

[Back to the README](../README.md)
