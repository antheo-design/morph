/** Words for people: lists, counts, and the nearest right word to a wrong one. */

export const joined = (words: readonly string[], and = 'and'): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${and} ${words.at(-1)}`);

export const counted = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`;

/** How many letters have to be added, left out, changed or swapped with their neighbour to get from one word to the other. */
export function lettersApart(a: string, b: string): number {
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let least = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) least = Math.min(least, before[j - 2]! + 1);
      next.push(least);
    }
    before = row;
    row = next;
  }
  return row[b.length]!;
}

/** Names people type for a framework that Morph calls something else. */
const OTHER_NAMES: Record<string, string> = { rn: 'react-native', native: 'react-native', reactnative: 'react-native', react_native: 'react-native', expo: 'react-native', ng: 'angular', vue3: 'vue', vuejs: 'vue', svelte5: 'svelte', sveltekit: 'svelte' };

/** The word that was most likely meant, or null when none is close: about one wrong letter in three. */
export function nearest(given: string, words: readonly string[]): string | null {
  const word = given.toLowerCase();
  const other = OTHER_NAMES[word];
  if (other !== undefined && words.includes(other)) return other;
  if (word.length >= 3) {
    const longer = words.filter((w) => w.startsWith(word));
    if (longer.length === 1) return longer[0]!;
  }
  const [best] = words.map((w) => ({ w, apart: lettersApart(word, w) })).sort((a, b) => a.apart - b.apart);
  return best && best.apart <= Math.max(1, Math.floor(Math.max(word.length, best.w.length) / 3)) ? best.w : null;
}

/** Text in lines of at most `width`, each after the first with `indent` before it. */
export function wrapped(text: string, width: number, indent: string): string {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line].join(`\n${indent}`);
}
