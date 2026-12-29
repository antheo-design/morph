import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NativeElement } from '../../src/native-check/render/index.js';
import { needsKit } from '../native.js';
import { moving, type Moving } from './moving.js';

/* A <style> in the markup whose rules are made while it runs: named by a useId, and there only at times. */

const said = (screen: Moving): string[] => screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

test('rules named by a useId reach the elements that have the name, and each time it is shown has values of its own', needsKit, async () => {
  const screen = await moving(`import { useId } from 'react';
function Bar({ name, share }: { name: string; share: number }) {
  const id = useId().replace(/:/g, '');
  const inner = \`fill-\${id}\`;
  return <div className={\`bar-\${id} flex\`}>
    <style>{\`.bar-\${id} { height: \${share * 2}px; } .bar-\${id} .\${inner} { width: \${share}%; background-color: #ff0000; }\`}</style>
    <div data-testid={name} className={inner} /><b data-testid={\`\${name}-id\`}>{inner}</b>
  </div>;
}
export default function Bars() { return <div><Bar name="a" share={20} /><Bar name="b" share={70} /></div>; }`);
  assert.deepEqual(said(screen), []);
  assert.deepEqual([screen.at('a', 'width'), screen.at('b', 'width'), screen.at('a', 'backgroundColor')], ['20%', '70%', '#ff0000']);
  // what the code itself does with the name stays: one for each
  assert.notEqual(screen.get({ testID: 'a-id' }).text, screen.get({ testID: 'b-id' }).text);
});

test('rules, and parts of a rule, that are there only at times', needsKit, async () => {
  const source = `export default function Card({ isWide = false, isPlain = false, glow = '' }: { isWide?: boolean; isPlain?: boolean; glow?: string }) {
  const lit = glow ? \`border-width: 2px; border-color: \${glow};\` : 'border-width: 1px;';
  return <div data-testid="card" className="card">
    <style>{\`
      .card { width: 100px; border-style: solid; \${isWide ? 'width: 300px; height: 40px;' : ''} \${lit} height: 50px; }
      \${isPlain ? '' : \`.card .title { color: #ff0000; \${isWide ? 'letter-spacing: 2px;' : ''} } @media (min-width: 10px) { .card .title { font-size: 30px; } }\`}
      .title { font-weight: 700; }
    \`}</style>
    <p data-testid="title" className="title">x</p>
  </div>;
}`;
  const screen = await moving(source);
  assert.deepEqual(said(screen), []);
  const card = (): unknown[] => ['width', 'height', 'borderWidth'].map((name) => screen.at('card', name));
  const title = (): unknown[] => ['color', 'fontSize', 'fontWeight', 'letterSpacing'].map((name) => screen.at('title', name));
  assert.deepEqual([card(), title()], [[100, 50, 1], ['#ff0000', 30, '700', undefined]]);
  // what comes after it in the rule still wins over it
  await screen.update({ isWide: true, glow: '#00ff00' });
  assert.deepEqual([card(), title(), screen.at('card', 'borderColor')], [[300, 50, 2], ['#ff0000', 30, '700', 2], '#00ff00']);
  await screen.update({ isPlain: true });
  assert.deepEqual(title(), ['#000000', 16, '700', undefined]);
});

test('a mirror image stands beside the box, upside down and fading as it does on the web', needsKit, async () => {
  const source = (style: string): string => `export default function A({ gap = 8 }: { gap?: number }) { return <div data-testid="photo" style={{ width: 100, height: 50, ${style} } as React.CSSProperties}><p>x</p></div>; }`;
  const screen = await moving(source('WebkitBoxReflect: `below ${gap}px linear-gradient(to bottom, transparent 45%, rgba(0, 0, 0, 0.4))`'));
  assert.deepEqual(said(screen), []);
  const [, picture] = screen.get({ testID: 'photo' }).children as NativeElement[];
  assert.deepEqual([picture?.style['top'], picture?.style['marginTop'], picture?.style['transform'], picture?.props['pointerEvents']], ['100%', 8, [{ scaleY: -1 }], 'none']);
  assert.match(JSON.stringify(picture?.children), /linear-gradient\(to bottom, transparent 45%, rgba\(0, 0, 0, 0\.4\)\)/);
  // a box that cuts off what is outside of it has no room for one, which is said
  const cut = await moving(source("overflow: 'hidden', WebkitBoxReflect: 'below 8px'"));
  assert.deepEqual(cut.diagnostics.filter((d) => d.severity === 'warning').map((d) => /-webkit-box-reflect/.test(d.message)), [true]);
});
