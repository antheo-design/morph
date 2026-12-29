// Writes native-runtime/browser-list-words.ts: how languages say "a, b and c", asked of the CLDR data that Node's own Intl
// carries. A phone's Hermes has no Intl.ListFormat.
//   node scripts/native-list-words.mjs
import { writeFileSync } from 'node:fs';

const LANGUAGES = 'ar bn cs da de el en en-GB es fa fi fr he hi hu id it ja ko ms nb nl pl pt pt-PT ro ru sv ta th tr uk ur vi zh zh-Hant'.split(' ');
const TYPES = ['conjunction', 'disjunction', 'unit'];
const STYLES = ['long', 'short', 'narrow'];

function wordsOf(language, type, style) {
  const list = new Intl.ListFormat(language, { type, style });
  const between = (...items) => {
    const words = [''];
    for (const part of list.formatToParts(items)) {
      if (part.type === 'element') words.push('');
      else words[words.length - 1] += part.value;
    }
    if (words[0] || words.at(-1)) throw new Error(`${language} ${type} ${style} writes around its items, which this table cannot say`);
    // (Japanese has nothing at all between the items of a narrow list)
    return words.slice(1, -1);
  };
  const [pair] = between('A', 'B');
  const [start, middle, end] = between('A', 'B', 'C', 'D');
  return [pair, start, middle, end];
}

const all = {};
for (const language of LANGUAGES) {
  all[language] = TYPES.map((type) => {
    const [long, short, narrow] = STYLES.map((style) => wordsOf(language, type, style));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    return same(long, short) && same(long, narrow) ? [long] : same(short, narrow) ? [long, short] : [long, short, narrow];
  });
}
const code = `// Made by scripts/native-list-words.mjs from the CLDR ${process.versions.cldr}. Do not edit.
/** what stands between two items alone, and between the first two, the ones in the middle and the last two of more */
export type Between = readonly [pair: string, start: string, middle: string, end: string];

export const LIST_TYPES = ${JSON.stringify(TYPES)} as const;

/** By language and type, the long words, then the short and the narrow ones where they are others. */
export const LIST_WORDS: { readonly [language: string]: readonly (readonly Between[])[] } = ${JSON.stringify(all)};
`;
writeFileSync(new URL('../native-runtime/browser-list-words.ts', import.meta.url), code);
console.log(`${LANGUAGES.length} languages, ${Math.round(code.length / 1024)} KB`);
