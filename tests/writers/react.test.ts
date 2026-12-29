import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { FormUnit } from '../../src/form/types.js';
import { readReactFile } from '../../src/readers/react/index.js';
import { writeReact } from '../../src/writers/react/index.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED, firstDifference, load, PACKAGE, play } from '../readers/side-by-side.js';
import { formDifference, roundTrip } from './round-trip.js';

const BENCHMARK = join(PACKAGE, 'benchmark');
const under = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? under(join(dir, n)) : [join(dir, n)]));
const benchmark = new Map(under(BENCHMARK).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, readFileSync(f, 'utf8')]));
const components = [...benchmark.keys()].filter((f) => f.endsWith('.tsx'));

/** What is written for a file, which must read back as the same form. */
async function written(code: string, file = 'card.tsx'): Promise<string> {
  const { unit, code: out, difference } = await roundTrip(code, file);
  assert.deepEqual(unit.unread, []);
  assert.equal(difference, null, out ?? '');
  return out!;
}
/** The first function of a written file, without its imports. */
const from = (code: string, start: string): string => code.slice(code.indexOf(start)).trimEnd();

test('the 41 components of the benchmark are written and read back as the same form', async () => {
  assert.equal(components.length, 41);
  const wrong: string[] = [];
  for (const file of components) {
    const { unit, difference } = await roundTrip(benchmark.get(file)!, file, benchmark);
    assert.deepEqual(unit.unread, []);
    if (difference) wrong.push(`${file}\n${difference}`);
  }
  assert.deepEqual(wrong, []);
});

/** The components of the site this package grew up beside. They are not published with it, so elsewhere this is skipped. */
const SITE = join(PACKAGE, '..', '..', 'src', 'components');
const DIRS = JSON.parse(readFileSync(join(PACKAGE, 'scripts', 'corpus-dirs.json'), 'utf8')) as string[];

// a third of them, spread over all folders; scripts/writer-check.mjs goes through every one
test('files of the site that can be read are written and read back as the same form', { skip: DIRS.every((d) => existsSync(join(SITE, d))) ? false : 'the site is not beside this package' }, async () => {
  const files = DIRS.flatMap((d) => under(join(SITE, d))).filter((f, i) => f.endsWith('.tsx') && i % 3 === 0);
  assert.ok(files.length > 100);
  const wrong: string[] = [];
  let read = 0;
  for (const file of files) {
    const { unit, difference } = await roundTrip(readFileSync(file, 'utf8'), file);
    if (unit.unread.length) continue;
    read++;
    if (difference) wrong.push(`${file.slice(SITE.length + 1)}\n${difference}`);
  }
  assert.deepEqual(wrong, []);
  assert.ok(read >= files.length - 2, `${files.length - read} files were not read`);
});

test('a fault in the written file shows as a difference of the forms', async () => {
  const file = components.find((f) => f.endsWith('tag-input.tsx'))!;
  const { code } = await roundTrip(benchmark.get(file)!, file, benchmark);
  const faults: [string, string][] = [
    ['tags.length >= maxTags) return', 'tags.length > maxTags) return'],
    ['setDraft(e.target.value)', 'setDraft(e.target.value.trim())'],
    ['e.stopPropagation();', ''],
    ['key={tag}', ''],
    ['aria-label={`Remove ${tag}`}', 'aria-label="Remove"'],
    ["placeholder = 'Add a tag…'", "placeholder = 'Add a tag'"],
    ['onBlur={() => addTag(draft)}', ''],
    ["{tags.length}/{maxTags} tags", "{tags.length} / {maxTags} tags"],
  ];
  const { unit } = readReactFile({ file, code: benchmark.get(file)!, files: benchmark });
  for (const [right, wrong] of faults) {
    assert.ok(code!.includes(right), right);
    const again = readReactFile({ file, code: code!.replace(right, wrong), files: benchmark }).unit;
    assert.notEqual(formDifference(structuredClone(unit), again), null, `nobody saw: ${wrong || 'nothing'} for ${right}`);
  }
});

