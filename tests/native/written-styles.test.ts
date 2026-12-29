import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { converted } from './converted.js';
import { moving } from './moving.js';

/** Styles that hang on what code writes: variables, attributes, and what a view cannot be told by itself. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const PULL = `import { useRef, useState } from 'react';
export default function Pull({ start = 0 }: { start?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [taps, setTaps] = useState(0);
  const pull = (by: number) => {
    const el = box.current;
    if (!el) return;
    el.style.setProperty('--pull', \`\${by * 2}px\`);
    el.dataset.pulled = by > 5 ? 'far' : 'near';
  };
  return <div>
    <div ref={box} data-testid="box" className="data-[pulled=far]:opacity-50" style={{ width: 'calc(10px + var(--pull, 0px))' }}>
      <p data-testid="inside" style={{ marginLeft: 'var(--pull, 4px)' }}>a</p>
    </div>
    <button data-testid="near" onClick={() => pull(3)}>Near</button>
    <button data-testid="far" onClick={() => pull(8)}>Far</button>
    <button data-testid="lost" onClick={() => pull(NaN)}>Lost</button>
    <button data-testid="tap" onClick={() => setTaps(taps + 1)}>{taps}</button>
    <button data-testid="back" onClick={() => { box.current?.style.removeProperty('--pull'); delete box.current?.dataset.pulled; }}>Back</button>
  </div>;
}`;

test('a variable and an attribute that code writes change every style that hangs on them, and stay when the component draws again', needsKit, async () => {
  const screen = await moving(PULL);
  assert.deepEqual(errors(screen), []);
  const at = (): unknown[] => [screen.at('box', 'width'), screen.at('inside', 'marginLeft'), screen.at('box', 'opacity') ?? 1];
  assert.deepEqual(at(), [10, 4, 1]);
  await screen.press({ testID: 'near' });
  assert.deepEqual(at(), [16, 6, 1]);
  await screen.press({ testID: 'far' });
  assert.deepEqual(at(), [26, 16, 0.5]);
  await screen.press({ testID: 'tap' });
  assert.deepEqual(at(), [26, 16, 0.5]);
  // a length that is no number is left out, as in a browser; the attribute is written
  await screen.press({ testID: 'lost' });
  assert.deepEqual(at(), [26, 16, 1]);
  await screen.press({ testID: 'back' });
  assert.deepEqual(at(), [10, 4, 1]);
});

test('a style is taken back with an empty text, and the element is as its component says', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  export default function Dim() {
    const box = useRef<HTMLDivElement>(null);
    return <div>
      <div ref={box} data-testid="box" style={{ opacity: 0.8 }}><hr /></div>
      <button data-testid="dim" onClick={() => { box.current!.style.opacity = '0.3'; box.current!.style.scale = String(1.5); }}>Dim</button>
      <button data-testid="back" onClick={() => { box.current!.style.opacity = ''; box.current!.style.scale = ''; }}>Back</button>
      <button data-testid="own" onClick={(e) => { e.currentTarget.style.visibility = 'hidden'; }}>Own</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.at('box', 'opacity'), 0.8);
  await screen.press({ testID: 'dim' });
  assert.equal(screen.at('box', 'opacity'), 0.3);
  assert.equal(screen.at('box', 'scaleX'), 1.5);
  await screen.press({ testID: 'back' });
  assert.equal(screen.at('box', 'opacity'), 0.8);
  assert.equal(screen.at('box', 'scaleX'), undefined);
  await screen.press({ testID: 'own' });
  assert.equal(screen.at('own', 'opacity'), 0);
});

test('a text that a function of the file gives is read as it comes', needsKit, async () => {
  const screen = await moving(`import { useCallback, useRef } from 'react';
  export default function Track({ inset = 4 }: { inset?: number }) {
    const fill = useRef<HTMLDivElement>(null);
    const at = useCallback((ratio: number) => ratio <= 0 ? '0px' : \`calc(\${inset}px + \${(ratio * 50).toFixed(2)}px)\`, [inset]);
    const share = (ratio: number) => { if (ratio > 1) return '100%'; return \`\${ratio * 100}%\`; };
    const to = (ratio: number) => { const el = fill.current; if (!el) return; el.style.left = at(ratio); el.style.width = share(ratio); };
    return <div>
      <div ref={fill} data-testid="fill" style={{ position: 'absolute', width: 10 }} />
      <button data-testid="half" onClick={() => to(0.5)}>Half</button>
      <button data-testid="none" onClick={() => to(0)}>None</button>
      <button data-testid="lost" onClick={() => to(NaN)}>Lost</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const seen = (): unknown[] => [screen.at('fill', 'left'), screen.at('fill', 'width')];
  await screen.press({ testID: 'half' });
  assert.deepEqual(seen(), [29, '50%']);
  // a browser leaves out what it cannot read
  await screen.press({ testID: 'lost' });
  assert.deepEqual(seen(), [29, '50%']);
  await screen.press({ testID: 'none' });
  assert.deepEqual(seen(), [0, '0%']);
});

test('what a view can be told by itself is told so, and a value that cannot be read is refused', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ tone, dx }: { tone: string; dx: number }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => {
    box.current!.style.opacity = '0.5';
    box.current!.style.gridTemplateColumns = tone;
    box.current!.style.clipPath = tone;
    box.current!.style.setProperty('--dx', \`\${dx}px\`);
  };
  return <div ref={box} onClick={run} style={{ backgroundColor: 'red' }}><hr/></div>;
}`);
  assert.match(c.code, /writeStyle\(box\.current!?, \{\s*opacity: '0\.5',?\s*\}\)/);
  assert.deepEqual(c.said('native-node'), ['error 7']);
  // a shape is read while the app runs
  assert.match(c.code, /write\(box\.current, 'clipPath', anyText\(tone\)\)/);
});

test('a variable takes any text: the styles that hang on it read it as it is written', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  const Leaf = () => <i data-testid="leaf" style={{ display: 'block', width: 'var(--size, 10px)', color: 'var(--tone, blue)' }}>leaf</i>;
  export default function A({ tone, size }: { tone: string; size: string }) {
    const box = useRef<HTMLDivElement>(null);
    const run = () => {
      box.current!.style.setProperty('--tone', tone);
      for (const name of ['--size', '--none']) box.current!.style.setProperty(name, size);
    };
    const back = () => ['--tone', '--size'].forEach((name) => box.current!.style.removeProperty(name));
    return <div>
      <div ref={box} data-testid="box" style={{ backgroundColor: 'var(--tone, red)' }}><Leaf /></div>
      <button data-testid="go" onClick={run}>go</button><button data-testid="back" onClick={back}>back</button>
    </div>;
  }`, { props: { tone: 'rgb(1, 2, 3)', size: '24px' } });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const now = (): unknown[] => [screen.get({ testID: 'box' }).style.backgroundColor, screen.get({ testID: 'leaf' }).style.width];
  assert.deepEqual(now(), ['#ff0000', 10]);
  await screen.press({ testID: 'go' });
  assert.deepEqual(now(), ['rgb(1, 2, 3)', 24]);
  await screen.update({ tone: 'green', size: '1rem' });
  await screen.press({ testID: 'go' });
  assert.deepEqual(now(), ['green', 16]);
  await screen.press({ testID: 'back' });
  assert.deepEqual(now(), ['#ff0000', 10]);
});

test('writes that go together are taken together or not at all', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A({ tone }: { tone: string }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => {
    box.current!.style.color = tone;
    Object.assign(box.current!.style, { color: 'red', scale: '2' });
    box.current!.style.scale = '3';
    box.current!.style.setProperty('--free', '4px');
  };
  return <div ref={box} onClick={run} style={{ width: 'var(--free)' }}><hr/></div>;
}`);
  assert.deepEqual(c.said('native-node'), ['error 6', 'error 7', 'error 8']);
  assert.match(c.code, /write\(box\.current!?, '--free', \[1\]\)/);
});

test('the output holds up against the types of the packages', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': PULL });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

/** What a page shows for these was worked out from React and the DOM: a write draws nothing and runs nothing. */

