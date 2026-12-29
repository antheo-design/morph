import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type Screen } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** `opacity` on words in a sentence: a Text inside a Text cannot be seen through on a phone, its colour can. */

async function draw(source: string, props: Record<string, unknown> = {}): Promise<{ screen: Screen; loud: string[] }> {
  const { files, diagnostics } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity === 'error').map((f) => f.message), []);
  return { screen: await render(files, { entry: 'src.tsx', props }), loud: diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message) };
}

const styleOf = (screen: Screen, words: string): Record<string, unknown> => {
  const found = screen.findAll({ type: 'Text' }).filter((text) => text.text === words).at(-1);
  assert.ok(found, `no text "${words}"`);
  return found.style as Record<string, unknown>;
};

test('the colour of half seen-through words lets half through, and so does what is behind them', needsKit, async () => {
  const { screen, loud } = await draw(`
    export function Note() {
      return <p className="text-[#102030]">Read <span className="bg-[#ff0000] opacity-50">this</span> now</p>;
    }`);
  assert.deepEqual(loud, []);
  assert.equal(styleOf(screen, 'this')['color'], 'rgba(16, 32, 48, 0.5)');
  assert.equal(styleOf(screen, 'this')['backgroundColor'], 'rgba(255, 0, 0, 0.5)');
  await screen.unmount();
});

test('words within such words are seen through as far as both say, and a sentence of its own keeps its opacity', needsKit, async () => {
  const { screen, loud } = await draw(`
    export function Note() {
      return (
        <p className="text-[#102030] opacity-80">
          Read <span className="opacity-50">all <b className="text-[#ff0000] opacity-50">this</b></span> now
        </p>
      );
    }`);
  assert.deepEqual(loud, []);
  assert.equal(styleOf(screen, 'this')['color'], 'rgba(255, 0, 0, 0.25)');
  assert.equal(styleOf(screen, 'Read all this now')['opacity'], 0.8);
  assert.equal(styleOf(screen, 'Read all this now')['color'], '#102030');
  await screen.unmount();
});

test('it follows state', needsKit, async () => {
  const { screen, loud } = await draw(
    `
    export function Note({ done }: { done: boolean }) {
      return <p className="text-[#102030]">Read <span className={done ? 'opacity-40' : ''}>this</span> now</p>;
    }`,
    { done: true },
  );
  assert.deepEqual(loud, []);
  assert.equal(styleOf(screen, 'this')['color'], 'rgba(16, 32, 48, 0.4)');
  await screen.update({ done: false });
  assert.ok([undefined, '#102030'].includes(styleOf(screen, 'this')['color'] as string | undefined));
  await screen.unmount();
});

test('an opacity that is only known when it runs is told', needsKit, async () => {
  const { diagnostics } = await toNative(
    { 'src.tsx': `export function Note({ far }: { far: number }) { return <p className="text-[#102030]">Read <span style={{ opacity: far }}>this</span> now</p>; }` },
    'src.tsx',
    { webViews: false },
  );
  assert.ok(diagnostics.some((d) => d.severity === 'warning' && /cannot be seen through/.test(d.message)), diagnostics.map((d) => d.message).join('\n'));
});
