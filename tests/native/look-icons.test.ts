import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toNative } from '../native-helpers.js';

/**
 * A fill that is nothing (`fill={liked ? red : undefined}`) is black on a phone, for an icon of lucide and for a shape
 * of react-native-svg alike: while the classes say nothing, what was written or what the icon has by itself stands.
 */
async function fills(markup: string): Promise<(string | undefined)[]> {
  const { text } = await toNative({ 'App.tsx': `import { Heart } from 'lucide-react';\nexport function App({ liked }: { liked: boolean }) { return <div>${markup}</div>; }` });
  return [...text('App.tsx').matchAll(/<(?:Heart|Path)\b[^]*?\/>/g)].map(([element]) => /fill=(\{[^}]*\}|"[^"]*")/.exec(element)?.[1]);
}

test('an icon that is filled only in one state is not filled in the other', async () => {
  assert.deepEqual(await fills(`<Heart className={liked ? 'size-5 fill-red-500 text-red-500' : 'size-5 text-gray-400'} />`), ["{liked ? '#fb2c36' : 'none'}"]);
  assert.deepEqual(await fills(`<Heart fill="none" className={liked ? 'fill-red-500' : ''} />`), ["{liked ? '#fb2c36' : 'none'}"]);
  assert.deepEqual(await fills(`<Heart fill="yellow" className={liked ? 'fill-red-500' : ''} />`), ["{liked ? '#fb2c36' : 'yellow'}"]);
  // nothing is said of a fill at all: the icon has its own
  assert.deepEqual(await fills(`<Heart className="size-5 text-gray-400" />`), [undefined]);
});

test('a shape keeps the fill it is written with while its classes give it none', async () => {
  assert.deepEqual(await fills(`<svg viewBox="0 0 10 10"><path d="M0 0h1" fill="none" className={liked ? 'fill-red-500' : ''} /></svg>`), ["{liked ? '#fb2c36' : 'none'}"]);
});
