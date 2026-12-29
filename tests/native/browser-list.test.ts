import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadNativeHelper, toNative } from '../native-helpers.js';

type Made = { ListFormat: typeof Intl.ListFormat };

test('a list is said as a browser says it, in every language it has', async () => {
  const { ListFormat } = await loadNativeHelper<Made>('browser-list.ts');
  const { LIST_WORDS } = await loadNativeHelper<{ LIST_WORDS: object }>('browser-list-words.ts');
  const last = ['B', 'Ibiza', 'hielo', 'hijos', 'Hiato', 'yo', 'oro', 'hola', '8', '80', '11', '11 x', '110', 'שלום', '(i', 'éa', 'историк'];
  const apart: string[] = [];
  for (const locale of [...Object.keys(LIST_WORDS), 'zh-TW', 'fr-CH', 'en-US', 'es-MX', 'no']) {
    for (const type of ['conjunction', 'disjunction', 'unit'] as const) {
      for (const style of ['long', 'short', 'narrow'] as const) {
        const [own, browser] = [new ListFormat(locale, { type, style }), new Intl.ListFormat(locale, { type, style })];
        for (const items of [[], ['A'], ...last.flatMap((word) => [['A', word], ['A', word, 'C'], ['A', 'B', word], ['A', 'B', 'C', 'D', word]])]) {
          const [a, b] = [own.formatToParts(items), browser.formatToParts(items)];
          if (JSON.stringify(a) !== JSON.stringify(b)) apart.push(`${locale} ${type} ${style}: ${own.format(items)} is ${browser.format(items)}`);
        }
      }
    }
  }
  assert.deepEqual(apart.slice(0, 20), []);
});

test('its choice of language and what it refuses are those of a browser', async () => {
  const { ListFormat } = await loadNativeHelper<Made>('browser-list.ts');
  assert.equal(new ListFormat(['xx', 'de-AT']).format(['a', 'b', 'c']), 'a, b und c');
  assert.equal(new ListFormat('xx').format(new Set(['a', 'b', 'c'])), 'a, b, and c');
  assert.deepEqual(ListFormat.supportedLocalesOf(['xx', 'de-AT']), ['de-AT']);
  assert.throws(() => new ListFormat('en').format([1] as never), TypeError);
  assert.throws(() => new ListFormat('en', { type: 'all' as 'unit' }), RangeError);
  assert.throws(() => new ListFormat('en', { style: 'wide' as 'long' }), RangeError);
});

test('a component that uses it brings it along', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': `const list = new Intl.ListFormat('en', { type: 'conjunction' });\nexport function Names({ names }: { names: string[] }) { return <p>{list.format(names)}</p>; }` });
  assert.match(text('src.tsx'), /new NativeListFormat\('en', \{\s*type: 'conjunction',?\s*\}\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});
