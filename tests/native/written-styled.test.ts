import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { lines } from './library-app.js';
import { textsOf } from './shown.js';

/** styled-components and Emotion: the styles they make while the app runs, as classes of the components that wear them. */

const phone = async (files: Record<string, string>) => {
  const { files: out, diagnostics } = await toNative(files, 'App.tsx', { webViews: false });
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info ')), []);
  return render(out, { entry: 'App.tsx', component: 'App' });
};

const PARTS = `import styled, { css } from 'styled-components';
export const sizes = { radius: 8 };
export const row = css\`
  display: flex;
  gap: \${sizes.radius}px;
\`;
const tones = { good: { ink: '#00aa00' }, bad: { ink: '#aa0000' } };
export const Pill = styled.span<{ $tone: 'good' | 'bad' }>\`color: \${(p) => tones[p.$tone].ink}; font-size: 12px;\`;
export const Button = styled.button.attrs({ type: 'button' })<{ $primary?: boolean; size?: 'sm' | 'lg'; $width?: number }>\`
  \${row}
  /* the space follows the size; so does nothing else */
  padding: \${({ size = 'sm' }) => SPACE[size]} 16px;
  border: 1px solid \${({ theme }) => theme.colors.ink};
  background: \${(p) => (p.$primary ? '#111111' : 'transparent')};
  color: \${(p) => (p.$primary ? 'white' : p.theme.colors.ink)};
  width: \${(p) => p.$width ?? 120}px;
  \${(p) => p.$primary && css\`border-radius: \${sizes.radius}px;\`}
  &:disabled { opacity: 0.5; }
  span { font-weight: 700; }
\`;
const SPACE = { sm: '4px', lg: '12px' };
`;

test('styled components wear what their props, their theme and other styles say', needsKit, async () => {
  const screen = await phone({
    'parts.tsx': PARTS,
    'App.tsx': `import { useState } from 'react';
import styled, { ThemeProvider, useTheme } from 'styled-components';
import { Button, Pill } from './parts';
const Big = styled(Button)\`padding: 20px; font-size: 24px;\`;
const Title = styled.h2({ margin: 0, fontSize: 20 });
const Name = () => <p>{(useTheme() as { name: string }).name}</p>;
const themes = { day: { name: 'day', colors: { ink: '#112233' } }, night: { name: 'night', colors: { ink: '#ddeeff' } } };
export function App() {
  const [at, setAt] = useState<'day' | 'night'>('day');
  return <ThemeProvider theme={themes[at]}><Title>Votes</Title><Name /><Button $primary size="lg" onClick={() => setAt('night')}><span>Vote</span></Button><Button disabled $width={80}>Off</Button><Big as="a" href="https://example.com">About</Big><Pill $tone="good">fine</Pill></ThemeProvider>;
}`,
  });
  const word = (words: string, name: string): unknown => textsOf(screen, words)[0]?.[name];
  const box = (name: string): unknown[] => ['paddingVertical', 'borderColor', 'backgroundColor', 'width', 'borderRadius', 'opacity'].map((one) => screen.get({ name }).style[one]);
  assert.deepEqual([word('Votes', 'fontSize'), word('Vote', 'color'), word('Vote', 'fontWeight'), word('Off', 'color'), word('fine', 'color')], [20, '#ffffff', '700', '#112233', '#00aa00']);
  assert.deepEqual(box('Vote'), [12, '#112233', '#111111', 120, 8, undefined]);
  assert.deepEqual(box('Off').slice(0, 4), [4, '#112233', undefined, 80]);
  assert.equal(box('Off')[5], 0.5);
  // drawn as a link, it keeps the styles of both
  const link = screen.get({ role: 'link', name: 'About' }).style;
  assert.deepEqual([link['paddingTop'], link['borderColor'], word('About', 'fontSize'), word('About', 'color')], [20, '#112233', 24, '#112233']);
  await screen.press('Vote');
  assert.deepEqual([word('Off', 'color'), box('Off')[1], word('night', 'fontSize') !== undefined], ['#ddeeff', '#ddeeff', true]);
  await screen.unmount();
});

