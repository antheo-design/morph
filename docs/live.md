# Morph Live and Teleport

    npx antheo-morph live src/components/Switch.tsx

Live opens one page with your component in React and in each framework Morph writes, side by side. Save the file and every
version changes, with its state kept: the open menu stays open and the half-typed text stays typed. Use one version and the
others follow. Turn off "Same state everywhere" and each goes its own way, until you hand the state of one to the rest.

- `--target vue,svelte,angular` picks the versions beside React. The default is Vue.
- `--export Name` picks the component when the file has several. `--props '{"label":"Hi"}'` gives it props. Function props are
  answered by nobody, and each call is shown under the version that made it.
- An edit that does not compile, or a component that throws, keeps the last good version on the page and says what is wrong,
  with its line. The same goes for an edit that names a file that is not there yet or is half written: Live waits for that file too, and goes on
  when it is there.
- State whose first value you edit starts from the new one. That is what you were changing.

## On a phone (experimental)

    npx antheo-morph live src/components/Switch.tsx --phone ./switch-phone

This also writes an Expo app into that folder, with the component converted to React Native, and prints how to start it.
Open it with Expo Go on the same Wi-Fi and type the code from the page. Then:

- **To the phone:** swipe a version up by its header, or press "Send to phone". The phone's component starts in that state.
- **Back:** swipe up from the bar at the foot of the app, or press it.
- Until one of them is sent away, the two stay in step.
- Saving the React file writes the component into the app again, and Expo reloads it.

`src/component/` and `src/shown.ts` in the app are Morph's. Any other file is yours from the moment you change it, and Morph
then leaves it alone.

## What travels

The state of every component on the page, by its name in your React file: `useState`, `useReducer` and values kept in refs,
in the component and in its own hooks. Numbers, text, lists, objects, dates, maps, sets and typed arrays travel, also when they
point at each other. On a web page, what a person typed, ticked, scrolled and selected travels too.

What does not, is named on the page with the reason, and for the phone in the terminal:

- functions, elements, class instances, sockets and files in the state
- a typed password
- state inside a package, which Morph cannot see: a hook of a package, a component of one, or a part of Radix that keeps
  itself whether it is open. The last one says which prop to give it, and then it travels with your own state
- what React keeps by itself, such as the result of `useActionState`
- variables of a file that the component writes to (`let total = 0` at the top), and stores made there
- on a phone, text in a field that no state holds

Effects run again in the new place, as they do for any component that starts. A timer starts from its beginning.

## Who can connect

- The page is served to this computer only, at an address with a random key made for each run. Other sites and other
  programs without that address get nothing.
- With `--phone`, a second, much smaller server listens on your network. It serves no files. It takes a WebSocket from a private
  address and hears nothing from it but the six-digit code. A code works once, for five minutes. A device has five tries with it, and all
  devices together twenty-five.
- A device that has not given the code gets little: two connections, ten seconds, and messages of a kilobyte. So it cannot keep your phone
  out. One that does not take its answers, or sends what cannot be read, is let go, and Live goes on.
- Only state passes, never code, and each side checks what it gets before using any of it.
- The app folder may come with a repository. Morph takes files away only in its own `src/component/`, and leaves a folder alone whose record
  names anything else.
- What passes to the phone is not encrypted, like the server Expo runs for it. Use a network you trust.
- Your files are never written to. The converted files go to a temporary folder that is removed at the end, and into the phone
  app's folder when you asked for one.
