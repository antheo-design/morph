import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onlyWorksOut } from '../../src/proof/helpers.js';
import { UnitScope } from '../../src/proof/scope.js';
import { unit } from './forms.js';

const works = (code: string, name = 'help'): boolean => onlyWorksOut(name, new UnitScope(unit('react', code.split('\n').map((l) => `  ${l}`).join('\n'))));

const ONLY: [string, string][] = [
  ['numbers of the language', 'module function help(v, min, max) { return Math.min(max, Math.max(min, v)) }'],
  ['texts, lists it made and functions written in it', "module function help(name) { return name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') }"],
  ['a list of its own that it fills', 'module function help(a) { const out = []; for (const x of a) out.push(x * 2); return out }'],
  ['its own names written again', 'module function help(a) { let n = 0; n += a; n++; return n }'],
  ['another helper of this kind', 'module const twice = (x) => x * 2\nmodule const help = (x) => twice(x) + 1'],
  ['two that call each other', 'module function other(n) { return n ? help(n - 1) : 0 }\nmodule function help(n) { return n ? other(n - 1) : 1 }'],
];

const MORE: [string, string][] = [
  ['a function it is given', 'module const help = (run) => run()'],
  ['a function it is given, asked by a list', 'module const help = (list, run) => [...list].map(run)'],
  ['a function in an object it is given', 'module const help = (api) => api.get(1)'],
  ['a function of another package', "import { tell } from 'tell'\nmodule const help = (x) => tell(x)"],
  ['a function of another package under brackets and a type', "import { tell } from 'tell'\nmodule const help = (x) => (tell(x) as number)"],
  ['a helper that does more', "import { tell } from 'tell'\nmodule const other = (x) => { tell(x); return x }\nmodule const help = (x) => other(x)"],
  ['two that call each other, one of which does more', "import { tell } from 'tell'\nmodule function other(n) { tell(n); return help(n - 1) }\nmodule function help(n) { return n ? other(n - 1) : 1 }"],
  ['a write to what it is given', 'module const help = (o) => { o.seen = true; return o }'],
  ['a write to the module', 'module let count = 0\nmodule const help = () => { count = count + 1; return count }'],
  ['a list it is given, changed in place', 'module const help = (list) => { list.push(1); return list }'],
  ['a list it is given under a name of its own, changed in place', 'module const help = (list) => { const mine = list; mine.push(1); return mine }'],
  ['an item of a list, changed in place', 'module const help = (lists) => [...lists].map((one) => one.push(1))'],
  ['a name of its own that covers a global', 'module const help = (Math) => Math.max(1, 2)'],
  ['an event of the page', "module const help = () => document.dispatchEvent(new Event('x'))"],
  ['a class that is not of the language', "import { Store } from './store'\nmodule const help = () => new Store()"],
  ['a function that waits', 'module const help = async (x) => x'],
];

for (const [what, code] of ONLY) test(`helpers: only works something out: ${what}`, () => assert.equal(works(code), true));
for (const [what, code] of MORE) test(`helpers: does more, or may: ${what}`, () => assert.equal(works(code), false));

test('helpers: what is not at hand is never said to only work something out', () => {
  assert.equal(works("import { help } from './help'"), false);
  assert.equal(works('module const help = 3'), false);
});

test('helpers: the answer of a circle does not depend on which one is asked first', () => {
  const code = "import { tell } from 'tell'\nmodule function a(n) { return n ? b(n - 1) : 0 }\nmodule function b(n) { tell(n); return a(n) }";
  for (const order of [['a', 'b'], ['b', 'a']]) {
    const file = new UnitScope(unit('react', code.split('\n').map((l) => `  ${l}`).join('\n')));
    for (const name of order) assert.equal(onlyWorksOut(name, file), false, `${name} in ${order.join()}`);
  }
});
