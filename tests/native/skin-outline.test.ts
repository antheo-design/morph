import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { needsKit, shown } from './shown.js';

/** The letters of the drawings on the screen. */
const lettersOf = (elements: readonly (NativeElement | string)[], inSvg = false): NativeElement[] =>
  elements.flatMap((one) => (typeof one === 'string' ? [] : inSvg && one.type === 'Text' ? [one] : lettersOf(one.children, inSvg || one.type === 'Svg')));

const lines = (...all: { text: string; x: number; y: number }[]) => ({ lines: all.map((one) => ({ ...one, width: 100, height: 40, ascender: 30, descender: 10, capHeight: 20, xHeight: 12 })) });

test('-webkit-text-stroke draws a line around the letters, where the phone put them', needsKit, async () => {
  const { said, code, screen } = await shown(`import { useState } from 'react';
export function App({ title }: { title: string }) {
  const [loud, setLoud] = useState(false);
  return <div>
    <style>{\`.hero { font-size: 40px; font-weight: 900; padding: 10px 20px; margin-top: 12px; opacity: 0.5; color: transparent; -webkit-text-stroke: 2px #ff0000 } .hero.loud { -webkit-text-stroke-width: 1vw }\`}</style>
    <h1 className={\`hero \${loud ? 'loud' : ''}\`}>{title}</h1>
    <h2 style={{ WebkitTextStroke: '1px', paintOrder: 'stroke fill', color: '#00ff00' }}>under</h2>
    <button onClick={() => setLoud(true)}>louder</button>
  </div>;
}`, { props: { title: 'Two lines' } });
  assert.deepEqual(said, []);
  assert.match(code, /<Outlined lettered=\{Text\} outline=\{/);
  const drawn = () => screen.print().match(/Svg[^]*?(?=\n {2}View|\n {2}Pressable)/)?.[0] ?? '';
  assert.equal(drawn(), '');
  await screen.fire('Two lines', 'onTextLayout', lines({ text: 'Two ', x: 4, y: 0 }, { text: 'lines', x: 8, y: 40 }));
  assert.match(drawn(), /"Two"[^]*"lines"/);
  const [first, second] = lettersOf(screen.tree());
  assert.deepEqual([first?.props.x, first?.props.y, first?.props.stroke, first?.props.strokeWidth, first?.props.fill, first?.props.fontSize], [4, 30, '#ff0000', 2, 'none', 40]);
  assert.deepEqual([second?.props.x, second?.props.y], [8, 70]);
  // the padding of the words is the place of the drawing, and what hides the words hides both
  assert.match(code, /opacity: 0\.5/);
  assert.equal(screen.get('Two lines').style.opacity, undefined);
  await screen.press('louder');
  assert.equal(lettersOf(screen.tree())[0]?.props.strokeWidth, 3.9);
  // drawn under the words: it comes before them
  await screen.fire('under', 'onTextLayout', lines({ text: 'under', x: 0, y: 0 }));
  const [box] = screen.tree()[0]?.children.filter((one): one is NativeElement => typeof one !== 'string').slice(1, 2) ?? [];
  assert.deepEqual(box?.children.map((one) => (typeof one === 'string' ? one : one.type)), ['View', 'Text']);
});

test('words cut out of a gradient keep their outline, and what holds more than words says that it has none', needsKit, async () => {
  const { said, code, screen } = await shown(`export function App({ tone }: { tone: string }) {
  return <div>
    <h1 style={{ background: 'linear-gradient(90deg, red, blue)', WebkitBackgroundClip: 'text', color: 'transparent', WebkitTextStroke: \`0.5px \${tone}\` }}>cut</h1>
    <p style={{ WebkitTextStrokeWidth: 1 }}>some <b>bold</b></p>
  </div>;
}`, { props: { tone: 'gold' } });
  assert.equal(said.length, 1);
  assert.match(said[0] ?? '', /-webkit-text-stroke-width.*an outline goes around the letters of an element that holds nothing but words/);
  assert.match(code, /<Masked of=\{Outlined\} cut=["']linear-gradient/);
  await screen.fire({ type: 'Text', text: 'cut', at: 1 }, 'onTextLayout', lines({ text: 'cut', x: 0, y: 0 }));
  assert.match(JSON.stringify(lettersOf(screen.tree()).map(({ props }) => props.stroke)), /gold/);
});

test('the words of a box have the outline of the box, also when they are cut out of a gradient', needsKit, async () => {
  const { said, code, screen } = await shown(`import type { ReactNode } from 'react';
const cut = '.box { position: absolute; background-image: linear-gradient(90deg, red, blue); background-clip: text; color: transparent; -webkit-text-stroke: 0.5px #112233 }';
export function App({ title, more }: { title: string; more: ReactNode }) {
  return <div><style>{cut}</style><span className="box">{title}</span><div style={{ WebkitTextStroke: '1px red' }}>{more}</div></div>;
}`, { props: { title: 'boxed' } });
  assert.equal(said.length, 1);
  assert.match(said[0] ?? '', /only words that are known to be words get an outline here/);
  assert.match(code, /<Masked of=\{View\} cut=[^>]*lined/);
  const words = screen.findAll({ type: 'Text', text: 'boxed' });
  assert.equal(words.length, 2);
  // the copy over the gradient shows nothing but the outline
  assert.equal(words[1]?.style.color, 'transparent');
  await screen.fire(words[1] as NativeElement, 'onTextLayout', lines({ text: 'boxed', x: 0, y: 0 }));
  assert.match(JSON.stringify(lettersOf(screen.tree()).map(({ props }) => props.stroke)), /#112233/);
});
