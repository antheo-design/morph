import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { judge } from '../../src/learns/obligations.js';
import { hashOf, readRule } from '../../src/learns/rule.js';
import { PICKED, RIGHT, RIGHT_OF_KIND, ROWS, WRONG, WRONG_OF_KIND } from './rules.js';

const fromDisk = (rule: unknown): unknown => JSON.parse(JSON.stringify(rule));

describe('a rule is judged by what it says, for any code', () => {
  for (const rule of RIGHT) {
    it(`proved: ${rule.name}`, async () => {
      assert.deepEqual(await judge(readRule(fromDisk(rule))), { proved: true });
    });
  }
  for (const rule of RIGHT_OF_KIND) {
    it(`proved for every value of its kind: ${rule.name}`, async () => {
      assert.deepEqual(await judge(readRule(fromDisk(rule))), { proved: true });
    });
  }
  for (const rule of WRONG_OF_KIND) {
    it(`refused, being right for one value of its kind only: ${rule.name}`, async () => {
      const { proved, reason = '' } = await judge(readRule(fromDisk(rule)));
      assert.equal(proved, false);
      assert.match(reason, /not the same|could not be proved/);
    });
  }
  for (const { rule, says } of WRONG) {
    it(`refused: ${rule.name}`, async () => {
      let reason: string;
      try {
        const judged = await judge(readRule(fromDisk(rule)));
        assert.equal(judged.proved, false);
        reason = judged.reason ?? '';
      } catch (error) {
        reason = (error as Error).message;
      }
      assert.match(reason, says);
    });
  }
});

describe('a rule file nobody here wrote', () => {
  const refused = (change: Record<string, unknown>, says: RegExp): void => assert.throws(() => readRule(fromDisk({ ...ROWS, ...change })), says);
  it('is refused for every field that is not as it has to be', () => {
    refused({ format: 'other' }, /not a rule of format/);
    refused({ version: 2 }, /not a rule of format/);
    refused({ name: '../../etc' }, /small letters/);
    refused({ run: 'rm' }, /has no "run"/);
    refused({ on: 'file' }, /"on" is/);
    refused({ gives: undefined }, /"gives" is/);
    refused({ from: 'x'.repeat(5000) }, /at most 4000/);
    refused({ holes: { ...ROWS.holes, $item: { is: 'thing' } } }, /says what it "is"/);
    refused({ holes: { ...ROWS.holes, $item: { is: 'name', code: '1' } } }, /has "code"/);
    refused({ holes: { ...ROWS.holes, $item: { is: 'statements' } } }, /is one thing/);
    refused({ holes: { ...ROWS.holes, $$before: { is: 'statements', uses: ['$nobody'] } } }, /list of other holes/);
    refused({ holes: { ...ROWS.holes, $list: { is: 'value', some: true } } }, /"some" is true for a run/);
  });

  it('may name React and the language, and nothing else', async () => {
    const says = async (to: string): Promise<string> => judge(readRule({ ...fromDisk(PICKED) as object, to })).then((j) => j.reason ?? 'proved', (e: Error) => e.message);
    assert.match(await says('const $x = $test ? $a : $b; fetch("https://example.com");'), /it names fetch/);
    assert.match(await says('const $x = $test ? $a : $b; document.cookie;'), /it names document/);
    assert.match(await says('const $x = $test ? $a : $b; globalThis.x = 1;'), /it names globalThis/);
    assert.match(await says('const $x = $test ? $a : import("x");'), /may not hold Import/);
    assert.match(await says('const $x = $test ? $a : $b; // fine'), /has a comment/);
    assert.match(await says('const $x = $test ? $a : $c;'), /\$c is not among the holes/);
    assert.match(await says('const $x = $a;'), /would be lost/);
  });

  it('is the same rule whatever it says of who wrote it', () => {
    assert.equal(hashOf(readRule(fromDisk({ ...ROWS, why: 'another', name: 'other', origin: { by: 'model', model: 'm' } }))), hashOf(ROWS));
    assert.notEqual(hashOf({ ...ROWS, to: `${ROWS.to} ` }), hashOf(ROWS));
  });
});
