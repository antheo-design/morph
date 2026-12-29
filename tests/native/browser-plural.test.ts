import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadNativeHelper } from '../native-helpers.js';
import { needsKit, shown } from './shown.js';

/** Every language of two or three letters that this Node knows the plural rules and the numbers of. */
function languages(): string[] {
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  const codes = letters.flatMap((a) => letters.flatMap((b) => [a + b, ...letters.map((c) => a + b + c)]));
  return Intl.NumberFormat.supportedLocalesOf(Intl.PluralRules.supportedLocalesOf([...codes, 'pt-PT', 'pt-BR', 'es-MX', 'sr-Latn', 'en-GB']));
}

test('Intl.PluralRules on a phone says what ICU says, in every language', async () => {
  const { PluralRules } = await loadNativeHelper<{ PluralRules: typeof Intl.PluralRules }>('browser-plural');
  const numbers = [...Array(212).keys(), 800, 900, 1000, 1001, 20000, 40000, 100000, 1e6, 1000001, -1, -2, 0.1, 0.01, 0.5, 1.01, 1.1, 1.21, 1.5, 2.5, 3.14, 5.001, 10.1, 11.11];
  const known = languages();
  assert.ok(known.length > 100, `only ${known.length} languages in this Node`);
  const off: string[] = [];
  for (const type of ['cardinal', 'ordinal'] as const) {
    for (const minimumFractionDigits of [0, 2]) {
      for (const language of known) {
        const [real, ours] = [new Intl.PluralRules(language, { type, minimumFractionDigits }), new PluralRules(language, { type, minimumFractionDigits })];
        for (const n of numbers) if (real.select(n) !== ours.select(n)) off.push(`${language} ${type} ${n}: ${real.select(n)}, not ${ours.select(n)}`);
        assert.deepEqual([...ours.resolvedOptions().pluralCategories].sort(), [...real.resolvedOptions().pluralCategories].sort(), `${language} ${type}`);
      }
    }
  }
  assert.deepEqual(off.slice(0, 20), []);
});

test('a component that counts with it stays native', needsKit, async () => {
  const c = await shown(`const plural = new Intl.PluralRules('en');
const place: Intl.PluralRules = new Intl.PluralRules('en', { type: 'ordinal' });
const ENDS = { zero: 'th', one: 'st', two: 'nd', few: 'rd', many: 'th', other: 'th' };
export function App({ n }: { n: number }) {
  return <p>{n} {plural.select(n) === 'one' ? 'step' : 'steps'}, the {n}{ENDS[place.select(n)]}{typeof Intl.PluralRules === 'function' ? '.' : '?'}</p>;
}`, { props: { n: 2 } });
  assert.deepEqual(c.said, []);
  assert.equal(c.screen.text(), '2 steps, the 2nd.');
  await c.screen.update({ n: 1 });
  assert.equal(c.screen.text(), '1 step, the 1st.');
  assert.doesNotMatch(c.code, /new Intl\./);
});
