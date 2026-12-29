import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagnostic } from '../../src/types.js';
import { needsKit } from '../native.js';
import { looked } from './looked.js';
import { moving } from './moving.js';

const said = (diagnostics: readonly Diagnostic[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|class)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);

test('a style asks how wide the box around its element is, in the same component and in another', async () => {
  const screen = await moving(
    `import './card.css';
    function Foot() { return <div data-testid="foot" className="foot"><i className="dot" /></div>; }
    export default function Card({ wide }: { wide: number }) {
      return <section data-testid="card" className="card" style={{ width: wide }}><div data-testid="head" className="head"><i className="dot" /></div><Foot /></section>;
    }`,
    { props: { wide: 300 } },
    { 'card.css': `.card { container: card / inline-size; padding: 0 20px; box-sizing: border-box; display: flex; flex-direction: column; } .head, .foot { display: flex; gap: 4px; height: 20px; } .dot { width: 4px; height: 4px; }
      @container card (max-width: 300px) { .head { gap: 1px; } } @container (min-width: 301px) { .foot { gap: 9px; } }` },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('head', 'gap'), screen.at('foot', 'gap')], [1, 4]);
  // 320 with its padding is 280 for what is in it
  await screen.update({ wide: 320 });
  assert.deepEqual([screen.at('head', 'gap'), screen.at('foot', 'gap')], [1, 4]);
  await screen.update({ wide: 341 });
  assert.deepEqual([screen.at('head', 'gap'), screen.at('foot', 'gap')], [4, 9]);
});

test('a container that is one of a list keeps its key, and tells only what is in it', async () => {
  const { code, diagnostics } = await looked(
    `export function List({ all }: { all: string[] }) {
      return <ul>{all.map((one) => <li key={one} className="@container"><p className="text-sm @sm:text-lg">{one}</p></li>)}</ul>;
    }`,
    { 'globals.css': '@import "tailwindcss";' },
  );
  assert.deepEqual(said(diagnostics), []);
  assert.match(code, /<ContainerScope\s+key=\{one\}>/);
  assert.match(code, /holds\(vars, 'width', 384\)/);
});

test('classes that bring the space before them along are read as classes of their own', async () => {
  const { code, diagnostics } = await looked(
    `import './box.css';
    export function Box({ className, big }: { className?: string; big?: boolean }) {
      return <div className={\`box\${className ? \` \${className}\` : ''}\${big ? ' big' : ''}\`}><b>x</b></div>;
    }`,
    { 'box.css': '.box { padding: 3px; } .big { padding: 7px; }' },
  );
  assert.deepEqual(said(diagnostics), []);
  assert.match(code, /big && styles\.\w+/);
});

test('a padding that is a share of the box around it with points in it is worked out once that is laid out', async () => {
  const screen = await moving(
    `import './words.css';
    export default function Page({ wide }: { wide: number }) {
      return <section data-testid="page" className="page" style={{ width: wide }}><p data-testid="words" className="words">a</p><i data-testid="dot" className="dot" /></section>;
    }`,
    { props: { wide: 700 } },
    { 'words.css': `.page { container-type: inline-size; padding: 0 10px; box-sizing: border-box; } .words { padding-inline: max(0px, (100% - 400px) / 2); } .dot { display: block; height: 1px; margin-left: calc(50% - 8px); }
      @container (min-width: 500px) { .dot { height: 9px; } }` },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (): unknown[] => [screen.at('words', 'paddingLeft') ?? screen.at('words', 'paddingHorizontal'), screen.at('dot', 'marginLeft')];
  assert.deepEqual([...now(), screen.at('dot', 'height')], [140, 332, 9]);
  await screen.update({ wide: 300 });
  assert.deepEqual(now(), [0, 132]);
  // the same box is one for `@container` as well
  assert.equal(screen.at('dot', 'height'), 1);
});

test('a container whose padding changes tells its size without the padding it has at the time', async () => {
  const screen = await moving(
    `import './card.css';
    export default function Card({ frame }: { frame?: string }) {
      return <section data-testid="card" className="card" data-frame={frame} style={{ width: 310 }}><div data-testid="head" className="head"><i className="dot" /></div></section>;
    }`,
    { props: {} },
    { 'card.css': `.card { container: card / inline-size; box-sizing: border-box; border: 1px solid red; } .card[data-frame='shell'] { padding: 4px 8px; } .head { display: flex; gap: 4px; height: 20px; } .dot { width: 4px; height: 4px; }
      @container card (max-width: 300px) { .head { gap: 1px; } }` },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  // 308 without its border, and 292 without the padding of the shell
  assert.equal(screen.at('head', 'gap'), 4);
  await screen.update({ frame: 'shell' });
  assert.equal(screen.at('head', 'gap'), 1);
});

test('a container whose padding is a share of what is around it is still told', async () => {
  const { diagnostics } = await looked(
    `import './card.css';
    export function Card() { return <section className="card"><div className="head">x</div></section>; }`,
    { 'card.css': '.card { container-type: inline-size; padding: 0 5%; } @container (min-width: 301px) { .head { margin-top: 9px; } }' },
  );
  assert.match(said(diagnostics).join(), /its padding is a share of what is around it/);
});

const SHARES = `import type { CSSProperties, ReactNode } from 'react';
function Card({ children }: { children: ReactNode }) {
  return <div data-testid="card" className="@container p-[var(--pad)]">{children}</div>;
}
export function Page({ n = 2 }: { n?: number }) {
  return <main data-testid="page" className="[container-type:size]" style={{ '--pad': 'clamp(8px, 5cqi, 30px)' } as CSSProperties}>
    <div data-testid="box" className="w-[50cqw]" style={{ height: \`calc(100cqh / \${n})\`, marginLeft: \`\${n}cqi\` }} />
    <p data-testid="small" className="text-[4cqmin]">a</p>
    <Card><p data-testid="word" className="mt-[10cqi]">b</p></Card>
  </main>;
}`;

test('cqw, cqi, cqh and cqmin are shares of the nearest container, and those in a variable of the one around where it is used', needsKit, async () => {
  const frames: Record<string, { x: number; y: number; width: number; height: number }> = { page: { x: 0, y: 0, width: 400, height: 600 }, card: { x: 0, y: 0, width: 200, height: 100 } };
  const screen = await moving(SHARES, { layout: ({ props }) => frames[String(props['testID'])] ?? null });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), [], screen.code);
  assert.deepEqual(['width', 'height', 'marginLeft'].map((name) => screen.at('box', name)), [200, 300, 8]);
  assert.equal(screen.at('small', 'fontSize'), 16);
  // the card is a container too, and is in the page: its own padding is a share of the page, what is in it one of the card
  assert.equal(screen.at('card', 'padding'), 20);
  // 200 wide with 20 on either side leaves 160 for what is in it
  assert.equal(screen.at('word', 'marginTop'), 16);
});

