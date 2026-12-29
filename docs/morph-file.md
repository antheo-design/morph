# The .morph file

A `.morph` file is one component with everything a conversion of it needs, as text. It is saved from React source, it can be read in a diff, and it converts to every target without the project it came from. This page is the whole format, version 1: enough to write another reader.

- [Saving and opening](#saving-and-opening)
- [What is in it](#what-is-in-it)
- [The text](#the-text)
- [The fields](#the-fields)
- [A code file](#a-code-file)
- [Code and views as text](#code-and-views-as-text)
- [Places](#places)
- [Answers](#answers)
- [Hashes](#hashes)
- [What a reader refuses](#what-a-reader-refuses)
- [Measured](#measured)
- [Limits](#limits)

## Saving and opening

```ts
import { saveMorph, openMorph, convertMorph } from '@antheo/morph';

const { text, refused, notes } = await saveMorph('src/Card.tsx');
const file = openMorph(text);
const vue = await convertMorph(file, 'vue');
```

`saveMorph(entry, { root?, aliases? })` follows the imports of the component as a conversion does and reads each file into Morph's neutral form (`src/form/types.ts`). `text` is `null` when something cannot be kept exactly, and `refused` names it with its file and line. Before it gives a text back, it opens that text again and checks two things: every form is equal to the one that was read, and converting it gives, for every target, the same files and the same diagnostics as converting the React written from those forms beside its project.

Both checks hold forms against forms, so they cannot show a component that was read wrongly. For that saving also converts the source itself: a target the source converts to and the file does not is a note, `morph-target-lost`, with the message of the target. What the reader takes on trust is on the form of each file (`unit.trusted`).

`openMorph(text)` gives the forms back, or throws a `MorphError` with a message to show: `morph-file-damaged`, `morph-file-newer` or `morph-file-too-large`. Nothing in the file is run, by opening it or by converting it.

`convertMorph(file, target, { validate?, typecheck?, signal? })` gives what `compileFile` gives for one target. It writes the forms as React into an empty temporary folder, with the style sheets, data and assets and a `tsconfig.json`, compiles that, and removes the folder. `compileMorph` does the same for several targets at once, and `reactOf(file)` gives the React.

## What is in it

- The component and every file of the project it imports, code as forms.
- The style sheets and JSON files the code imports, as they are.
- The fonts and images that the code names with a relative path or a sheet names in `url()`, and the sheets a sheet imports, up to 1 MB each.
- What the compiler asked TypeScript and Tailwind while it converted, with the answers. This is why opening needs no TypeScript project.
- The names and versions of the npm packages the code imports. The packages themselves are not in it.

There is no date, no user name and no absolute path in it. Saving the same project twice gives the same bytes, on every system. Windows line ends are kept as line feeds.

Comments inside functions, types and statements are kept. A comment that stands between the props, steps or tags of a component has no place in the form and is not in the file. The source itself is not in the file either: `reactOf` gives the same component, laid out by Morph.

## The text

UTF-8, JSON, without comments. A reader may meet a byte order mark and skips it. The order of the fields is fixed, and is the order below. How the JSON is laid out does not count: the hashes are of the values.

A text of more than one line is a list of its lines, without the line feeds. A text of one line is a string. A reader takes both everywhere the word *lines* stands below. A field that is empty, false or null is left out.

## The fields

| Field | What it is |
|---|---|
| `morph` | The version of the format: `1`. A reader looks at this before anything else and refuses a higher number than it knows. |
| `savedBy` | The version of the Morph package that saved the file. |
| `entry` | The path of the component, one of `files`. |
| `project.paths` | The import aliases the code uses: `{ "@/*": "src/*" }`, or a whole name to a whole path. |
| `project.lib` | The `lib` of the project's tsconfig, in lower case, without `lib.` and `.d.ts`: `["dom", "es2023"]`. Output is type checked against it. |
| `packages` | npm packages by name, sorted, with the range the nearest package.json asks for. Where that says something about one machine (`file:`, `workspace:`) it is the installed version, or `*`. |
| `files` | The files, 1 to 400. |
| `assets` | `{ path, bytes }`, sorted by path, `bytes` in base64. |
| `answers` | See [Answers](#answers). |
| `hash` | See [Hashes](#hashes). |

Paths are relative to the root of the project (the nearest folder above the component with a `tsconfig.json`), with forward slashes.

Each of `files` has a `path`, a `kind` and a `hash`. Style sheets (`"style"`) and JSON files (`"data"`) have `text`, as lines. They come first, in the order the code imports them; then the code files (`"code"`), each after the files it imports, so the component is the last one.

## A code file

The fields have the names they have in `src/form/types.ts`, which says what each one means. The word in brackets is how the value is written: *code* is described in [the next part](#code-and-views-as-text).

| Field | Value |
|---|---|
| `source` | `react`, `react-native`, `vue`, `svelte` or `angular`: what the file was written in. |
| `reads` | `snapshot` when code sees the state of its render, `live` when it sees the state of now. |
| `imports` | A list of import statements, one for each imported name. |
| `types` | A list of the interfaces and type aliases (*code*, a statement each). |
| `module` | A list of the other statements of the file, in order (*code*). |
| `contexts` | `{ name, exported, type, fallback }`. |
| `styles` | `{ css, scoped }`: sheets written inside the file. |
| `hooks` | See below. |
| `components` | See below. |
| `trusted` | `{ code, message }`: what the reader took on trust. |
| `places` | See [Places](#places). |

A hook has `name`, `exported`, `exportedAs`, `typeParams` (*code*, `<T>`), `params` (a list of *code*, a parameter each), `returnType` (*code*, a type), `names`, `steps`, `returns` (*code*) and `places`.

A component has `name`, `exported`, `isDefault`, `defaultOnly`, `exportedAs`, `typeParams`, `propsType`, `props`, `rest`, `attributesOf`, `fallthrough`, `forwards`, `refType`, `names`, `steps`, `view` (a view, as lines) and `places`. A prop is `{ name, type, optional, fallback, markup, args }`.

`names` says what each name of a component or hook is: `prop`, `rest`, `cell`, `derived`, `element`, `box`, `function`, `id`, `context` or `hook`. The order is that of the code.

`steps` is what a component or hook does when it is set up, in order. Each has a `kind`:

| `kind` | Fields |
|---|---|
| `cell` | `name`, `type`, `init`, `lazy` |
| `reducer` | `name`, `dispatch`, `reduce`, `init` |
| `derived` | `name`, `type`, `value`, `memo`, `deps`, `given` |
| `taken` | `pattern`, `names`, `value`, `given` |
| `element` | `name`, `type` |
| `box` | `name`, `type`, `init` |
| `function` | `name`, `node`, `deps` |
| `effect` | `when` (`before-paint`, `after-paint`, `render`, `before-update`), `deps`, `body` (a block), `given` |
| `id` | `name` |
| `context` | `name`, `context` |
| `provide` | `context`, `value`, `given` |
| `hook` | `names`, `pattern`, `call` |
| `expose` | `members`, `deps` |
| `run` | `statements` |

`deps` is a list of *code*, or one of the words `mount`, `every` and `tracked`; the last two only for an effect.

## Code and views as text

Code is TypeScript, printed by Babel with single quotes, as lines. It is one expression, statement, type, parameter or block, and nothing more. In a file ending in `.tsx` or `.jsx` it may not use the `<T>x` cast. It holds these calls, which are words of the form and stand for no function:

| Call | What it means |
|---|---|
| `$write(cell, value)` | The state `cell` becomes `value`. |
| `$latest(cell)` | The state as it is now, in the value of a `$write`. |
| `$markup(<b/>)` | Markup as a value: one node of a view, or a fragment `<>…</>` around several or none. |

Markup stands in code only inside `$markup(…)`.

A view is one node, written as JSX. Text a page shows is always a string in braces, so white space between tags means nothing: `{"a b"}` is text, `{size}` is a value, and `{$value('a')}` is a value that is a string. Any other text between tags is an error.

An element is a tag in lower case, or one with a hyphen. A component is any other name or path (`Dialog.Root`). Both take:

| Written | What it is |
|---|---|
| `title="a"`, `title={x}`, `disabled` | An attribute under its HTML name; for a component, a prop. In quotes, the text is exactly what stands there: no entities, and no `"`, `&`, `\` or line break. |
| `{...rest}` | A spread. |
| `on:click={go}` | An event. |
| `on:click={$event(go, { capture: true, passive: true, first: ["stop"] })}` | An event with options. `first` holds `stop`, `prevent`, `self` and `once`, in the order they run. |
| `motion:animate={x}` | A prop of the animation library. `motion` alone: the element belongs to the library and is given nothing. |
| `ref={box}` | The ref. |
| `{...$attr("a.b", x)}`, `{...$on("my-event.x", go, options)}`, `{...$motion("a.b", x)}` | An attribute, event or animation prop whose name JSX cannot write, or means something else: `ref`, `motion`, or one that starts with `on:` or `motion:`. An `$attr` without a value is a bare attribute. |

Where an element has a spread, the order of the events and animation props among the attributes counts, since a later one replaces an earlier one: each has as `after` the number of attributes written before it. Without a spread it has no `after`.

What stands between the tags of a component is its `children`. Every other piece of markup it is given is a `<$give name="icon" args={["size"]} called after={1}>` inside it.

The other nodes:

| Tag | What it is |
|---|---|
| `<$element tag="…" …>` | An element whose tag JSX cannot write. `tag` comes first. |
| `<$component name="…" …>` | A component whose name JSX would take for a tag. `name` comes first. |
| `<$pick name="Tag" is={x} …>` | A component picked by an expression. `name` and `is` come first. |
| `<$when>` | The first `<$case test={x}>` that holds, or `<$else>`. |
| `<$each list={items} item={(item, index) => { const a = 1; }} key={item.id}>` | One round of its content for each item. The block holds constants worked out for each row, or nothing. `$none` stands for an item that is not used when the index is. |
| `<$slot name="children" args={[x]} called>` | The component's own markup prop, shown here. Its content is what shows without one. |
| `<$group locals={() => { const a = 1; }}>` | Several nodes, with constants for them. |
| `<$keyed key={x}>` | Content that starts again when the key changes. |
| `<$presence mode="wait">` | Children that play their exit before they leave. |
| `<$portal to={x}>` | Content shown somewhere else. |
| `<$html value={x} />` | Inner HTML. |

These tags have the attributes written here and no others.

## Places

`places` says where the parts stood in the source, for messages and for the order of things that were written on one tag. It is one string: places with a space between them, each `line:column-line:column`, from the start to the end. Lines count from 1 and columns from 0. There has to be exactly one for each part, in this order:

- In a file: each of `types`, each of `module`, each of `contexts`, `styles` and `trusted`. A statement begins at the first comment above it.
- In a component: the component itself, each of `props`, each of `steps`, then the view.
- In a hook: the hook itself, then each of `steps`.
- For a node of a view: the node, then its key if it is an `$each` or a `$keyed` (of a key that is a choice, `a ? b : c`, the whole, then `b`, then `c`, each of which can be a choice again), its attributes, its animation props, its events, its ref, and then the nodes in it. The slots of a component come in their order, the branches of a `$when` too.
- Where a part has code with a `$markup` in it, the nodes of that markup follow the part (for a node of a view, they follow in the order the view is walked: the code of the node, then its content).

Code that belongs to a part begins where the part does. Its own lines count on from there.

## Answers

What was asked of the project while the component was converted to all targets.

| Field | What it is |
|---|---|
| `reactTypes` | The major version of `@types/react`, left out when there is none. |
| `types` | By file, what TypeScript said about pieces of its code. |
| `sharedSheets` | The style sheets that other files beside them import too, which therefore stay files of their own. |
| `compiledSheets` | Style sheets that use Tailwind's words (`@apply`, `@theme`), as plain CSS, as lines. |
| `tailwind` | `uses` is `yes`, `maybe` or `no`. `rules` has an entry for each set of class names that was asked for: one, or two when a file went to a web view after it was tried as a native one. In an entry, `classes` is a hash of the names: the first 16 hex digits of the SHA-256 of the names, sorted, each once, with line feeds between them. `css` holds the rules, as lines; `notes` what the Tailwind compiler had to say. |

The types are about the React that `reactOf` writes, not about the source. A piece of it is named so that the answer still finds it when the code is laid out in another way:

- `in` is the first name that the statement around it declares, left out when it declares none.
- `of` is the code of the piece, with white space as one space, none inside brackets and no comma before a closing one. Longer than 80 characters, it is the first 60, then `… #` and the first 12 hex digits of the SHA-256 of all of it.
- `nth` counts the pieces with this name in that statement, in the order they begin, a longer one first. Left out for the first. Two pieces from the same place to the same place are one.

`ask` is the question, `is` the answer, and `for` the targets that got this answer, when others got another one. An answer of `null` means TypeScript could not say.

| `ask` | The question | `is` |
|---|---|---|
| `binding type` | The type of the name `of` that the function `in` declares | A type (*code*) |
| `binding tag` | Whether that name is used as a tag for a component or an element | `component` or `tag` |
| `type of the name` | The type of the identifier | A type |
| `type` | The type of the expression | A type |
| `number` | Whether it shows as a number | `number` or `never` |
| `function` | Whether it is a function | `function` or `never` |
| `shows` | What it can put on the page | A list of `element`, `text` and `unknown` |
| `properties` | The names of its properties | A list, with `?` behind an optional one |
| `may hold x` | Whether a value of its type can have the property `x` | `true` or `false` |
| `members` | Its properties with their types | An object type |
| `one of` | The values it can have, when they are literals | A list of strings and numbers |

A question the file has no answer for is one that the version that saved it did not ask. A conversion then carries the warning `morph-file-answers` and is not `clean`: save the file again from its source.

## Hashes

`hash` is `sha256-` and the SHA-256, in hex, of the JSON of the object without its `hash`: no white space, the fields in the order they stand in the file, strings as JavaScript's `JSON.stringify` writes them. Each of `files` has its own, so a reader can say which one was changed, and the whole file has one over everything, those hashes included.

A hash tells whether a file is whole. It does not tell who made it: anybody can change a file and compute the hash again. A reader therefore checks everything below whatever the hash says.

## What a reader refuses

Morph refuses, and another reader should:

- text of more than 8 MB, or JSON nested more than 24 levels deep, before it is parsed;
- a version it does not know;
- a key called `__proto__`, and any field that is not on this page;
- a hash that does not fit;
- a path that is absolute, has a `.`, `..` or empty part, a backslash, a colon or another character Windows does not allow, a character nobody sees, a part that ends in a dot or a space, is a device name (`nul`, `com1`) or looks like a short name of Windows (`GIT~1`), or more than 240 characters; two paths that differ only in capitals;
- a file that a tool runs or obeys: anything in a folder whose name starts with a dot (`.git/hooks`, `.vscode`), such a file itself (`.npmrc`), anything in `node_modules`, `package.json`, every `tsconfig.json`, `vite.config.ts` and whatever else ends in `.config`, `.conf`, `.setup` or `.workspace` before its extension, and the other names in `src/morph-file/paths.ts`;
- a file whose name is not that of its kind: code is `.ts`, `.tsx`, `.js`, `.jsx`, `.mts` or `.mjs`, a style sheet `.css`, data `.json`, and an asset a font (`.woff2`, `.woff`, `.ttf`, `.otf`, `.eot`), an image (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.avif`, `.svg`, `.ico`) or a style sheet;
- a `savedBy` that is no version number, and a package whose name or version is not written as one;
- an alias that leads out of the folder;
- code that is not one piece of the kind the field holds, code nested more than 400 levels deep, a tag or attribute that is not on this page, text between tags;
- a component, hook, state, prop, parameter, tag, attribute or export whose name is no name of its kind, since names are written into code as they are, and parts that parse one by one and make no code together (an `await` in a component), which `convertMorph` and `reactOf` find;
- a list of places with another length than there are parts, a number over a million, base64 that is not in its shortest form;
- a form that breaks its own rules: a step whose name `names` does not know, a write to something that is no state, a component shown that is called as a function.

So opening a file writes nothing that runs by itself. The code in it is still somebody's code: when it comes from a stranger, read it before you run it in a project, as you would any other.

## Measured

The 41 components of `benchmark/`, on 25 December 2026, by `scripts/morph-file-check.mjs`: each saved twice, opened, and converted in another process with the project deleted. The output is compared with that of converting the source.

- All 41 save, open to equal forms and give the same bytes the second time. The files are 954 KB for 126 KB of source; 337 KB without the class rules, which only React Native output needs.
- All 118 diagnostics name the same line of the source. With the React Native writer of 0.3 (`MORPH_NATIVE=old`) it was 94 of 98, and the other four are about imports and have no line.

| Target | The same bytes | Layout only | Names of parameters only | Lines in another order | Written otherwise |
|---|---|---|---|---|---|
| Vue | 39 | | | 1 | 1 |
| Svelte | 41 | | | | |
| Angular | 33 | 2 | 5 | | 1 |
| React Native, the writer of 0.3 | 12 | | 3 | | 26 |
| React Native | 11 | | 1 | 1 | 28 |

Every difference comes from the source being written as React again from its form, none from what the file keeps:

- `search-field` fills a ref of its own and the ref of its parent in one function. The form says that the parent's ref reaches the element, so the written React has one ref and `useImperativeHandle`. Vue then exposes the element a few lines earlier, and Angular finds it with `viewChild` and needs no directive for it.
- `kbd` wraps each row in a `Fragment` with a key. The form has the key on the row, so Vue repeats the component and no `<template>`.
- The names are those of the parameter of a state update, which is `prev` in written React.
- React Native output keeps React's code, so there the way the React is written shows: a function where the source had an arrow, `? :` for `&&`, imports in another order. With the writer of 0.3, in 25 of the 26 the React reader reads the same component from both. The last is `motion-button`, an arrow function that gives its markup straight away inside `forwardRef`: the older React Native writer does not convert it in the source, and converts it as the written function with a body.
- The reader reads the same component in 27 of the 28, once styles are named by their place: the writer names them after the component where the function has a name. The last is `kbd`, where the row's own `Fragment` hides the flex container from the writer in the source. From the file its key gets `flexShrink: 1`, as in CSS.

## Limits

- It is saved from React. A component that Morph's React reader cannot read whole is refused, with the line: a class component, a component made inside a function.
- Something said about an import has no line, because the form has no place for imports.
- The parameter of a state update gets the name `prev`, whatever it was called, and pieces of React Native output can be written in another way than the source had them (an `if` for a `&&`, imports in another order). [Measured](#measured) has the numbers.
- A plain TypeScript file with an old cast around a new one, `<A>(x as B)`, is refused: Babel prints it without the parentheses, which changes its type.
- With type checks on, output that imports a package is checked with the copy Morph has, if any, since the project's own is not there.
- The class rules in `answers.tailwind` are left out when `MORPH_NATIVE=old` was set while saving: the writer of 0.3 does not ask for them.
