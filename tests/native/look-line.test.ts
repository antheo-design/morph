import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moving, near } from './moving.js';

const CSS = `.draw { stroke-dasharray: 1; stroke-dashoffset: 1; animation: draw 600ms linear forwards; }
@keyframes draw { to { stroke-dashoffset: 0; } }
.fill { transition: stroke-dashoffset 300ms linear; }`;
const around = 2 * Math.PI * 8;

test('dashes said in shares of a line get the length the line has', async () => {
  const screen = await moving(`export function Ring({ value, d }: { value: number; d: string }) {
  return <svg viewBox="0 0 20 20">
    <circle cx="10" cy="10" r="8" pathLength={100} strokeDasharray={\`\${value} 100\`} stroke="red" />
    <path d={d} pathLength="4" strokeDasharray="1px, 3" strokeDashoffset={-1} stroke="red" />
    <path d={d} strokeDasharray="1 3" stroke="red" />
  </svg>;
}`, { props: { value: 25, d: 'M0 0L30 40' } });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  const [filled = 0, whole = 0] = String(screen.at({ type: 'Circle' }, 'strokeDasharray')).split(/[\s,]+/).map(Number);
  near(filled, around / 4, 0.01);
  near(whole, around, 0.01);
  assert.equal(screen.at({ type: 'Path' }, 'strokeDasharray'), '12.5, 37.5');
  assert.equal(screen.at({ type: 'Path' }, 'strokeDashoffset'), -12.5);
  assert.equal(screen.at({ type: 'Path' }, 'pathLength'), undefined);
  assert.equal(screen.at({ type: 'Path', at: 1 }, 'strokeDasharray'), '1 3', 'one without a pathLength stays as it is');
});

test('a tick that draws itself and a ring that fills move along the whole line', async () => {
  const screen = await moving(`import './line.css';
export function Tick({ value }: { value: number }) {
  return <svg viewBox="0 0 20 20">
    <path className="draw" d="M0 0L30 40" pathLength={1} stroke="red" />
    <circle className="fill" cx="10" cy="10" r="8" pathLength={100} strokeDasharray="100" strokeDashoffset={100 - value} stroke="red" />
  </svg>;
}`, { props: { value: 0 } }, { 'line.css': CSS });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  const [tick, ring] = [(): unknown => screen.at({ type: 'Path' }, 'strokeDashoffset'), (): unknown => screen.at({ type: 'Circle' }, 'strokeDashoffset')];
  near(tick(), 50, 0.5);
  await screen.advance(300);
  near(tick(), 25, 2);
  await screen.advance(400);
  near(tick(), 0, 0.01);
  near(ring(), around, 0.01);
  await screen.update({ value: 50 });
  await screen.advance(150);
  near(ring(), around * 0.75, 2);
  await screen.advance(300);
  near(ring(), around / 2, 0.01);
});

test('what cannot be measured is said', async () => {
  const { diagnostics } = await moving(`import { motion } from 'framer-motion';
const draw = { on: { strokeDashoffset: 0 }, off: { strokeDashoffset: 1 } };
export function Tick() { return <svg viewBox="0 0 20 20"><motion.path d="M0 0L30 40" pathLength={1} strokeDasharray="1" variants={draw} animate="on" /></svg>; }`);
  assert.match(diagnostics.filter((d) => d.severity === 'warning').map((d) => d.message).join('\n'), /pathLength is not read here, because Motion moves the dashes/);
});
