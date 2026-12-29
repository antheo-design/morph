import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { moving, type Moving } from './moving.js';
import { needsKit } from './shown.js';

const errors = ({ diagnostics }: Moving): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);
const styleOf = (one: NativeElement | undefined): Record<string, unknown> => (one?.style ?? {}) as Record<string, unknown>;

test('the @keyframes of a ::before and an ::after are played on the boxes that stand for them', needsKit, async () => {
  const screen = await moving(`export default function Dot() {
    return <div>
      <style>{\`
        .dot { position: relative; width: 10px; height: 10px; background: green; }
        .dot::after { content: ''; position: absolute; inset: 0; background: green; animation: ping 1s linear infinite; }
        .bar { position: relative; overflow: hidden; height: 20px; }
        .bar::before { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, transparent, white, transparent); animation: slide 2s linear infinite; }
        @keyframes ping { to { transform: scale(3); opacity: 0; } }
        @keyframes slide { from { transform: translateX(-100px); } to { transform: translateX(100px); } }
      \`}</style>
      <span data-testid="dot" className="dot" />
      <div data-testid="bar" className="bar" />
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const inside = (testID: string): Record<string, unknown> => styleOf(screen.get({ testID }).children.find((one): one is NativeElement => typeof one !== 'string'));
  await screen.advance(500);
  assert.deepEqual(inside('dot').transform, [{ scale: 2 }]);
  assert.equal(inside('dot').opacity, 0.5);
  assert.deepEqual(inside('bar').transform, [{ translateX: -50 }]);
  await screen.advance(1000);
  assert.deepEqual(inside('bar').transform, [{ translateX: 50 }]);
});

test('what a class changes on an ::after goes there in the time it says', needsKit, async () => {
  const screen = await moving(`import { useState } from 'react';
  export default function Tab() {
    const [on, setOn] = useState(false);
    return <button data-testid="tab" className={on ? 'tab on' : 'tab'} onClick={() => setOn(true)}>
      <style>{\`
        .tab { position: relative; }
        .tab::after { content: ''; position: absolute; left: 0; bottom: 0; width: 20px; height: 2px; background: black; opacity: 0; transition: opacity 1s linear, width 1s linear; }
        .tab.on::after { opacity: 1; width: 60px; }
      \`}</style>
      Tab
    </button>;
  }`);
  assert.deepEqual(errors(screen), []);
  const line = (): (unknown)[] => {
    const style = styleOf(screen.findAll({}).find((one) => styleOf(one).height === 2));
    return [style.opacity ?? 1, style.width];
  };
  assert.deepEqual(line(), [0, 20]);
  await screen.press({ testID: 'tab' });
  await screen.advance(400);
  const [opacity, width] = line() as number[];
  assert.ok((opacity ?? 0) > 0.2 && (opacity ?? 0) < 0.8, String(opacity));
  assert.ok((width ?? 0) > 28 && (width ?? 0) < 52, String(width));
  await screen.advance(1000);
  assert.deepEqual(line(), [1, 60]);
});

test('a mark that blinks in a line of words is said to stand still', async () => {
  const { diagnostics } = await toNative({ 'src.tsx': `export function Typed() {
    return <p className="typed">Hello<style>{\`.typed::after { content: '|'; animation: blink 1s steps(2) infinite; } @keyframes blink { to { opacity: 0; } }\`}</style></p>;
  }` }, 'src.tsx', { webViews: false });
  assert.equal(diagnostics.filter(({ code }) => code === 'native-still').length, 1);
});