test('a state that has the name of a prop keeps it, and the prop is taken as somethingProp', async () => {
  const code = await written(`import { useState } from 'react';
    export function Box({ checked: given, onCheck }: { checked?: boolean; onCheck?: (on: boolean) => void }) {
      const [on, setOn] = useState(false); const checked = given ?? on;
      return <button aria-pressed={checked} onClick={() => { setOn(!checked); onCheck?.(!checked); }}>x</button>;
    }`);
  assert.match(code, /function Box\(\{\s*checked: checkedProp,\s*onCheck,?\s*\}/);
  assert.match(code, /const checked = checkedProp \?\? on;/);
});

test('only what the code reads is taken apart; what callers may give besides stays in the type', async () => {
  const code = await written(`export interface P { a: string; b?: number; c?: string; d?: string } export function A({ a, c }: P) { return <p title={c}>{a}</p>; } export function B({ a, b, c, d }: P) { return <p>{a}</p>; }`);
  assert.match(code, /function A\(\{ a, c \}: P\)/);
  assert.match(code, /function B\(\{ a \}: P\)/);
});

test('an updater, a value that only the program knows, a function that is held, and a setter handed on', async () => {
  const code = await written(`import { useState } from 'react';
    export function A({ pick, start }: { pick: number | ((n: number) => number); start: () => void }) {
      const [n, setN] = useState(0); const [run, setRun] = useState<() => void>(() => start);
      return <div onClick={run}><button onClick={() => setN((x) => x + 1)}>{n}</button><button onClick={() => setN(pick)}>p</button><button onClick={() => setRun(() => start)}>r</button><Field onPick={setN} /></div>;
    }
    function Field({ onPick }: { onPick: (n: number) => void }) { return <button onClick={() => onPick(2)}>f</button>; }`);
  assert.match(code, /onClick=\{\(\) => setN\(\(prev\) => prev \+ 1\)\}/);
  assert.match(code, /onClick=\{\(\) => setN\(pick\)\}/);
  assert.match(code, /useState<\(\) => void>\(\(\) => start\)/);
  assert.match(code, /onClick=\{\(\) => setRun\(\(\) => start\)\}/);
  assert.match(code, /<Field onPick=\{setN\} \/>/);
});

test('hooks that are only safe after a return stay after it, and a provider goes back around its branch', async () => {
  const code = await written(`import { createContext, useContext } from 'react';
    const Row = createContext<{ id: string } | null>(null);
    export function A({ item, plain }: { item: { id: string; tags: string[] } | null; plain?: boolean }) {
      if (!item) return null;
      if (plain) return <p>{item.id}</p>;
      const first = item.tags[0]!.trim();
      return <Row.Provider value={item}><p>{first}</p><Name /></Row.Provider>;
    }
    function Name() { const row = useContext(Row); return <b>{row?.id}</b>; }`);
  assert.equal(from(code, 'if (!item)').split('}\n\nfunction Name')[0]!.replace(/\s+/g, ' ').trim(), 'if (!item) return null; if (plain) { return <p>{item.id}</p>; } const first = item.tags[0]!.trim(); return ( <Row.Provider value={item}> <p>{first}</p> <Name /> </Row.Provider> );');
});

test('a ref for the parent: on an element, on one the component uses itself, as a handle, and as a prop', async () => {
  const code = await written(`import { forwardRef, useImperativeHandle, useRef, type Ref } from 'react';
    export const A = forwardRef<HTMLInputElement, { a?: string }>(({ a }, ref) => <input ref={ref} title={a} />);
    export const B = forwardRef<HTMLInputElement, { a?: string }>(function B({ a }, ref) { const own = useRef<HTMLInputElement>(null); useImperativeHandle(ref, () => own.current!); return <input ref={own} title={a} onClick={() => own.current?.select()} />; });
    export const C = forwardRef<{ go(): void }, { a?: string }>(({ a }, ref) => { useImperativeHandle(ref, () => ({ go() {} }), []); return <p>{a}</p>; });
    export function D({ a, ref }: { a?: string; ref?: Ref<HTMLInputElement> }) { return <input ref={ref} title={a} />; }`);
  assert.match(code, /export const A = forwardRef<HTMLInputElement, \{ a\?: string \}>\(function A\(\{ a \}, ref\) \{/);
  assert.match(code, /const own = useRef<HTMLInputElement>\(null\);\n\s*useImperativeHandle\(ref, \(\) => own\.current!\);/);
  assert.match(code, /export const C = forwardRef<\{ go\(\): void \}, \{ a\?: string \}>/);
  assert.match(code, /export function D\(\{ a, ref \}: \{/);
});

test('exports: named, default, both, under another name, and what a list says of constants', async () => {
  const code = await written(`export default function A() { return <p />; } function B() { return <b />; } const size = 2; export { B as Bold, size }; export type { P }; type P = { a: 1 };`);
  assert.match(code, /export default function A\(\)/);
  assert.match(code, /export \{ B as Bold \};/);
  assert.match(code, /export \{ size \};/);
  assert.match(await written(`export function A() { return <p />; } export default A;`), /export function A\(\)[^]*export default A;/);
});

test('text, attributes and rows come out as somebody would type them', async () => {
  const code = await written(`export function A({ rows, n }: { rows?: string[]; n: number }) {
      return <ul data-n={n} aria-label="A &quot;list&quot;"><li>{'{'} {n}{' '}</li><li>a{'\\u00a0'}b</li>{rows?.map((r) => <li key={r}>{r}</li>)}{n && <b>n</b>}{n > 2 && <i>many</i>}{Array.from({ length: n }, (_, i) => <hr key={i} />)}</ul>;
    }`);
  assert.match(code, /aria-label=\{'A "list"'\}/);
  assert.match(code, /'a\\u00a0b'/);
  assert.match(code, /\{rows\?\.map\(\(r\) => \(\s*<li key=\{r\}>\{r\}<\/li>\s*\)\)\}/);
  assert.match(code, /\{n && <b>n<\/b>\}/);
  assert.match(code, /\{n > 2 && <i>many<\/i>\}/);
  assert.match(code, /Array\.from\(\{ length: n \}, \(_, i\) => \(?\s*<hr key=\{i\} \/>/);
});

test('an animated component is made once, after the component it animates', async () => {
  const code = await written(`import { motion } from 'framer-motion'; import { Link } from './link'; import { forwardRef } from 'react';
    const Card = forwardRef<HTMLDivElement, { a?: string }>(({ a }, ref) => <div ref={ref}>{a}</div>); const MCard = motion.create(Card); const MLink = motion.create(Link);
    export function A() { return <MCard animate={{ opacity: 1 }}><MLink whileHover={{ scale: 1.1 }} /></MCard>; }`);
  assert.ok(code.indexOf('const MotionLink = motion.create(Link);') < code.indexOf('const Card ='), 'what is imported is there from the start');
  assert.ok(code.indexOf('const MotionCard = motion.create(Card);') > code.indexOf('const Card ='), 'a constant is only there once it is made');
  assert.match(code, /<MotionCard animate=\{\{ opacity: 1 \}\}>\s*<MotionLink whileHover=\{\{ scale: 1\.1 \}\} \/>/);
});

test('a component with type parameters and a ref says its types in its own parameters', async () => {
  const code = await written(`import { forwardRef, type ForwardedRef } from 'react';
    export const A = forwardRef(function A<D extends string>({ a }: { a?: D }, ref: ForwardedRef<HTMLInputElement>) { return <input ref={ref} title={a} />; });`);
  assert.match(code, /export const A = forwardRef\(function A<D extends string>\(\{ a \}: \{ a\?: D \}, ref: ForwardedRef<HTMLInputElement>\) \{/);
});

test('what is written on a tag comes in the order it had, ref and key too', async () => {
  const code = `import { useRef } from 'react';
export function Card({ go, rest, items }: { go: () => void; rest: object; items: string[] }) {
  const box = useRef<HTMLUListElement>(null);
  return (
    <ul onClick={go} className="a" ref={box} onFocus={go} title="b">
      {items.map((item) => (
        <li title={item} onClick={go} key={item} id="a" />
      ))}
      <button type="button" onClick={go} {...rest} onBlur={go} />
    </ul>
  );
}`;
  const out = await written(code);
  assert.match(out, /<ul onClick=\{go\} className="a" ref=\{box\} onFocus=\{go\} title="b">/);
  assert.match(out, /<li title=\{item\} onClick=\{go\} key=\{item\} id="a" \/>/);
  assert.match(out, /<button type="button" onClick=\{go\} \{\.\.\.rest\} onBlur=\{go\} \/>/);
});

test('places that contradict the form, or are not there, give way to it', async () => {
  const read = (): FormUnit => readReactFile({ file: 'card.tsx', code: 'export const Card = ({ go, rest }: { go: () => void; rest: object }) => <p title="a" onClick={go} {...rest} />;', files: new Map() }).unit;
  const tag = async (change: (p: Extract<FormUnit['components'][number]['view'], { kind: 'element' }>) => void): Promise<string> => {
    const unit = read();
    const { view } = unit.components[0]!;
    assert.ok(view.kind === 'element');
    change(view);
    return /<p .*\/>/.exec((await writeReact(unit)).code!)![0];
  };
  assert.equal(await tag(() => undefined), '<p title="a" onClick={go} {...rest} />');
  // the event moves behind the spread, where it wins over it; its place still says in front
  assert.equal(await tag((p) => void (p.events[0]!.after = 2)), '<p title="a" {...rest} onClick={go} />');
  // two parts at one place: the lists have their order
  assert.equal(await tag((p) => void (p.attrs[1]!.at = p.attrs[0]!.at)), '<p title="a" onClick={go} {...rest} />');
});

test('a value shown with && that the reader took on trust is written with && again', async () => {
  const card = (count: string): string => `export const Card = ({ count }: { count${count} }) => <p>{count && <b>{count}</b>}</p>;`;
  assert.match(await written(card('?: Size').replace('export', "import type { Size } from './size';\nexport")), /\{count && <b>\{count\}<\/b>\}/);
  // a choice that shows nothing for a 0 is not `&&`, which would show it
  assert.match(await written(card(': number').replace('count && <b>{count}</b>', 'count ? <b>{count}</b> : null')), /\{count \? <b>\{count\}<\/b> : null\}/);
});

test('comments and empty lines stay where they were', async () => {
  const code = await written(`/** A row. */\nexport interface Row {\n  /** its key */\n  id: string;\n  n: number;\n}\nexport function A({ row }: { row: Row }) {\n  const go = () => {\n    const a = row.n;\n\n    // twice\n    console.log(a * 2);\n  };\n  return <p onClick={go} />;\n}`);
  assert.match(code, /\/\*\* A row\. \*\/\nexport interface Row \{\n {2}\/\*\* its key \*\/\n {2}id: string;/);
  assert.match(code, /const a = row\.n;\n\n {4}\/\/ twice\n {4}console\.log/);
});

test('what the reader did not read is refused with its place, and nothing is printed', async () => {
  const unit = readReactFile({ file: 'old.tsx', code: `import { Component } from 'react';\n\nexport class Old extends Component { render() { return <p />; } }`, files: new Map() }).unit;
  const { code, refused } = await writeReact(unit);
  assert.equal(code, null);
  assert.deepEqual(refused.map((r) => [r.code, r.at.line]), [['react-class-component', 3]]);
});

test('what React has no word for is refused with its place', async () => {
  const change = async (code: string, by: (unit: FormUnit) => void): Promise<string[]> => {
    const { unit } = readReactFile({ file: 'card.tsx', code, files: new Map() });
    assert.deepEqual(unit.unread, []);
    by(unit);
    const { code: out, refused } = await writeReact(unit);
    assert.equal(out, null);
    return refused.map((r) => `${r.code} ${r.at.line}`);
  };
  const element = (unit: FormUnit) => {
    const { view } = unit.components[0]!;
    assert.ok(view.kind === 'element');
    return view;
  };
  const code = `export function A() {\n  return (\n    <p onClick={() => {}}>\n      x\n    </p>\n  );\n}`;
  assert.deepEqual(await change(code, (u) => void (element(u).events[0]!.name = 'picked')), ['react-event 3']);
  assert.deepEqual(await change(code, (u) => void element(u).events[0]!.first.push('once')), ['react-event 3']);
  assert.deepEqual(await change(`import { useEffect } from 'react';\nexport function A() {\n  useEffect(() => {}, []);\n  return null;\n}`, (u) => void Object.assign(u.components[0]!.steps[0]!, { deps: 'tracked' })), ['react-effect-moment 3']);
});

interface Entry { id: string; file: string; export: string; props?: Record<string, unknown>; children?: string }
const { components: entries } = JSON.parse(readFileSync(join(BENCHMARK, 'manifest.json'), 'utf8')) as { components: Entry[] };

test('the written benchmark components do what the ones they come from do', { skip: NO_PAGE }, async () => {
  const wrong: string[] = [];
  for (const e of entries) {
    const file = join(BENCHMARK, e.file);
    const { code, unit } = await roundTrip(benchmark.get(file)!, file, benchmark);
    const component = unit.components.find((c) => (c.exportedAs ?? c.name) === e.export)!;
    const props = { ...Object.fromEntries(component.props.filter((p) => /^on[A-Z]/.test(p.name)).map((p) => [p.name, CALLED])), ...e.props, ...(e.children === undefined ? {} : { children: e.children }) };
    const alias = { '@': BENCHMARK };
    const source = await play((await load(benchmark.get(file)!, file, null, alias))[e.export], props, 16);
    const copy = await play((await load(code!, file, null, alias))[e.export], props, 16);
    const difference = firstDifference(source, copy);
    if (difference) wrong.push(`${e.id}: ${JSON.stringify(difference).slice(0, 600)}`);
  }
  assert.deepEqual(wrong, []);
});
