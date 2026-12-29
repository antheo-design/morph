import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash as nodeHash, randomBytes } from 'node:crypto';
import { createHash } from '../../src/browser/shims/crypto.js';
import { Buffer as shimBuffer } from '../../src/browser/shims/globals.js';
import { checkNative as browserCheck } from '../../src/browser/shims/native-check.js';
import { LIB_EXTRAS, NEXT_NAVIGATION_DTS, NEXT_NAVIGATION_PATH } from '../../src/browser/shims/slice-types.js';

// The browser build (scripts/build-browser.mjs) swaps Node's own modules for small shims. These are the parts of them
// that do real work, checked against Node itself: a font request's short name must be the one the command line makes.

test('the browser sha256 is Node sha256, at every padding boundary', () => {
  for (const size of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 70000]) {
    const bytes = randomBytes(size);
    const mine = createHash('sha256').update(bytes).update('héllo ✓').digest('hex');
    const node = nodeHash('sha256').update(bytes).update('héllo ✓').digest('hex');
    assert.equal(mine, node, `size ${size}`);
  }
});

test('the browser build hashes sha256 only', () => {
  assert.throws(() => createHash('md5'), /only sha256/);
});

test('the browser Buffer carries the font magic numbers and joins chunks', () => {
  assert.deepEqual([...shimBuffer.from('wOF2', 'latin1')], [...Buffer.from('wOF2', 'latin1')]);
  assert.deepEqual([...shimBuffer.from([0, 1, 0, 0])], [0, 1, 0, 0]);
  assert.deepEqual([...shimBuffer.from('é')], [...Buffer.from('é')]);
  assert.deepEqual([...shimBuffer.concat([new Uint8Array([1, 2]), new Uint8Array([3])])], [1, 2, 3]);
});

test('the copied declarations of next/navigation are self-contained and name what extract-UI lifts', () => {
  assert.ok(NEXT_NAVIGATION_PATH.includes('/node_modules/'), 'the printer treats a class declared under node_modules as a library class');
  assert.ok(!/\bimport\b/.test(NEXT_NAVIGATION_DTS), 'no import: the browser has nothing for it to resolve');
  for (const hook of ['useRouter', 'usePathname', 'useSearchParams', 'useParams']) assert.ok(NEXT_NAVIGATION_DTS.includes(`export declare function ${hook}`), hook);
  for (const method of ['push', 'replace', 'back', 'forward', 'refresh', 'prefetch']) assert.match(NEXT_NAVIGATION_DTS, new RegExp(`\\b${method}\\(`), method);
  // URLSearchParams is what ReadonlyURLSearchParams extends: the standard library must declare it
  assert.match(LIB_EXTRAS, /interface URLSearchParams/);
  assert.match(LIB_EXTRAS, /declare var URLSearchParams/);
});

test('the browser stand-in for the React Native checks finds what Babel can, and says the rest was not checked', () => {
  const check = (code: string) => browserCheck([{ path: 'A.tsx', contents: code, kind: 'component' }]);
  const bad = check("import { View } from 'react-native';\nexport const A = () => (\n  <View>\n    loose text\n    <div />\n    {`a ${1}`}\n  </View>\n);\n");
  assert.deepEqual(bad.findings.map((f) => [f.code, f.line]), [['rn-text', 4], ['rn-text', 6], ['rn-web-tag', 5]]);
  assert.deepEqual(check('export const a = (;').findings.map((f) => f.code), ['rn-syntax']);
  const good = check("import { Text, View } from 'react-native';\nexport const A = () => <View><Text>a</Text></View>;\n");
  assert.deepEqual(good.findings, []);
  assert.match(good.untyped ?? '', /no React Native packages/);
});
