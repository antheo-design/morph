# React Native

    npx antheo-morph convert src/Card.tsx --target react-native

Experimental. What comes out is checked by types and by running it in Node with stand-ins for the phone. It has not been
looked at on a phone by us, so look at it on yours.

- [What comes out](#what-comes-out)
- [What becomes what](#what-becomes-what)
- [When there is no native form](#when-there-is-no-native-form)
- [What is lost, and how it is said](#what-is-lost-and-how-it-is-said)
- [Fonts](#fonts)
- [What your app needs](#what-your-app-needs)
- [What is checked](#what-is-checked)
- [How much converts](#how-much-converts)

## What comes out

Your own React file, changed only where a phone needs it. State, hooks, effects, context, memo and exports stay as you
wrote them, and a component keeps its props under their names (`onClick`, `className`, `children`), so the code that uses it
stays the same. Behaviour that several places share is in helper files in `morph-native/`, which are yours to read and change.

It targets Expo SDK 58 (React Native 0.88, Reanimated 4, Gesture Handler 3) and uses only what Expo Go holds, so nothing
needs a build of your own. For an app you do build yourself there is [one thing more](#sound).

## What becomes what

| In React | On the phone |
| --- | --- |
| `div`, `span`, `p`, headings, lists, tables | `View` and `Text`; every word ends up in a `Text`, also words that are only known when it runs |
| `button`, `a`, anything with `onClick` | `Pressable`, with its role, state and name for screen readers |
| `input`, `textarea`, `select`, checkboxes, radios, ranges, dates, files, `form` | `TextInput` and native controls that keep React's controlled and uncontrolled behaviour and the event your handler reads |
| `img`, `video`, `audio`, `iframe`, `svg` | expo-image, expo-video, expo-audio, react-native-webview, react-native-svg |
| `import photo from './photo.png'`, also `photo.src` and `photo.width` of Next.js | the file goes into the app, and its address is asked of React Native; an SVG file is drawn, in an `<img>` or as `<Logo />` |
| Tailwind classes, CSS files, CSS modules, inline styles, CSS variables, dark mode, breakpoints, container queries | a `StyleSheet`; a class that is only known when it runs is looked up in a table the compiler wrote |
| selectors that ask what is around: `.dark .card`, `:has()`, `:nth-child()`, `group-*`, `peer-*` | a condition in the component; one that asks about another component is answered from where that component is used |
| `active:` and `:active` | a pressed state, one for each row of a list; a plain box gets it too |
| `:has(> img)`, `:has(> svg)` on a box that is handed its content | asked when the app runs: a picture of the content, a drawing on the screen, so that icons of any package count |
| `@supports` | answered for the phone while converting |
| shadows, linear and radial gradients, `ring`, `backdrop-blur` | native shadows and gradients, expo-blur |
| `mask-image`, also on `::before` and `::after` | a masked view, layer by layer: gradients, tiles, and outlines given as an SVG address |
| `table`: columns as wide as their widest cell, `<col>`, `colSpan`, `table-layout: fixed`, also with rows and cells in components of their own | the cells are measured before anything shows, and the room is shared out by the rules browsers use |
| `position: sticky`, anywhere in what scrolls, down and across | a view that follows the scroll on the thread that draws, and stays in its own section or table |
| `perspective`, `transform-style: preserve-3d`, `translateZ`, also with Motion's `rotateX`, `rotateY` and `z` | each element gets the finished 3D transform, worked out from the boxes around it, and the nearest one is in front. On Android the lean of edges far from the middle is an approximation |
| `zoom` | the element drawn at that size, with the room it then takes |
| `cqw`, `cqi`, `cqh`, `cqmin` and the other container units | a share of the nearest container, measured when it runs |
| `scroll-snap-type` with `scroll-snap-align`, `scroll-margin` and `scroll-padding` | a scroll view that stops at the measured place of each child |
| `object-position` | the picture moved to that place in its box, also when the place is only known when it runs |
| `order` | the children in that order, each with its state |
| `var(--accent)` handed on as a text, to a component or as the `stroke` of a shape | the colour itself, looked up where it is written |
| `background-blend-mode`, backgrounds sized with `calc()`, and the background of a box that scrolls, which stays while the content goes | drawn with Skia, layer by layer |
| a `<style>` in the markup with values of the component in it (`` `.bar { width: ${share}% }` ``), also inside `@keyframes` | the same styles, with the value read where the element is drawn; rules, names or queries that are put together when it runs are named as lost |
| `@keyframes` that turn or move the stops of a gradient (`@property`) | the gradient drawn again for each frame |
| an `<svg>` with noise, displacement or light (`feTurbulence`, `feDisplacementMap`, `feSpecularLighting`) | the whole drawing goes to the SVG reader of Skia, as long as nothing in it is pressed or styled from outside |
| `d: path()` as a style, and shapes that fade by a transition while `@keyframes` turn them | the same on the shape |
| conic and repeating gradients, gradients of words, `clip-path` shapes, an empty box that is blurred | drawn with Skia |
| `draggable` with `onDragStart`, `onDragOver` and `onDrop` | a long press picks the element up, it follows the finger, and the handlers run in the browser's order with a `dataTransfer` |
| `onPaste` | runs when text is pasted into a field, with the text in `clipboardData` |
| `<a href="#prices">` | the boxes around it scroll to the element with that id |
| `<canvas>`, 2D and WebGL | Skia, expo-gl |
| CSS transitions and `@keyframes` | Reanimated's CSS engine; words that come one by one move in their line, with the space between them |
| `clip-path` that moves | a mask that moves |
| `::before` and `::after` with a transition or `@keyframes` | an element of its own that moves; one that stands in a line of words stands still, and that is said |
| Swiper and its modules (coverflow, cards, creative, fade, cube, flip, autoplay, pagination, navigation, loop), Embla and the carousel of shadcn/ui | slides on Gesture Handler and Reanimated with the same props, instance and events. Zoom, grid and the address of a slide are named as missing |
| Framer Motion: `motion.*`, variants, springs, `AnimatePresence`, `layout`, `layoutId`, `drag`, `Reorder`, scroll and motion values | Reanimated and Gesture Handler, on the thread that draws |
| Radix UI and shadcn/ui | helpers with the same parts and props, over React Native's own `Modal` |
| Headless UI: Dialog, Transition, Menu, Listbox, Combobox, Disclosure, Popover, Switch, RadioGroup, Tab | helpers with the same parts, the states their classes ask for (`data-open:`, `ui-open:`) and exit animations |
| react-dropzone | the phone's own file picker; there is nothing to drag |
| lucide-react, sonner, vaul, cmdk, input-otp, react-day-picker, react-resizable-panels | lucide-react-native, sonner-native, and helpers with the same names |
| `next/link`, `next/image`, `next/navigation`, `next/dynamic`, `next/font`, `next-themes` | expo-router, expo-image, `lazy`, font names, the colour scheme of the system |
| `new Blob([bytes])` | a blob of the helper's own, because React Native's holds no bytes: it can be read, saved and shared |
| a link with `download`, `crypto.getRandomValues`, digests and HMAC keys of `crypto.subtle`, `blob.text()`, `blob.arrayBuffer()` | the share sheet, expo-crypto, React Native's own reader |
| `getComputedStyle`, `getBoundingClientRect`, `element.animate()`, `document.fonts` | read from, or played on, the native view |
| `Intl.PluralRules`, `Intl.RelativeTimeFormat`, `Intl.ListFormat` | helpers with the same words, because Hermes has none of them: relative times and lists in 33 languages, and in English for any other |
| `location.search`, `location.hash`, `location.href`, `history.replaceState` | the link that opened the app, and what the code itself made of it |
| `document.execCommand('copy')` with a hidden text field | the clipboard of the phone; the field is left out |
| `ref={(el) => { if (el) el.inert = !open }}`, or `el.toggleAttribute('inert', !open)` there | the attribute itself, given where the element is written |
| `el.textContent = …`, `el.style.width = …`, `el.setAttribute(…)` in effects and handlers, also for each element of a list | the native view is told, without a render; a CSS variable set there reaches the styles of what is inside |
| `document.createElement`, `cloneNode`, `append`, `remove` in a container of the component | elements the component draws itself. What is put on the page itself has no place on a phone and is an error |
| `getBBox`, `isPointInFill`, `getPointAtLength` | worked out from the shape |
| `el.addEventListener(…)` on an element of the component | the events a phone has reach the listener; a key that is not Escape never comes, and a note says so |
| `table.rows`, `table.tHead`, `row.cells` | the rows, head and cells of the native table |
| `onScroll` with `event.currentTarget.scrollTop` | the scroll of the native list, with the event your handler reads |
| `localStorage`, `navigator.clipboard`, `share`, `vibrate`, `geolocation`, `onLine`, `userAgent`, speech, `matchMedia`, `confirm`, `alert`, observers, `window` and `document` listeners | the Expo or React Native module that does it |
| react-router, TanStack Router, react-hot-toast, react-textarea-autosize, react-intersection-observer, js-cookie, formik, styled-components, Emotion, Sass and Less | a form for the phone: expo-router, sonner-native, helpers, or the styles written out. Sass and Less go through the compiler your project has |
| `<form action={save}>` with `useActionState` and `useFormStatus` | the same order as React 19: pending, the result, the reset of the fields, and an error to the nearest boundary |
| zustand, Redux, jotai, react-query, react-hook-form, zod, date-fns, clsx, cva | kept: they run on a phone as they are |

## When there is no native form

Some things only a browser has: a chart library that draws HTML, a rich text editor, an embedded map. A file with such an
error is written as a component that **runs in a web view** (an Expo DOM component): your own source, in `morph-web/`, with a
native file beside it that has the same name and props. Data and functions cross in both directions. Its warning
(`web-view`) says why, and the conversion is `partial`, never `clean`.

Markup, refs and React context cannot cross. A component that takes markup is not put in a web view by itself: the file that
uses it goes instead, up to the file you asked for. When that is not possible either, the conversion is `unsupported` and
`no-web-view` says what stood in the way.

`--no-web-view` turns this off. Then what has no native form is an error with its line.

recharts goes that way. react-select, dnd-kit, floating-ui, Base UI and the `useDayPicker` hook have no phone form yet either:
each is named, or runs in a web view.

## What is lost, and how it is said

| Severity | Meaning | Example |
| --- | --- | --- |
| `info` | it means nothing on a phone, and the component still counts as `clean` | hover, cursors, focus rings, text selection, prefetching |
| `warning` | it looks or acts differently and is worth a look | `rowSpan`, which is left out, a transition that changes at once |
| `error` | that part does not work, so the file runs in a web view | `querySelector` on the document |

## Fonts

A phone app loads its fonts itself, before its first screen. A call of `next/font/google` becomes the class, style and variable
it gives, under the family's name, and the note `native-font` says which package and name to load:

    import { useFonts } from 'expo-font';
    import { SourceSerif4_400Regular } from '@expo-google-fonts/source-serif-4';

    const [ready] = useFonts({ 'Source Serif 4': SourceSerif4_400Regular });

Until then the text shows in the font of the phone. A component in a web view asks Google Fonts for its font by itself.

## Filters on iOS

Android draws every CSS filter on any box. iOS draws `brightness()` and `opacity()`, and `blur()`, `grayscale()`, `saturate()`,
`contrast()`, `hue-rotate()` and `drop-shadow()` from iOS 16.4 on in an app that turns on React Native's newer filters.

Without them, the box is drawn with the filters of SwiftUI, through `@expo/ui`, which Expo Go holds too. That needs nothing
from you, and the filter may move, by a transition, `@keyframes`, Motion or code. Three things cannot be drawn that way, and
Morph warns about each: `sepia()`, a filter on some words of a line, and one on a table row.

In an Expo app the newer filters are one line of `app.json`, and a new build:

    { "expo": { "ios": { "infoPlist": { "ReactNativeReleaseLevel": "canary" } } } }

It turns on everything React Native still tries out at that level, so it is your choice, and Morph warns about each filter it
needs until your app does it. Morph reads that line in the `app.json` at the root of the project. Where it is set in another
way, say so: `--ios-filters`, or `iosFilters: true` in `compile()`.

## Sound

A sound file plays with expo-audio. Sounds that code makes itself (`new AudioContext()`) need `react-native-audio-api`, which
Expo Go does not have. Code that asks whether there is an `AudioContext` first stays native: it plays in an app you build
yourself, is silent in Expo Go, and a warning says so. Code that does not ask runs in a web view. When your app is one you
build yourself (`npx expo run:ios`, `run:android` or EAS), say so with `--own-build`, or `ownBuild: true` in `compile()`: both
are native then, and there is no warning.

## What your app needs

`convert` lists the packages the output imports, with the versions Expo SDK 58 holds. Install them with `npx expo install`.

Some components need something at the root of the app, or around the screen. Morph does not put it there; a warning at the
place that needs it says so, and the component counts as `partial`:

| What the component does | What the app needs | Without it |
| --- | --- | --- |
| something is dragged (`drag`, `Reorder.Item`) | `<GestureHandlerRootView style={{ flex: 1 }}>` from `react-native-gesture-handler` around the app | it throws when it is shown |
| a fixed box stands over the page, or `createPortal` puts something on it | `<OverlayHost>` from `morph-native/look-overlay` around the app | it is placed in the box it is in |
| `toast()` of sonner | `<Toaster />` at the root, inside a `GestureHandlerRootView` | no toast shows |
| it listens to the page scrolling, or scrolls it | `<PageScroll>` from `morph-native/browser-scroll` around the screen | the position stays 0 |
| `useScroll()` of Motion follows the page | `<MotionScroll>` from `morph-native/motion-scroll` around the screen | it stays at 0 |

A `ScrollView` of your own around a screen with fields needs `keyboardShouldPersistTaps="handled"`, or the first press on a
button only closes the keyboard.

expo-router brings none of these by itself. The parts of the table go in `app/_layout.tsx`:

    import { Stack } from 'expo-router';
    import { GestureHandlerRootView } from 'react-native-gesture-handler';

    export default function Layout() {
      return <GestureHandlerRootView style={{ flex: 1 }}><Stack /></GestureHandlerRootView>;
    }

### What nothing says yet

These are known, and no message names them. Look for them on a device:

- An empty text (`<p>{error}</p>` while `error` is `''`) is one line high on a phone. In a browser it has no height. Write `{error && <p>{error}</p>}`.
- Plain elements that come after a stretched link in its card lie over the link, so a press on exactly those words does nothing. The rest of the card can be pressed.
- An item of a row that gets narrower than its own fixed part is laid out differently.
- A component that draws the items of a row in one place and a line of text in another is laid out for one of the two.
- A component that is always `null` still takes a cell of a grid.
- Rows of a `PureComponent` that change their order.
- The shadcn/ui `Button` with `asChild`, when a class changes its text colour while the app runs.

## What is checked

React Native has no compiler that refuses a wrong file, so morph checks the output itself: names that lead nowhere, web
names and style values a phone does not have, text outside `Text`, and strict types against the real packages. Details, and
how to name a folder that holds React Native: [React Native: what is checked](cli-and-api.md#react-native-what-is-checked).

[Proof](proof.md) then compares the output with your React file, part by part: what the component **does** is the same. It does
not say that it **looks** right.

`node scripts/native-scorecard.mjs [folder]` in this repository converts a folder and also renders each component in Node with
stand-ins for the native side, presses, types and drags everything on it once, and takes it away again.

## How much converts

Counted on 29 December 2026 with the checks above, types against the real packages included. Nobody has looked at these
components on a phone yet.

| | Clean | Partial | Unsupported |
| --- | --- | --- | --- |
| The benchmark, 41 product components | 41 | 0 | 0 |
| shadcn/ui, 61 components, unchanged | 41 | 19 | 1 |
| The maintainers' own library, 380 files | 300 | 77 | 3 |

`partial` holds both: a native component of which a detail is lost and named, and a component that runs in a web view (41 of them). 2 of the
77 are clean in an app that turns on the [filters of iOS](#filters-on-ios), and 32 are backgrounds that draw with a whole
image editor behind them, which stays in a web view.

The day before, the library gave 258, 113 and 9. 76 of the 300 were checked but not drawn on the simulated phone: they need props,
or only hand on what other files hold. Four more were drawn only when handed the data they are made for.
