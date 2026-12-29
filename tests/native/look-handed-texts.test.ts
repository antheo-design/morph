import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { looked } from './looked.js';
import { moving } from './moving.js';

/** `<Drawing accent="var(--brand)" />`: a variable in a text that is handed on is looked up where it is written. */

const CSS = `.card { --brand: #ff0055; --size: 24px; --word: bold; } @media (prefers-color-scheme: dark) { .card { --brand: #00ff55; } } .card[data-tone='sea'] { --brand: #0055ff; }`;
const HEAD = `import type { ReactNode } from 'react';\nimport './a.css';
function Drawing({ accent, size = 10 }: { accent?: string; size?: number | string }) { return <svg viewBox="0 0 10 10" width={size} height={size}><path d="M0 0L5 5" style={{ fill: accent }}/></svg>; }
function Card({ tone, art }: { tone?: 'sea'; art: ReactNode }) { return <div className="card" data-tone={tone}>{art}</div>; }
const BRAND = 'var(--brand)';
const TONES = { main: 'var(--brand)', plain: '#111111' };
`;
const fill = async (body: string, options: object = {}): Promise<unknown> => {
  const screen = await moving(`${HEAD}export default function A() { ${body} }`, options, { 'a.css': CSS });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], body);
  return screen.at({ type: 'Path' }, 'fill');
};

test('a component is handed the colour a variable stands for, in the light and in the dark', needsKit, async () => {
  for (const body of [
    'return <div className="card"><Drawing accent="var(--brand)"/></div>;',
    'return <div className="card"><Drawing accent={BRAND}/></div>;',
    'const tone: "main" | "plain" = Date.now() > 0 ? "main" : "plain"; return <div className="card"><Drawing accent={TONES[tone]}/></div>;',
    'return <div className="card"><Drawing accent={Date.now() > 0 ? "var(--brand)" : "red"}/></div>;',
    // it stands in another component, which has the variable
    'return <Card art={<Drawing accent="var(--brand)"/>}/>;',
  ]) {
    assert.equal(await fill(body), '#ff0055', body);
    assert.equal(await fill(body, { phone: { colorScheme: 'dark' } }), '#00ff55', body);
  }
  assert.equal(await fill('return <Card tone="sea" art={<Drawing accent="var(--brand)"/>}/>;'), '#0055ff');
  assert.equal(await fill('return <div className="card"><Drawing accent="var(--none, #123456)"/></div>;'), '#123456');
});

test('the colours of a shape and of an icon are looked up as well, whether or not a class says one too', async () => {
  const { code, diagnostics } = await looked(`import { Star } from 'lucide-react';\nimport './a.css';
export const A = ({ on }: { on: boolean }) => <div className="card"><Star color="var(--brand)"/><svg viewBox="0 0 9 9"><path d="M0 0L5 5" stroke="var(--brand)" className="hover:stroke-red-500"/><stop stopColor={on ? 'var(--brand)' : '#ffffff'}/></svg></div>;`, { 'a.css': CSS });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.doesNotMatch(code, /var\(/);
  assert.equal(code.match(/#ff0055/g)?.length, 3);
});

test('a length is handed on as a number, and what is neither is told', async () => {
  const at = async (given: string) => looked(`${HEAD}export const A = () => <div className="card"><Drawing ${given}/></div>;`, { 'a.css': CSS });
  assert.match((await at('size="var(--size)"')).code, /size=\{24\}/);
  for (const given of ['accent="var(--word)"', 'size="var(--nowhere)"']) {
    const { code, diagnostics } = await at(given);
    assert.match(code, /var\(--/);
    assert.equal(diagnostics.filter((d) => d.severity === 'warning' && d.message.includes('hand the value itself over')).length, 1, given);
  }
});
