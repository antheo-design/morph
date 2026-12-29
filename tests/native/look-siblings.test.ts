import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement, type Screen } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';
import { shown } from './shown.js';

/** `first:`, `last:` and `odd:` on the outermost element of a component: only the screen knows what stands beside it. */

const loud = (diagnostics: readonly { severity: string; message: string }[]): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);

const ROW = `import type { ComponentProps } from 'react';
export function Row({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="row" className="border-b border-solid border-[#112233] last:border-b-0 first:pt-0 pt-3 odd:bg-[#eeeeee]" {...props} />;
}
`;
const LIST = `${ROW}
export function List({ names }: { names: string[] }) {
  return <div>{names.map((name) => <Row key={name} id={name}>{name}</Row>)}</div>;
}
`;

const rows = (screen: Screen): Record<string, unknown>[] =>
  screen.findAll({ type: 'View' }).filter((view) => /^[a-z]$/.test(String(view.props['nativeID'] ?? view.props['id'] ?? ''))).map(({ style }: NativeElement) => {
    const { borderBottomWidth, paddingTop, backgroundColor } = style as Record<string, unknown>;
    // a side that no style names is 0 on a phone
    return { line: borderBottomWidth ?? 0, top: paddingTop ?? 0, odd: backgroundColor !== undefined };
  });

test('each row of a list knows its place, also when the list changes', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'src.tsx': LIST }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(diagnostics), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'List', props: { names: ['a', 'b', 'c'] } });
  assert.deepEqual(rows(screen), [
    { line: 1, top: 0, odd: true },
    { line: 1, top: 12, odd: false },
    { line: 0, top: 12, odd: true },
  ]);
  await screen.update({ names: ['a', 'b', 'c', 'd'] });
  assert.deepEqual(rows(screen).map(({ line }) => line), [1, 1, 1, 0]);
  await screen.update({ names: ['b'] });
  assert.deepEqual(rows(screen), [{ line: 0, top: 0, odd: true }]);
  await screen.unmount();
});

test('rows of memo find their new place when another goes, comes or the list is put in another order', needsKit, async () => {
  for (const kept of ['memo(function Row', 'React.memo(function Row', 'memo(Plain']) {
    const row = `({ id }: { id: string }) { renders[id] = (renders[id] ?? 0) + 1; return <li id={id} className="border-b border-solid last:border-b-0 first:pt-0 pt-3 odd:bg-[#eeeeee]">{id}</li>; }`;
    const { files, text, diagnostics } = await toNative({ 'src.tsx': `import * as React from 'react';
import { memo } from 'react';
const renders: Record<string, number> = {};
${kept.endsWith('Plain') ? `function Plain${row}\nconst Row = memo(Plain);` : `const Row = ${kept}${row});`}
export function List({ names }: { names: string[] }) { return <ul>{names.map((name) => <Row key={name} id={name} />)}</ul>; }
` }, 'src.tsx', { webViews: false });
    assert.deepEqual(loud(diagnostics), []);
    assert.doesNotMatch(text('src.tsx'), /\bmemo\(/);
    assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
    const screen = await render(files, { entry: 'src.tsx', component: 'List', props: { names: ['a', 'b', 'c', 'd'] } });
    const [first, middle, last] = [{ line: 1, top: 0, odd: true }, { line: 1, top: 12, odd: false }, { line: 0, top: 12, odd: false }];
    assert.deepEqual(rows(screen), [first, middle, { ...middle, odd: true }, last]);
    await screen.update({ names: ['b', 'c', 'd'] });
    assert.deepEqual(rows(screen), [first, middle, { ...last, odd: true }]);
    await screen.update({ names: ['d', 'c', 'b'] });
    assert.deepEqual(rows(screen), [first, middle, { ...last, odd: true }]);
    await screen.update({ names: ['d', 'c', 'b', 'e'] });
    assert.deepEqual(rows(screen), [first, middle, { ...middle, odd: true }, last]);
    await screen.unmount();
  }
});

test('a row that React leaves as it is hears of one that comes or goes beside it', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'src.tsx': `${ROW}
import type { ReactNode } from 'react';
function Rows({ more, children }: { more: boolean; children: ReactNode }) { return <div>{children}{more && <Row id="z">z</Row>}</div>; }
const kept = [<Row key="a" id="a">a</Row>, <Row key="b" id="b">b</Row>];
export function Two({ more }: { more: boolean }) { return <Rows more={more}>{kept}</Rows>; }
` }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(diagnostics), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'Two', props: { more: false } });
  assert.deepEqual(rows(screen).map(({ line }) => line), [1, 0]);
  await screen.update({ more: true });
  assert.deepEqual(rows(screen).map(({ line }) => line), [1, 1, 0]);
  await screen.update({ more: false });
  assert.deepEqual(rows(screen).map(({ line }) => line), [1, 0]);
  await screen.unmount();
});

