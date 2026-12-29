# Proof

`prove` compares a React component with its converted file by what the two do, not by how they are written and not by running them. Both files are first read into the neutral form (`src/form/types.ts`) by readers that know nothing of the compiler, and the proof works on those forms only.

```sh
npx antheo-morph prove Button.tsx Button.vue
```

compares a file with one somebody wrote or converted, and `convert` does it for each result it writes. The public function for files is `await prove('Button.tsx', 'Button.vue')`. Inside Morph `proveFile` converts one React file in memory and proves the result, or takes the converted files of a folder:

```ts
import { proofLines, proveFile } from 'src/proof/index.js';

const proof = await proveFile('src/button.tsx', 'vue');                          // converts it in memory and proves the result
const theirs = await proveFile('src/button.tsx', 'vue', { output: 'converted' }); // or takes the files of a folder, whoever wrote them

console.log(proofLines(proof).join('\n'));
process.exitCode = proof.verdict === 'proved' ? 0 : 3;
```

It reads the React file and everything of the project it imports, reads the converted files, and proves one against the other. It writes nothing. `proof.verdict` is that of the components and hooks in the file, `proof.reports` holds one report for each, and `proof.used` those of the project's files they use. A file with no component, a conversion that was refused or a folder without the file is `open`, and `proof.problem` says why. The targets are `vue`, `svelte` and `angular`.

`proofLines` puts it in words: the verdict first, then each difference with its place in both files, then what is open, then what was taken for granted.

```
DIFFERS: components/breadcrumb.tsx and its Vue files do not do the same.
  Breadcrumb  differs  39 of 40 parts are the same, 1 is not

Not the same:
  Breadcrumb: `aria-hidden` of <li> is not the same: React sets it to `'true'`, the Vue file sets it to `''` (for example with `showHome` = true).
    What has to hold: `aria-hidden` of <li> is the same.
    React  components/breadcrumb.tsx:29
    Vue    components/Breadcrumb.vue:44
```

The engine under it takes forms that are read already: `prove([readReact(react)], [readVue(vue)])`. A sentence calls the two sides "React" and "the Vue file"; where neither is React, `prove(left, right, { called: { react: 'the original', output: 'the new file' } })` gives them other names.

