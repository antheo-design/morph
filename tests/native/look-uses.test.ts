import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Diagnostic } from '../../src/types.js';
import { looked } from './looked.js';
import { moving } from './moving.js';

const said = (diagnostics: readonly Diagnostic[]): string[] => diagnostics.filter((d) => /^native-(?:style|state|still|class)$/.test(d.code) && d.severity !== 'info').map((d) => d.message);

test('a component that is used in several places has the style of each of them', async () => {
  const screen = await moving(
    `import './uses.css';
    function Art({ id }: { id: string }) { return <i data-testid={id} className="art" />; }
    function Inner({ id }: { id: string }) { return <Art id={id} />; }
    export default function Page({ big = false }: { big?: boolean }) {
      return <section className="page">
        <span className="icon"><Art id="near" /></span>
        <span className="icon"><b><Art id="deep" /></b></span>
        <span className={big ? 'icon big' : 'plain'}><Inner id="through" /></span>
        <Art id="bare" />
      </section>;
    }`,
    {},
    { 'uses.css': '.art { display: block; width: 1px; height: 1px; } .icon > .art { width: 20px; } .page .icon .art { height: 7px; } .big > .art { opacity: 0.5; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (id: string): unknown[] => ['width', 'height', 'opacity'].map((name) => screen.at(id, name));
  assert.deepEqual(now('near').slice(0, 2), [20, 7]);
  assert.deepEqual(now('deep').slice(0, 2), [1, 7]);
  assert.deepEqual(now('through').slice(0, 2), [1, 1]);
  assert.deepEqual(now('bare').slice(0, 2), [1, 1]);
  await screen.update({ big: true });
  assert.deepEqual(now('through'), [20, 7, 0.5]);
  assert.deepEqual(now('near').slice(0, 2), [20, 7]);
});

test('the nearest use answers for a component that stands in another of its own kind', async () => {
  const screen = await moving(
    `import './nest.css';
    import type { ReactNode } from 'react';
    function Box({ id, children }: { id: string; children?: ReactNode }) { return <div data-testid={id} className="box"><p className="words">{children}</p></div>; }
    export default function Page() { return <div><section className="hall"><Box id="outer"><Box id="inner" /></Box></section><Box id="other" /></div>; }`,
    {},
    { 'nest.css': '.box { width: 1px; height: 1px; } .hall > .box { width: 9px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual(['outer', 'inner', 'other'].map((id) => screen.at(id, 'width')), [9, 1, 1]);
});

test('uses that all stand in the same thing are settled while compiling', async () => {
  const { code, diagnostics } = await looked(
    `import './same.css';
    function Art() { return <i className="art">a</i>; }
    export function Page() { return <section><span className="icon"><Art /></span><span className="icon"><Art /></span></section>; }`,
    { 'same.css': '.icon > .art { color: #ff0000; }' },
  );
  assert.deepEqual(said(diagnostics), []);
  assert.doesNotMatch(code, /GroupScope/);
  assert.match(code, /#ff0000|red/i);
});

test('markup that is handed over has the style of the element that shows it', async () => {
  const screen = await moving(
    `import './handed.css';
    import type { ReactNode } from 'react';
    const BELL = <i data-testid="bell" className="art" />;
    const make = (id: string) => <i data-testid={id} className="art" />;
    const ROWS = [{ id: 'one', icon: make('one') }, { id: 'two', icon: make('two') }];
    function Art({ id }: { id: string }) { return <i data-testid={id} className="art" />; }
    function Well({ children }: { children: ReactNode }) { return <div className="well">{children}</div>; }
    function Card({ icon = BELL, picture, big, children }: { icon?: ReactNode; picture: ReactNode; big: boolean; children: ReactNode }) {
      return <section className={big ? 'card big' : 'card'}>
        <span className="icon">{icon}</span>
        <div className="picture">{picture}</div>
        {ROWS.map((row) => <p key={row.id} className="icon">{row.icon}</p>)}
        <Well>{children}</Well>
      </section>;
    }
    export default function Page({ big = false }: { big?: boolean }) {
      return <Card big={big} picture={<Art id="picture" />}><Art id="child" /><span className="icon"><Art id="wrapped" /></span></Card>;
    }`,
    {},
    { 'handed.css': '.art { display: block; width: 1px; height: 1px; } .icon > .art { width: 20px; } .picture > .art { width: 30px; } .well > .art { width: 40px; } .big > .icon > .art { height: 9px; } .big .picture .art { opacity: 0.5; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  const now = (name: string): unknown[] => ['bell', 'picture', 'one', 'two', 'child', 'wrapped'].map((id) => screen.at(id, name));
  assert.deepEqual(now('width'), [20, 30, 20, 20, 40, 20]);
  assert.deepEqual(now('height'), [1, 1, 1, 1, 1, 1]);
  await screen.update({ big: true });
  assert.deepEqual(now('width'), [20, 30, 20, 20, 40, 20]);
  assert.deepEqual(now('height'), [9, 1, 9, 9, 1, 1]);
  assert.equal(screen.at('picture', 'opacity'), 0.5);
});

test('markup outside of any component asks what stands anywhere around it', async () => {
  const screen = await moving(
    `import './free.css';
    import type { ReactNode } from 'react';
    const TICK = <i data-testid="tick" className="tick" />;
    function Box({ icon }: { icon: ReactNode }) { return <div className="box"><p><b>{icon}</b></p></div>; }
    export default function Page({ on = true }: { on?: boolean }) { return on ? <Box icon={TICK} /> : <div>{TICK}</div>; }`,
    {},
    { 'free.css': '.tick { display: block; width: 1px; height: 1px; } .box .tick { width: 12px; }' },
  );
  assert.deepEqual(said(screen.diagnostics), []);
  assert.equal(screen.at('tick', 'width'), 12);
  await screen.update({ on: false });
  assert.equal(screen.at('tick', 'width'), 1);
});

test(':has() sees markup that a name holds, in each place it is shown, and what is handed over cannot be of this component', async () => {
  const source = `import type { ReactNode } from 'react';
    import './has.css';
    function Done({ art, total }: { art?: ReactNode; total?: string }) {
      const slip = total && <p className="slip">{total}</p>;
      return <section className="card">{art && <div className="band" data-testid="band"><div>{art}</div>{slip}</div>}<div className="in" data-testid="in">{!art && slip}<h2>Paid</h2></div></section>;
    }
    export default function Page({ art = false, total }: { art?: boolean; total?: string }) { return <Done art={art ? <i /> : undefined} total={total} />; }`;
  const css = { 'has.css': '.band { padding: 4px; } .band:has(.slip) { padding: 20px; } .in { margin-top: 1px; } .card:has(.band .slip) .in { margin-top: 30px; }' };
  const screen = await moving(source, { props: { art: true, total: '4' } }, css);
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual([screen.at('band', 'padding'), screen.at('in', 'marginTop')], [20, 30]);
  await screen.update({ art: true });
  assert.deepEqual([screen.at('band', 'padding'), screen.at('in', 'marginTop')], [4, 1]);
  await screen.update({ total: '4' });
  assert.equal(screen.at('in', 'marginTop'), 1);
});

test('a finger on one entry of a list changes the look of that one, and of what is in it', async () => {
  const during: unknown[][] = [];
  const screen = await moving(
    `import './rows.css';
    export default function Rows({ tell }: { tell?: () => void }) {
      return <section>{['a', 'b'].map((id) => <button key={id} data-testid={id} className="row" onClick={() => tell?.()}><i data-testid={id + '-dot'} className="dot" /></button>)}</section>;
    }`,
    { props: { tell: () => void during.push(now()) } },
    { 'rows.css': '.row { padding: 4px; } .dot { display: block; width: 4px; height: 4px; } .row:active .dot { width: 9px; }' },
  );
  const now = (): unknown[] => ['a', 'b'].map((id) => screen.at(`${id}-dot`, 'width'));
  assert.deepEqual(said(screen.diagnostics), []);
  assert.deepEqual(now(), [4, 4]);
  // a finger that lifts quickly is seen until after the press has done its work
  await screen.press({ testID: 'b' });
  await screen.advance(200);
  assert.deepEqual(during, [[4, 9]]);
  assert.deepEqual(now(), [4, 4]);
});
