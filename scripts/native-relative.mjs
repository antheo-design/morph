// Writes native-runtime/browser-relative-words.ts: how languages say "3 days ago", asked of the CLDR data that Node's own
// Intl carries. A phone's Hermes has no Intl.RelativeTimeFormat.
//   node scripts/native-relative.mjs
import { writeFileSync } from 'node:fs';

const LANGUAGES = 'ar bn cs da de el en en-GB es fa fi fr he hi hu id it ja ko ms nb nl pl pt pt-PT ro ru sv ta th tr uk ur vi zh zh-Hant'.split(' ');
const UNITS = ['year', 'quarter', 'month', 'week', 'day', 'hour', 'minute', 'second'];
const COUNTS = [0, 1, 2, 3, 4, 5, 6, 11, 21, 100, 1.5];

function wordsOf(language, style) {
  const [counted, called] = ['always', 'auto'].map((numeric) => new Intl.RelativeTimeFormat(language, { numeric, style, numberingSystem: 'latn' }));
  const plural = new Intl.PluralRules(language);
  return UNITS.map((unit) => {
    const forms = [-1, 1].map((way) => {
      const of = {};
      for (const count of COUNTS) {
        // (-0 is no years ago, and 0 no years from now)
        const text = counted.formatToParts(way * count, unit).map((part) => (part.type === 'literal' ? part.value : '\u0000')).join('').replace(/\u0000+/g, '{}');
        of[plural.select(count)] ??= text;
      }
      const { other = Object.values(of).at(-1), ...rest } = of;
      const own = Object.fromEntries(Object.entries(rest).filter(([, text]) => text !== other));
      return Object.keys(own).length ? { other, ...own } : other;
    });
    const names = {};
    for (const at of [-2, -1, 0, 1, 2]) {
      const said = called.format(at, unit);
      if (!called.formatToParts(at, unit).some((part) => part.type !== 'literal')) names[at] = said;
    }
    return [...forms, names];
  });
}

const all = {};
for (const language of LANGUAGES) {
  const long = wordsOf(language, 'long');
  const short = wordsOf(language, 'short');
  const narrow = wordsOf(language, 'narrow');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  all[language] = same(long, short) && same(long, narrow) ? [long] : same(short, narrow) ? [long, short] : [long, short, narrow];
}
const code = `// Made by scripts/native-relative.mjs from the CLDR ${process.versions.cldr}. Do not edit.
type Forms = string | { readonly other: string; readonly [form: string]: string };
/** what is past, what is to come, and what has a name of its own: \`yesterday\` */
export type Words = readonly [past: Forms, future: Forms, named: { readonly [by: string]: string }];

export const RELATIVE_UNITS = ${JSON.stringify(UNITS)} as const;

/** By language, its long words, then the short and the narrow ones where they are others; each a list by unit. */
export const RELATIVE_WORDS: { readonly [language: string]: readonly (readonly Words[])[] } = ${JSON.stringify(all)};
`;
writeFileSync(new URL('../native-runtime/browser-relative-words.ts', import.meta.url), code);
console.log(`${LANGUAGES.length} languages, ${Math.round(code.length / 1024)} KB`);
