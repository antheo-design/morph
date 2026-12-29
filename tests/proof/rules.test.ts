import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { noticed, playWhatIsProved, prove } from './checked.js';
import { type RuleName, RULES } from '../../src/proof/rules.js';
import { unit } from './forms.js';
import { CannotPlay } from './player/code.js';
import { PAIRS, type Two } from './rule-pairs.js';
import { told } from './told.js';

playWhatIsProved(76);

function report({ react, output, source = 'vue' }: Two): ProofReport {
  const all = prove([unit('react', react)], [unit(source, output)]);
  return all.find((r) => r.component === 'C')!;
}

test('rules: every rule says why it holds and where it stops', () => {
  for (const [name, rule] of Object.entries(RULES)) {
    assert.match(rule.why, /\.$/, name);
    assert.match(rule.where, /\.$/, name);
  }
  assert.deepEqual(Object.keys(PAIRS).sort(), Object.keys(RULES).sort());
});

for (const [name, { same, alike }] of Object.entries(PAIRS) as [RuleName, (typeof PAIRS)[RuleName]][]) {
  test(`rules, ${name}: it makes a pair the same, and says it was used`, () => {
    const r = report(same);
    assert.equal(r.verdict, 'proved', told(r));
    assert.ok(r.obligations.some((o) => o.by.includes(name)), `\`${name}\` is not among the rules used:\n${told(r)}`);
  });
  test(`rules, ${name}: what only looks like it is not the same`, () => {
    const r = report(alike);
    assert.notEqual(r.verdict, 'proved', told(r));
  });
}

test('rules: the player tells most look-alikes apart, so that finding nothing in a proved pair means something', async () => {
  const not: string[] = [];
  for (const [name, { alike }] of Object.entries(PAIRS)) {
    const sides = [[unit('react', alike.react)], [unit(alike.source ?? 'vue', alike.output)]] as const;
    if (!(await noticed(...sides, 'C', 20).catch((e: unknown) => { if (e instanceof CannotPlay) return null; throw e; }))) not.push(name);
  }
  assert.ok(not.length <= 30, `${not.length} are not noticed: ${not.join(', ')}`);
});
