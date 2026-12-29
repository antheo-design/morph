import assert from 'node:assert/strict';
import { it } from 'node:test';
import { heldAs, partOf, SAME_COMPONENT } from '../../src/proof/phone/parts.js';
import { NATIVE_RUNTIME } from '../../src/targets/native/runtime.generated.js';

/** Helpers that never stand in a file Morph writes for a phone, each with the reason. */
const NOT_THERE: ReadonlySet<string> = new Set([
  'canvas-2d/Shown', // stand in other helpers only
  'canvas-2d/SkiaScreen',
  'element-made/MadeElement', // no part: what `document.createElement` gives
  'look-group/Group', // no part: what `useGroup` gives
  'sdk-layer/Outside', // stands in other helpers only
  'skin-box/Measured',
  'skin-filter/FilterView',
  'web-next/Image', // run in the web view, where the page's own code is compared
  'web-next/Link',
  'web-part/WebPart', // the web view itself, known by its file (phone/web.ts)
]);

it('Proof knows every part that Morph has for a phone', () => {
  const unknown = Object.entries(NATIVE_RUNTIME).flatMap(([file, { ext, code }]) =>
    ext !== 'tsx' || SAME_COMPONENT.test(file)
      ? []
      : [...code.matchAll(/^export (?:function|const|class) ([A-Z][a-z]\w*)/gm)].map(([, name]) => name!).filter((name) => !/Context$/.test(name) && !NOT_THERE.has(`${file}/${name}`) && !partOf(`./morph-native/${file}`, name) && !heldAs(file, name)).map((name) => `${file}/${name}`),
  );
  assert.deepEqual(unknown, []);
  for (const name of NOT_THERE) assert.ok(NATIVE_RUNTIME[name.split('/')[0]!]?.code.includes(name.split('/')[1]!), `${name} is gone`);
});