There is one report for every React component and hook. A report is a list of obligations: one thing that must hold (this attribute, this handler, this effect's cleanup), its place in both files, the verdict, the rules it needed, and one sentence when it does not hold. `ProofReport` in `src/form/proof-types.ts` is the exact shape.

## What the three verdicts mean

**`proved`**. For every value of the props that the React file's types allow, for every state the component can be in, and for every order of events in which one is handled after the other, both files show the same view, react to the same events with the same writes, calls and results in the same order, run the same effects for the same changes, clean up the same things, and give a parent the same functions. It holds under what is listed below as assumed and what the report lists under `outside`. A report is `proved` only when every obligation is.

**`differs`**. The checker has a concrete case, values that the types allow and that the assumptions leave open, in which the two do something else. The sentence says where and often names the case. State counts as something a component does, also when nothing shows it. It is not shown that the component ever gets into that state: `count = -1` may be a case although no button leads there.

**`open`**. Anything else: a part the readers could not read, code the checker cannot follow, a rule it does not have, more ways through the code than it looks at. Open is never counted as proved. When the checker is in doubt the answer is open, so an open part can be perfectly fine.

A component is `differs` when one obligation is, else `open` when one is, else `proved`.

## How it decides

1. **Matching** (`match.ts`, `project.ts`, `items.ts`). Names first, then what a thing is used for. A pairing is only a guess: everything is compared under it, so a wrong one ends in differences and cannot hide one. What stands on one side only is an obligation of its own, also when it is extra in the output. A private component that one side writes in place is read in place.
2. **Running code without values** (`run.ts`, `value.ts`, `compare.ts`). Handlers, effects, functions and reducers are run on both sides from the same unknown state. Where the code asks something, the run goes both ways. The result is every way through, each with its condition, what it did in order (calls, writes to objects, waits, throws) and what it leaves in the state. The two sides are the same when every pair of ways that can happen together did the same. A plain read in React is the value of the render; in Vue, Svelte and Angular it is the value of that moment. The difference between the two falls out of the run.
3. **Code from outside**. A call to a prop, an import or a library may write any state the component hands out a function for, and may throw. Reads after it see that, each in its framework's way. The comment above `Reach` in `reach.ts` has the reasoning.
4. **What comes later**. A body given to a timer, a promise, a frame or a listener is compared as a run of its own that starts from any state. An async function that such a body starts as its last act is followed as part of it.
5. **Loops and code that cannot be followed** are compared as written, with names, brackets and types taken out of the way. The same code from the same start does the same. If it is not the same code, the part is open.
6. **When a value is another one** (`renewed.ts`). Two functions that do the same are not the same function. An effect that starts a timer over whenever it is given another `onClose` shows the difference, so the one who gives it has to give another one at the same moments on both sides. The question goes from the effect to its component, and from there to everybody who hands the value on, through props, contexts and hooks.
7. **Hooks written another way** (`newest-refs.ts`, `whole-arguments.ts`, `looks.ts`). A ref that every render writes is read as the newest value. An argument taken apart on one side only is taken apart on the other one too. A hook that writes state and then calls a function shows its caller the old value in React and the new one elsewhere, so each caller at hand is asked whether that function looks at it.
8. **Views** (`view.ts`, `element.ts`, `classes.ts`, `styles.ts`, `attrs.ts`, `edges.ts`). Each condition is asked on both sides at once, and what then shows is compared part by part, with each framework's own rules for attributes, classes, styles and text.
9. **What a caller adds**. Vue puts attributes a component does not declare on its root by itself, Svelte and Angular have none of that, and Morph's Angular files carry the rest of the props in an input of their own (`restProps`). Each is followed by what the framework does, through as many components as hand the props on.
10. **An element that stays** (`kept.ts`). React keeps an element when the same kind of element takes its place under a condition, and a template makes a new one. Where that would lose the focus, typed text, a component's state or a running transition, the row says so.
11. **Library parts under another name**. A Dialog of Radix is one of reka-ui in Vue, of bits-ui in Svelte and of radix-ng in Angular. The tables say which part and which prop stands for which; what the libraries do inside is taken for granted and named in the report.
12. **Rules as data** (`rules.ts`). Every rule that lets two different pieces of code count as the same has a name, the reason it holds and where it stops. Each obligation lists the ones it used. Each rule has a test with a pair it makes equal and a look-alike pair it must not.

## What is assumed

Always:

- React, Vue, Svelte, Angular and the browser do what their documentation says. The rules name what they rest on.
- The readers put everything of a file in its form or report it as unread. An unread part makes the component open.
- Rendering is pure, which is React's own rule: a value worked out while rendering depends on props, state and context only. A value taken from the clock, chance, a ref or the page while rendering is open.
- Events, timers and effects are handled one after the other. After a turn React has rendered and run its effects before the next turn starts.
- An effect that React runs after the page is painted may run before the paint.
- What a component calls while it is set up does not read a name whose line comes later. A name that is read directly above its own line is found, and that part is open.
- A function a parent gives does not make the browser fire an event at one of the component's own elements while it runs.
- Quiet browser methods (`focus`, `scrollTo`, `clearTimeout` and the like) do not throw.
- An animation library, icon library or primitive library does the same under the same names in each framework (`motion/react` and `motion-v`, for example). The report names the pair.

Only when a proof needs it, and then the report says so under `outside`, one sentence each:

- what a component or function that both sides import does inside, when its file was not handed in;
- helper files the compiler writes, which readers know by their exact content;
- that parents give what the React file's types say, and the props it requires;
- that a value without a type is a text or a number where it is shown;
- that a parent writes the props that ride in `{...rest}` the way its framework does;
- that library code calls a function it was given at most once before React renders again, and calls the newest one;
- that a function from outside does not change a list or object it is given, when the code looks at it again;
- that a parent whose file is not at hand gives another function or object at the same moments on both sides, when an effect of the component runs again for it;
- that parents keep one function where the output has an event (Angular's `output()`, Vue's `emit`) and an effect of the React component lists it: which function listens is not seen there, so the effect does not run again for another one;
- that the functions given to a hook whose callers are not at hand do not read what the hook gives while it calls them;
- that a function from outside does not look at the page while an effect calls it, when one side runs the effect before the page shows the change and the other one after it;
- that an icon or part of a library puts an `aria-*` or `data-*` prop on its element without testing it, when one side gives `true` and the other the word;
- that no style sheet and nothing around the component keeps the space at the edge of a block's text, when only one side has such a space;
- that React renders at all: where a missing value makes React fail, what the output shows then is not compared.

Types are used for five things: which values a case may have, which props a parent has to give, whether a value can be null, whether it is data that cannot change inside, and whether state holds a set. The report names the props it takes at their word. A type the checker does not know says nothing, and then neither does the default beside it.

Two habits of the frameworks are never taken for granted, and end `open` where they can show:

- **A proxy in place of an object.** `ref` and `$state` give back a proxy of the object that is put in them, React the object itself. Where the code asks for one very object (`selected === item`, `list.includes(item)`) or hands one that came from outside to other code, the row says which state it is. With `shallowRef` or `$state.raw` the same component can be proved.
- **A call while reads are followed.** In `$effect` and `watchEffect` everything a function from outside reads becomes something the effect follows too. React runs an effect for its list only. Inside `untrack`, or in the callback of `watch`, nothing is followed.

## What it says nothing about

- How it looks. Class names, style values and markup are compared; what a style sheet makes of them is not. [Verification](verification.md#verification) compares pixels.
- Speed, memory, bundle size, and how often a component renders or an unchanged value is worked out again.
- The first paint on a server, hydration, and what a crawler sees.
- Warnings in the console and types: whether the output compiles is the gate's question.
- Two turns that overlap, `flushSync`, transitions and suspended renders.
- Which of two objects with the same content a function from outside is given. `log(a, a)` and `log({ n: 1 }, { n: 1 })` count as the same call.
- Whether the React component is right. A fault that both sides have is proved to be there on both.
- The looks and the boxes of a React Native file; see the next section.

## A page and a phone

A phone has no `<div>` and no `<button>`, so a React file and its React Native file never show the same elements. Both are reduced to what they share before they are compared (`src/proof/phone`):

- **Compared**: words, fields, pictures, icons, drawings and components, in their order; what each part means to a screen reader; what it does when it is pressed, touched, typed in or focused; which parts around a press hear it too; Motion's props; every condition and list around them. State, effects, functions and hooks are compared exactly as for the other frameworks.
- **Left out**: classes, styles and the boxes that only hold other parts. A box with nothing in it stays, because it is a dot, a line or a bar. Which style a class becomes is worked out by a step of its own with its own tests; a proof says nothing about it.
- **Left out because a phone has no such thing**: hover, keys on parts that are no text field, files dragged in from another window, and `setPointerCapture`. The report names each one it met.
- **A press** counts where React Native has one. A `View` takes an `onPress` and never calls it, so there a click of the page is missing.
- **A pointer, a mouse and a finger** are one event. `pointerdown` in React is `onTouchStart` or `onPressIn` on a phone.
- **Parts that only stand around an element**, such as the ones that hand down variables, paint a gradient or hold what sticks, give way to the element before anything is compared. A drawing that is handed over as its text is read back into its shapes.
- **The paint of a drawing** (`fill`, `stroke`) that the page has from a class stands in attributes on a phone. It counts as looks where the page never writes that attribute on such a shape, and the report says so. Paint the page writes itself is compared.
- **Text and shapes that code writes** (`el.textContent = …`, `el.setAttribute(…)`) are calls of a helper on a phone. They are compared as the page's own, where the helper can reach the element; anywhere else the write does nothing, and is a difference.
- **What a style sheet itself puts on the page** (`::before`) is a box of its own on a phone. It counts as looks.
- **A part named by another one** (`aria-labelledby`) has the words of that one on a phone, and a part whose news are read out (`role="status"`) is told so.
- **A field with a label** has to have a name of its own on a phone, which has no labels. That it has one is compared; its words are not.
- **A component that runs in a web view** is the page's own code, so that code is compared with the original like any two React files. How it is put on the screen, and what goes in and out, is not.

The tables that say what stands for what (`parts.ts`) were written from the documentation of React Native, HTML and ARIA and from what each helper file says it does, not from the code that writes the files. A part they do not know makes the component open.

A React Native proof therefore says that the component **does** the same. It does not say that it looks right on a phone.

## Known to end open

These are correct in the files we looked at and are not proved yet:

- a ref that an effect keeps at the newest value of a prop or state, where the other side reads the prop itself;
- what a component does with a part of its file the reader could not read: "does not declare" or "drops" is not said of it, because the unread part may hold it;
- a list or object changed in place that state, a prop, a ref or a context may hold;
- a field whose handler stores something else than what was typed (the text without its spaces). A handler that stores nothing, or leaves a box as it was, is `differs`;
- a parent's own `onInput` beside an `onChange` of the element: the form has one name for both;
- a function written around the one a parent gave, handed to a hook in its place (`(...all) => onChange?.(...all)` for `onChange`);
- a private component that takes the rest of its props, written in place on the other side;
- a function handed to a private component that calls either the parent's function or the component's own, in some Svelte output with a context;
- `AbortController` used as a cleanup;
- a motion element that takes the rest of its props in React, where the output keeps its own `whileHover` or `transition`: whether a parent may give another one stands in a type of the library, which is not read;
- a constant `defaultValue` in Vue, where the value is written once in a template and on every render by `h()`;
- handlers inside an object that is spread on an element.

## How it is checked

- **Look-alikes.** Every rule and every feature is tested with pairs that are the same and with pairs that only look it.
- **The player** (`tests/proof/player`). A second reading of the form that shares no code with the engine: it runs both forms for real, with the same random events and values, and compares what shows and what was called. Every pair that a test calls `proved` is played.
- **Planted faults** (`faults.ts`). Given a form, `faultsOf` makes every version with one change out of 52 kinds: a write dropped or moved, a condition turned around, a dependency left out, a listener on another event, a cleanup removed, two attributes swapped and so on. The tests hold that none of them is proved, in either file, except the ones on a short list of changes nobody can notice, and playing both sides has to agree with that list.
- **Real files**. `scripts/proof-benchmark.mjs` converts the components of `benchmark/components`, proves each against its converted files, plays them, and plants faults in the text of those files. `--target` names the framework: `vue`, `svelte`, `angular` or `react-native`. The faults know nothing of the form or of the rules, so they also find what a reader drops (`scripts/proof-faults.mjs`, and one file for each framework beside it). In a component that is not proved to begin with, a fault only counts as seen when it gives a row that was fine before.

Measured on 29 December 2026, on the files this version of the compiler makes of the 41 files in `benchmark/components`:

| | proved | differ | open | obligations proved |
| --- | --- | --- | --- | --- |
| Vue | 38 | 1 | 2 | 1,820 of 1,823 |
| Svelte | 39 | 1 | 1 | 1,808 of 1,812 |
| Angular | 34 | 0 | 7 | 1,792 of 1,801 |
| React Native | 41 | 0 | 0 | 1,196 of 1,196 |

- What differs in Vue and Svelte: timers that React starts again when another row goes away. What is open: in Vue an object that is compared with itself after `ref` kept it, and a `<textarea>` whose parent gives it an `onInput` of its own, which is open in Angular too; in Svelte and Angular a Motion prop that a spread after it may replace. In Angular also a click handler whose event is not handed on, a hook that is given another function than React's, and the timers named above.
- Played with 40 random runs each, no proved component of Vue, Svelte or Angular showed a difference. Two that are open in Angular did: the click whose event is not handed on.
- Faults in the text of proved files: 1,930 in Vue, 2,123 in Svelte and 1,800 in Angular. None was missed. 80 stayed proved because nobody can notice them, each on a list with its reason. Vue and Svelte have none that went unseen in the other files either. In Angular 3 of 309 did: each lies in a part that was open already.
- React Native says less, because a proof leaves the looks out there. An earlier count in the forms of those files, before a press on a part that never calls it was a difference: 7,069 versions with one fault each, 4,106 of them in looks or in functions nothing uses. Of the 2,963 others 2,830 were seen. We looked at the other 133: props and defaults that only choose looks or are empty anyway, the words of a field's name, and things nobody could notice.
- `proveFile` takes about half a second for a file, converting and reading included, and the comparison itself about 25 ms in the middle and 0.7 s at most.

---

[Back to the README](../README.md)
