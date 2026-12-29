import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagnostic } from '../../src/types.js';
import { toNative } from '../native-helpers.js';
import { looked } from './looked.js';
import { moving, near } from './moving.js';
import { needsKit, shown } from './shown.js';

const said = (diagnostics: readonly Diagnostic[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|class)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);

test('a variable set in one component reaches the styles of another, and follows when it changes', async () => {
  const screen = await moving(
    `import './meter.css';
    import type { CSSProperties, ReactNode } from 'react';
    function Frame({ tone, wide, children }: { tone: string; wide: number; children: ReactNode }) {
      return <section style={{ '--tone': tone, '--wide': wide } as CSSProperties}>{children}</section>;
    }
    function Bar() { return <i data-testid="bar" className="bar" />; }
    export default function Meter({ tone = 'oklch(1 0 0)', wide = 2 }: { tone?: string; wide?: number }) { return <Frame tone={tone} wide={wide}><Bar /></Frame>; }`,
    {},
    { 'meter.css': '.bar { display: block; background: var(--tone, #111); width: calc(var(--wide) * 10px + 1rem); height: calc(var(--wide, 1) * 10%); opacity: calc(var(--wide) / 4); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('bar', 'backgroundColor'), screen.at('bar', 'width'), screen.at('bar', 'height'), screen.at('bar', 'opacity')], ['#ffffff', 36, '20%', 0.5]);
  await screen.update({ tone: 'rgb(0 0 0 / 40%)', wide: 3 });
  assert.deepEqual([screen.at('bar', 'backgroundColor'), screen.at('bar', 'width'), screen.at('bar', 'height'), screen.at('bar', 'opacity')], ['rgba(0, 0, 0, 0.4)', 46, '30%', 0.75]);
});

test('a variable that only stands in for a value nobody gave is asked for where the element is', async () => {
  const screen = await moving(
    `import './plate.css';
    import type { CSSProperties, ReactNode } from 'react';
    const FALL = 'var(--size)';
    function Player({ ink, strip }: { ink: string; strip: ReactNode }) {
      return <section style={{ '--ink': ink, '--size': '12px' } as CSSProperties}>{strip}</section>;
    }
    export default function Plate({ ink = '#ffffff', tone, line, wide }: { ink?: string; tone?: string; line?: string; wide?: number }) {
      return (
        <Player
          ink={ink}
          strip={<span data-testid="name" className="name" style={{ '--name': tone ?? 'var(--ink)', borderColor: line ?? 'var(--ink)', width: wide ?? FALL } as CSSProperties}><b data-testid="word" className="word">Ada</b></span>}
        />
      );
    }`,
    {},
    { 'plate.css': '.word { color: var(--name); } .name { display: block; border: 1px solid; background: color-mix(in srgb, var(--name) 50%, transparent); }' },
  );
  const now = (): unknown[] => [screen.at('word', 'color'), ...['backgroundColor', 'borderColor', 'width'].map((name) => screen.at('name', name))];
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual(now(), ['#ffffff', 'rgba(255, 255, 255, 0.5)', '#ffffff', 12]);
  await screen.update({ ink: '#000000' });
  assert.deepEqual(now(), ['#000000', 'rgba(0, 0, 0, 0.5)', '#000000', 12]);
  await screen.update({ ink: '#000000', tone: '#ff0000', line: '#00ff00', wide: 40 });
  assert.deepEqual(now(), ['#ff0000', 'rgba(255, 0, 0, 0.5)', '#00ff00', 40]);
});

test('of a variable that is set twice on the way the nearer one counts, and one may be worked out from another', async () => {
  const screen = await moving(
    `import './ring.css';
    function Dot({ id }: { id: string }) { return <i data-testid={id} className="dot" />; }
    export default function Ring({ size = 8 }: { size?: number }) {
      return (
        <div style={{ ['--size' as string]: \`\${size}px\` }}>
          <Dot id="outer" />
          <div className="twice"><Dot id="inner" /></div>
        </div>
      );
    }`,
    {},
    { 'ring.css': '.dot { display: block; width: var(--size); height: var(--high, 3px); } .twice { --high: calc(var(--size) * 2); --size: 5px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('outer', 'width'), screen.at('outer', 'height'), screen.at('inner', 'width'), screen.at('inner', 'height')], [8, 3, 5, 10]);
  await screen.update({ size: 20 });
  assert.deepEqual([screen.at('outer', 'width'), screen.at('inner', 'width')], [20, 5]);
});

test('an element whose own style brings a variable can work out another from it', async () => {
  const screen = await moving(
    `import './step.css';
    import type { CSSProperties } from 'react';
    import { sized } from './sized';
    function Bar() { return <i data-testid="bar" className="bar" />; }
    export default function Step({ size = 4 }: { size?: number }) { return <div className="step" style={sized(size)}><Bar /></div>; }`,
    {},
    {
      'sized.ts': "import type { CSSProperties } from 'react';\nexport const sized = (size: number): CSSProperties => ({ '--size': `${size}px` }) as CSSProperties;",
      'step.css': '.step { --most: calc(var(--high) + 1px); --high: calc(var(--size) * 2); } .bar { display: block; width: var(--size); height: var(--high); min-height: var(--most); }',
    },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('bar', 'width'), screen.at('bar', 'height'), screen.at('bar', 'minHeight')], [4, 8, 9]);
  await screen.update({ size: 10 });
  assert.deepEqual([screen.at('bar', 'width'), screen.at('bar', 'height'), screen.at('bar', 'minHeight')], [10, 20, 21]);
});

test('a style moves to its new value when the variable that changes it comes from around', async () => {
  const screen = await moving(
    `import './slide.css';
    import type { CSSProperties } from 'react';
    function Knob() { return <i data-testid="knob" className="knob" />; }
    export default function Slide({ far = 0 }: { far?: number }) { return <div style={{ '--far': far } as CSSProperties}><Knob /></div>; }`,
    {},
    { 'slide.css': '.knob { display: block; height: 4px; width: calc(var(--far) * 1px); transition: width 200ms linear; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  await screen.update({ far: 100 });
  await screen.advance(100);
  near(screen.at('knob', 'width'), 50, 12, 'half of the way');
  await screen.advance(200);
  near(screen.at('knob', 'width'), 100, 0.5, 'there');
});

test('without anybody who sets it the value of the page holds, and else what var() says after the comma', async () => {
  const screen = await moving(
    `import './chip.css';
    import type { CSSProperties } from 'react';
    function Chip({ id }: { id: string }) { return <b data-testid={id} className="chip">a</b>; }
    export default function Chips() {
      return <main><Chip id="plain" /><p style={{ '--ink': 'red', '--pad': '4px' } as CSSProperties}><Chip id="set" /></p></main>;
    }`,
    {},
    { 'chip.css': ':root { --ink: #222222; } .chip { display: block; border: 1px solid var(--ink, blue); padding-left: var(--pad, 12px); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('plain', 'borderTopColor') ?? screen.at('plain', 'borderColor'), screen.at('plain', 'paddingLeft')], ['#222222', 12]);
  assert.deepEqual([screen.at('set', 'borderTopColor') ?? screen.at('set', 'borderColor'), screen.at('set', 'paddingLeft')], ['#ff0000', 4]);
});

test('a style that a function puts together keeps its variables for everything in the element, also for a list', async () => {
  const screen = await moving(
    `import './dots.css';
    import { styleOf } from './style';
    export default function Dots({ size = 10, tone = 'red' }: { size?: number; tone?: string }) {
      return (
        <div className="dots" style={styleOf(size, tone)} data-testid="box">
          {[0, 1, 2].map((i) => <span key={i} data-testid={\`dot\${i}\`} className="dot" />)}
        </div>
      );
    }`,
    {},
    {
      'style.ts': `import type { CSSProperties } from 'react';
      export function styleOf(size: number, tone: string): CSSProperties { return { '--size': \`\${size}px\`, '--tone': tone, height: size } as CSSProperties; }`,
      'dots.css': '.dots { padding: calc(var(--size) / 2); } .dot { display: block; width: var(--size, 4px); background-color: var(--tone); }',
    },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('box', 'height'), screen.at('box', 'paddingTop') ?? screen.at('box', 'padding')], [10, 5]);
  assert.deepEqual([0, 1, 2].map((i) => screen.at(`dot${i}`, 'width')), [10, 10, 10]);
  await screen.update({ size: 6, tone: 'blue' });
  assert.deepEqual([screen.at('box', 'height'), screen.at('dot2', 'width'), screen.at('dot2', 'backgroundColor')], [6, 6, 'blue']);
});

test('such a variable is turned into a colour a phone reads when the project writes one that it does not', async () => {
  const screen = await moving(
    `import { styleOf } from './style';
    export default function Dots({ tone = 'oklch(1 0 0)' }: { tone?: string }) {
      return <div style={styleOf(tone)}><i data-testid="dot" style={{ display: 'block', height: 4, background: 'var(--tone)' }} /></div>;
    }`,
    {},
    { 'style.ts': `import type { CSSProperties } from 'react';
      export function styleOf(tone: string): CSSProperties { return { '--tone': tone } as CSSProperties; }` },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(screen.at('dot', 'backgroundColor'), '#ffffff');
  await screen.update({ tone: 'oklch(0 0 0)' });
  assert.equal(screen.at('dot', 'backgroundColor'), '#000000');
});

test('a style with variables that is handed to a component keeps them, so that they reach what is in it', async () => {
  const screen = await moving(
    `import './card.css';
    import type { CSSProperties, ReactNode } from 'react';
    function Card({ style, children }: { style?: CSSProperties; children?: ReactNode }) { return <div data-testid="card" className="card" style={style}><Line />{children}</div>; }
    function Line() { return <hr data-testid="line" className="line" />; }
    export default function Page({ gap = 6 }: { gap?: number }) { return <Card style={{ '--gap': \`\${gap}px\`, width: 90 } as CSSProperties} />; }`,
    {},
    { 'card.css': '.card { padding: var(--gap, 1px); } .line { margin-top: var(--gap); border: 0; height: 1px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('card', 'width'), screen.at('card', 'paddingTop') ?? screen.at('card', 'padding'), screen.at('line', 'marginTop')], [90, 6, 6]);
  await screen.update({ gap: 9 });
  assert.deepEqual([screen.at('card', 'paddingTop') ?? screen.at('card', 'padding'), screen.at('line', 'marginTop')], [9, 9]);
});

test('an animation runs with the time a variable from around says', async () => {
  const screen = await moving(
    `import './spin.css';
    import type { CSSProperties } from 'react';
    function Wheel() { return <i data-testid="wheel" className="wheel" />; }
    export default function Page({ speed = 2 }: { speed?: number }) { return <div style={{ '--speed': speed, '--far': '40px' } as CSSProperties}><Wheel /></div>; }`,
    {},
    { 'spin.css': '@keyframes go { to { transform: translateX(var(--far, 8px)); } } .wheel { display: block; width: 8px; height: 8px; animation: go calc(2s / var(--speed, 1)) linear infinite; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  await screen.advance(250);
  near(screen.at('wheel', 'translateX'), 10, 1.5, 'a quarter of the second it takes');
});

test('words are cut out of a gradient whose colours come from around', async () => {
  const screen = await moving(
    `import './words.css';
    import type { CSSProperties } from 'react';
    function Words() { return <p className="words">Hello</p>; }
    export default function Page({ to = '#00ff00' }: { to?: string }) { return <div style={{ '--to': to } as CSSProperties}><Words /></div>; }`,
    {},
    { 'words.css': '.words { background: linear-gradient(90deg, #ff0000, var(--to, #0000ff)); background-clip: text; color: transparent; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const gradients = (): unknown[] => screen.findAll({ type: 'View' }).flatMap(({ style }) => style['backgroundImage'] ?? []);
  assert.deepEqual(gradients(), ['linear-gradient(90deg, #ff0000, #00ff00)']);
  await screen.update({ to: 'black' });
  assert.deepEqual(gradients(), ['linear-gradient(90deg, #ff0000, #000000)']);
});

test('an app whose variables are all in sight says and writes nothing of any at run time', async () => {
  const { code, diagnostics } = await looked(
    `import './plain.css';
    import type { CSSProperties } from 'react';
    export function Row({ n }: { n: number }) { return <div className="row" style={{ '--n': n } as CSSProperties}><b className="cell">a</b></div>; }
    export function Page() { return <main className="row"><b className="cell">b</b><i className="other">c</i></main>; }`,
    { 'plain.css': ':root { --edge: 3px; } .row { --tone: #ff0000; } .cell { color: var(--tone); padding: calc(var(--n, 2) * 1px); } .other { margin: var(--edge); color: var(--nobody, #00ff00); }' },
  );
  assert.doesNotMatch(code, /look-vars|vars\[|useVars|VarScope/);
  assert.deepEqual(said(diagnostics), []);
});

test('what a phone cannot work out of a variable is said, with its place', async () => {
  const { diagnostics } = await looked(
    `import './odd.css';
    import type { CSSProperties } from 'react';
    function Box() { return <div className="odd">a</div>; }
    export function Page({ way }: { way: string }) { return <div className="far" style={{ '--way': way, '--wide': '3px' } as CSSProperties}><Box /></div>; }`,
    { 'odd.css': '.far { --pad: 2em; } .odd { display: flex; transform: rotate(3deg); transform-origin: var(--way) 0; flex-direction: var(--way); width: calc(100% - var(--wide)); padding: var(--pad); }' },
  );
  const found = diagnostics.filter((d) => d.code === 'native-style');
  assert.ok(found.some((d) => /flex-direction.*comes in a variable from around the component/.test(d.message) && d.line === 3), JSON.stringify(found));
  assert.ok(found.some((d) => /transform-origin.*hangs on a variable/.test(d.message)), JSON.stringify(found));
  assert.ok(found.some((d) => /width.*a phone cannot add/.test(d.message)), JSON.stringify(found));
  assert.ok(found.some((d) => /--pad.*measured in the text of this element/.test(d.message) && d.line === 4), JSON.stringify(found));
});

test('elements that are put together above what they stand in read its variables as well', async () => {
  const screen = await moving(
    `import './ring.css';
    import type { CSSProperties, ReactNode } from 'react';
    const vars = (wide: number): CSSProperties => { const size = 40; return { width: size, '--wide': wide } as CSSProperties; };
    export default function Ring({ wide = 3 }: { wide?: number }) {
      const dots: ReactNode[] = [];
      for (let i = 0; i < 3; i++) dots.push(<i key={i} data-testid={\`dot\${i}\`} style={{ top: i }} />);
      return <div className="ring" style={vars(wide)}>{dots}</div>;
    }`,
    {},
    { 'ring.css': '.ring i { display: block; height: 2px; width: calc(var(--wide, 1) * 1px); }' },
  );
  const wide = (): unknown[] => [0, 1, 2].map((i) => screen.at(`dot${i}`, 'width'));
  assert.deepEqual(wide(), [3, 3, 3]);
  await screen.update({ wide: 7 });
  assert.deepEqual(wide(), [7, 7, 7]);
});

test('the fallback of var() holds where a style on the way might set the variable, and so might what is around the component', async () => {
  const screen = await moving(
    `import './far.css';
    import type { CSSProperties, ReactNode } from 'react';
    const vars = (wide?: number): CSSProperties => { const size = 40; return wide === undefined ? { width: size } : ({ width: size, '--wide': wide } as CSSProperties); };
    export function Frame({ wide, children }: { wide: number; children: ReactNode }) { return <section style={{ '--wide': wide } as CSSProperties}>{children}</section>; }
    export function Ring({ wide }: { wide?: number }) { return <div className="ring" style={vars(wide)}><i data-testid="dot" /></div>; }
    export default function Page({ wide, isIn = false }: { wide?: number; isIn?: boolean }) { return isIn ? <Frame wide={9}><Ring wide={wide} /></Frame> : <Ring wide={wide} />; }`,
    { component: 'default' },
    { 'far.css': '.ring i { display: block; height: 2px; width: calc(var(--wide, 5) * 1px); }' },
  );
  assert.equal(screen.at('dot', 'width'), 5);
  await screen.update({ wide: 7 });
  assert.equal(screen.at('dot', 'width'), 7);
  await screen.update({ isIn: true, wide: undefined });
  assert.equal(screen.at('dot', 'width'), 9);
  await screen.update({ isIn: true, wide: 7 });
  assert.equal(screen.at('dot', 'width'), 7);
});

test('what stands in an attribute has its variables from around the element, not from the scope around its children', async () => {
  const screen = await moving(
    `import type { CSSProperties, ReactNode } from 'react';
    function Frame({ tone, label, children }: { tone: string; label: ReactNode; children: ReactNode }) {
      return <section style={{ '--tone': tone } as CSSProperties}><header>{label}</header>{children}</section>;
    }
    export default function Page({ tone = 'red' }: { tone?: string }) {
      return <Frame tone={tone} label={<i data-testid="name" style={{ display: 'block', height: 2, backgroundColor: 'var(--tone)' }} />}><b data-testid="in" style={{ display: 'block', height: 2, backgroundColor: 'var(--tone)' }} /></Frame>;
    }`,
  );
  assert.deepEqual([screen.at('name', 'backgroundColor'), screen.at('in', 'backgroundColor')], ['#ff0000', '#ff0000']);
});

test('a value that a variable of CSS picks by name stands in a table whose name can be written', async () => {
  const source = `import './body.css';
    export default function Body({ look = 'wood' }: { look?: 'wood' | 'steel' | 'carbon' }) { return <div className="body" data-look={look}><i data-testid="in" className="in" /></div>; }`;
  const css = `.body[data-look='wood'] { --a-body: #7a4b2e; } .body[data-look='steel'] { --a-body: #d4d6d9; } .body[data-look='carbon'] { --a-body: #1a1a1d; }
    .in { display: block; height: 2px; background: var(--a-body); }`;
  const screen = await moving(source, {}, { 'body.css': css });
  assert.equal(screen.at('in', 'backgroundColor'), '#7a4b2e');
  await screen.update({ look: 'steel' });
  assert.equal(screen.at('in', 'backgroundColor'), '#d4d6d9');
  assert.doesNotMatch((await looked(source, { 'body.css': css })).code, /const --/);
});

test('a curve and a weight that come from a variable are read when the app runs', async () => {
  const screen = await moving(
    `import './curve.css';
    import type { CSSProperties } from 'react';
    function Bar({ on }: { on: boolean }) { return <div><i data-testid="bar" className="bar" data-on={on || undefined} /><p data-testid="words" className="words">a</p></div>; }
    export default function Page({ on = false, ease = 'cubic-bezier(0.2, 0, 0, 1)', weight = 560 }: { on?: boolean; ease?: string; weight?: number }) {
      return <section style={{ '--ease': ease, '--weight': weight } as CSSProperties}><Bar on={on} /></section>;
    }`,
    {},
    { 'curve.css': '.bar { display: block; height: 4px; width: 1px; transition: width 200ms var(--ease); } .bar[data-on] { width: 50px; } .words { font-weight: var(--weight); }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(screen.at('words', 'fontWeight'), '600');
  const curve = (): string => JSON.stringify(screen.at('bar', 'transitionTimingFunction'));
  const own = curve();
  assert.notEqual(own, '"ease"');
  await screen.update({ ease: 'ease-out', weight: 320 });
  assert.equal(curve(), '"ease-out"');
  assert.equal(screen.at('words', 'fontWeight'), '300');
  await screen.update({ ease: 'cubic-bezier(0.2, 0, 0, 1)' });
  assert.equal(curve(), own);
});

test('what a condition has shown to be there is still known in a function written around the element', needsKit, async () => {
  const source = `import './rows.css';
    interface Lead { parts?: { name: string }[]; by: string | null; busy?: boolean }
    function List({ lead }: { lead: Lead }) {
      return <div className="box">{lead.parts && lead.parts.length > 0 && !lead.busy && <ul className="rows">{lead.parts.map((p) => <li className="row" key={p.name}>{p.name}</li>)}</ul>}
        {lead.by === null ? <p>nobody</p> : <p className="row">{lead.by.toUpperCase()}</p>}</div>;
    }
    export default function Page({ lead }: { lead: Lead }) { return <main className="dark"><List lead={lead} /></main>; }`;
  const css = '.dark { --tone: #fff; } .box { container-type: inline-size; } .rows, .row { color: var(--tone, #111); } @container (min-width: 400px) { .rows { display: grid; grid-template-columns: 1fr 1fr; } .row { padding: 4px; } }';
  const out = await toNative({ 'rows.css': css, 'src.tsx': source }, 'src.tsx', { validate: true });
  assert.match(out.text('src.tsx'), /\(vars\w*\) =>[^]*lead\.parts!\.map/);
  assert.deepEqual(out.diagnostics.filter((d) => /TS\d+/.test(d.message)).map((d) => d.message), []);
});

test('bare words handed to a component that sets a variable of CSS are put in a Text', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `import './app.css';
import type { ComponentPropsWithRef, CSSProperties } from 'react';
function Button({ tone, children, ...rest }: ComponentPropsWithRef<'button'> & { tone: string }) { return <button {...rest} className="btn" style={{ '--ink': tone } as CSSProperties}>{children}</button>; }
function Box({ tone, children }: { tone: string; children: string }) { return <div className="btn" style={{ '--ink': tone } as CSSProperties}>{children}</div>; }
export function App() { return <div><Button tone="#ff0000">Off</Button><Button tone="#00ff00"><b>On</b></Button><Box tone="#0000ff">Box</Box></div>; }`,
    'app.css': '.btn { color: var(--ink); } .btn b { background: var(--ink); }',
  });
  assert.deepEqual(said, []);
  assert.deepEqual([look('Off')['color'], look('On')['backgroundColor'], look('Box')['color']], ['#ff0000', '#00ff00', '#0000ff']);
  await screen.unmount();
});

test('bare words beside an element that asks for a variable of the component they are handed to are in a Text too', needsKit, async () => {
  const { screen, look, said } = await shown({
    'src.tsx': `import './app.css';
import type { CSSProperties, ReactNode } from 'react';
function Card({ tone, children }: { tone: string; children?: ReactNode }) { return <section className="card" style={{ '--ink': tone } as CSSProperties}>{children}</section>; }
export function App() { return <Card tone="#ff0000">bare {1} <b className="b">One</b></Card>; }`,
    'app.css': '.card { color: #123456; } .b { background: var(--ink); }',
  });
  assert.deepEqual(said, []);
  assert.deepEqual([look('One')['backgroundColor'], screen.text().replace(/\s+/g, ' ')], ['#ff0000', 'bare 1 One']);
  await screen.unmount();
});
