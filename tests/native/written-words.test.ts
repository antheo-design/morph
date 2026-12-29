import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { converted } from './converted.js';
import { moving } from './moving.js';

/** `element.textContent = …`: words that code writes, many times a second and without a render. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

test('a clock writes its words ten times a second, and the component around it is not drawn again', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
  let drawn = 0;
  export default function Clock() {
    const ref = useRef<HTMLSpanElement>(null);
    drawn++;
    useEffect(() => {
      let tenths = 0;
      const id = setInterval(() => { tenths++; if (ref.current) ref.current.textContent = \`\${(tenths / 10).toFixed(1)}s\`; }, 100);
      return () => clearInterval(id);
    }, []);
    return <div className="flex"><span ref={ref} data-testid="time" className="text-sm">0.0s</span><b data-testid="drawn">{drawn}</b></div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.match(screen.code, /writeWords\(ref\.current, `/);
  assert.equal(screen.get({ testID: 'time' }).text, '0.0s');
  await screen.advance(350);
  assert.equal(screen.get({ testID: 'time' }).text, '0.3s');
  assert.equal(screen.at('time', 'fontSize'), 14);
  assert.equal(screen.get({ testID: 'drawn' }).text, '1');
  await screen.unmount();
});

test('what is written stays while React has the same words for it, and goes when it has others', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Label({ name = 'Ada' }: { name?: string }) {
    const label = useRef<HTMLParagraphElement>(null);
    const [count, setCount] = useState(0);
    return <div>
      <button data-testid="write" onClick={() => { label.current!.textContent = 'written'; setCount(count + 1); }}>{count}</button>
      <p ref={label} data-testid="label">{name}</p>
    </div>;
  }`);
  const words = (): string => screen.get({ testID: 'label' }).text;
  assert.equal(words(), 'Ada');
  await screen.press({ testID: 'write' });
  assert.equal(words(), 'written');
  // drawn again with the words it had: a browser's React does not touch it
  await screen.update({ name: 'Ada' });
  assert.equal(words(), 'written');
  await screen.update({ name: 'Bo' });
  assert.equal(words(), 'Bo');
  await screen.update({ name: 'Ada' });
  assert.equal(words(), 'Ada');
});

test('a box that is empty until code writes into it shows the words in its own text style', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  export default function Readout() {
    const out = useRef<HTMLDivElement>(null);
    const rows = useRef<(HTMLSpanElement | null)[]>([]);
    const fill = () => {
      if (out.current) out.current.innerText = String(42);
      rows.current.forEach((row, i) => { if (row) row.textContent = 'row   ' + i; });
      console.log(out.current?.textContent);
    };
    return <div>
      <button data-testid="go" onClick={fill}>Go</button>
      <div ref={out} data-testid="out" className="flex h-10 items-center rounded-lg bg-black p-2 text-lg text-white" />
      {['a', 'b'].map((key, i) => <span key={key} ref={(el) => { rows.current[i] = el; }} data-testid={key}>{key}</span>)}
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.get({ testID: 'out' }).text, '');
  await screen.press({ testID: 'go' });
  assert.equal(screen.get({ testID: 'out' }).text, '42');
  assert.match(JSON.stringify(screen.get({ testID: 'out' }).children), /"fontSize":18/);
  assert.equal(screen.get({ testID: 'b' }).text, 'row 1');
});

test('words are not written where the element holds more than words, or is not known', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ into }: { into: React.RefObject<HTMLDivElement | null> }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => {
    box.current!.textContent = 'gone';
    into.current!.textContent = 'where';
  };
  return <div ref={box} onClick={run}><b>One</b></div>;
}
export function B() {
  const box = useRef<HTMLParagraphElement>(null);
  return <p ref={box}>Nobody writes here</p>;
}`);
  assert.deepEqual(c.said('native-node'), ['error 6', 'error 7']);
  assert.doesNotMatch(c.code, /writeWords|WrittenWords/);
  c.is('B', '<Text ref={box}>Nobody writes here</Text>');
});

test('the output holds up against the types of the packages', needsKit, async () => {
  const { files } = await toNative({
    'src.tsx': `import { useEffect, useRef } from 'react';
export function A({ at }: { at: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; if (!el) return; el.textContent = at.toFixed(1); card.current!.innerText = 'a'; if (el.textContent === '1.0') card.current!.textContent = null; }, [at]);
  return <div><span ref={ref}>0</span><div ref={card} className="h-4 bg-black p-2">x</div></div>;
}`,
  });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

test('a number that counts by writing to the text React made counts here too, and ends on the words of React', needsKit, async () => {
  const counter = (write: string): string => `import { useLayoutEffect, useRef } from 'react';
  const format = (n: number) => '$' + Math.round(n);
  export default function Total({ value = 100 }: { value?: number }) {
    const el = useRef<HTMLSpanElement>(null);
    const shown = useRef(value);
    useLayoutEffect(() => {
      ${write.includes('text') ? 'const text = el.current?.firstChild;' : ''}
      const from = shown.current;
      if (${write.includes('text') ? '!text || ' : ''}from === value) return;
      const start = performance.now();
      let raf = 0;
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / 400);
        shown.current = from + (value - from) * k;
        ${write} = format(shown.current);
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
      return () => cancelAnimationFrame(raf);
    }, [value]);
    return <p><span ref={el} data-testid="total">{format(value)}</span></p>;
  }`;
  for (const write of ['text.nodeValue', '(text as Text).data', 'el.current!.firstChild!.nodeValue']) {
    const screen = await moving(counter(write));
    assert.deepEqual(errors(screen), [], write);
    const words = (): string => screen.get({ testID: 'total' }).text;
    assert.equal(words(), '$100');
    await screen.update({ value: 200 });
    await screen.advance(200);
    const half = Number(words().slice(1));
    assert.ok(half > 120 && half < 180, `${write}: on its way, not ${words()}`);
    await screen.advance(400);
    assert.equal(words(), '$200');
    await screen.update({ value: 50 });
    await screen.advance(800);
    assert.equal(words(), '$50');
    await screen.unmount();
  }
});

test('what a function gives back is judged by what it returns, not by what its type lets through', needsKit, () => {
  const said = (lead: string): string[] =>
    checkNative(
      [
        {
          path: 'A.tsx',
          kind: 'component',
          contents: `import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
type Item = { id: string; label: string; inner?: Item };
${lead}
export function A({ item }: { item: Item }) {
  return <View>{lead(item)}</View>;
}
`,
        },
      ],
      { types: true },
    ).findings.map((f) => `${f.code}:${f.line}`);
  // only elements, and nothing: no text can stand in the view, however it is typed
  assert.deepEqual(said('function lead(item: Item): ReactNode { if (!item.id) return null; return <Text>{item.label}</Text>; }'), []);
  // one way through it is text, and that is the line to change
  assert.deepEqual(said('function lead(item: Item): ReactNode { if (!item.id) return item.label; return <Text>{item.label}</Text>; }'), ['rn-text:4']);
  // a function that calls itself is followed once
  assert.deepEqual(said('function lead(item: Item): ReactNode { return item.inner ? lead(item.inner) : <Text>{item.label}</Text>; }'), []);
});
