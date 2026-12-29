import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render, type NativeElement } from '../../src/native-check/render/index.js';
import { moving, near } from './moving.js';
import { toNative } from '../native-helpers.js';

/** The curve of Tailwind's `transition`, worked out by bisection: cubic-bezier(0.4, 0, 0.2, 1). */
function eased(x: number, [x1, y1, x2, y2] = [0.4, 0, 0.2, 1] as const): number {
  const at = (t: number, a: number, b: number): number => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let [low, high] = [0, 1];
  for (let i = 0; i < 60; i++) {
    const t = (low + high) / 2;
    if (at(t, x1, x2) < x) low = t;
    else high = t;
  }
  return at(low, y1, y2);
}

const PANEL = `export default function Panel({ open = false }: { open?: boolean }) {
  return <div data-testid="panel" className={\`h-10 w-10 bg-red-500 transition-all duration-1000 \${open ? '' : 'opacity-0 translate-y-2'}\`} />;
}`;

test('a transition moves what a state changes, by its own curve and time', async () => {
  const screen = await moving(PANEL);
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.equal(screen.at('panel', 'opacity'), 0);
  await screen.update({ open: true });
  await screen.advance(500);
  near(screen.at('panel', 'opacity'), eased(0.5), 0.02, 'opacity half way');
  near(screen.at('panel', 'translateY'), 8 * (1 - eased(0.5)), 0.2, 'translateY half way');
  await screen.advance(600);
  assert.equal(screen.at('panel', 'opacity') ?? 1, 1);
});

test('without a transition the same change is there at once', async () => {
  const screen = await moving(PANEL.replace(' transition-all duration-1000', ''));
  await screen.update({ open: true });
  assert.equal(screen.at('panel', 'opacity') ?? 1, 1);
});

test('one that turns round on its way goes back from where it is', async () => {
  const screen = await moving(PANEL.replace('duration-1000', 'duration-1000 ease-linear'));
  await screen.update({ open: true });
  await screen.advance(400);
  await screen.update({ open: false });
  near(screen.at('panel', 'opacity'), 0.4, 0.03, 'opacity as it turns');
});

test('a width that is worked out when it runs moves too', async () => {
  const screen = await moving(`export default function Bar({ share = 20 }: { share?: number }) {
    return <div className="w-40 h-2"><div data-testid="bar" className="h-2 bg-blue-500 transition-[width] duration-200 ease-linear" style={{ width: \`\${share}%\` }} /></div>;
  }`);
  await screen.update({ share: 80 });
  await screen.advance(100);
  assert.equal(screen.at('bar', 'width'), '50%');
});

test('several properties keep a time, a delay and an easing each', async () => {
  const { code } = await moving(`import { useState } from 'react';
  export default function A() {
    const [on, setOn] = useState(false);
    return <div onClick={() => setOn(!on)} style={{ transition: 'opacity 300ms ease-out, width 1s steps(4, jump-start) 50ms', opacity: on ? 1 : 0.5, width: on ? 100 : 50, height: 10 }} />;
  }`);
  assert.match(code, /transitionProperty: \['opacity', 'width'\]|transitionProperty: \['width', 'opacity'\]/);
  assert.match(code, /transitionDelay: (?:\[0, 50\]|\[50, 0\])/);
  assert.match(code, /steps\(4, 'jump-start'\)/);
  assert.match(code, /'ease-out'/);
});

test('a chevron turns half a round by the way a browser takes it', async () => {
  const screen = await moving(`export default function A({ open = false }: { open?: boolean }) {
    return <div data-testid="arrow" className={\`h-4 w-4 transition-transform duration-1000 ease-linear \${open ? 'rotate-180' : ''}\`} />;
  }`);
  // from nothing said to half a turn: without a start of 0 degrees both ways round are as short
  assert.equal(screen.at('arrow', 'rotate'), '0deg');
  await screen.update({ open: true });
  await screen.advance(500);
  near(parseFloat(String(screen.at('arrow', 'rotate'))), 90, 3, 'the turn');
});

test('a press comes and goes by the transition of the button', async () => {
  const { code, diagnostics } = await moving(`export default function A() {
    return <button className="rounded bg-black px-3 py-2 text-white transition-transform active:scale-95">Save</button>;
  }`);
  assert.match(code, /<MovingPressable/);
  assert.match(code, /pressed && styles\.\w+, moves\.\w+/);
  assert.equal(diagnostics.filter((d) => d.code === 'native-still').length, 0);
});

