import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProofReport } from '../../src/form/proof-types.js';
import { noticed, playWhatIsProved, prove } from './checked.js';
import { unit } from './forms.js';
import { told } from './told.js';

playWhatIsProved(8);

const reports = (react: string, output: string): Map<string, ProofReport> => new Map(prove([unit('react', react)], [unit('vue', output)]).map((r) => [r.component, r]));
const block = (text: string): string => text.trim().split('\n').map((l) => `  ${l.trim()}`).join('\n');

// ---- a ref that every render writes ----

const field = (steps: string, view = '<button on:click={press}>{count}</button>'): string => `
  component Field({ n, onChange }: { n: number; onChange?: (v: number) => void })
  cell count = 0
${block(steps)}
  view ${view}`;
const PLAIN = field('function press = () => onChange?.(n)');
const ofField = (react: string, output = PLAIN): ProofReport => reports(react, output).get('Field')!;
const NEWEST = `
  box latest = onChange
  effect render every { latest.current = onChange }`;

test('newest: a ref that every render writes is the prop itself for the functions that read it later', () => {
  const r = ofField(field(`${NEWEST}\nfunction press = () => latest.current?.(n)`));
  assert.equal(r.verdict, 'proved', told(r));
  assert.ok(r.obligations.some((o) => o.by.includes('ref-of-the-newest-render')), told(r));
});

test('newest: a ref that not every render writes keeps an older one', () => {
  for (const write of ['effect render every { if (n > 1) latest.current = onChange }', 'effect after [n] { latest.current = onChange }', 'effect after mount { latest.current = onChange }']) {
    const r = ofField(field(`box latest = onChange\n${write}\nfunction press = () => latest.current?.(n)`));
    assert.notEqual(r.verdict, 'proved', `${write}\n${told(r)}`);
  }
});

test('newest: a ref something else writes as well holds that', () => {
  const r = ofField(field(`${NEWEST}\nfunction press = () => { latest.current?.(n); latest.current = undefined }`));
  assert.notEqual(r.verdict, 'proved', told(r));
});

test('newest: a ref read while rendering is the one of the render before', () => {
  const view = '<button title={before} on:click={press}>{count}</button>';
  const react = field('box last = n\nderived before = last.current\neffect render every { last.current = n }\nfunction press = () => onChange?.(n)', view);
  const r = ofField(react, field('derived before = n\nfunction press = () => onChange?.(n)', view));
  assert.notEqual(r.verdict, 'proved', told(r));
});

test('newest: the state of the last render is not what the same turn wrote', () => {
  const kept = 'box now = count\neffect render every { now.current = count }';
  const react = field(`${kept}\nfunction press = () => { $write(count, 5); onChange?.(now.current) }`);
  const live = ofField(react, field('function press = () => { $write(count, 5); onChange?.(count) }'));
  assert.equal(live.verdict, 'differs', told(live));
  const before = ofField(react, field('function press = () => { const old = count; $write(count, 5); onChange?.(old) }'));
  assert.equal(before.verdict, 'proved', told(before));
});

test('newest: a timer reads the newest value through the ref, and the old one without it', () => {
  const later = (value: string): string => `function press = () => { setTimeout(() => { document.title = String(${value}) }, 100) }`;
  const view = '<button on:click={() => { press(); $write(count, $latest(count) + 1) }}>{count}</button>';
  const kept = 'box now = count\neffect render every { now.current = count }';
  const output = field(later('count'), view);
  const old = ofField(field(later('count'), view), output);
  assert.notEqual(old.verdict, 'proved', told(old));
  const newest = ofField(field(`${kept}\n${later('now.current')}`, view), output);
  assert.equal(newest.verdict, 'proved', told(newest));
});

test('newest: the player sees what a ref holds that only the first render wrote', async () => {
  const react = field('box latest = count\neffect after mount { latest.current = count }\nfunction press = () => { $write(count, $latest(count) + 1); onChange?.(latest.current) }');
  const output = field('function press = () => { const old = count; $write(count, $latest(count) + 1); onChange?.(old) }');
  assert.ok(await noticed([unit('react', react)], [unit('vue', output)], 'Field', 6));
});

// ---- one argument, taken apart on one side and whole on the other ----

const box = (params: string, body: string, given = '{ width: n, height: 2 }'): string => `
  hook-def useArea(${params})
${block(body)}
  component Card({ n }: { n: number })
  hook { area } = useArea(${given})
  view <p>{area}</p>`;
const TYPE = ': { width: number; height: number }';
const APART = box(`{ width, height }${TYPE}`, 'derived area = width * height\nreturns { area }');

test('arguments: an object taken apart in React and kept whole in the output is the same argument', () => {
  const all = reports(APART, box(`o${TYPE}`, 'derived area = o.width * o.height\nreturns { area }'));
  for (const r of all.values()) assert.equal(r.verdict, 'proved', told(r));
});

