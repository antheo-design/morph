import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moving } from './moving.js';
import { needsKit, shown } from './shown.js';

/*
 * `style={{ color: tone }}` with a `tone` that a caller may leave out. The web writes no colour then, and what a class
 * says shows. React Native takes an undefined in a later style as "no colour at all", so the output has to say which.
 */

const CSS = '.c { color: #0000ff; background-color: #ff0000; width: 10px; }';
const withCss = (component: string, css = CSS): Record<string, string> => ({ 'src.tsx': `import type { CSSProperties } from 'react';\nimport './c.css';\n${component}`, 'c.css': css });

test('what a class says shows where a caller leaves the value out, and the value where one is given', needsKit, async () => {
  const files = withCss('export function App({ tone, ground }: { tone?: string; ground?: string }) { return <p className="c" style={{ color: tone, backgroundColor: ground }}>a</p>; }');
  // the words have the colour, and the box around them the background
  const none = await shown(files);
  assert.deepEqual([none.look('a').color, none.around('a').backgroundColor], ['#0000ff', '#ff0000']);
  const one = await shown(files, { props: { tone: '#00ff00' } });
  assert.deepEqual([one.look('a').color, one.around('a').backgroundColor], ['#00ff00', '#ff0000']);
  assert.equal((await shown(files, { props: { ground: '#123456' } })).around('a').backgroundColor, '#123456');
});

test('a null is nothing given as well', needsKit, async () => {
  const files = withCss('export function App({ tone }: { tone: string | null }) { return <p className="c" style={{ color: tone ?? undefined, opacity: 1 }}>a</p>; }');
  assert.equal((await shown(files, { props: { tone: null } })).look('a').color, '#0000ff');
  assert.equal((await shown(files, { props: { tone: '#00ff00' } })).look('a').color, '#00ff00');
});

test('a custom property that nobody gives leaves the one of the sheet', needsKit, async () => {
  const files = withCss("export function App({ tone }: { tone?: string }) { return <p className=\"c\" style={{ '--tone': tone } as CSSProperties}>a</p>; }", '.c { --tone: #ff0000; color: var(--tone); border: 1px solid color-mix(in srgb, var(--tone) 50%, #000); }');
  const none = await shown(files);
  assert.deepEqual([none.look('a').color, none.around('a').borderColor], ['#ff0000', '#800000']);
  const one = await shown(files, { props: { tone: '#00ff00' } });
  assert.deepEqual([one.look('a').color, one.around('a').borderColor], ['#00ff00', '#008000']);
});

test('a length that is there on a condition leaves the width of the class', needsKit, async () => {
  const files = withCss('export function App({ w }: { w?: number }) { return <div className="c" style={{ width: w === undefined ? undefined : `${w}px` }}><p>a</p></div>; }');
  assert.equal((await shown(files)).around('a').width, 10);
  assert.equal((await shown(files, { props: { w: 40 } })).around('a').width, 40);
  // a zero is a width, and not nothing
  assert.equal((await shown(files, { props: { w: 0 } })).around('a').width, 0);
});

test('a value that is always given is written as it is', needsKit, async () => {
  const page = await shown(withCss('export function App({ tone }: { tone: string }) { return <p className="c" style={{ color: tone }}>a</p>; }'), { props: { tone: '#00ff00' } });
  assert.equal(page.look('a').color, '#00ff00');
  assert.doesNotMatch(page.code, /tone \?\?|tone !==/);
});

test('a mix has the dark side of light-dark() in it on a dark phone, known now or when it runs', needsKit, async () => {
  const files = withCss("export function App({ tone }: { tone?: string }) { return <div className=\"c\" style={{ '--tone': tone } as CSSProperties}><p className=\"in\">a</p></div>; }", '.c { color-scheme: light dark; --tone: #ff0000; } .in { color: color-mix(in srgb, var(--tone) 50%, light-dark(#ffffff, #000000)); }');
  const colour = async (scheme: 'light' | 'dark', tone?: string): Promise<unknown> => (await shown(files, { props: tone ? { tone } : {}, phone: { colorScheme: scheme } })).look('a').color;
  assert.deepEqual([await colour('light'), await colour('dark')], ['#ff8080', '#800000']);
  assert.deepEqual([await colour('light', '#0000ff'), await colour('dark', '#0000ff')], ['#8080ff', '#000080']);
});

test('a form that comes in with an animation moves as any other box', needsKit, async () => {
  const screen = await moving(`import './f.css';
export function T() { return <form data-testid="form" className="in"><input aria-label="Name" /></form>; }`, {}, { 'f.css': '@keyframes in { from { opacity: 0 } to { opacity: 1 } } .in { animation: in 1000ms linear both; }' });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  await screen.advance(500);
  const half = Number(screen.at('form', 'opacity'));
  assert.ok(half > 0.4 && half < 0.6, `half way it is half there, and not ${half}`);
  await screen.advance(700);
  assert.equal(screen.at('form', 'opacity'), 1);
});