test('a write draws the markup that hangs on it, not the component, and no effect runs for it', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
  let renders = 0, effects = 0;
  export default function Spin() {
    const box = useRef<HTMLDivElement>(null);
    renders++;
    useEffect(() => { effects++; });
    useEffect(() => {
      let id = 0;
      const step = (t: number) => { box.current!.style.setProperty('--a', \`\${(t / 10) % 360}deg\`); id = requestAnimationFrame(step); };
      id = requestAnimationFrame(step);
      return () => cancelAnimationFrame(id);
    }, []);
    return <div>
      <div ref={box}><div data-testid="face" style={{ transform: 'rotate(var(--a, 0deg))', width: 20, height: 20 }} /></div>
      <button data-testid="ask" onClick={() => console.log('counts', renders, effects)}>Ask</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  await screen.advance(1000);
  assert.ok(parseFloat(String(screen.at('face', 'rotate'))) > 50, String(screen.at('face', 'rotate')));
  await screen.press({ testID: 'ask' });
  assert.deepEqual(screen.log.map(({ text }) => text), ['counts 1 1']);
});

test('an effect without a list may write a new value each time it runs', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef, useState } from 'react';
  export default function Flash() {
    const box = useRef<HTMLDivElement>(null);
    const hue = useRef(0);
    const [n, setN] = useState(0);
    useEffect(() => {
      hue.current = (hue.current + 40) % 360;
      box.current!.style.setProperty('--turn', \`\${hue.current}deg\`);
    });
    return <div>
      <div ref={box}><div data-testid="dot" style={{ width: 20, height: 20, transform: 'rotate(var(--turn, 0deg))' }} /></div>
      <button data-testid="go" onClick={() => setN(n + 1)}>{n}</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.at('dot', 'rotate'), '40deg');
  await screen.press({ testID: 'go' });
  assert.equal(screen.at('dot', 'rotate'), '80deg');
});

test('each row that a plain function makes has what is written to it, and there may be more rows later', needsKit, async () => {
  const screen = await moving(`import type { PointerEvent } from 'react';
  const press = (e: PointerEvent<HTMLButtonElement>) => { e.currentTarget.dataset.pressed = 'true'; };
  const lift = (e: PointerEvent<HTMLButtonElement>) => { delete e.currentTarget.dataset.pressed; };
  function renderChip(name: string) {
    return <button key={name} data-testid={name} onPointerDown={press} onPointerUp={lift} className="opacity-100 data-[pressed=true]:opacity-50">{name}</button>;
  }
  export default function Chips({ names = ['a', 'b'] }: { names?: string[] }) {
    return <div>{names.map(renderChip)}</div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const finger = { identifier: 1, pageX: 5, pageY: 5, locationX: 5, locationY: 5, timestamp: 1 };
  await screen.fire({ testID: 'b' }, 'onTouchStart', { ...finger, touches: [finger], changedTouches: [finger], targetTouches: [finger] });
  const shown = (): unknown[] => ['a', 'b'].map((name) => screen.at(name, 'opacity') ?? 1);
  assert.deepEqual(shown(), [1, 0.5]);
  // the row keeps what was written to it, wherever it stands
  await screen.update({ names: ['c', 'b', 'a'] });
  assert.deepEqual([screen.at('c', 'opacity') ?? 1, ...shown()], [1, 1, 0.5]);
});

test('a new value of the component wins over what code wrote, as React sets what has changed', needsKit, async () => {
  const screen = await moving(`import { useRef, type CSSProperties } from 'react';
  export default function Slider({ value = 20, on = false, open = true, more }: { value?: number; on?: boolean; open?: boolean; more?: CSSProperties }) {
    const bar = useRef<HTMLDivElement>(null);
    const lid = useRef<HTMLDivElement>(null);
    const write = () => { bar.current!.style.setProperty('--p', '80px'); bar.current!.dataset.pressed = 'true'; lid.current!.style.visibility = 'hidden'; };
    return <div>
      <div ref={bar} data-testid="bar" data-pressed={on ? 'true' : 'false'} className="data-[pressed=true]:opacity-30" style={{ '--p': \`\${value}px\`, width: 200, height: 10 } as CSSProperties}>
        <div data-testid="fill" style={{ width: 'var(--p)', height: 10 }} />
      </div>
      <div ref={lid} data-testid="lid" style={{ visibility: open ? 'visible' : 'hidden' }}><hr /></div>
      <button data-testid="write" onClick={write}>Write</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const at = (): unknown[] => [screen.at('fill', 'width'), screen.at('bar', 'opacity') ?? 1, screen.at('lid', 'opacity') ?? 1];
  assert.deepEqual(at(), [20, 1, 1]);
  await screen.press({ testID: 'write' });
  assert.deepEqual(at(), [80, 0.3, 0]);
  // the component says the same as before of the other two, so what was written stays
  await screen.update({ value: 50 });
  assert.deepEqual(at(), [50, 0.3, 0]);
  await screen.update({ value: 50, on: true, open: false });
  assert.deepEqual(at(), [50, 0.3, 0]);
  await screen.update({ value: 50, on: false, open: true });
  assert.deepEqual(at(), [50, 1, 1]);
  await screen.press({ testID: 'write' });
  assert.deepEqual(at(), [80, 0.3, 0]);
});

/** Markup that calls a hook itself cannot be drawn alone: the component holds what is written. */
const HOOKED = (head: string, statements: string, body = '') => `import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
${head}
  const box = useRef<HTMLDivElement>(null);
  const [n, setN] = useState(0);
  ${statements}
  return <div>
    <div ref={box} data-testid="box" style={{ '--p': \`\${value}px\`, height: 10 } as CSSProperties}><i data-testid="fill" title={useId()} style={{ width: 'var(--p)', height: 10 }} /></div>
    <button data-testid="write" onClick={() => { setN(n + 1); box.current!.style.setProperty('--p', \`\${80 + n}px\`); }}>{n}</button>
  </div>;
}
${body}`;

test('when the component itself has to hold what is written, that is said, and it follows the same rules', needsKit, async () => {
  const screen = await moving(HOOKED('export default function A({ value = 20 }: { value?: number }) {', ''));
  assert.deepEqual(errors(screen).map((d) => (d as { message: string }).message.slice(0, 23)), ['Each time code writes to'.slice(0, 23)]);
  assert.equal(screen.at('fill', 'width'), 20);
  await screen.press({ testID: 'write' });
  assert.equal(screen.at('fill', 'width'), 80);
  await screen.update({ value: 50 });
  assert.equal(screen.at('fill', 'width'), 50);
});

test('a value that is not there yet where the component holds it is said to give way to what is written', needsKit, async () => {
  const screen = await moving(HOOKED('export default function A({ from = 10 }: { from?: number }) {', 'const value = from * 2;'));
  assert.deepEqual(errors(screen).map((d) => (d as { message: string }).message.split(' ').slice(0, 3).join(' ')), ['Each time code', 'What code wrote']);
  assert.equal(screen.at('fill', 'width'), 20);
});

test('a write that would draw its component without end is refused, and so is one in a function that is no component', needsKit, async () => {
  const forever = await moving(HOOKED('export default function A({ value = 20 }: { value?: number }) {', "const step = () => box.current!.style.setProperty('--p', `${Math.random()}px`); useEffect(() => { step(); });"));
  const row = await moving(HOOKED('function row(value: number) {', '', 'export default function A() { return <main>{row(20)}</main>; }'));
  for (const screen of [forever, row]) {
    assert.deepEqual(errors(screen).map((d) => (d as { severity: string }).severity), ['error']);
    await screen.press({ testID: 'write' });
    assert.equal(screen.at('fill', 'width'), 20);
  }
});

test('the part that holds what is written has the types of the packages', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': `import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
  const glow = (e: PointerEvent<HTMLDivElement>) => { e.currentTarget.style.setProperty('--o', '0.4'); };
  const row = (name: string) => { return <div key={name} onPointerDown={glow}><div style={{ opacity: 'var(--o, 1)' as unknown as number }}><hr /></div></div>; };
  export default function Keep({ style, children, names }: { style?: CSSProperties; children?: ReactNode; names?: string[] }) {
    const box = useRef<HTMLDivElement>(null);
    if (!names) return <p>none</p>;
    return <section>{names.map(row)}<div ref={box} style={style} onClick={() => { box.current!.style.setProperty('--w', '4px'); box.current!.style.visibility = 'hidden'; }}><div style={{ width: 'var(--w, 1px)' }}>{names.length}</div>{children}</div></section>;
  }` });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

test('a text that a function of another file gives, and one that has a name first, are read as they come', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
import { fillWidth } from './sizes';
export default function Track() {
  const fill = useRef<HTMLDivElement>(null);
  const paint = (r: number) => {
    const size = \`\${Math.max(1, r * 200)}px 100%\`;
    fill.current!.style.width = fillWidth(r, 20);
    fill.current!.style.backgroundSize = size;
  };
  return <div style={{ width: 200 }} data-testid="track" onClick={() => paint(0.5)}>
    <div ref={fill} data-testid="fill" style={{ width: '10%', height: 8, backgroundImage: 'linear-gradient(90deg, red, blue)' }} /></div>;
}`, {}, { 'sizes.ts': 'export const fillWidth = (r: number, w: number) => `calc(${r.toFixed(3)} * 100%)`;' });
  assert.equal(screen.at('fill', 'width'), '10%');
  await screen.press({ testID: 'track' });
  assert.deepEqual([screen.at('fill', 'width'), screen.at('fill', 'backgroundSize')], ['50%', '100px 100%']);
});

test('an element whose ref belongs to who uses the component gives it to them, and still takes what is written', needsKit, async () => {
  const screen = await moving(`import { forwardRef, useRef, useState } from 'react';
const Box = forwardRef<HTMLDivElement, { label: string }>(function Box({ label }, ref) {
  return <div ref={ref} data-testid="box" onPointerDown={(e) => { e.currentTarget.style.setProperty('--w', '40px'); }} style={{ width: 'var(--w, 10px)', height: 4 }}>{label}</div>;
});
export default function Page() {
  const box = useRef<HTMLDivElement>(null);
  const [is, set] = useState('');
  return <main><Box ref={box} label="a" /><button data-testid="ask" onClick={() => set(box.current ? 'held' : 'gone')}>ask</button><p data-testid="said">{is}</p></main>;
}`);
  assert.equal(screen.at('box', 'width'), 10);
  await screen.press({ testID: 'ask' });
  assert.match(screen.text(), /held/);
});

test('what is only written while a mouse is over an element is an effect of hovering, and no reason to leave the phone', async () => {
  const of = (more: string): Promise<Awaited<ReturnType<typeof converted>>> => converted(`
import { placeOf } from './place';
export function A() {
  const lean = (e: React.PointerEvent<HTMLButtonElement>) => { e.currentTarget.style.setProperty('--glow', placeOf(e.clientX)); };
  return <button onPointerMove={lean} ${more} style={{ background: 'radial-gradient(var(--glow), red, blue)' }}>a</button>;
}`);
  assert.deepEqual((await of('')).said('native-node'), ['info 4']);
  // a finger drags on this one, so what it writes shows
  const dragged = await of('onPointerDown={lean}');
  assert.deepEqual(dragged.said('native-node'), []);
  assert.match(dragged.code, /write\(e\.currentTarget, '--glow', anyText\(placeOf\(e\.clientX\)\)\)/);
});

test('a style that is worked out from the one an element has while a mouse is over it is no reason to leave the phone', async () => {
  const c = await converted(`
export function A({ magnetic = 0 }: { magnetic?: number }) {
  const lean = (event: React.PointerEvent<HTMLButtonElement>) => {
    const el = event.currentTarget;
    const [tx = 0] = getComputedStyle(el).translate.split(' ').map((v) => parseFloat(v) || 0);
    el.style.setProperty('--pull', \`\${((event.clientX - tx) * magnetic).toFixed(1)}px\`);
  };
  return <button onPointerMove={lean} style={{ marginLeft: 'var(--pull, 0px)' }}>a</button>;
}`);
  assert.deepEqual([c.said('native-node'), c.said('native-computed')], [[], ['info 5']]);
  assert.match(c.code, /''\.split\(' '\)/);
});

const TURNS = `import { useEffect, useLayoutEffect, useRef, useState } from 'react';
  export default function Turns({ size = 100 }: { size?: number }) {
    const box = useRef<HTMLDivElement>(null);
    const effects = useRef(0);
    const [n, setN] = useState(0);
    useLayoutEffect(() => {
      effects.current += 1;
      box.current!.style.setProperty('--share', String(effects.current / 10));
    });
    const row = (name: string) => <p key={name} data-testid={name} style={{ width: \`calc(var(--share) * \${size}px)\` }}>{name}</p>;
    const title = <h2 data-testid="title" style={{ opacity: 'var(--share)' }}>Share</h2>;
    return <div ref={box}>
      {title}
      {['a', 'b'].map(row)}
      <button data-testid="more" onClick={() => setN(n + 1)}>{n}</button>
      <button data-testid="ask" onClick={() => console.log('effects', effects.current)}>Ask</button>
    </div>;
  }`;

test('an effect without a list writes to what the component works out for its markup, and does not run again for it', needsKit, async () => {
  const screen = await moving(TURNS);
  assert.deepEqual(errors(screen), []);
  const shown = (): unknown[] => [screen.at('title', 'opacity'), screen.at('a', 'width'), screen.at('b', 'width')];
  assert.deepEqual(shown(), [0.1, 10, 10]);
  await screen.press({ testID: 'more' });
  assert.deepEqual(shown(), [0.2, 20, 20]);
  await screen.press({ testID: 'ask' });
  assert.deepEqual(screen.log.map(({ text }) => text), ['effects 2']);
});

test('a shape that code cuts an element to, in words it puts together while it runs, is cut and taken back', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  export default function Cut() {
    const img = useRef<HTMLImageElement>(null);
    const cut = (bend: number) => {
      const points = ['0px 0px'];
      for (let i = 0; i <= 2; i++) points.push(\`\${50 + bend * i * (2 - i)}px \${i * 50}px\`);
      points.push('0px 100px');
      img.current!.style.clipPath = \`polygon(\${points.join(', ')})\`;
    };
    return <div>
      <img ref={img} alt="A lake" src="https://a.b/c.png" style={{ width: 100, height: 100, clipPath: 'inset(0px 50px 0px 0px)' }} />
      <button data-testid="cut" onClick={() => cut(10)}>Cut</button>
      <button data-testid="back" onClick={() => img.current!.style.removeProperty('clip-path')}>Back</button>
    </div>;
  }`, { layout: ({ type }) => (/Path|SVG/i.test(type) ? undefined : { width: 100, height: 100 }) });
  assert.deepEqual(errors(screen), []);
  const shape = (): unknown => (screen.get({ type: 'Path' }).props as { d?: string }).d;
  assert.equal(shape(), 'M0 0H50V100H0V0Z');
  await screen.press({ testID: 'cut' });
  assert.equal(shape(), 'M0 0L50 0L60 50L50 100L0 100Z');
  await screen.press({ testID: 'back' });
  assert.equal(shape(), 'M0 0H50V100H0V0Z');
});

test('what a screen reader is told by code is told, in words and in numbers that are only known then', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Dial({ start = 40, say = 'Now {value}' }: { start?: number; say?: string }) {
    const dial = useRef<HTMLDivElement>(null);
    const bar = useRef<HTMLDivElement>(null);
    const more = useRef<HTMLButtonElement>(null);
    const to = (p: number) => {
      bar.current?.setAttribute('aria-valuenow', String(Math.round(p)));
      dial.current?.setAttribute('aria-valuetext', say.replace('{value}', String(p)));
      dial.current?.setAttribute('aria-controls', 'x' + p);
      more.current?.setAttribute('aria-expanded', p > 50 ? 'true' : 'false');
    };
    return <div>
      <div ref={dial} data-testid="dial" role="slider" aria-valuemin={0} aria-valuemax={100} aria-valuenow={start} aria-valuetext={\`\${start} of 100\`} style={{ width: 100, height: 20 }} />
      <div ref={bar} data-testid="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={start} style={{ width: 100, height: 20 }} />
      <button ref={more} data-testid="to" onClick={() => to(70.4)}>To</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const said = (): unknown => ['dial', 'bar'].map((testID) => screen.get({ testID }).value);
  assert.deepEqual(said(), ['40 of 100', 40]);
  await screen.press({ testID: 'to' });
  assert.deepEqual(said(), ['Now 70.4', 70]);
  assert.equal(screen.get({ testID: 'to' }).states.expanded, true);
});

test('an attribute that code writes with a word it was handed is the state a rule asks for', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
  export default function Bar() {
    const bar = useRef<HTMLDivElement>(null);
    const tell = (tone: 'took' | 'lost') => { bar.current!.dataset.tone = tone; };
    const name = (text: string) => { bar.current!.setAttribute('data-name', text); };
    return <div>
      <style>{'.bar { opacity: 0.5 } .bar[data-tone="took"] { opacity: 0.9 } .bar[data-tone="lost"] { opacity: 0.25 } .bar[data-name="Taken"] { width: 60px }'}</style>
      <div ref={bar} data-testid="bar" className="bar" style={{ height: 20 }} />
      <button data-testid="took" onClick={() => { tell('took'); name('Taken'); }}>Took</button>
      <button data-testid="lost" onClick={() => tell('lost')}>Lost</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  const seen = (): unknown => [screen.get({ testID: 'bar' }).style.opacity, screen.get({ testID: 'bar' }).style.width];
  assert.deepEqual(seen(), [0.5, undefined]);
  await screen.press({ testID: 'took' });
  assert.deepEqual(seen(), [0.9, 60]);
  await screen.press({ testID: 'lost' });
  assert.deepEqual(seen(), [0.25, 60]);
});

test('rows that the markup counts itself are counted from the start each time code draws them again', needsKit, async () => {
  const screen = await moving(`import { useRef, type ReactNode } from 'react';
  let drawn = 0;
  export default function List({ rows = ['a', 'b'] }: { rows?: string[] }) {
    const box = useRef<HTMLDivElement>(null);
    drawn++;
    let index = -1;
    return <div ref={box}>
      <style>{'[data-open="yes"] p { opacity: 0.5 }'}</style>
      {rows.map((name): ReactNode => { index++; return <p key={name} data-testid={'row' + index}>{index}: {name}</p>; })}
      <button data-testid="open" onClick={() => { box.current!.dataset.open = 'yes'; }}>{drawn}</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'open' });
  assert.equal(screen.get({ testID: 'row0' }).text, '0: a');
  assert.equal(screen.get({ testID: 'row1' }).text, '1: b');
  assert.equal(screen.get({ testID: 'row1' }).style.opacity, 0.5);
  assert.equal(screen.findAll({ testID: 'row2' }).length, 0);
});
