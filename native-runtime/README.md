# Helper files of React Native output

Each `.ts` or `.tsx` file here is one helper that converted components can share. Morph copies a helper into
`morph-native/` of the output only when a component needs it, with the helpers it imports.

- Write plain TypeScript for React Native, with no reference to the compiler.
- Import another helper by its bare relative path: `./motion-spring`.
- Whatever a helper starts (a timer, a frame callback, a listener), it stops.
- Maths goes in files that import nothing from React Native, so tests can run it in Node.

After a change, run `node scripts/native-runtime.mjs`. It type checks every helper against the real packages when
`MORPH_NATIVE_KIT` names a folder that has them, and writes `src/targets/native/runtime.generated.ts`. A test fails when
that file is out of date. When two branches both changed helpers, run the script again instead of merging that file by hand.