test("Emotion's styled objects and css prop", needsKit, async () => {
  const screen = await phone({
    'App.tsx': `/** @jsxImportSource @emotion/react */
import styled from '@emotion/styled';
import { css, keyframes } from '@emotion/react';
const spin = keyframes\`from { transform: rotate(0deg); } to { transform: rotate(360deg); }\`;
const Card = styled('div')<{ wide?: boolean }>(({ wide }) => ({ padding: 12, width: wide ? 300 : 200, '&:active': { opacity: 0.8 } }));
const base = css({ color: '#123456', fontSize: 18 });
const loud = css\`font-weight: 700;\`;
export function App() {
  const isNew = true;
  return <Card wide data-testid="card"><p css={[base, isNew && loud]}>New</p><p css={base}>Old</p><i css={css\`animation: \${spin} 1s linear infinite;\`} /></Card>;
}`,
  });
  assert.deepEqual(['New', 'Old'].map((one) => textsOf(screen, one)[0]).map((style) => [style?.['color'], style?.['fontSize'], style?.['fontWeight']]), [['#123456', 18, '700'], ['#123456', 18, undefined]]);
  const card = screen.get({ testID: 'card' }).style;
  assert.deepEqual([card['width'], card['padding']], [300, 12]);
  await screen.unmount();
});

test('styles that are worked out in a way nobody can read are left to the package, which is told', async () => {
  const { diagnostics } = await toNative({
    'App.tsx': `import styled from 'styled-components';
import { make } from './make';
const Box = styled.div\`\${make('4px')}\`;
export const App = () => <Box>one</Box>;`,
    'make.ts': `export const make = (size: string) => { const all = ['padding', 'margin']; return all.map((name) => name + ': ' + size).join(';'); };`,
  }, 'App.tsx', { webViews: false });
  assert.ok(lines(diagnostics).some((one) => /styled-components/.test(one) && !one.startsWith('info')), lines(diagnostics).join('\n'));
});

test('the one theme of an app is known, with its functions, its types and the defaults of a component', needsKit, async () => {
  const { files, diagnostics } = await toNative({
    'App.tsx': `import styled, { createGlobalStyle, ThemeProvider, DefaultTheme } from 'styled-components';
declare module 'styled-components' { export interface DefaultTheme { bg: string; space: (n: number) => string; } }
const light: DefaultTheme = { bg: '#fafafa', space: (n) => \`\${n * 4}px\` };
const Page = createGlobalStyle\`body { margin: 0; background: \${({ theme }) => theme.bg}; }\`;
const Wrapper = styled.main\`padding: \${({ theme }) => theme.space(4)}; > * + * { margin-top: 12px; }\`;
const Input = styled.input.attrs((props) => ({ type: props.type || 'email', className: 'field' }))\`border: 1px solid #ccc; &.field { height: 40px; }\`;
const Tag = styled.p<{ tone?: 'calm' | 'loud'; done: boolean }>\`
  color: \${(p) => (p.tone === 'loud' ? '#ff0000' : '#00ff00')};
  text-decoration: \${({ done }) => (done ? 'line-through' : 'none')};
  & + & { border-top: 1px solid #eee; }
\`;
Tag.defaultProps = { tone: 'loud' };
export function App() { return <ThemeProvider theme={light}><Page /><Wrapper data-testid="page"><Input aria-label="mail" /><Tag done>One</Tag><Tag done={false} tone="calm">Two</Tag></Wrapper></ThemeProvider>; }`,
  }, 'App.tsx', { webViews: false });
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info ')), []);
  const screen = await render(files, { entry: 'App.tsx', component: 'App' });
  const [one, two] = ['One', 'Two'].map((words) => textsOf(screen, words)[0]);
  assert.deepEqual([one?.['color'], one?.['textDecorationLine'], one?.['borderTopWidth']], ['#ff0000', 'line-through', undefined]);
  assert.deepEqual([two?.['color'], two?.['borderTopWidth']], ['#00ff00', 1]);
  assert.deepEqual([screen.get({ testID: 'page' }).style['padding'], screen.get({ name: 'mail' }).style['height'], screen.get({ name: 'mail' }).props['inputMode']], [16, 40, 'email']);
  await screen.unmount();
});

test('a style for the whole page that only running tells is said to be left out', async () => {
  const { diagnostics } = await toNative({
    'App.tsx': `import { useState } from 'react';
import { createGlobalStyle, ThemeProvider } from 'styled-components';
const [light, dark] = [{ bg: '#fff' }, { bg: '#000' }];
const Page = createGlobalStyle\`body { background: \${({ theme }) => theme.bg}; }\`;
export function App() { const [on, set] = useState(false); return <ThemeProvider theme={on ? dark : light}><Page /><button onClick={() => set(!on)}>Turn</button></ThemeProvider>; }`,
  }, 'App.tsx', { webViews: false });
  assert.deepEqual(lines(diagnostics).filter((one) => !one.startsWith('info ')).length, 1);
  assert.match(lines(diagnostics).join('\n'), /warning 4 body background: /);
});
