import { createRequire } from 'node:module';
import { join } from 'node:path';
import { all, any, not, type Formula } from '../world.js';
import type { ClassItem } from './classes.js';

/** Which classes are there, and when, after tailwind-merge has taken out what a later class of the same call replaces. */

type Merge = (classes: string) => string;

const mergers = new Map<string, Merge>();
const here = createRequire(import.meta.url);

/** The project's own tailwind-merge, whose version decides what conflicts, or the one Morph comes with. */
function mergerFor(root: string): Merge {
  const known = mergers.get(root);
  if (known) return known;
  let found: Merge | null = null;
  for (const from of [createRequire(join(root, 'package.json')), here]) {
    try {
      found ??= (from('tailwind-merge') as { twMerge: Merge }).twMerge;
    } catch {
      continue;
    }
  }
  const merge = found ?? ((classes) => classes);
  mergers.set(root, merge);
  return merge;
}

const answers = new Map<string, boolean>();

/** Whether tailwind-merge drops the first class because the second follows it. */
export function replaces(later: string, earlier: string, root: string): boolean {
  if (later === earlier) return false;
  const key = `${root}\n${earlier}\n${later}`;
  let answer = answers.get(key);
  if (answer === undefined) answers.set(key, (answer = !mergerFor(root)(`${earlier} ${later}`).split(' ').includes(earlier)));
  return answer;
}

export function presenceOf(items: readonly ClassItem[], root: string): Map<string, Formula> {
  const words = items.filter((i): i is Extract<ClassItem, { kind: 'word' }> => i.kind === 'word');
  const out = new Map<string, Formula>();
  const there: Formula[] = [];
  for (let i = words.length - 1; i >= 0; i--) {
    const word = words[i];
    if (!word) continue;
    const later = words.slice(i + 1).flatMap((other, k) => (other.merged.some((m) => word.merged.includes(m)) && replaces(other.text, word.text, root) ? [there[k] ?? false] : []));
    const present = all(word.when, not(any(...later)));
    there.unshift(present);
    out.set(word.text, any(out.get(word.text) ?? false, present));
  }
  return out;
}
