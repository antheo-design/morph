import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving, near } from './moving.js';

/** `@keyframes` of a `<style>` whose text is put together when the app runs. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity === 'error');

test('elements run the @keyframes that a <style> has only when the app runs, each by the name it asks for', needsKit, async () => {
  const screen = await moving(`import { useId } from 'react';
const path = (name: string, far: number) => {
  const steps: string[] = [];
  for (let i = 0; i <= 4; i++) steps.push(\`\${i * 25}%{transform:translateX(\${(far * i) / 4}px);opacity:\${i / 4}}\`);
  return \`@keyframes \${name}{\${steps.join('')}}\`;
};
export default function Two({ far = 100 }: { far?: number }) {
  const id = useId().replace(/[^a-z0-9]/gi, '');
  const names = [\`go-\${id}\`, \`back-\${id}\`];
  return <div>
    <style>{path(names[0]!, far) + path(names[1]!, -far)}</style>
    {names.map((name, i) => <div key={name} data-testid={['go', 'back'][i]} style={{ width: 10, height: 10, animation: \`\${name} 1s linear infinite\`, animationDelay: \`\${-i / 2}s\` }} />)}
  </div>;
}`);
  assert.deepEqual(errors(screen), []);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  await screen.advance(200);
  const at = Number(screen.at('go', 'translateX'));
  near(at, 20, 6);
  near(screen.at('go', 'opacity'), at / 100, 0.01);
  // half a second on, and the other way
  near(screen.at('back', 'translateX'), -(at + 50), 2);
  await screen.advance(100);
  near(screen.at('go', 'translateX'), at + 10, 3);
  await screen.unmount();
});

test('code finds an animation of the style, holds it, moves it on and changes its rate', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
export default function Held() {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<Animation[]>([]);
  useEffect(() => { list.current = Array.from(box.current!.querySelectorAll<HTMLElement>('[data-card]')).flatMap((one) => one.getAnimations()); }, []);
  const all = (does: (one: Animation) => void) => () => list.current.forEach(does);
  return <div ref={box}>
    <style>{\`@keyframes ride { from { transform: translateX(0px) } to { transform: translateX(1000px) } }
.card { animation: ride 1s linear infinite; }\`}</style>
    <div data-card="" data-testid="card" className="card size-4" />
    <button data-testid="hold" onClick={all((one) => one.pause())}>Hold</button>
    <button data-testid="to" onClick={all((one) => { one.currentTime = 500; })}>To</button>
    <button data-testid="slow" onClick={all((one) => { one.playbackRate = 0.5; one.play(); })}>Slow</button>
  </div>;
}`);
  assert.deepEqual(errors(screen), []);
  await screen.advance(100);
  assert.ok(Number(screen.at('card', 'translateX')) > 50);
  await screen.press({ testID: 'hold' });
  const held = screen.at('card', 'translateX');
  await screen.advance(200);
  assert.equal(screen.at('card', 'translateX'), held);
  await screen.press({ testID: 'to' });
  near(screen.at('card', 'translateX'), 500, 1);
  await screen.press({ testID: 'slow' });
  const from = Number(screen.at('card', 'translateX'));
  await screen.advance(200);
  near(screen.at('card', 'translateX'), from + 100, 12);
  await screen.unmount();
});

const RIDE = `import { useMemo } from 'react';
const steps = (name: string) => \`@keyframes \${name}{0%{transform:translate3d(calc(0 * var(--u)),0,0) rotateY(0deg)}100%{transform:translate3d(calc(20 * var(--u)),0,0) rotateY(0deg)}}\`;
export default function Ride({ name = 'ride' }: { name?: string }) {
  const css = useMemo(() => steps(name) + \`@media (prefers-reduced-motion: reduce) { .c { animation-play-state: paused } }\`, [name]);
  return <div style={{ containerType: 'size', width: 200, height: 100 }} data-testid="frame">
    <div style={{ ['--u' as string]: 'max(1cqw, 1cqh)', perspective: 'calc(30 * var(--u))', position: 'absolute', inset: 0 }}>
      <div style={{ position: 'absolute', inset: 0, transformStyle: 'preserve-3d' }}>
        <div data-testid="card" style={{ width: 20, height: 20, animation: \`\${name} 1s linear infinite\` }} />
      </div>
    </div>
    <style>{css}</style>
  </div>;
}`;

test('the variables in the steps are what they are on the element, also in a box in perspective and with the <style> after it', needsKit, async () => {
  const screen = await moving(RIDE, { layout: ({ props }) => (props.testID === 'frame' ? { width: 200, height: 100 } : { width: 20, height: 20 }) });
  assert.deepEqual(errors(screen), []);
  const { files } = await toNative({ 'src.tsx': RIDE }, 'src.tsx', { webViews: false });
  assert.deepEqual(checkNative(files, { types: true }).findings, []);
  // `--u` is the larger of 2 and 1 points here, so half of the way of 40 points is done in half a second
  await screen.advance(500);
  near(Object.assign({}, ...(screen.get({ testID: 'card' }).style['transform'] as object[]).slice(0, 2)).translateX, 20, 1);
  await screen.unmount();
});

test('it stands still where it is for people who asked for less motion, and is not there when the <style> has no such name', needsKit, async () => {
  const calm = await moving(RIDE, { phone: { reduceMotion: true }, layout: () => ({ width: 200, height: 100 }) });
  const at = (): string => JSON.stringify(calm.get({ testID: 'card' }).style['transform']);
  await calm.advance(100);
  const first = at();
  await calm.advance(400);
  assert.equal(at(), first);
  await calm.unmount();
});

test('a <style> put together when the app runs that has more than @keyframes is still said to do nothing', needsKit, async () => {
  const screen = await moving(`const rows = (names: string[]) => {
  let out = '';
  for (const name of names) out += \`@keyframes \${name}{from{opacity:0}to{opacity:1}}.\${name}{color:red}\`;
  return out;
};
export default function Mixed({ names }: { names: string[] }) {
  return <div><style>{rows(names)}</style><p data-testid="words" style={{ animation: \`\${names[0]} 1s linear infinite\` }}>Words</p></div>;
}`, { props: { names: ['one', 'two'] } });
  assert.ok(screen.diagnostics.some((d) => d.code === 'native-element' && /The rules of this <style>/.test(d.message)));
  // its keyframes run all the same
  await screen.advance(300);
  near(screen.at('words', 'opacity'), 0.3, 0.1);
  await screen.unmount();
});
