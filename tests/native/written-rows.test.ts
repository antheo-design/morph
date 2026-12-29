import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving } from './moving.js';

/** What code writes to the rows of a list, to markup a function inside the component makes, and to drawings. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

test('each row of a list that code finds by its class has what is written to it', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  export default function Wheel({ hours = [9, 10, 11] }: { hours?: number[] }) {
    const strip = useRef<HTMLDivElement>(null);
    const items = () => [...(strip.current?.querySelectorAll<HTMLElement>('.hour') ?? [])];
    const shade = () => { let i = 0; for (const item of items()) { const d = Math.min(1, i / 4); item.style.setProperty('--d', d.toFixed(2)); i++; } };
    return <div>
      <div ref={strip}>{hours.map((hour) => <p key={hour} data-testid={'h' + hour} className="hour" style={{ opacity: 'calc(1 - var(--d, 0))' }}>{hour}</p>)}</div>
      <button data-testid="shade" onClick={shade}>Shade</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const shown = (...hours: number[]): unknown[] => hours.map((hour) => screen.at(`h${hour}`, 'opacity') ?? 1);
  assert.deepEqual(shown(9, 10, 11), [1, 1, 1]);
  await screen.press({ testID: 'shade' });
  assert.deepEqual(shown(9, 10, 11), [1, 0.75, 0.5]);
  // a row keeps what was written to it, and one that comes later has nothing
  await screen.update({ hours: [11, 10, 12] });
  assert.deepEqual(shown(11, 10, 12), [0.5, 0.75, 1]);
});

test('elements that more than the file itself can make are not taken for all there are', async () => {
  const at = (extra: string): Promise<{ diagnostics: { severity: string }[] }> => moving(`import { useRef } from 'react';
  const LOOK = { row: ${extra} };
  export default function List() {
    const box = useRef<HTMLUListElement>(null);
    const mark = () => box.current?.querySelectorAll<HTMLElement>('.row').forEach((row) => row.style.setProperty('--d', '0.5'));
    return <button onClick={mark}><ul ref={box}><li className="row" style={{ opacity: 'var(--d, 1)' }}>a</li><li className={LOOK.row}>b</li></ul></button>;
  }`);
  assert.deepEqual(errors(await at("'line'")), []);
  assert.ok(errors(await at("'row wide'")).length > 0);
});

const LIGHTS = `import { useRef } from 'react';
export default function Lights({ tone = '#ff0000' }: { tone?: string }) {
  const glow = useRef<SVGSVGElement>(null);
  const line = useRef<SVGSVGElement>(null);
  const turn = (by: number) => {
    const o = by.toFixed(1);
    for (const layer of [glow.current, line.current]) { layer?.style.setProperty('--o', o); layer?.style.setProperty('--on', '0.5'); }
    glow.current?.style.setProperty('--flare', (by / 20).toFixed(2));
  };
  const ring = (soft: boolean) => (
    <svg ref={soft ? glow : line} data-testid={soft ? 'soft' : 'sharp'} width="20" height="20" style={{ opacity: soft ? 'calc(var(--on, 0) + var(--flare, 0))' : 'var(--on, 0)' }}>
      <circle cx="10" cy="10" r="8" stroke={soft ? \`color-mix(in srgb, \${tone} 50%, white)\` : tone} style={{ strokeDashoffset: 'calc(12px - var(--o, 0) * 1px)' }} />
    </svg>
  );
  return <button data-testid="turn" onClick={() => turn(5)}>{ring(true)}{ring(false)}</button>;
}`;

test('two drawings that one function of the component makes are each told what is written to them', needsKit, async () => {
  const screen = await moving(LIGHTS);
  assert.deepEqual(errors(screen), []);
  const seen = (): unknown[] => [screen.at('soft', 'opacity'), screen.at('sharp', 'opacity'), screen.at({ type: 'Circle' }, 'strokeDashoffset'), screen.at({ type: 'Circle', at: 1 }, 'strokeDashoffset')];
  assert.deepEqual(seen(), [0, 0, 12, 12]);
  await screen.press({ testID: 'turn' });
  assert.deepEqual(seen(), [0.75, 0.5, 7, 7]);
});

test('a colour that only CSS knows is read before a drawing gets it', needsKit, async () => {
  const screen = await moving(LIGHTS);
  assert.deepEqual([0, 1].map((at) => screen.at({ type: 'Circle', at }, 'stroke')), ['#ff8080', '#ff0000']);
});

test('a style that is put together of parts is written as it comes, whichever of them there are', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  export default function Photo({ blur = 0, name = 'took' as 'took' | 'lost' }: { blur?: number; name?: 'took' | 'lost' }) {
    const box = useRef<HTMLDivElement>(null);
    const develop = (by: number) => { box.current!.style.filter = \`contrast(\${(1 + by).toFixed(1)})\` + (blur > 0 ? \` blur(\${(blur * by).toFixed(1)}px)\` : ''); };
    return <div><div ref={box} data-testid="box" style={{ width: 10, height: 10 }} /><button data-testid="go" onClick={() => develop(0.5)}>go</button></div>;
  }`, { phone: { platform: 'android' } });
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  assert.match(JSON.stringify(screen.at('box', 'filter')), /1\.5/);
  assert.doesNotMatch(JSON.stringify(screen.at('box', 'filter')), /blur/);
  await screen.update({ blur: 4 });
  await screen.press({ testID: 'go' });
  assert.match(JSON.stringify(screen.at('box', 'filter')), /1\.5.*blur.*2/);
});

test('an attribute that styles hang on is read back by code as soon as it is written', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Fold({ start }: { start?: string }) {
    const box = useRef<HTMLDivElement>(null);
    const [read, setRead] = useState('');
    const turn = () => {
      const el = box.current;
      if (!el) return;
      const before = String(el.dataset.state);
      if (el.dataset.state === 'shut') el.dataset.state = 'open';
      else el.dataset.state = 'shut';
      setRead(before + ' ' + el.dataset.state);
    };
    return <div><div ref={box} data-testid="box" data-state={start} className="opacity-100 data-[state=shut]:opacity-50" /><button data-testid="go" onClick={turn}>{read}</button></div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const seen = (): unknown[] => [screen.get({ testID: 'go' }).text, screen.at('box', 'opacity') ?? 1];
  await screen.press({ testID: 'go' });
  assert.deepEqual(seen(), ['undefined shut', 0.5]);
  await screen.press({ testID: 'go' });
  assert.deepEqual(seen(), ['shut open', 1]);
  await screen.press({ testID: 'go' });
  assert.deepEqual(seen(), ['open shut', 0.5]);
});

test('code reads a variable back that the component gives an element around it', needsKit, async () => {
  const source = (more = ''): string => `import { useRef, useState, type CSSProperties } from 'react';
  const perView = (rail: HTMLElement) => Number(rail.closest<HTMLElement>('.plans')?.style.getPropertyValue('--shown')) || 1;
  export default function Plans({ shown = 2, style }: { shown?: number; style?: CSSProperties }) {
    const rail = useRef<HTMLDivElement>(null);
    const [read, setRead] = useState(0);
    return <div className="plans" style={{ '--shown': shown, ...style } as CSSProperties}>
      <div ref={rail}><button data-testid="ask" onClick={() => { ${more} setRead(perView(rail.current!)); }}>{read}</button></div>
    </div>;
  }`;
  const screen = await moving(source());
  assert.deepEqual(errors(screen), []);
  const asked = async (): Promise<string> => {
    await screen.press({ testID: 'ask' });
    return screen.get({ testID: 'ask' }).text;
  };
  assert.equal(await asked(), '2');
  await screen.update({ shown: 3 });
  assert.equal(await asked(), '3');
  // the last word on it is that of whoever uses the component
  await screen.update({ shown: 3, style: { '--shown': 5 } });
  assert.equal(await asked(), '5');
  // one that code writes as well is what was written last
  const written = await moving(source("if (read > 0) rail.current!.parentElement!.style.setProperty('--shown', '9');"));
  assert.deepEqual(errors(written), []);
  const reads = async (): Promise<string> => {
    await written.press({ testID: 'ask' });
    return written.get({ testID: 'ask' }).text;
  };
  assert.equal(await reads(), '2');
  assert.equal(await reads(), '9');
});

test('rows that a loop puts in a list each hold what is written to them, with the values they were made with', needsKit, async () => {
  const screen = await moving(`import { useRef, type ReactNode } from 'react';
export default function Rows({ count = 3 }: { count?: number }) {
  const nodes = useRef(new Map<number, HTMLDivElement>());
  const rows: ReactNode[] = [];
  let top = 0;
  for (let i = 0; i < count; i++) {
    const tone = i % 2 ? '#ff0000' : '#00ff00';
    rows.push(<div key={i} data-testid={\`row-\${i}\`} ref={(node) => { if (node) nodes.current.set(i, node); else nodes.current.delete(i); }} style={{ position: 'absolute', top, height: 'var(--tall, 10px)', backgroundColor: tone }} />);
    top += 20;
  }
  const grow = () => { nodes.current.forEach((node, i) => { if (i > 0) node.style.setProperty('--tall', \`\${i * 30}px\`); }); };
  return <div>{rows}<button data-testid="grow" onClick={grow}>Grow {top}</button></div>;
}`);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  const seen = (name: string): unknown[] => [0, 1, 2].map((i) => screen.at(`row-${i}`, name));
  assert.deepEqual([seen('top'), seen('height'), seen('backgroundColor')], [[0, 20, 40], [10, 10, 10], ['#00ff00', '#ff0000', '#00ff00']]);
  await screen.press({ testID: 'grow' });
  assert.deepEqual([seen('top'), seen('height')], [[0, 20, 40], [10, 30, 60]]);
});
