import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import type { NativeElement, Screen } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving } from './moving.js';

/** `box-decoration-break: clone`: each line of the words has a background, a border and a padding of its own. */

const LINES = { lines: [{ x: 0, y: 0, width: 120, height: 20, text: 'one two ' }, { x: 0, y: 20, width: 60, height: 20, text: 'three' }] };
const warnings = (screen: { diagnostics: { severity: string; message: string }[] }): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
/** the boxes behind the words, by place */
const boxes = (screen: Screen): Record<string, unknown>[] => screen.findAll({ type: 'View' }).filter((one: NativeElement) => one.style['position'] === 'absolute').map(({ style }) => style);
const place = ({ left, top, width, height }: Record<string, unknown>): unknown[] => [left, top, width, height];

const INK = `const CSS = \`.ink { padding-bottom: 6px; background-image: linear-gradient(90deg, red, blue); background-size: 0% 2px; background-position: 0 100%; background-repeat: no-repeat; -webkit-box-decoration-break: clone; box-decoration-break: clone; transition: background-size 400ms }
[data-state='now'] .ink { background-size: 100% 2px }\`;
export default function Line({ now, text = 'one two three' }: { now: boolean; text?: string }) {
  return <button data-state={now ? 'now' : undefined}><style>{CSS}</style><span className="ink">{text}</span></button>;
}`;

test('a line under words is one for each line they stand in, and draws itself in each', needsKit, async () => {
  const screen = await moving(INK, { props: { now: true } });
  assert.deepEqual(warnings(screen), []);
  const { files } = await toNative({ 'src.tsx': INK }, 'src.tsx', { webViews: false });
  assert.deepEqual(checkNative(files, { types: true }).findings, []);
  // one line: the element is what it was
  assert.equal(boxes(screen).length, 0);
  assert.ok(screen.findAll({ type: 'View' }).some(({ style }) => style['backgroundImage']));
  await screen.fire({ type: 'Text', text: 'one two three' }, 'onTextLayout', LINES);
  const both = boxes(screen);
  assert.deepEqual(both.map(place), [[0, 0, 120, 26], [0, 20, 60, 26]]);
  assert.ok(both.every(({ backgroundImage, backgroundSize, transitionProperty }) => /linear-gradient/.test(JSON.stringify(backgroundImage)) && /100%/.test(JSON.stringify(backgroundSize)) && !!transitionProperty));
  // and the box around them is not painted a second time
  assert.equal(screen.findAll({ type: 'View' }).filter(({ style }) => style['backgroundImage']).length, 2);
  // the words are what they were, in one line again as well
  await screen.fire({ type: 'Text', text: 'one two three' }, 'onTextLayout', { lines: LINES.lines.slice(0, 1) });
  assert.equal(boxes(screen).length, 0);
  await screen.unmount();
});

test('marked words that are a Text themselves have their padding, corners and colour in each line, and the words keep theirs', needsKit, async () => {
  const source = `export default function Mark() {
  return <div><span style={{ boxDecorationBreak: 'clone', WebkitBoxDecorationBreak: 'clone', background: '#ff0', color: '#111', padding: '2px 8px', border: '1px solid #000', borderRadius: 6, marginTop: 4 }}>one two three</span></div>;
}`;
  const screen = await moving(source);
  assert.deepEqual(warnings(screen), []);
  await screen.fire({ type: 'Text', text: 'one two three' }, 'onTextLayout', LINES);
  const both = boxes(screen);
  // from the edge of the box around the words, which has the padding and the border of the first
  assert.deepEqual(both.map(({ width, height }) => [width, height]), [[138, 26], [78, 26]]);
  assert.ok(both.every(({ backgroundColor, borderRadius, borderWidth }) => backgroundColor === '#ffff00' && borderRadius === 6 && borderWidth === 1));
  const words = screen.get({ type: 'Text', text: 'one two three' }).style;
  assert.deepEqual([words['color'], words['backgroundColor'], words['padding'] ?? words['paddingVertical']], ['#111111', undefined, undefined]);
  await screen.unmount();
});

test('it is still said where a drawing library paints one picture for all lines, and nothing is said where it changes nothing', needsKit, async () => {
  const of = async (inside: string, css = ''): Promise<string[]> => {
    const screen = await moving(`export default function Some({ children }: { children?: React.ReactNode }) {
  return <button><style>{\`.m { box-decoration-break: clone; background: #ff0; ${css} }\`}</style><span className="m">${inside}</span></button>;
}`);
    await screen.unmount();
    return warnings(screen).filter((text) => /box-decoration-break/.test(text));
  };
  assert.equal((await of('words', 'background-image: repeating-linear-gradient(45deg, red 0 2px, blue 2px 4px)')).length, 1);
  assert.deepEqual(await of('words', 'white-space: nowrap'), []);
  assert.deepEqual(await of('words', 'background: none'), []);
});
