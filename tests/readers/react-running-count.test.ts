import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stepText, viewText } from '../../src/form/text.js';
import { readOne, readUnit } from './react-helpers.js';

const PROPS = '{ list, groups, from, text }: { list: string[]; groups: { rows: string[] }[]; from: number; text: any }';
const read = (body: string): string => {
  const c = readOne(`export function A(${PROPS}) { ${body} }`);
  return [...c.steps.map(stepText), viewText(c.view)].join('\n').replace(/\s+/g, ' ');
};
const codes = (body: string): string[] => readUnit(`export function A(${PROPS}) { ${body} }`).unread.map((u) => u.code);

test('one count in every row is the index of the row', () => {
  assert.match(read('let n = 0; return <p>{list.map((x, i) => <b key={x} data-n={n++} />)}</p>;'), /<b data-n=\{i\} \/>/);
  // the value of `++n` is the one after
  assert.match(read('let n = 0; return <p>{list.map((x, i) => <b key={x} data-n={++n} />)}</p>;'), /<b data-n=\{i \+ 1\} \/>/);
  assert.match(read('let n = -1; return <p>{list.map((x, i) => { n += 1; const at = n; return <b key={x} data-n={at} />; })}</p>;'), /const at = i;/);
});

test('a row without an index gets one, and a start that is worked out stays a constant', () => {
  const shown = read('let n = from - 1; return <p>{list.map((x) => <b key={x} data-n={n++} />)}</p>;');
  assert.match(shown, /^derived n = from - 1 .*item=\{\(x, i\) => \{\}\} key=\{x\}> <b data-n=\{n \+ i\} \/>/);
});

test('rows that count only sometimes are counted by their condition, with the constants of the row put in', () => {
  assert.match(
    read("let n = 0; return <p>{list.map((x, i) => { const far = x.length > i; return <b key={x} data-n={far ? n++ : 0} />; })}</p>;"),
    /data-n=\{far \? list\.slice\(0, i\)\.filter\(\(x2, i2\) => x2\.length > i2\)\.length : 0\}/,
  );
});

test('a list in a list counts the rows of the lists before it, and code below them all of them', () => {
  const shown = read('let n = 0; return <p>{groups.map((g, k) => <i key={k}>{g.rows.map((r, i) => <b key={r} data-n={n++} />)}</i>)}<u data-n={n} /></p>;');
  assert.match(shown, /<b data-n=\{groups\.slice\(0, k\)\.reduce\(\(sum, g2\) => sum \+ g2\.rows\.length, 0\) \+ i\} \/>/);
  assert.match(shown, /<u data-n=\{groups\.reduce\(\(sum, g2\) => sum \+ g2\.rows\.length, 0\)\} \/>/);
});

test('a condition around some of the counting is asked again below it', () => {
  assert.match(read("let n = 0; return <p>{from > 1 && <><b data-n={n++} /><i data-n={n++} /></>}<u data-n={n++} /></p>;"), /<b data-n=\{0\} \/> <i data-n=\{1\} \/>.*<u data-n=\{from > 1 \? 2 : 0\} \/>/);
});

test('a count that only helps to build a value stays a variable inside that value', () => {
  assert.match(read('let n = 0; const rows = list.map((x) => (x ? n++ : -1)); return <p>{rows.join()}</p>;'), /^derived rows = \(\(\) => \{ let n = 0; return list\.map\(x => x \? n\+\+ : -1\); \}\)\(\)/);
});

test('what cannot be counted from where it stands is reported, never guessed', () => {
  const variable = ['react-variable'];
  // a function that runs later, or again and again
  assert.deepEqual(codes('let n = 0; return <p>{list.map((x) => <b key={x} onClick={() => { n++; }}>{n}</b>)}</p>;'), variable);
  assert.deepEqual(codes('let n = 0; const next = () => n++; return <p data-a={next()} data-b={next()} />;'), variable);
  // the condition looks at the count itself
  assert.deepEqual(codes('let n = 0; return <p>{list.map((x) => (n > 3 ? null : <b key={x}>{n++}</b>))}</p>;'), variable);
  // `n++` turns a text into a number, and a sum would join it
  assert.deepEqual(codes('let n = text; return <p>{list.map((x) => <b key={x}>{n++}</b>)}</p>;'), variable);
  // not a list whose rows are made one after another here
  assert.deepEqual(codes('let n = 0; return <p>{list.flatMap((x) => [<b key={x}>{n++}</b>])}</p>;'), variable);
  // used by two statements
  assert.deepEqual(codes('let n = 0; const top = <b>{n++}</b>; return <p>{top}<i>{n++}</i></p>;'), variable);
});

test('a condition that gives another answer each time is not asked again to count rows, and one nothing is known of is asked on trust', () => {
  const rows = (test: string): string => `let n = 0; return <p>{list.map((x) => (${test} ? <b key={x} data-n={n++} /> : null))}</p>;`;
  assert.deepEqual(codes(rows('Math.random() > 0.5')), ['react-variable']);
  assert.deepEqual(codes(rows('x.length > 2')), []);
  const trusted = (test: string): string[] => (readUnit(`import { shown } from './lib'; export function A(${PROPS}) { const long = (s: string) => s.length > 2; ${rows(test)} }`).trusted ?? []).map((t) => t.code);
  assert.deepEqual(trusted('long(x)'), []);
  assert.deepEqual(trusted('shown(x)'), ['react-count-again']);
});