test('the words of a button move to their colour in an animated Text, also when they are only known when it runs', async () => {
  const { code, diagnostics } = await moving(`import type { ReactNode } from 'react';
  export function Tab({ on, children }: { on: boolean; children: ReactNode }) {
    return <button className={\`transition-colors \${on ? 'text-blue-600' : 'text-gray-500'}\`}>{children}</button>;
  }
  export default function A() { return <Tab on>One</Tab>; }`, { component: 'Tab', props: { on: false, children: 'One' } });
  assert.match(code, /<Content[^>]*as=\{Animated\.Text\}/);
  assert.equal(diagnostics.filter((d) => d.code === 'native-still').length, 0);
});

test('the words of a component inside move with the colour that the box around hands down', async () => {
  const screen = await moving(`function Child() { return <p data-testid="words">Words</p>; }
  export default function Panel({ on = false }: { on?: boolean }) {
    return <div className={\`transition-colors duration-1000 ease-linear \${on ? 'text-white' : 'text-black'}\`}><Child /></div>;
  }`);
  assert.deepEqual(screen.diagnostics, []);
  assert.equal(screen.at('words', 'color'), '#000000');
  await screen.update({ on: true });
  await screen.advance(500);
  const [red = 0] = (/\d+/.exec(String(screen.at('words', 'color')).replace(/^rgba?\(/, '')) ?? []).map(Number);
  assert.ok(red > 60 && red < 200, `on its way from black to white: ${String(screen.at('words', 'color'))}`);
  await screen.advance(600);
  assert.match(String(screen.at('words', 'color')), /#fff/);
});

test('animate-spin turns for ever, a second a round', async () => {
  const screen = await moving(`export default function A() { return <div data-testid="spin" className="h-4 w-4 animate-spin" />; }`);
  await screen.advance(250);
  near(parseFloat(String(screen.at('spin', 'rotate'))), 90, 8, 'a quarter of a second');
  await screen.advance(1000);
  near(parseFloat(String(screen.at('spin', 'rotate'))), 90, 8, 'a round later');
});

test('keyframes of the author run with their steps, their count and where they end', async () => {
  const screen = await moving(
    `import './rise.css';
    export default function A() { return <div data-testid="box" className="rise" style={{ width: 10, height: 10 }} />; }`,
    {},
    { 'rise.css': '@keyframes rise { 0% { opacity: 0; transform: translateY(20px); } 50% { opacity: 1; } 100% { transform: translateY(0); } } .rise { animation: rise 1s linear 200ms 1 both; }' },
  );
  assert.equal(screen.at('box', 'opacity'), 0, 'it stands at its first step while it waits');
  await screen.advance(200 + 250);
  near(screen.at('box', 'opacity'), 0.5, 0.05);
  near(screen.at('box', 'translateY'), 15, 0.6);
  await screen.advance(1000);
  near(screen.at('box', 'translateY'), 0, 0.01, 'the last step stays');
});

test('one who asks for less motion gets the change at once where the author says so', async () => {
  const source = PANEL.replace('transition-all duration-1000', 'transition-all duration-1000 motion-reduce:transition-none');
  const screen = await moving(source, { phone: { reduceMotion: true } });
  await screen.update({ open: true });
  assert.equal(screen.at('panel', 'opacity') ?? 1, 1);
  const other = await moving(source);
  await other.update({ open: true });
  assert.notEqual(other.at('panel', 'opacity') ?? 1, 1);
});

test('the ring of an SVG draws to its new share', async () => {
  const screen = await moving(`export default function Ring({ share = 0 }: { share?: number }) {
    return <svg width="20" height="20"><circle cx="10" cy="10" r="8" fill="none" stroke="black" strokeDasharray={50} strokeDashoffset={50 - share} style={{ transition: 'stroke-dashoffset 1s linear' }} /></svg>;
  }`);
  await screen.update({ share: 50 });
  await screen.advance(500);
  near(screen.at({ type: 'Circle' }, 'strokeDashoffset'), 25, 1);
});

test('an icon turns in a view around it, because no style moves the view of an SVG', async () => {
  const screen = await moving(`import { ChevronDown } from 'lucide-react';
  export default function A({ open = false }: { open?: boolean }) {
    return <div data-testid="row"><ChevronDown className={'h-4 w-4 transition-transform duration-1000 ease-linear' + (open ? ' rotate-180' : '')} /></div>;
  }`);
  assert.match(screen.code, /<MovingSvg\s+as=\{ChevronDown\}\s+size=\{16\}/);
  assert.equal(screen.diagnostics.filter((d) => d.code === 'native-still').length, 0);
  const box = () => screen.get({ testID: 'row' }).children[0] as NativeElement;
  const turn = () => parseFloat(String((box().style['transform'] as Record<string, unknown>[]).find((step) => 'rotate' in step)?.['rotate']));
  assert.deepEqual([box().style['width'], box().style['height']], [16, 16]);
  assert.equal(turn(), 0);
  await screen.update({ open: true });
  await screen.advance(500);
  near(turn(), 90, 3, 'the turn');
});

test('a spinner that is an SVG spins, as an icon and as one drawn in the source', async () => {
  const screen = await moving(`import { Loader2 } from 'lucide-react';
  export default function A() {
    return <div data-testid="row"><Loader2 className="animate-spin" /><svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /></svg></div>;
  }`);
  await screen.advance(250);
  const sizes = [24, 20];
  for (const [i, box] of (screen.get({ testID: 'row' }).children as NativeElement[]).entries()) {
    assert.equal(box.style['width'], sizes[i]);
    assert.equal(parseFloat(String((box.style['transform'] as Record<string, unknown>[])[0]?.['rotate'])), 90);
  }
});

test('a spinner in the colour of the words around it keeps that colour', async () => {
  const screen = await moving(`import { Loader2 } from 'lucide-react';
  function Busy() { return <Loader2 className="animate-spin" />; }
  export default function A() { return <button className="text-red-500"><Busy /></button>; }`);
  assert.match(screen.code, /<MovingSvg[^>]*as=\{ScopedIcon\}[^>]*icon=\{Loader2\}/);
  assert.match(JSON.stringify(screen.tree()), /#fb2c36/);
});

test('the colour of an icon does not fade, and that is said', async () => {
  const { diagnostics } = await moving(`import { Heart } from 'lucide-react';
  export default function A({ liked = false }: { liked?: boolean }) {
    return <Heart className={liked ? 'text-red-500 transition-colors' : 'text-black transition-colors'} />;
  }`);
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-still').map((d) => [d.severity, d.line]), [['info', 3]]);
});

test('the render check refuses a transform on the view of an SVG, as native code does', async () => {
  const spinning = `import { createAnimatedComponent } from 'react-native-reanimated';
  import { Svg } from 'react-native-svg';
  const Moving = createAnimatedComponent(Svg);
  export default function A() {
    return <Moving width={20} height={20} style={{ animationName: { to: { transform: [{ rotate: '360deg' }] } }, animationDuration: 1000 }} />;
  }`;
  await assert.rejects(async () => (await render([{ path: 'src.tsx', contents: spinning, kind: 'component' }], { entry: 'src.tsx' })).advance(10), /No interpolator factory found for property: transform/);
});

const ROW = `import { useState } from 'react';
export default function Faq({ more = false }: { more?: boolean }) {
  const [open, setOpen] = useState(false);
  return <div><button data-testid="go" onClick={() => setOpen(!open)}>Question</button>
    <div data-testid="row" className={\`grid transition-[grid-template-rows] duration-1000 ease-linear \${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}\`}><div className="overflow-hidden"><p>Answer{more ? ' and more' : ''}</p></div></div></div>;
}`;

test('a grid row between 0fr and 1fr opens to the height of what is in it, and closes from there', async () => {
  const screen = await moving(ROW, { layout: (view) => (view.handlers.includes('onLayout') ? { height: 60 } : null) });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  const height = () => screen.at('row', 'height');
  assert.equal(height(), 0);
  // three tenths of the time are three tenths of the 60 points of the answer
  const wayIn = async (ms: number) => {
    const before = Number(height());
    await screen.advance(ms);
    return Number(height()) - before;
  };
  await screen.press({ testID: 'go' });
  near(await wayIn(300), 18, 1.5, 'the way it opens');
  await screen.advance(1000);
  // open, it is as high as it needs
  assert.equal(height(), undefined);
  await screen.press({ testID: 'go' });
  await screen.advance(50);
  near(await wayIn(300), -18, 1.5, 'the way it closes');
  await screen.advance(1000);
  assert.equal(height(), 0);
});

test('tracks that have nothing in between change at once, and that is said', async () => {
  const { diagnostics } = await moving(ROW.replace('grid-rows-[1fr]', 'grid-rows-[1fr_2fr]'));
  assert.deepEqual(diagnostics.filter((d) => d.code === 'native-still').map((d) => [d.severity, d.line]), [['warning', 5]]);
});

test('a checkbox fills by its transition, and a placeholder that is given anything pulses', async () => {
  const screen = await moving(`import type { HTMLAttributes } from 'react';
  function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) { return <div className={'animate-pulse bg-zinc-200 h-4 ' + (className ?? '')} {...props} />; }
  export default function A() {
    return <div><input type="checkbox" aria-label="Agree" className="h-4 w-4 appearance-none bg-white transition-colors duration-1000 ease-linear checked:bg-black" /><Skeleton data-testid="bar" /></div>;
  }`);
  assert.deepEqual(screen.diagnostics.filter((d) => d.code === 'native-still'), []);
  // half way through the two seconds of a pulse it is at half its opacity
  await screen.advance(1000);
  near(screen.at('bar', 'opacity'), 0.5, 0.02, 'the pulse');
  const box = { role: 'checkbox' } as never;
  assert.match(String(screen.at(box, 'backgroundColor')), /#fff/);
  await screen.press({ role: 'checkbox' });
  await screen.advance(400);
  const [red = 0] = (/\d+/.exec(String(screen.at(box, 'backgroundColor')).replace(/^rgba?\(/, '')) ?? []).map(Number);
  assert.ok(red > 60 && red < 200, `on its way from white to black: ${String(screen.at(box, 'backgroundColor'))}`);
  await screen.advance(1000);
  assert.equal(screen.at(box, 'backgroundColor'), '#000000');
});

test('a label around children that may be anything moves itself and the words among them', async () => {
  const { text, diagnostics } = await toNative({
    'src.tsx': `import type { ReactNode } from 'react';
export function Name({ on, children }: { on: boolean; children: ReactNode }) {
  return <label className={\`transition \${on ? 'opacity-100 text-red-500' : 'opacity-50 text-blue-500'}\`}>{children}</label>;
}`,
  });
  assert.match(text('src.tsx'), /<MovingLabel[^]*moves\./);
  assert.deepEqual(diagnostics.filter((d) => d.code !== 'native-place'), []);
  // the words of an element inside have the colour, and the transition, of the button around them
  const inside = await toNative({
    'src.tsx': `export function Row({ on, name }: { on: boolean; name: string }) {
  return <button className={\`flex transition-colors \${on ? 'bg-white text-black' : 'bg-black text-white'}\`}><span className="flex-1">{name}</span></button>;
}`,
  });
  assert.match(inside.text('src.tsx'), /<Animated\.Text[^>]*moves\./);
  assert.deepEqual(inside.diagnostics, []);
});

test('the words of a label fade to their colour, and a finger on it is seen', async () => {
  const screen = await moving(`import { useState } from 'react';
  export default function Pick() {
    const [on, setOn] = useState(false);
    const name: string = 'Tea';
    return <label data-testid="pick" className={\`transition-colors duration-1000 ease-linear active:opacity-80 \${on ? 'text-white' : 'text-black'}\`}><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />{name}</label>;
  }`);
  assert.deepEqual(screen.diagnostics.filter((d) => d.code !== 'native-place'), []);
  assert.match(String(screen.at({ type: 'Text' }, 'color')), /^#0{3,6}$/);
  await screen.press({ testID: 'pick' });
  await screen.advance(400);
  const [red = 0] = (/\d+/.exec(String(screen.at({ type: 'Text' }, 'color')).replace(/^rgba?\(/, '')) ?? []).map(Number);
  assert.ok(red > 60 && red < 200, `on its way from black to white: ${String(screen.at({ type: 'Text' }, 'color'))}`);
  await screen.advance(700);
  assert.match(String(screen.at({ type: 'Text' }, 'color')), /^#f{3,6}$/i);
});

test('a word in a sentence is no view of its own: it changes at once, and that is said', async () => {
  const { text, diagnostics } = await toNative({
    'src.tsx': `export function Price({ off }: { off: boolean }) {
  return <p className="text-black">Now <b className={\`transition-colors \${off ? 'text-red-500' : 'text-blue-500'}\`}>half</b> <i className="animate-pulse">off</i></p>;
}`,
  });
  assert.doesNotMatch(text('src.tsx'), /Animated/);
  assert.deepEqual(diagnostics.map((d) => `${d.severity} ${d.code} ${d.message.split(':')[0]}`), ['warning native-still transition-colors', 'warning native-still animate-pulse']);
});

test('words that are boxes in their sentence come in one after the other', async () => {
  const screen = await moving(
    `import type { CSSProperties } from 'react';
import './a.css';
export function Words({ text = 'It works now' }: { text?: string }) {
  return <p className="words">{text.split(' ').map((word, i) => <span key={i} data-testid={word} className="word" style={{ '--w': i } as CSSProperties}>{word}{' '}</span>)}</p>;
}`,
    {},
    { 'a.css': '.word { display: inline-block; white-space: pre; animation: in 200ms linear calc(var(--w) * 100ms) backwards; } @keyframes in { from { opacity: 0; translate: 0 10px; } }' },
  );
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  await screen.advance(100);
  near(screen.at('It', 'opacity'), 0.5, 0.1);
  near(screen.at('It', 'translateY'), 5, 1);
  assert.equal(screen.at('now', 'opacity'), 0, 'the last word waits for its turn');
  await screen.advance(200);
  near(screen.at('now', 'opacity'), 0.5, 0.1);
});

test('a grid row that a style sheet opens moves as well', async () => {
  const css = '.open { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 1000ms linear; } .open > div { min-height: 0; overflow: hidden; } .rel[data-open] .open { grid-template-rows: 1fr; }';
  const screen = await moving(`import { useState } from 'react';
import './a.css';
export function T() {
  const [open, setOpen] = useState(false);
  return <div className="rel" data-open={open || undefined}><button data-testid="go" onClick={() => setOpen(!open)}>More</button><div data-testid="row" className="open"><div><p>Words that open.</p></div></div></div>;
}`, { layout: (view) => (view.handlers.includes('onLayout') ? { height: 60 } : null) }, { 'a.css': css });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.equal(screen.at('row', 'height'), 0);
  await screen.press({ testID: 'go' });
  await screen.advance(50);
  const before = Number(screen.at('row', 'height'));
  await screen.advance(300);
  near(Number(screen.at('row', 'height')) - before, 18, 1.5, 'three tenths of the time are three tenths of the height');
  await screen.advance(1000);
  assert.equal(screen.at('row', 'height'), undefined);
});

test('an element that moves hears each press with the values of its last render', async () => {
  const screen = await moving(`import { useState } from 'react';
  export default function Card() {
    const [count, setCount] = useState(0);
    const [other, setOther] = useState(0);
    return (
      <div className={\`transition-opacity \${count > 9 ? 'opacity-50' : 'opacity-100'}\`} onClick={() => setCount(count + 1)}>
        <button onClick={() => setOther(other + 1)}>Go</button>
        <p role="status" className={\`transition-colors \${count ? 'text-red-500' : 'text-black'}\`}>{count} and {other}</p>
      </div>
    );
  }`);
  assert.match(screen.code, /<MovingText/, 'what is read out is looked at in every render');
  for (let i = 0; i < 3; i++) await screen.press({ role: 'button', text: 'Go', at: 0 });
  assert.match(screen.text(), /3 and 3/);
});

test('an element that moves has a plain Animated.View when its ref is one for good, and follows a ref that is not', async () => {
  const one = await toNative({ 'src.tsx': `import { useRef } from 'react';
export function Box({ open }: { open: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  return <div ref={box} className={\`transition-opacity \${open ? 'opacity-50' : ''}\`} />;
}` }, 'src.tsx');
  assert.match(one.text('src.tsx'), /<Animated\.View/);
  assert.doesNotMatch(one.text('src.tsx'), /motion-ref/);
  const other = await toNative({ 'src.tsx': `import type { Ref } from 'react';
export function Box({ open, ref }: { open: boolean; ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} className={\`transition-opacity \${open ? 'opacity-50' : ''}\`} />;
}` }, 'src.tsx');
  assert.match(other.text('src.tsx'), /<MovingView/);
});
