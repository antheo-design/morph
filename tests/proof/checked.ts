import { after } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import type { FormUnit } from '../../src/form/types.js';
import { prove as proved } from '../../src/proof/index.js';
import { unit } from './forms.js';
import { CannotPlay } from './player/code.js';
import { type Difference, play } from './player/play.js';

/**
 * The engine with a second opinion. Whatever it calls proved in a test file is played once the tests of that file are
 * done: both sides run for real with the same events, and must do and show the same. What the player cannot run is
 * counted, so that a file whose pairs it no longer runs is noticed too.
 */
const LIBRARY = `
  hook-def useStore()
  cell value = 3
  function set = (next) => { $write(value, next) }
  returns { value, set, toggle: () => set(4) }
  hook-def useOpen()
  cell open = false
  function toggle = () => { $write(open, !$latest(open)) }
  returns { open, toggle }`;

const pairs: { react: readonly FormUnit[]; output: readonly FormUnit[]; component: string }[] = [];
const SEEDS = 6;

export function prove(react: FormUnit[], output: FormUnit[]): ProofReport[] {
  const reports = proved(react, output);
  // a component whose React file was not given stands in the output alone, and there is nothing to play it against
  const has = (units: readonly FormUnit[], name: string): boolean => units.some((u) => u.components.some((c) => c.name === name));
  const alone = output.some((u) => u.components.some((c) => !has(react, c.name)));
  for (const r of reports) if (r.verdict === 'proved' && !alone && has(react, r.component) && has(output, r.component)) pairs.push({ react: [...react, unit('react', LIBRARY)], output: [...output, unit(output[0]!.source, LIBRARY)], component: r.component });
  return reports;
}

/** The first difference somebody notices while the two are played, or null when nobody does. */
export async function noticed(react: readonly FormUnit[], output: readonly FormUnit[], component: string, seeds: number): Promise<Difference | null> {
  for (let seed = 1; seed <= seeds; seed++) {
    const d = await play(react, output, component, seed);
    if (d) return d;
  }
  return null;
}

/** Call once in a test file; `atLeast` is how many of its proved pairs the player must be able to run. */
export function playWhatIsProved(atLeast: number): void {
  after(async () => {
    const cannot = new Map<string, number>();
    const wrong: string[] = [];
    let played = 0;
    for (const { react, output, component } of pairs) {
      try {
        const d = await noticed(react, output, component, SEEDS);
        if (d) wrong.push(`${component}, seed ${d.seed}, after ${d.after.join(', ')}\n-- React\n${d.react}\n-- ${output[0]!.source}\n${d.output}`);
        played++;
      } catch (e) {
        if (!(e instanceof CannotPlay)) throw e;
        cannot.set(e.message, (cannot.get(e.message) ?? 0) + 1);
      }
    }
    assert.deepEqual(wrong, [], 'called proved, and not the same when played');
    assert.ok(played >= atLeast, `the player ran ${played} of ${pairs.length} proved pairs, not ${atLeast}: ${JSON.stringify(Object.fromEntries(cannot))}`);
  });
}