test('the ref a caller gives still gets the element, and the hook renders once more and no longer', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'src.tsx': `${ROW}
import { useLayoutEffect, useRef, useState } from 'react';
let renders = 0;
export function Two() {
  const first = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState('');
  useLayoutEffect(() => { setFound(first.current ? 'found' : 'lost'); }, []);
  return <div><Row ref={first} id="a">{found}</Row><Row id="b"><Count /></Row></div>;
}
function Count() { renders++; return <p>{'renders ' + renders}</p>; }
` }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(diagnostics), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'Two' });
  assert.match(screen.text(), /found/);
  await screen.advance(500);
  const [, count] = /renders (\d+)/.exec(screen.text()) ?? [];
  assert.ok(Number(count) <= 4, `${count} renders`);
});

test('what stands in its own component is worked out while converting, with no hook', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': `export default function Two() { return <div><p className="last:opacity-50">a</p><p className="last:opacity-50">b</p></div>; }` });
  assert.deepEqual(loud(diagnostics), []);
  assert.doesNotMatch(text('src.tsx'), /usePlace/);
});

test("an accordion item of shadcn/ui loses its line when it is the last", needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'src.tsx': `import * as Accordion from '@radix-ui/react-accordion';
import type { ComponentProps } from 'react';
function Item({ className, ...props }: ComponentProps<typeof Accordion.Item>) {
  return <Accordion.Item className="border-b last:border-b-0" {...props} />;
}
export default function Questions() {
  return <Accordion.Root type="single"><Item value="a" id="a">One</Item><Item value="b" id="b">Two</Item></Accordion.Root>;
}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(diagnostics), []);
  const screen = await render(files, { entry: 'src.tsx' });
  assert.deepEqual(rows(screen).map(({ line }) => line), [1, 0]);
});

test('what the entry right before it in its list is, with data of its own', needsKit, async () => {
  const css = '.day { width: 40px; } .day[data-done] + .day { opacity: 0.5; } .day:not([data-done]) + .day { height: 9px; } .day[data-done] ~ .day { padding-top: 3px; }';
  const list = 'days.map((d) => !d.off && <div key={d.label} className="day" data-done={d.done ? "" : undefined}><p>{d.label}</p></div>)';
  const page = await shown({ 'src.tsx': `import './a.css';\ninterface Day { label: string; done?: boolean; off?: boolean }\nexport function App({ days }: { days: Day[] }) { return <div>{${list}}</div>; }`, 'a.css': css }, { props: { days: [{ label: 'a', done: true }, { label: 'gone', off: true }, { label: 'b' }, { label: 'c' }] } });
  assert.deepEqual(page.said, []);
  const of = (label: string): unknown[] => { const { opacity, height, paddingTop } = page.around(label); return [opacity, height, paddingTop]; };
  // the first has none before it, the second one that is done and one that is left out between, the third one that is not
  assert.deepEqual([of('a'), of('b'), of('c')], [[undefined, undefined, undefined], [0.5, undefined, 3], [undefined, 9, 3]]);
});

test('a list that a memo holds and an effect depends on stands where it is shown', async () => {
  const { text, diagnostics } = await toNative({ 'src.tsx': `import { useEffect, useMemo } from 'react';
import './a.css';
export default function Board({ days }: { days: string[] }) {
  const cells = useMemo(() => days.map((day) => <span key={day} className="cell">{day}</span>), [days]);
  useEffect(() => console.log('drawn'), [cells]);
  return <div><div className="names">{days.map((day) => <span key={day}>{day}</span>)}</div><div className="grid">{cells}</div></div>;
}`, 'a.css': '.names { display: flex; } .names > span:nth-child(even) { opacity: 0.5; } .cell { height: 9px; }' });
  assert.deepEqual(loud(diagnostics), []);
  assert.match(text('src.tsx'), /index/);
  assert.match(text('src.tsx'), /opacity: 0\.5/);
});

test('what stands beside a checkbox knows when that shows a dash', needsKit, async () => {
  const { files, diagnostics } = await toNative(
    {
      'src.tsx': `import { useEffect, useRef } from 'react';
      export function All({ some, all }: { some: boolean; all: boolean }) {
        const box = useRef<HTMLInputElement>(null);
        useEffect(() => { if (box.current) box.current.indeterminate = some && !all; }, [some, all]);
        return <label><input ref={box} type="checkbox" checked={all} onChange={() => {}} className="peer" /><i data-testid="dash" className="block h-1 w-2 bg-[#eeeeee] peer-indeterminate:bg-[#112233]" /></label>;
      }`,
    },
    'src.tsx',
    { webViews: false },
  );
  assert.deepEqual(loud(diagnostics), []);
  const screen = await render(files, { entry: 'src.tsx', props: { some: false, all: false } });
  const colour = (): unknown => (screen.get({ testID: 'dash' }).style as Record<string, unknown>)['backgroundColor'];
  assert.equal(colour(), '#eeeeee');
  await screen.update({ some: true, all: false });
  assert.equal(colour(), '#112233');
  await screen.update({ some: true, all: true });
  assert.equal(colour(), '#eeeeee');
  await screen.unmount();
});

test('an entry of a list tells what stands in it where it stands, also after others come before it', needsKit, async () => {
  const { files, diagnostics } = await toNative(
    {
      'src.tsx': `import './a.css';
export function Names({ names, own }: { names: string[]; own?: boolean }) {
  return <div className="names">{own && <div>you</div>}{names.map((name) => <div key={name} className="name"><i data-testid={name} className="dot" /></div>)}</div>;
}`,
      'a.css': '.dot { display: block; width: 4px; height: 4px; } .names > .name:nth-child(even) .dot { height: 9px; } .names > .name:last-child .dot { width: 8px; }',
    },
    'src.tsx',
    { webViews: false },
  );
  assert.deepEqual(loud(diagnostics), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', props: { names: ['a', 'b', 'c'] } });
  const sizes = (...names: string[]): unknown[] => names.map((name) => { const { width, height } = screen.get({ testID: name }).style as Record<string, unknown>; return [width, height]; });
  assert.deepEqual(sizes('a', 'b', 'c'), [[4, 4], [4, 9], [8, 4]]);
  await screen.update({ names: ['a', 'b', 'c'], own: true });
  assert.deepEqual(sizes('a', 'b', 'c'), [[4, 9], [4, 4], [8, 9]]);
  await screen.update({ names: ['c', 'a'], own: true });
  assert.deepEqual(sizes('c', 'a'), [[4, 9], [8, 4]]);
  await screen.unmount();
});

test('markup of a module is asked for its place only by a box that shows what it is handed', needsKit, async () => {
  const app = (ribbon: string): string => `import './a.css';
const MARKS = [<i key="a" className="mark">a</i>, <i key="b" className="mark">b</i>];
export function App() { return <div><div className="ribbon">${ribbon}</div>{MARKS.map((art, i) => <div key={i} className="frame">{art}</div>)}</div>; }`;
  const css = '.ribbon .mark:first-child { opacity: 0.5; } .mark { display: block; height: 9px; }';
  const shut = await toNative({ 'src.tsx': app('<b className="mark">c</b><b className="mark">d</b>'), 'a.css': css }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(shut.diagnostics), []);
  // where one does, each finds its place on the screen
  const open = await shown({ 'src.tsx': app('{MARKS}'), 'a.css': css });
  assert.deepEqual(open.said, []);
  assert.deepEqual(['a', 'b'].map((word) => open.looks(word).map(({ opacity }) => opacity ?? 1)), [[0.5, 1], [1, 1]]);
});

test('a drawing knows its place too, also one whose view a parent asks for', needsKit, async () => {
  const code = `import { useRef, useState } from 'react';
function Mark({ id }: { id: string }) { return <svg id={id} viewBox="0 0 10 10" className="size-4 opacity-50 last:opacity-100"><path d="M0 0L10 10" /></svg>; }
function Held({ id }: { id: string }) {
  const own = useRef<SVGSVGElement>(null);
  const [is, setIs] = useState('?');
  return <><button onClick={() => setIs(own.current ? 'there' : 'gone')}>{is}</button><svg ref={own} id={id} viewBox="0 0 10 10" className="size-4 opacity-50 last:opacity-100"><path d="M0 0L10 10" /></svg></>;
}
export function Marks({ names }: { names: string[] }) { return <div><div>{names.map((n) => <Mark key={n} id={n} />)}</div><div><Held id="h" /></div></div>; }
`;
  const { files, diagnostics } = await toNative({ 'src.tsx': code }, 'src.tsx', { webViews: false });
  assert.deepEqual(loud(diagnostics), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'Marks', props: { names: ['a', 'b'] } });
  const seen = (): Record<string, unknown> => Object.fromEntries(screen.findAll({ type: 'Svg' }).map((e) => [String(e.props['nativeID'] ?? e.props['id']), (e.style as Record<string, unknown> | undefined)?.['opacity'] ?? 1]));
  assert.deepEqual(seen(), { a: 0.5, b: 1, h: 1 });
  await screen.update({ names: ['a', 'b', 'c'] });
  assert.deepEqual(seen(), { a: 0.5, b: 0.5, c: 1, h: 1 });
  await screen.press({ type: 'Pressable' });
  assert.ok(screen.findAll({ type: 'Text' }).some((e) => JSON.stringify(e).includes('there')), 'the parent has the view');
  await screen.unmount();
});
