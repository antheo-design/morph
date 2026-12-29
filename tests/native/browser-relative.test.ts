import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RELATIVE_LANGUAGES } from '../../src/targets/native/browser/globals.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';

type Made = { RelativeTimeFormat: typeof Intl.RelativeTimeFormat };

test('how long ago something was is said as a browser says it, in every language it has', async () => {
  const { RelativeTimeFormat } = await loadNativeHelper<Made>('browser-relative.ts');
  const { RELATIVE_WORDS } = await loadNativeHelper<{ RELATIVE_WORDS: object }>('browser-relative-words.ts');
  const languages = Object.keys(RELATIVE_WORDS);
  assert.equal(new Set(languages.map((name) => name.split('-')[0])).size, RELATIVE_LANGUAGES);
  const apart: string[] = [];
  for (const locale of [...languages, 'zh-TW', 'fr-CH', 'en-US']) {
    for (const style of ['long', 'short', 'narrow'] as const) {
      for (const numeric of ['always', 'auto'] as const) {
        const [own, browser] = [new RelativeTimeFormat(locale, { style, numeric }), new Intl.RelativeTimeFormat(locale, { style, numeric })];
        for (const unit of ['year', 'quarters', 'month', 'week', 'day', 'hours', 'minute', 'second'] as const) {
          for (const value of [-1234, -21, -12, -7, -3, -2, -1.5, -1, -0, 0, 1, 2, 4, 5, 11, 22, 101]) {
            const [a, b] = [own.format(value, unit), browser.format(value, unit)];
            if (a !== b) apart.push(`${locale} ${style} ${numeric} ${value} ${unit}: ${a} is ${b}`);
          }
        }
      }
    }
  }
  assert.deepEqual(apart.slice(0, 20), []);
});

test('its parts, its choice of language and what it refuses are those of a browser', async () => {
  const { RelativeTimeFormat } = await loadNativeHelper<Made>('browser-relative.ts');
  assert.deepEqual(new RelativeTimeFormat('en').formatToParts(-1234, 'day'), new Intl.RelativeTimeFormat('en').formatToParts(-1234, 'day'));
  assert.equal(new RelativeTimeFormat(['xx', 'de-AT'], { numeric: 'auto' }).format(-1, 'day'), 'gestern');
  assert.equal(new RelativeTimeFormat('xx').format(3, 'week'), 'in 3 weeks');
  assert.throws(() => new RelativeTimeFormat('en').format(1, 'era' as 'day'), RangeError);
  assert.throws(() => new RelativeTimeFormat('en').format(NaN, 'day'), RangeError);
});

test('a component that uses it brings it along', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': `const ago = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });\nexport function When({ days }: { days: number }) { return <p>{ago.format(-days, 'day')}</p>; }` });
  assert.match(text('src.tsx'), /new NativeRelativeTimeFormat\('en', \{\s*numeric: 'auto',?\s*\}\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info'), []);
});