test('arguments: another member of the whole object is another value', () => {
  const r = reports(APART, box(`o${TYPE}`, 'derived area = o.width * o.width\nreturns { area }')).get('useArea')!;
  assert.equal(r.verdict, 'differs', told(r));
});

test('arguments: the player tells two members of a whole object apart as well', async () => {
  const swapped = box(`o${TYPE}`, 'derived area = o.width * o.width\nreturns { area }');
  assert.ok(await noticed([unit('react', APART)], [unit('vue', swapped)], 'Card', 4));
});

test('arguments: an object that is handed on, or may be missing, stays whole', () => {
  for (const body of ['derived area = o.width * Object.keys(o).length\nreturns { area }', 'derived area = (o?.width ?? 0) * o.height\nreturns { area }']) {
    const r = reports(APART, box(`o${TYPE}`, body)).get('useArea')!;
    assert.notEqual(r.verdict, 'proved', told(r));
  }
});

test('arguments: a default for a member counts on both sides', () => {
  const type = ': { width: number; height?: number }';
  const react = box(`{ width, height = 2 }${type}`, 'derived area = width * height\nreturns { area }', '{ width: n }');
  const given = reports(react, box(`o${type}`, 'derived area = o.width * (o.height ?? 2)\nreturns { area }', '{ width: n }')).get('useArea')!;
  assert.equal(given.verdict, 'proved', told(given));
  const without = reports(react, box(`o${type}`, 'derived area = o.width * o.height\nreturns { area }', '{ width: n }')).get('useArea')!;
  assert.notEqual(without.verdict, 'proved', told(without));
});

// ---- a default that only one side names ----

const tag = (props: string, shown: string, type = 'size?: string'): string => `
  component Tag({ ${props} }: { ${type} })
  view <i data-size={${shown}}/>`;
const ofTag = (react: string, output: string): ProofReport => reports(react, output).get('Tag')!;

test('defaults: the output may put the default in where it uses the prop', () => {
  const react = tag("size = 'md'", 'size');
  assert.equal(ofTag(react, tag('size', "size === undefined ? 'md' : size")).verdict, 'proved');
  assert.equal(ofTag(react, tag('size', "size ?? 'md'")).verdict, 'proved');
});

test('defaults: the output that names none anywhere shows nothing for a prop that is left out', () => {
  const r = ofTag(tag("size = 'md'", 'size'), tag('size', 'size'));
  assert.equal(r.verdict, 'differs', told(r));
  const other = ofTag(tag("size = 'md'", 'size'), tag('size', "size ?? 'lg'"));
  assert.equal(other.verdict, 'differs', told(other));
  const empty = ofTag(tag("size = 'md'", 'size'), tag('size', "size || 'md'"));
  assert.notEqual(empty.verdict, 'proved', told(empty));
});

test('defaults: null is not left out, so `??` is another question where the type allows null', () => {
  for (const type of ['size?: string | null', 'size?: unknown']) {
    const r = ofTag(tag("size = 'md'", 'size', type), tag('size', "size ?? 'md'", type));
    assert.notEqual(r.verdict, 'proved', `${type}\n${told(r)}`);
  }
});

// ---- what a hook gives while it calls out ----

const page = (onChange: string, set = 'set'): string => `
  hook-def useValue(start: string, onChange: (v: string) => void)
  cell value = start
  function set = (next: string) => { $write(value, next); onChange(next) }
  returns { value, set }
  component Page({ log }: { log: (a: string, b?: string) => void })
  hook { value, set } = useValue('a', ${onChange})
  view <button on:click={() => ${set}('b')}>{value}</button>`;

test('looks: a caller that does not read what the hook gives while it is called is the same', () => {
  const text = page('log');
  const all = reports(text, text);
  for (const r of all.values()) assert.equal(r.verdict, 'proved', told(r));
});

test('looks: a caller that reads it sees the old value in React and the new one in the output', () => {
  const text = page('(v) => log(v, value)');
  const r = reports(text, text).get('Page')!;
  const o = r.obligations.find((x) => x.id === 'Page/hooks/useValue/meanwhile');
  assert.equal(o?.verdict, 'open', told(r));
  assert.match(o.reason ?? '', /code that can run while `useValue` calls out reads `value`/);
});

// ---- a function around the one a parent gave ----

test('around: a hook that is given a function around a prop, and not the prop, is a doubt and no claim', () => {
  const save = (given: string): string => `
  hook-def useSave(label: string, onLog: (v: string) => void)
  function save = () => onLog?.(label)
  returns { save }
  component Page({ label, onLog }: { label: string; onLog?: (v: string) => void })
  hook { save } = useSave(label, ${given})
  view <button on:click={save}>{label}</button>`;
  const around = reports(save('onLog'), save('(...args) => onLog?.(...args)')).get('Page')!;
  assert.equal(around.verdict, 'open', told(around));
  const other = reports(save('onLog'), save('(...args) => onLog?.(...args)').replace('= useSave(label', "= useSave('x'")).get('Page')!;
  assert.equal(other.verdict, 'differs', told(other));
});
