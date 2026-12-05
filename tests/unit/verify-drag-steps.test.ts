import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSteps } from '../../src/verify/steps.js';
import type { VerifyStep } from '../../src/types.js';

// The `drag` step kind (X6) is checked before anything renders: a script from JSON can hold anything.
const parse = (json: string): VerifyStep[] => JSON.parse(json) as VerifyStep[];

test('drag steps: a drag to an offset or to another target passes the check; moves and duration are bounded', () => {
  checkSteps([
    { name: 'thumb right', action: 'drag', target: { role: 'slider' }, to: { dx: 80, dy: 0 } },
    { name: 'into the tray', action: 'drag', target: { text: 'Part A' }, to: { selector: '[data-zone="tray"]' }, moves: 12, duration: 400, wait: 300 },
    { name: 'up', action: 'drag', target: { text: 'Part A' }, to: { dx: 0, dy: -2000 }, moves: 30, duration: 0 },
  ]);
});

test('drag steps: a drag without a valid destination, or with moves or duration out of bounds, is refused by name', () => {
  const cases: [string, RegExp][] = [
    ['[{"name":"d","action":"drag","target":{"text":"A"}}]', /step 1: drag needs `to`/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":null}]', /drag needs `to`/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":10}}]', /a drag offset is \{ dx, dy \}/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dy":10}}]', /a drag offset is \{ dx, dy \}/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":"10","dy":0}}]', /a drag offset is \{ dx, dy \}/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":2001,"dy":0}}]', /from -2000 to 2000/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"text":""}}]', /non-empty string/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"role":"nope"}}]', /is not an ARIA role/],
    ['[{"name":"d","action":"drag","to":{"dx":1,"dy":1}}]', /needs a target/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":1,"dy":1},"moves":0}]', /moves is a whole number from 1 to 30/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":1,"dy":1},"moves":2.5}]', /moves is a whole number/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":1,"dy":1},"moves":31}]', /moves is a whole number/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":1,"dy":1},"duration":-1}]', /duration is virtual ms from 0 to 5000/],
    ['[{"name":"d","action":"drag","target":{"text":"A"},"to":{"dx":1,"dy":1},"duration":5001}]', /duration is virtual ms/],
  ];
  for (const [json, error] of cases) assert.throws(() => checkSteps(parse(json)), error, json);
});
