import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { converted } from './converted.js';
import { moving, near } from './moving.js';

/** Elements that code makes with `document.createElement`, puts into one of its own and takes out again. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const FLAKES = `import { useRef } from 'react';
const TONES = ['red', 'blue'];
export default function Coat() {
  const box = useRef<SVGSVGElement>(null);
  const scratch = (n: number) => {
    const svg = box.current;
    if (!svg) return;
    for (let i = 0; i < n; i++) {
      const flake = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      flake.setAttribute('width', (1.5 + i).toFixed(1));
      flake.setAttribute('height', '2');
      flake.setAttribute('fill', TONES[i % 2]);
      svg.appendChild(flake);
      flake.animate([{ transform: \`translate(\${10 * i}px, 0px) rotate(0deg)\`, opacity: 1 }, { transform: \`translate(\${10 * i}px, 20px) rotate(90deg)\`, opacity: 0 }], { duration: 600 }).onfinish = () => flake.remove();
    }
  };
  return <div data-testid="coat" onClick={() => scratch(2)}><svg ref={box} viewBox="0 0 10 10" width={10} height={10}><circle cx={5} cy={5} r={5} /></svg></div>;
}`;

test('shapes that code makes fly out of a drawing and are gone when they have landed', needsKit, async () => {
  const screen = await moving(FLAKES);
  assert.deepEqual(errors(screen), []);
  const flakes = (): Record<string, unknown>[] => screen.findAll({ type: 'Rect' }).map((e) => e.props);
  assert.deepEqual(flakes(), []);
  await screen.press({ testID: 'coat' });
  assert.deepEqual(flakes().map((p) => [p['width'], p['height'], p['fill']]), [['1.5', '2', 'red'], ['2.5', '2', 'blue']]);
  await screen.advance(300);
  const [, second] = flakes();
  const matrix = second?.['matrix'] as number[];
  assert.equal(Math.round(matrix[4] ?? 0), 10);
  near(matrix[5], 11, 2, 'the way down');
  assert.ok(Number(second?.['opacity']) < 0.5 && Number(second?.['opacity']) > 0);
  await screen.advance(400);
  assert.deepEqual(flakes(), []);
  await screen.unmount();
});

const RIPPLE = `import type { PointerEvent } from 'react';
import './ripple.css';
export default function Press() {
  const ripple = (e: PointerEvent<HTMLButtonElement>) => {
    const button = e.currentTarget;
    const size = button.offsetWidth;
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.setAttribute('data-testid', 'dot');
    dot.style.cssText = \`position:absolute;left:\${size / 2}px;top:4px;opacity:0.5\`;
    dot.textContent = 'x' + size;
    button.appendChild(dot);
    setTimeout(() => dot.remove(), 300);
  };
  return <button data-testid="press" className="press" onPointerDown={ripple}><b>Save</b></button>;
}`;
const CSS = '.press { position: relative; color: rgb(1, 2, 3); padding: 8px } .press .dot { width: 12px; height: 12px; border-radius: 50%; background: red }';

test('a ripple gets the styles of its class in the button it is put into', needsKit, async () => {
  const screen = await moving(RIPPLE, {}, { 'ripple.css': CSS });
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.findAll({ testID: 'dot' }).length, 0);
  await screen.press({ testID: 'press' });
  const [dot] = screen.findAll({ testID: 'dot' });
  assert.ok(dot, screen.print());
  assert.deepEqual([dot.style['position'], dot.style['top'], dot.style['width'], dot.style['backgroundColor'], dot.style['opacity']], ['absolute', 4, 12, '#ff0000', 0.5]);
  assert.match(screen.print(), /x\d+/);
  await screen.advance(400);
  assert.equal(screen.findAll({ testID: 'dot' }).length, 0);
});

const BLOOM = `import { useRef } from 'react';
export default function Bloom() {
  const box = useRef<HTMLDivElement>(null);
  const bloom = () => {
    const flower = document.createElement('div');
    flower.dataset.testid = 'flower';
    Object.assign(flower.style, { position: 'absolute', left: '10px' });
    for (let i = 0; i < 3; i++) {
      const petal = document.createElement('span');
      petal.setAttribute('data-testid', 'petal');
      petal.style.background = i ? 'pink' : 'red';
      petal.style.width = \`\${i + 2}px\`;
      flower.append(petal);
      petal.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: 'forwards' });
    }
    box.current?.append(flower);
    const all: HTMLElement[] = [];
    all.push(flower);
    window.setTimeout(() => all.forEach((one) => one.remove()), 600);
  };
  return <div ref={box} data-testid="box" onClick={bloom} />;
}`;

test('elements put into one that code made as well show in it', needsKit, async () => {
  const screen = await moving(BLOOM);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'box' });
  assert.equal(screen.findAll({ testID: 'flower' }).length, 1);
  assert.deepEqual(screen.findAll({ testID: 'petal' }).map((e) => [e.style['width'], e.style['backgroundColor']]), [[2, 'red'], [3, 'pink'], [4, 'pink']]);
  await screen.advance(150);
  assert.deepEqual(screen.findAll({ testID: 'petal' }).map((e) => e.style['opacity']), [0, 0, 0]);
  await screen.advance(500);
  assert.equal(screen.findAll({ testID: 'flower' }).length, 0);
});

const CONFETTI = `import './confetti.css';
export default function Party() {
  function throwIt() {
    const bit = document.createElement('div');
    bit.classList.add('bit');
    bit.style.setProperty('--turn', '40deg');
    bit.style.left = window.innerWidth / 2 + 'px';
    bit.setAttribute('data-testid', 'bit');
    document.body.appendChild(bit);
    bit.addEventListener('animationend', () => { bit.parentNode?.removeChild(bit); }, { once: true });
  }
  return <main><button data-testid="throw" onClick={throwIt}>Throw</button></main>;
}`;
const FALL = '@keyframes fall { to { transform: translateY(80px) rotate(var(--turn)); opacity: 0 } } .bit { position: fixed; top: 0; width: 6px; height: 6px; background: gold; animation: fall 500ms ease-in forwards }';

test('what is put into the page stands over the screen until its animation ends', needsKit, async () => {
  const screen = await moving(CONFETTI, {}, { 'confetti.css': FALL });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info' && d.code !== 'native-overlay'), []);
  await screen.press({ testID: 'throw' });
  const [bit] = screen.findAll({ testID: 'bit' });
  assert.ok(bit, screen.print());
  assert.deepEqual([bit.style['position'], bit.style['left'], bit.style['backgroundColor'], (bit.style['animationName'] as unknown) !== undefined], ['absolute', 195, '#ffd700', true]);
  await screen.advance(700);
  assert.equal(screen.findAll({ testID: 'bit' }).length, 0);
});

const FLY = `import { useRef, useState } from 'react';
import './fly.css';
export default function Fly() {
  const list = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState([{ id: 'a b', on: true }]);
  const go = () => {
    const face = list.current?.querySelector<HTMLElement>(\`[data-id="\${CSS.escape('a b')}"] .face\`);
    if (!face) return;
    const copies: HTMLElement[] = [];
    const to = face.getBoundingClientRect();
    const fly = face.cloneNode(true) as HTMLElement;
    fly.classList.add('fly');
    fly.style.left = \`\${to.left + 26}px\`;
    fly.style.visibility = 'visible';
    document.body.appendChild(fly);
    copies.push(fly);
    fly.animate([{ transform: 'translate(0, 0)' }, { transform: 'translate(40px, 0)' }], { duration: 300, fill: 'both' }).onfinish = () => {
      face.style.visibility = '';
      copies.forEach((c) => c.remove());
      setAll((now) => now.map((one) => ({ ...one, on: true })));
    };
  };
  return <section><ul ref={list}>{all.map((one) => <li key={one.id} data-id={one.id}><span className="face" data-testid="face" style={{ visibility: 'hidden' }}><b>{one.id}</b></span></li>)}</ul><button data-testid="go" onClick={go}>Go</button></section>;
}`;
const FACE = '.face { display: grid; width: 32px; height: 32px; margin: 4px; border-radius: 50%; background: teal; color: white } .fly { position: fixed; z-index: 9; pointer-events: none }';

test('a copy of an element flies over the page while the element itself is hidden', needsKit, async () => {
  const screen = await moving(FLY, {}, { 'fly.css': FACE });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info' && d.code !== 'native-overlay'), []);
  const faces = (): Record<string, unknown>[] => screen.findAll({ type: 'View' }).filter((e) => e.style['backgroundColor'] === '#008080').map((e) => e.style);
  assert.deepEqual(faces().map((s) => s['opacity']), [0]);
  await screen.press({ testID: 'go' });
  await screen.advance(100);
  assert.deepEqual(faces().map((s) => [s['opacity'], s['width'], s['borderRadius'], s['margin'] ?? s['marginLeft']]), [[0, 32, '50%', 4], [undefined, 32, '50%', undefined]], screen.print());
  assert.equal(screen.text().split('a b').length, 3);
  const [box] = screen.findAll({ type: 'View' }).filter((e) => e.style['left'] !== undefined && Array.isArray(e.style['transform']) && e.style['transform'].length);
  assert.ok(box, screen.print());
  await screen.advance(400);
  assert.equal(faces().length, 1);
  assert.notEqual(faces()[0]?.['opacity'], 0);
});

test('an element of which something else is asked is left, and said', async () => {
  const c = await converted(`import { useRef } from 'react';
export default function A({ html }: { html: string }) {
  const box = useRef<HTMLDivElement>(null);
  const add = () => { const el = document.createElement('div'); el.innerHTML = html; box.current?.appendChild(el); };
  return <div ref={box} onClick={add} />;
}`);
  assert.ok(c.diagnostics.some((d) => d.severity === 'error' && /appendChild|innerHTML/.test(d.message)), JSON.stringify(c.diagnostics));
});

test('what is written for them has the types of a phone', needsKit, async () => {
  for (const code of [FLAKES, BLOOM, CONFETTI, FLY]) {
    const { files } = await toNative({ 'src.tsx': code }, 'src.tsx', { webViews: false });
    assert.deepEqual(checkNative(files, { types: true }).findings, []);
  }
});
