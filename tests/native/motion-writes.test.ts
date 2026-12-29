import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving } from './moving.js';

/** Animation by hand: code that writes to the style of a node through its ref. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

test('a loop of requestAnimationFrame moves the view it wrote to, and stops with the component', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
  export default function Marquee() {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
      let frame = 0;
      const began = performance.now();
      const loop = (now: number) => {
        if (ref.current) ref.current.style.transform = \`translate3d(\${-((now - began) / 10) % 200}px, 0, 0) rotate(0.25turn)\`;
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(frame);
    }, []);
    return <div className="overflow-hidden"><div ref={ref} data-testid="row" className="flex w-40">Hello</div></div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.match(screen.code, /writeStyle\(ref\.current, \{/);
  await screen.advance(500);
  const x = Number(screen.at('row', 'translateX'));
  assert.ok(x < -45 && x > -51, `after half a second it is ${x} points along`);
  assert.equal(screen.at('row', 'rotate'), '90deg');
  assert.equal(screen.at('row', 'width'), 160);
  await screen.unmount();
});

test('what is written stays when the component is drawn again, until it says something else itself', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Bar({ wide = false }: { wide?: boolean }) {
    const bar = useRef<HTMLDivElement>(null);
    const [count, setCount] = useState(0);
    const fill = () => { const el = bar.current; if (!el) return; Object.assign(el.style, { opacity: '0.5', width: \`\${20 * 2}px\` }); setCount(count + 1); };
    return <div><button data-testid="go" onClick={fill}>{count}</button><div ref={bar} data-testid="bar" className="h-2" style={{ width: wide ? 90 : 10, opacity: 1 }} /></div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.at('bar', 'width'), 10);
  await screen.press({ testID: 'go' });
  assert.deepEqual([screen.at('bar', 'width'), screen.at('bar', 'opacity')], [40, 0.5]);
  await screen.update({ wide: true });
  assert.deepEqual([screen.at('bar', 'width'), screen.at('bar', 'opacity')], [90, 0.5]);
});

test('a text that is only known when it runs is read there, and one that no phone understands is not written, and is said', needsKit, async () => {
  const { diagnostics, text } = await toNative({
    'src.tsx': `import { useEffect, useRef } from 'react';
export function A({ to }: { to: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.transform = to;
    el.style.width = 'calc(100% - 4px)';
    el.style.filter = 'url(#rough)';
    el.style.opacity = '';
  }, [to]);
  return <div ref={ref} className="bg-red-500" />;
}`,
  }, 'src.tsx', { webViews: false });
  assert.doesNotMatch(text('src.tsx'), /writeStyle/);
  // a text that is known goes into the element's own style (elements/hand.ts), where the look pass reads it; one that is
  // only known when it runs is read by the same rules then (native-runtime/element-written.ts)
  assert.match(text('src.tsx'), /writeCss\(el, \{\s*transform: to,?\s*\}\)/);
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => [d.severity, /filter: a filter that an SVG describes \(url\)/.test(d.message)]), [['warning', true]]);
});

test('a write that a transition eases goes through the component, whose transition takes it there, and the output holds up against the types', needsKit, async () => {
  const { files, diagnostics, text } = await toNative({
    'src.tsx': `import { useRef } from 'react';
export function A() {
  const ref = useRef<HTMLDivElement>(null);
  return <div><button onClick={() => { if (ref.current) ref.current.style.opacity = '0'; }}>Hide</button><div ref={ref} className="h-4 transition-opacity duration-300" /></div>;
}`,
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => [d.code, d.severity, d.line]), []);
  assert.match(text('src.tsx'), /transitionProperty: 'opacity'[\s\S]*write\(ref\.current, 'opacity', \[1, 0\]\)/);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

test('a place and a size that add points to a share are the share, and a margin of the points', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  const across = (f: number, handle: number) => \`calc(\${f.toFixed(3)} * (100% - \${handle}px) + \${handle / 2}px)\`;
  export default function Bar() {
    const fill = useRef<HTMLDivElement>(null);
    const knob = useRef<HTMLDivElement>(null);
    const to = (f: number) => {
      fill.current!.style.width = across(f, 20);
      knob.current!.style.left = \`calc(\${f * 100}% - 8px)\`;
    };
    const plain = () => { fill.current!.style.width = '30px'; knob.current!.style.left = '12px'; };
    return <div style={{ position: 'relative', width: 200, height: 20 }}>
      <div ref={fill} data-testid="fill" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, background: 'red' }} />
      <div ref={knob} data-testid="knob" style={{ position: 'absolute', top: 0, width: 16, height: 16 }} />
      <button data-testid="to" onClick={() => to(0.25)}>To</button>
      <button data-testid="plain" onClick={plain}>Plain</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const is = (one: string, names: string[]): unknown[] => names.map((name) => screen.at(one, name));
  await screen.press({ testID: 'to' });
  // 25% of 200 less 5 and 10 more is 55 wide; the end of it is at 75% and 5 points further
  assert.deepEqual(is('fill', ['width', 'right', 'marginRight']), [undefined, '75%', -5]);
  assert.deepEqual(is('knob', ['left', 'marginLeft']), ['25%', -8]);
  await screen.press({ testID: 'plain' });
  assert.equal(screen.at('fill', 'width'), 30);
  assert.ok(!screen.at('fill', 'right') && !screen.at('fill', 'marginRight'));
  assert.deepEqual(is('knob', ['left', 'marginLeft']).map((one) => one ?? 0), [12, 0]);
});

test('such a sum is told where the element stands in the flow; with a margin of its own, or no known start, its markup says it', async () => {
  const said = async (style: string, name: string): Promise<number> => (await toNative({ 'src.tsx': `import { useRef } from 'react';
  export function A({ p }: { p: number }) { const el = useRef<HTMLDivElement>(null); return <div onClick={() => { el.current!.style.${name} = \`calc(\${p}% - 8px)\`; }}><div ref={el} style={{ ${style} }} /></div>; }` }, 'src.tsx', { webViews: false })).diagnostics.filter((d) => d.severity !== 'info').length;
  assert.deepEqual([await said("position: 'relative'", 'left'), await said("position: 'absolute', marginLeft: 4", 'left'), await said("position: 'absolute'", 'width'), await said("position: 'absolute', left: 0", 'width')], [1, 0, 0, 0]);
});
