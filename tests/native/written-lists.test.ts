import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { moving } from './moving.js';

/** Styles that code writes to each of many elements: a map or a list of nodes and a loop on every frame. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const DECK = `import { useEffect, useRef, useState } from 'react';
const px = (n: number) => \`\${n.toFixed(2)}px\`;
export default function Deck({ cards = 3, onFrame }: { cards?: number; onFrame?: () => void }) {
  const nodes = useRef<Map<number, HTMLDivElement>>(new Map());
  const [taps, setTaps] = useState(0);
  useEffect(() => {
    let frame = 0;
    const began = performance.now();
    const paint = (now: number) => {
      onFrame?.();
      const t = (now - began) / 1000;
      for (const [i, node] of nodes.current) {
        if (i === 2 && t < 0.3) {
          node.style.visibility = 'hidden';
          continue;
        }
        node.style.visibility = 'visible';
        // the further back, the fainter
        node.style.opacity = (1 - i / 10).toFixed(3);
        node.style.zIndex = String(10 - i);
        node.style.transform = \`translate3d(\${px(i * 20 + t * 100)}, \${px(4)}, 0) scale(\${(1 - i / 100).toFixed(4)}) rotate(0.25turn)\`;
      }
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [onFrame]);
  return (
    <div className="relative h-40">
      {Array.from({ length: cards }, (_, i) => (
        <div
          key={i}
          data-testid={\`card-\${i}\`}
          ref={(node) => {
            if (node) nodes.current.set(i, node);
            else nodes.current.delete(i);
          }}
          className="absolute left-0 top-0 overflow-hidden"
          style={{ width: 80, height: 40, visibility: 'hidden', willChange: 'transform', backgroundColor: taps > 1 ? '#ff0000' : '#00ff00' }}
        />
      ))}
      <button data-testid="tap" onClick={() => setTaps(taps + 1)}>{taps}</button>
    </div>
  );
}`;

test('a loop over a map of nodes moves each card without a render, a render in between changes nothing of it, and it ends with the component', needsKit, async () => {
  let frames = 0;
  const screen = await moving(DECK, { props: { onFrame: () => void frames++ } });
  assert.deepEqual(errors(screen), []);
  // what is written one after the other goes to the view as one style
  assert.match(screen.code, /writeCss\(node, \{\s*visibility: 'visible',\s*\/\/ the further back, the fainter\s*opacity: [\s\S]*zIndex: String\(10 - i\),\s*transform: `/);
  assert.deepEqual([0, 1, 2].map((i) => [screen.at(`card-${i}`, 'opacity'), screen.at(`card-${i}`, 'pointerEvents')]), [[0, 'none'], [0, 'none'], [0, 'none']]);
  await screen.advance(200);
  const x = (i: number): number => Number(screen.at(`card-${i}`, 'translateX'));
  assert.deepEqual([0, 1].map((i) => [screen.at(`card-${i}`, 'opacity'), screen.at(`card-${i}`, 'zIndex'), screen.at(`card-${i}`, 'scale'), screen.at(`card-${i}`, 'rotate'), screen.at(`card-${i}`, 'pointerEvents')]), [[1, 10, 1, '90deg', 'auto'], [0.9, 9, 0.99, '90deg', 'auto']]);
  assert.ok(x(0) > 15 && x(0) <= 20, `the first is ${x(0)} points along`);
  assert.ok(Math.abs(x(1) - x(0) - 20) < 0.01, 'the second is 20 points further');
  // the last is hidden by code for 0.3 seconds: not seen, not touched
  assert.deepEqual([screen.at('card-2', 'opacity'), screen.at('card-2', 'pointerEvents')], [0, 'none']);
  await screen.press({ testID: 'tap' });
  assert.deepEqual([screen.at('card-1', 'opacity'), screen.at('card-1', 'zIndex'), screen.at('card-1', 'scale')], [0.9, 9, 0.99]);
  await screen.press({ testID: 'tap' });
  assert.deepEqual([screen.at('card-1', 'opacity'), screen.at('card-1', 'backgroundColor')], [0.9, '#ff0000']);
  await screen.advance(200);
  assert.deepEqual([screen.at('card-2', 'opacity'), screen.at('card-2', 'pointerEvents')], [0.8, 'auto']);
  await screen.unmount();
  const before = frames;
  await screen.advance(200);
  assert.equal(frames, before);
});

test('a card that goes away gets no write, and one that comes back begins as its component says', needsKit, async () => {
  const screen = await moving(DECK);
  await screen.advance(400);
  assert.equal(screen.at('card-1', 'opacity'), 0.9);
  await screen.update({ cards: 1 });
  assert.equal(screen.find({ testID: 'card-1' }), null);
  // a fault in a frame would be thrown here
  await screen.advance(100);
  await screen.update({ cards: 2 });
  assert.deepEqual([screen.at('card-1', 'opacity'), screen.at('card-1', 'translateX')], [0, undefined]);
  await screen.advance(50);
  assert.equal(screen.at('card-1', 'opacity'), 0.9);
});

test('a list of nodes, a function that is given one of them, and a property that is a parameter', needsKit, async () => {
  const screen = await moving(`import { useCallback, useLayoutEffect, useRef, useState } from 'react';
  const LAST = new WeakMap<HTMLElement, Record<string, string>>();
  function put(node: HTMLElement, property: 'transform' | 'zIndex' | 'opacity', value: string) {
    let last = LAST.get(node);
    if (!last) LAST.set(node, (last = {}));
    if (last[property] === value) return;
    last[property] = value;
    node.style[property] = value;
  }
  export default function Row({ gap = 10 }: { gap?: number }) {
    const cards = useRef<(HTMLDivElement | null)[]>([]);
    const glows = useRef<(HTMLSpanElement | null)[]>([]);
    const [turn, setTurn] = useState(0);
    const paint = useCallback((at: number) => {
      for (let i = 0; i < 3; i++) {
        const card = cards.current[i];
        if (!card) continue;
        const placed = \`translateX(\${(i * gap + at).toFixed(1)}px)\${at ? \` rotate(\${at}deg)\` : ''}\`;
        for (const one of [card, glows.current[i]]) {
          if (!one) continue;
          put(one, 'transform', placed);
          put(one, 'zIndex', String(i + 1));
        }
      }
      glows.current.forEach((glow, i) => { if (glow) glow.style.width = i ? \`\${i * 25}%\` : 'auto'; });
    }, [gap]);
    useLayoutEffect(() => paint(turn), [paint, turn]);
    return <div>
      {[0, 1, 2].map((i) => <div key={i} data-testid={\`card-\${i}\`} ref={(el) => { cards.current[i] = el; }} className="h-10 w-10"><span data-testid={\`glow-\${i}\`} ref={(el) => { glows.current[i] = el; }} className="absolute inset-0" /></div>)}
      <button data-testid="turn" onClick={() => setTurn(turn + 5)}>Turn</button>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  assert.match(screen.code, /writeCss\(node, \{\s*\[property\]: value,?\s*\}\)/);
  const at = (name: string): unknown[] => [0, 1, 2].map((i) => screen.at(`card-${i}`, name));
  assert.deepEqual(at('translateX'), [0, 10, 20]);
  assert.deepEqual(at('zIndex'), [1, 2, 3]);
  assert.deepEqual([0, 1, 2].map((i) => screen.at(`glow-${i}`, 'width')), ['auto', '25%', '50%']);
  await screen.press({ testID: 'turn' });
  assert.deepEqual(at('translateX'), [5, 15, 25]);
  assert.deepEqual(at('rotate'), ['5deg', '5deg', '5deg']);
  assert.equal(screen.at('glow-2', 'translateX'), 25);
});

test('a list that is handed to a function of the file, and cards whose style is put together by one', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef, type CSSProperties, type MutableRefObject } from 'react';
  function finish(soft: boolean): CSSProperties {
    if (soft) return { borderRadius: 8 } as CSSProperties;
    return {};
  }
  export default function Words({ soft = false, hold = false }: { soft?: boolean; hold?: boolean }) {
    const first = useRef<(HTMLDivElement | null)[]>([]);
    const last = useRef<(HTMLDivElement | null)[]>([]);
    useEffect(() => {
      first.current.forEach((node) => { if (node) node.style.visibility = 'visible'; });
      last.current.forEach((node, k) => { if (node && !hold) Object.assign(node.style, { visibility: k ? 'visible' : 'hidden', transform: 'none' }); });
    }, [hold]);
    const row = (words: string[], refs: MutableRefObject<(HTMLDivElement | null)[]>) => words.map((word, k) => (
      <div key={word} data-testid={word} ref={(node) => { refs.current[k] = node; }} className="pointer-events-none h-4" style={{ visibility: 'hidden', opacity: 0.5, transform: 'translateY(125%)', ...finish(soft) }} />
    ));
    return <div>{row(['a', 'b'], first)}{row(['c', 'd'], last)}</div>;
  }`);
  assert.deepEqual(errors(screen), []);
  // each comes back to the opacity it has, and takes no touches, as before
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => [screen.at(id, 'opacity'), screen.at(id, 'pointerEvents'), screen.at(id, 'translateY')]), [[0.5, 'none', '125%'], [0.5, 'none', '125%'], [0, 'none', undefined], [0.5, 'none', undefined]]);
});

test('what a view of a list cannot be told is told to the component of each element, a matrix and a turn around a slanted line among it, and what only a mouse asks for is no loss', needsKit, async () => {
  const { diagnostics, text } = await toNative({
    'src.tsx': `import { useEffect, useRef } from 'react';
export function A({ at, wide }: { at: number; wide: boolean }) {
  const nodes = useRef<Map<number, HTMLDivElement>>(new Map());
  useEffect(() => {
    nodes.current.forEach((node) => {
      node.style.transform = \`matrix(1, 0, 0, 1, \${at}, 0)\`;
      node.style.width = \`calc(100% - \${at}px)\`;
      node.style.clipPath = \`inset(\${at}px)\`;
      node.style.height = '';
      node.style.color = 'red';
      node.style.transform = \`rotate3d(1, 1, 0, \${at}deg)\`;
      node.style.left = 'var(--left)';
      node.style.cursor = 'grab';
    });
  }, [at]);
  return <>{[1, 2].map((i) => <div key={i} ref={(el) => { if (el) nodes.current.set(i, el); }} className="h-4" />)}</>;
}`,
  }, 'src.tsx', { webViews: false });
  const said = diagnostics.filter((d) => d.code === 'native-node').map((d) => [d.severity, d.line]);
  assert.deepEqual(said, [['info', 13]]);
  // a matrix and a slanted turn are worked out as they come, by the view itself
  const code = text('src.tsx').replace(/writeCss\(node, \{\s*transform: `(?:matrix|rotate3d)\([^`]*`,?\s*\}\)/g, 'TURN');
  assert.equal(code.match(/TURN/g)?.length, 2);
  assert.doesNotMatch(code, /writeCss\(|writeStyle|\.style/);
});

test('a matrix and a turn around a slanted line are what a browser makes of them, written while it runs or not', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
export default function Turns({ at = 20 }: { at?: number }) {
  const flat = useRef<HTMLDivElement>(null);
  const deep = useRef<HTMLDivElement>(null);
  const slanted = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (flat.current) flat.current.style.transform = \`matrix(1, 0, 0.5, 1, \${at}, 0)\`;
    if (deep.current) deep.current.style.transform = \`matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,-0.00125, \${at},0,-40,1)\`;
    if (slanted.current) slanted.current.style.transform = \`rotate3d(1, 1, 0, \${at * 9}deg)\`;
  }, [at]);
  return <div><div ref={flat} data-testid="flat" className="h-4" /><div ref={deep} data-testid="deep" className="h-4" /><div ref={slanted} data-testid="slanted" className="h-4" /><div data-testid="said" className="h-4" style={{ transform: 'rotate3d(1, 1, 0, 180deg)' }} /><div data-testid="given" className="h-4" style={{ transform: \`matrix3d(1,0,0,0, 0,1,0,0, 0,0,1,-0.00125, \${at},0,0,1)\` }} /></div>;
}`);
  assert.deepEqual(errors(screen), []);
  const matrix = (id: string): number[] => (screen.at(id, 'matrix') as number[]).map((n) => Math.round(n * 1e5) / 1e5 + 0);
  assert.deepEqual(matrix('flat'), [1, 0, 0, 0, 0.5, 1, 0, 0, 0, 0, 1, 0, 20, 0, 0, 1]);
  assert.deepEqual(matrix('deep'), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -0.00125, 20, 0, -40, 1]);
  assert.deepEqual(matrix('given'), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -0.00125, 20, 0, 0, 1]);
  // half a turn around the slanted line puts x where y was
  for (const id of ['slanted', 'said']) assert.deepEqual(matrix(id), [0, 1, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1]);
  await screen.update({ at: 30 });
  assert.equal(matrix('deep')[12], 30);
});

test('what a view of a list cannot be told by itself, the component of that element is told', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
export default function Boxes({ at = 3 }: { at?: number }) {
  const nodes = useRef<Map<number, HTMLDivElement>>(new Map());
  useEffect(() => {
    nodes.current.forEach((node) => {
      node.style.height = at > 5 ? '' : '30px';
      node.style.color = at > 5 ? 'red' : 'blue';
      node.style.left = 'var(--start)';
    });
  }, [at]);
  return <div style={{ '--start': '12px' } as React.CSSProperties}>{[1, 2].map((i) => <div key={i} data-testid={\`box-\${i}\`} ref={(el) => { if (el) nodes.current.set(i, el); }} className="absolute h-4"><p data-testid={\`word-\${i}\`}>a</p></div>)}</div>;
}`);
  assert.deepEqual(errors(screen), []);
  const at = (id: string, name: string): unknown[] => [1, 2].map((i) => screen.at(`${id}-${i}`, name));
  assert.deepEqual([at('box', 'height'), at('box', 'left'), at('word', 'color')], [[30, 30], [12, 12], ['#0000ff', '#0000ff']]);
  // taken back, its class says the height again
  await screen.update({ at: 6 });
  assert.deepEqual([at('box', 'height'), at('box', 'left'), at('word', 'color')], [[16, 16], [12, 12], ['#ff0000', '#ff0000']]);
});

test('elements that Motion moves, or that are not known, are not written to; one with a transition takes its time', needsKit, async () => {
  const { diagnostics, text } = await toNative({
    'src.tsx': `import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
export function A({ outside }: { outside: { current: HTMLDivElement[] } }) {
  const moved = useRef<(HTMLDivElement | null)[]>([]);
  const played = useRef<(HTMLDivElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    for (const node of moved.current) if (node) node.style.transform = 'scale(2)';
    for (const node of played.current) if (node) node.style.opacity = '0';
    for (const node of outside.current) node.style.opacity = '0';
  }, [outside]);
  return <div onClick={() => setOpen(!open)}>{[1, 2].map((i) => <div key={i}><motion.div animate={{ x: 10 }} ref={(el) => { moved.current[i] = el; }} /><div ref={(el) => { played.current[i] = el; }} className={open ? 'opacity-100 transition-opacity' : 'opacity-20 transition-opacity'} /></div>)}</div>;
}`,
  }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error').map((d) => d.line), [8, 10]);
  // told to its component, so that the transition of the element runs, as on the web
  assert.match(text('src.tsx'), /if \(node\) write\(node, 'opacity', \[1, 0\]\)/);
  assert.match(text('src.tsx'), /transitionProperty: 'opacity'/);
});

const WORDS = `import { Fragment, useEffect, useRef, type RefObject } from 'react';
export default function Words({ first = ['one', 'two'], last = ['three'] }: { first?: string[]; last?: string[] }) {
  const head = useRef<(HTMLSpanElement | null)[]>([]);
  const tail = useRef<(HTMLSpanElement | null)[]>([]);
  useEffect(() => {
    let frame = 0;
    const began = performance.now();
    const paint = () => {
      const t = Math.min(1, (performance.now() - began) / 1000);
      head.current.forEach((node, k) => {
        if (node) node.style.transform = \`translateY(\${((1 - t) * 125 + k).toFixed(2)}%)\`;
      });
      for (const node of tail.current) if (node) node.style.opacity = t.toFixed(3);
      frame = requestAnimationFrame(paint);
    };
    frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, []);
  const row = (words: string[], refs: RefObject<(HTMLSpanElement | null)[]>) =>
    words.map((word, k) => (
      <Fragment key={word}>
        {k ? ' ' : null}
        <span style={{ display: 'inline-block', overflow: 'hidden' }}>
          <span data-testid={word} ref={(node) => { refs.current[k] = node; }} style={{ display: 'inline-block', transform: 'translateY(125%)' }}>{word}</span>
        </span>
      </Fragment>
    ));
  return <div><p style={{ fontSize: 40 }}>{row(first, head)}</p><p style={{ fontSize: 12 }}>{row(last, tail)}</p></div>;
}`;

test('words that code moves behind a mask are boxes of their own, with the space between them in the size of the text', needsKit, async () => {
  const screen = await moving(WORDS);
  assert.deepEqual(errors(screen), []);
  assert.deepEqual([screen.at('two', 'translateY'), screen.at('two', 'fontSize'), screen.at('three', 'fontSize')], ['125%', 40, 12]);
  await screen.advance(500);
  const at = (word: string): number => parseFloat(String(screen.at(word, 'translateY')));
  assert.ok(at('one') < 80 && at('one') > 50, `the first is at ${at('one')}%`);
  assert.ok(Math.abs(at('two') - at('one') - 1) < 0.01);
  assert.ok(Number(screen.at('three', 'opacity')) > 0.4);
  // a space that stands outside of a Text stops the app
  assert.match(screen.code, /k \? <(?:Scoped)?Text[^>]*> <\/(?:Scoped)?Text> : null/);
  await screen.unmount();
});

test('one write inside another is two writes, and stays whole where its value may not be asked for twice', needsKit, async () => {
  const source = (size: string): string => `import { useEffect, useRef } from 'react';
let made = 10;
const next = () => \`\${made++}px\`;
export default function Dots() {
  const dots = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    dots.current.forEach((el, i) => {
      if (el) el.style.width = el.style.height = ${size};
    });
  }, []);
  return <div>{[0, 1].map((i) => <div key={i} data-testid={\`dot-\${i}\`} ref={(el) => { dots.current[i] = el; }} />)}</div>;
}`;
  const screen = await moving(source('`${((i + 1) * 8).toFixed(1)}px`'));
  assert.deepEqual(errors(screen), []);
  assert.deepEqual([0, 1].map((i) => [screen.at(`dot-${i}`, 'width'), screen.at(`dot-${i}`, 'height')]), [[8, 8], [16, 16]]);
  const { diagnostics } = await toNative({ 'src.tsx': source('next()') }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-node').map((d) => `${d.severity} ${d.line}`), ['error 8']);
});

test('a style that is kept by a name is that of its element', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
export default function Dots() {
  const dots = useRef<(HTMLDivElement | null)[]>([]);
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dots.current.forEach((el, i) => {
      if (!el) return;
      const s = el.style;
      s.width = \`\${i + 5}px\`;
      setTimeout(() => { s.opacity = '0.5'; }, 100);
    });
    if (!first.current) return;
    const { style } = first.current;
    style.transform = 'translateX(7px)';
  }, []);
  return <div><div ref={first} data-testid="first" />{[0, 1].map((i) => <div key={i} data-testid={\`dot-\${i}\`} ref={(el) => { dots.current[i] = el; }} />)}</div>;
}`);
  assert.deepEqual(errors(screen), []);
  await screen.advance(200);
  assert.deepEqual([screen.at('dot-0', 'width'), screen.at('dot-1', 'width'), screen.at('dot-1', 'opacity'), screen.at('first', 'translateX')], [5, 6, 0.5, 7]);
  // one that goes anywhere else is followed by nobody
  const { diagnostics } = await toNative({ 'src.tsx': `import { useEffect, useRef } from 'react';
declare function paint(style: CSSStyleDeclaration): void;
export default function Dot() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const s = box.current.style;
    paint(s);
  }, []);
  return <div ref={box} />;
}` }, 'src.tsx', { webViews: false });
  assert.ok(diagnostics.some((d) => d.severity === 'error' && d.line === 7), JSON.stringify(diagnostics));
});

test('the output of a deck and of a line of words holds up against the types of React Native', needsKit, async () => {
  for (const source of [DECK, WORDS]) {
    const { files } = await toNative({ 'src.tsx': source });
    assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
  }
});

interface Style { [property: string]: unknown }
type WriteCss = (element: { setNativeProps: (props: { style: Style }) => void } | null, written: Record<string, string | number | null | undefined>, own?: Record<string, unknown>) => void;

test('texts of CSS are read by the rules the look pass has, and what cannot be read is left out as in a browser', needsKit, async () => {
  Reflect.set(globalThis, '__DEV__', false);
  const { writeCss } = await loadNativeHelper<{ writeCss: WriteCss }>('element-written', { 'react-native': { Dimensions: { get: () => ({ width: 400, height: 800 }) }, processColor: () => null } });
  const told = (...calls: [Record<string, string | number | null | undefined>, Record<string, unknown>?][]): Style => {
    const style: Style = {};
    const view = { setNativeProps: (props: { style: Style }) => void Object.assign(style, props.style) };
    for (const [written, own] of calls) writeCss(view, written, own);
    return style;
  };
  assert.deepEqual(told([{ transform: 'translate(-50%, 4px) rotate(3.14159265rad) scale(120%)' }]), { transform: [{ translateX: '-50%' }, { translateY: 4 }, { rotate: '180deg' }, { scale: 1.2 }] });
  assert.deepEqual(told([{ transform: 'none' }]), { transform: [] });
  assert.deepEqual(told([{ transform: 'translateX(NaNpx)', width: 'NaNpx', height: '12', opacity: 'x', left: 0 }]), { opacity: 1, left: 0 });
  assert.deepEqual(told([{ width: '40px', height: '50%', left: 'auto' }]), { width: 40, height: '50%', left: 'auto' });
  assert.deepEqual(told([{ transform: 'scale(2)', width: '4px' }], [{ transform: '', width: null }]), { transform: null, width: null });
  // hidden keeps the opacity for later, whichever comes first
  assert.deepEqual(told([{ visibility: 'hidden' }], [{ opacity: 0.4 }]), { opacity: 0, pointerEvents: 'none' });
  assert.deepEqual(told([{ visibility: 'hidden' }], [{ opacity: 0.4 }], [{ visibility: 'visible' }]), { opacity: 0.4, pointerEvents: 'auto' });
  // and comes back to what the component says of it
  assert.deepEqual(told([{ visibility: 'visible' }, { opacity: 0.6, pointerEvents: 'none' }]), { opacity: 0.6, pointerEvents: 'none' });
  assert.deepEqual(told([{ opacity: 0.4 }, { visibility: 'hidden' }]), { opacity: 0 });
});