test('without a container the window is what they are shares of, and a unit nobody knows is said to be lost', async () => {
  const c = await looked(`export function Box() { return <div className="border" style={{ width: '50cqi', height: '2ric' }}><hr/></div>; }`);
  assert.match(c.code, /width: width2 \* 0\.5/);
  assert.match(c.said('native-style').join(), /height.*a phone has nothing that is measured in ric/);
});

const SIDES = `.box { container-type: inline-size; display: flex; flex-direction: column; }
  .title { display: flex; gap: clamp(6px, 5cqi, 20px); padding: 2px; } .wide { gap: 10cqi; } .plain { display: flex; gap: 3px; }`;

test('a class that is handed over is a share of the container where it lands, not of where it was written', needsKit, async () => {
  const screen = await moving(
    `import './sides.css';
    import { Title } from './title';
    const KINDS = { one: 'title', both: 'title wide' };
    export default function Two({ kind }: { kind: 'one' | 'both' }) {
      return <main>
        <section className="box" style={{ width: 200 }}><Title id="small" className={KINDS[kind]} /></section>
        <section className="box" style={{ width: 300 }}><Title id="large" className={KINDS[kind]} /><div className="box" style={{ width: 80 }}><Title id="inner" className={KINDS[kind]} /></div></section>
        <Title id="free" className="plain" />
      </main>;
    }`,
    { props: { kind: 'one' } },
    { 'sides.css': SIDES, 'title.tsx': `export function Title({ id, className }: { id: string; className?: string }) { return <div data-testid={id} className={className}><hr /><hr /></div>; }` },
  );
  const gaps = (): unknown[] => ['small', 'large', 'inner', 'free'].map((id) => screen.at(id, 'gap') ?? screen.at(id, 'rowGap'));
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual(gaps(), [10, 15, 6, 3]);
  await screen.update({ kind: 'both' });
  assert.deepEqual(gaps(), [20, 30, 8, 3]);
  assert.equal(screen.at('small', 'padding') ?? screen.at('small', 'paddingTop'), 2);
});

test('a class that is handed over inside one component is read at the element, below the container that stands there', needsKit, async () => {
  const screen = await moving(
    `import './sides.css';
    function Shell({ className }: { className?: string }) {
      return <section className="box" style={{ width: 240 }}><div data-testid="title" className={className}><i /><i /></div></section>;
    }
    const KINDS = { a: 'title', b: 'plain' };
    export default function One({ kind }: { kind: 'a' | 'b' }) { return <Shell className={KINDS[kind]} />; }`,
    { props: { kind: 'a' } },
    { 'sides.css': SIDES },
  );
  assert.equal(screen.at('title', 'gap') ?? screen.at('title', 'rowGap'), 12);
});

test('without any container a class that is handed over is a share of the window', async () => {
  const { text } = await looked(
    `import './t.css';
    export function Title({ className }: { className?: string }) { return <div className={className}><b>x</b></div>; }
    const KINDS = { a: 'title', b: '' };
    export function Page({ kind }: { kind: 'a' | 'b' }) { return <Title className={KINDS[kind]} />; }`,
    { 't.css': '.title { display: flex; gap: 10cqi; }' },
  );
  const table = text('morph-native/classes.ts');
  assert.match(table, /Dimensions\.get\('window'\)\.width/);
  assert.doesNotMatch(table, /morph:|spanOf/);
});

test('a container that is handed attributes nobody knows beforehand is measured as any other', needsKit, async () => {
  const screen = await moving(
    `export default function Card({ wide, ...rest }: { wide?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
      return <div {...rest} data-testid="card" style={{ containerType: 'inline-size', width: 240 }}><p data-testid="inside" style={{ width: '50cqw' }}>a</p></div>;
    }`,
    { props: { id: 'one' } },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(screen.at('inside', 'width'), 120);
});
