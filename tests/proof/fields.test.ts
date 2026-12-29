import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { noticed, playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(3);

/** A field a parent may hold the value of, with what it does when someone uses it. */
const field = (view: string, steps = ''): string => `
  component Field({ value, on, onPick }: { value?: string; on: boolean; onPick: (v: string) => void })
  cell draft = ''
  cell mine = false
  ${steps}
  view <div>${view}</div>`;
const BOTH = '<input value={value ?? draft} on:input={(e) => { if (value === undefined) $write(draft, e.target.value); onPick(e.target.value) }}/>';
const of = (react: string, output = react): ProofReport => prove([unit('react', react)], [unit('vue', output)])[0]!;
const typed = (r: ProofReport): ProofReport['obligations'][number] => {
  const o = r.obligations.find((x) => x.id.endsWith('after typing'));
  assert.ok(o, told(r));
  return o;
};

test('fields: a parent that keeps its value sees it again in React, and what was typed in the output', async () => {
  const r = of(field(BOTH));
  assert.equal(typed(r).verdict, 'differs', told(r));
  assert.match(typed(r).reason!, /leaves what was typed when .*`value` is not `undefined`, and nothing makes it show the state again \(for example with `value` = /);
  // the other opinion: somebody who plays both sees it too
  assert.ok(await noticed([unit('react', field(BOTH))], [unit('vue', field(BOTH))], 'Field', 8));
});

test('fields: an output that puts the state back by itself is the same', () => {
  const r = of(field(BOTH), field(BOTH.replace('<input ', '<input $controlled ')));
  assert.equal(r.verdict, 'proved', told(r));
});

test('fields: a box and a radio that only tell the parent', () => {
  for (const type of ['checkbox', 'radio']) {
    const r = of(field(`<input type="${type}" checked={on} on:change={() => onPick('a')}/>`));
    assert.equal(typed(r).verdict, 'differs', `${type}\n${told(r)}`);
  }
});

test('fields: a box that keeps its own state shows what was ticked on both sides', () => {
  const r = of(field('<input type="checkbox" checked={mine} on:change={(e) => $write(mine, e.target.checked)}/>'));
  assert.equal(r.verdict, 'proved', told(r));
  const turned = of(field('<input type="checkbox" checked={mine} on:change={() => $write(mine, !mine)}/>'));
  assert.equal(turned.verdict, 'proved', told(turned));
});

test('fields: a box that only some ticks store differs for the ones that are not', () => {
  const r = of(field('<input type="checkbox" checked={mine} on:change={() => { if (on) $write(mine, !mine) }}/>'));
  assert.equal(typed(r).verdict, 'differs', told(r));
  assert.match(typed(r).reason!, /`on` is falsy, and nothing makes it show the state again/);
});

test('fields: a box in a set that every tick adds to or takes from is the same', () => {
  const row = (last: string): string => `
  component Row({ id }: { id: string })
  cell chosen: Set<string> = new Set()
  function toggle = () => { const next = new Set($latest(chosen)); if (next.has(id)) next.delete(id); else ${last}; $write(chosen, next) }
  view <input type="checkbox" checked={chosen.has(id)} on:change={toggle}/>`;
  const r = of(row('next.add(id)'));
  assert.equal(r.verdict, 'proved', told(r));
  for (const last of ['next.add("a")', 'next.delete(id)', 'next.clear()']) {
    const other = of(row(last));
    assert.notEqual(typed(other).verdict, 'proved', `${last}\n${told(other)}`);
  }
});

test('fields: a box whose list is empty stays ticked where nothing is chosen by it', async () => {
  const all = `
  component All({ rows }: { rows: { id: string }[] })
  cell chosen: Set<string> = new Set()
  derived every = rows.length > 0 && chosen.size === rows.length
  function toggle = () => { $write(chosen, every ? new Set() : new Set(rows.map((r) => r.id))) }
  view <input type="checkbox" checked={every} on:change={toggle}/>`;
  const r = of(all);
  assert.equal(typed(r).verdict, 'differs', told(r));
  assert.match(typed(r).reason!, /`rows` = \[\]/);
  assert.ok(await noticed([unit('react', all)], [unit('vue', all)], 'All', 12));
});

test('fields: where the handler stores something else, or an effect may store more, it is a doubt and no claim', () => {
  const trims = of(field('<input value={draft} on:input={(e) => $write(draft, e.target.value.trim())}/>'));
  assert.equal(typed(trims).verdict, 'open', told(trims));
  const box = '<input type="checkbox" checked={mine} on:change={() => $write(draft, \'x\')}/><p>{draft}</p>';
  assert.equal(typed(of(field(box))).verdict, 'differs');
  const more = of(field(box, "effect after [draft] { if (draft) $write(mine, !$latest(mine)) }"));
  assert.equal(typed(more).verdict, 'open', told(more));
});
