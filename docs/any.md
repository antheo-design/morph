# Any: from Vue, Svelte and Angular to the other frameworks

    npx antheo-morph convert Card.vue --target react,svelte,angular
    npx antheo-morph convert Card.svelte --target react,vue
    npx antheo-morph convert card.ts --target react,vue

`convert` also takes a Vue, a Svelte or an Angular file. It is read whole, with the files it imports, and written as React. From there it
goes to every target the way a React file does. The default targets are React, Vue and Svelte, without the one the file is
written in.

    import { convertAny } from '@antheo/morph';
    const { status, targets } = await convertAny('Card.vue', { targets: ['react', 'svelte'] });

## Checked against your file

Each result Morph can read back is compared with your original files, part by part: state, computed values, watchers, handlers,
markup. It is not compared with the React in between, so a mistake of either step shows. The command prints how many
parts are proved the same, how many are not, and how many could not be decided. A part that could not be decided is never
counted as proved. What a proof says and does not say is in [proof.md](proof.md).

That covers React, Vue, Svelte, Angular and React Native output.

The React that is written gets the strict type check too, with your project's own types of React where it has them. What it
finds is a warning with the line in the written file, and the result is then not `clean`. An Angular component's own element
(`<app-tally>`) stays, and so does any other custom element: the React file declares its tag, and the Vue file writes it as
`<component is="app-tally">`, so that Vue does not look for a component of that name.

## What is read

Vue 3 single-file components with `<script setup>`, `setup()` or the options API, composables and helpers in `.ts` files, contexts
through `provide` and `inject`, slots, `v-model`, scoped styles, `defineExpose`, render functions, and icons from Lucide.

Svelte 5 and Svelte 4 components, `.svelte.ts` modules, runes, stores, snippets and slots, actions and attachments, bindings, and
classes with `$state` fields.

Angular standalone components with signals: `input()`, `output()`, `model()`, `signal()`, `computed()`, `effect()`, `viewChild()`, `inject()`
with injection tokens, and `@if`, `@for`, `@switch` and `@let` in the template. **Not read yet:** the older way of writing Angular, with
`@Input()` and `@Output()`, plain fields that the template shows, `*ngIf` and `*ngFor`, and `NgModule`s. Each is refused with its line
and, where there is one, the signal to use in its place.

What cannot be written exactly in the target is refused with its place, and nothing is written for that component: a directive of
your own, a global component, `<Transition>` in React, a package that exists only for one framework, Svelte's
`transition:` and `animate:`, state that a package keeps (`runed`, `bits-ui`, `reka-ui`). A difference that matters but does not stop
the conversion is a warning with its place.

Aliases come from your tsconfig, also from the configs it references. Where none is set, `@/` and `~/` mean `src/` (or `app/`, or
the project's folder).
