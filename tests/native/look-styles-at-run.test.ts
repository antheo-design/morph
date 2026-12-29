import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withVariables } from '../../src/targets/native/style-holes.js';
import { needsKit } from '../native.js';
import { looked } from './looked.js';
import { shown } from './shown.js';

test('a value in a <style> that is known when it runs reaches the elements the rules are for', needsKit, async () => {
  const source = `
export function App({ share, edge = 'red', soft = 0.5 }: { share: number; edge?: string; soft?: number }) {
  const css = \`.bar { width: \${share}%; margin-left: -\${share / 10}px; opacity: \${soft} } .bar > .in { border: 2px solid \${edge}; transform: translateX(calc(\${share}px + 4px)) }\`;
  return (
    <section>
      <style>{css}</style>
      <div className="bar" data-testid="bar"><i className="in" data-testid="in">x</i></div>
    </section>
  );
}`;
  const { screen, said } = await shown(source, { props: { share: 40 } });
  assert.deepEqual(said, []);
  const style = (id: string, name: string): unknown => screen.find({ testID: id })?.style[name];
  assert.deepEqual([style('bar', 'width'), style('bar', 'marginLeft'), style('bar', 'opacity'), style('in', 'borderColor')], ['40%', -4, 0.5, 'red']);
  await screen.update({ share: 80, edge: '#00f', soft: 1 });
  assert.deepEqual([style('bar', 'width'), style('bar', 'marginLeft'), style('bar', 'opacity'), style('in', 'borderColor')], ['80%', -8, 1, '#00f']);
  await screen.unmount();
});

test('only a value becomes a variable', () => {
  const made = (...pieces: Parameters<typeof withVariables>[0]): string | null => withVariables(pieces, 0)?.css ?? null;
  const x = { type: 'Identifier', name: 'x' } as Parameters<typeof withVariables>[0][number];
  assert.equal(made('.a { width: calc(100% - ', x, 'px); height: ', x, 'px }'), '.a { width: calc(100% - var(--style-0)); height: var(--style-0) }');
  assert.equal(made('.a::before { content: "', x, ' left"; background: url(/img/', x, '.png) }'), '.a::before { content: var(--style-0); background: var(--style-1) }');
  assert.equal(made('@media (width > 9px) { .a { animation: spin ', x, 's linear } }'), '@media (width > 9px) { .a { animation: spin var(--style-0) linear } }');
  assert.equal(made('@keyframes k { to { opacity: ', x, '; } }'), '@keyframes k { to { opacity: var(--style-0); } }');
  for (const pieces of [[x], ['.a', x, ' { color: red }'], ['.a:', x, ' { color: red }'], ['.a { ', x, ': red }'], ['.a { ', x, ' }'], ['@media (width > ', x, 'px) { .a { top: 0 } }'], ['.a { animation: ', x, ' 1s }'], ['.a { animation-name: ', x, ' }'], ['@keyframes ', x, ' { to { top: 0 } }']]) assert.equal(made(...pieces), null, String(pieces));
});

test('a text with a hook in it keeps its name in a style: a hook runs once, at the top of its component', async () => {
  const { code } = await looked(`import { useId, type ReactNode } from 'react';
function Frame({ children }: { children: (on: boolean) => ReactNode }) { return <section>{children(true)}</section>; }
export function Goo({ on }: { on: boolean }) {
  const id = \`goo-\${useId()}\`;
  const wide = \`\${Math.random() * 90}px\`;
  return <Frame>{(open) => <div style={{ filter: on && open ? \`url(#\${id})\` : undefined, width: wide }}><hr /></div>}</Frame>;
}`);
  assert.equal(code.match(/useId\(\)/g)?.length, 1);
  assert.equal(code.match(/Math\.random\(\)/g)?.length, 1);
});

test('what a call settles by its arguments is written as what it comes to', async () => {
  const { code } = await looked(`const wide = (own: number | undefined, or: number) => own ?? or;
const edge = (own?: number, other?: string) => ({ paddingTop: wide(own, other ? 1 : 0), marginTop: other && 3 });
export function Box({ own }: { own?: number }) { return <main><div style={edge(own, 'red')}><hr /></div><div style={edge(own)}><hr /></div></main>; }`);
  assert.doesNotMatch(code, /'red'/);
  assert.match(code, /paddingTop: wide\(own, 1\)/);
  assert.match(code, /paddingTop: wide\(own, 0\)/);
});

test('a word that comes from a hook is asked for by its name, one by one', async () => {
  const { code, diagnostics } = await looked(`import { useSyncExternalStore } from 'react';
const useDir = () => useSyncExternalStore(() => () => {}, () => (location.search.includes('rtl') ? 'rtl' : 'ltr'), () => 'ltr');
export function Page() {
  const dir = useDir();
  return <main dir={dir} style={{ textAlign: dir === 'rtl' ? 'right' : 'left' }}>{dir}</main>;
}`);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.equal(code.match(/useDir\(\)/g)?.length, 1);
  assert.match(code, /dir === 'rtl'/);
  assert.match(code, /direction: 'rtl'/);
});
