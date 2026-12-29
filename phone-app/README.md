# The phone app

`antheo-morph phone <folder>` writes this Expo app with a converted component in it. The files here are what it writes,
except `src/shown.ts` and the component itself, which are made for each component, and `src/capsule/`, which is copied
from `src/capsule` of this package.

After a change run `node scripts/phone-app.mjs`. It type checks the app against the real packages when `MORPH_NATIVE_KIT`
names a folder that has them, and writes `src/phone/app.generated.ts`. A test fails when that file is out of date.
