import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { converted } from './converted.js';
import { moving, near } from './moving.js';

/** `element.animate()`: keyframes on the UI thread, over the element's own style. */

const errors = (screen: { diagnostics: { severity: string }[] }): unknown[] => screen.diagnostics.filter((d) => d.severity !== 'info');

const SHAKE = `import { useRef, useState } from 'react';
export default function Shake({ dim = 0.8 }: { dim?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<Animation | null>(null);
  const [said, setSaid] = useState('still');
  const go = (options: KeyframeAnimationOptions) => {
    const a = box.current!.animate([{ opacity: 0, transform: 'translateX(-20px)' }, { opacity: 1, transform: 'none' }], { duration: 400, ...options });
    a.onfinish = () => setSaid('over');
    last.current = a;
  };
  return <div>
    <div ref={box} data-testid="box" style={{ opacity: dim }}><hr /></div>
    <button data-testid="go" onClick={() => go({})}>Go</button>
    <button data-testid="stay" onClick={() => go({ fill: 'forwards', delay: 400, easing: 'ease-out' })}>Stay</button>
    <button data-testid="twice" onClick={() => go({ iterations: 2, direction: 'alternate' })}>Twice</button>
    <button data-testid="pause" onClick={() => last.current?.pause()}>Pause</button>
    <button data-testid="on" onClick={() => last.current?.play()}>On</button>
    <button data-testid="back" onClick={() => last.current?.reverse()}>Back</button>
    <button data-testid="cancel" onClick={() => last.current?.cancel()}>Cancel</button>
    <button data-testid="count" onClick={() => setSaid(String(box.current?.getAnimations().length) + ' ' + String(last.current?.playState))}>Count</button>
    <p data-testid="said">{said}</p>
  </div>;
}`;

test('an animation plays its keyframes, tells its end, and leaves the element at its own style', needsKit, async () => {
  const screen = await moving(SHAKE);
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.at('box', 'opacity'), 0.8);
  await screen.press({ testID: 'go' });
  await screen.advance(200);
  const half = screen.at('box', 'opacity');
  assert.ok(typeof half === 'number' && half > 0.3 && half < 0.75, String(half));
  near(screen.at('box', 'translateX'), -20 * (1 - Number(half)), 0.5);
  assert.equal(screen.get({ testID: 'said' }).text, 'still');
  await screen.advance(400);
  assert.equal(screen.at('box', 'opacity'), 0.8);
  assert.ok(!screen.at('box', 'translateX'));
  assert.equal(screen.get({ testID: 'said' }).text, 'over');
  // the component's own style counts again
  await screen.update({ dim: 0.4 });
  assert.equal(screen.at('box', 'opacity'), 0.4);
});

test('an animation waits, stays where it ended, goes there and back, stands still and is taken back', needsKit, async () => {
  const screen = await moving(SHAKE);
  const said = async (): Promise<string> => {
    await screen.press({ testID: 'count' });
    return screen.get({ testID: 'said' }).text;
  };
  await screen.press({ testID: 'stay' });
  await screen.advance(50);
  assert.equal(screen.at('box', 'opacity'), 0.8);
  await screen.advance(900);
  assert.equal(screen.at('box', 'opacity'), 1);
  assert.equal(await said(), '1 finished');
  await screen.press({ testID: 'cancel' });
  await screen.advance(20);
  assert.equal(screen.at('box', 'opacity'), 0.8);
  assert.equal(await said(), '0 idle');
  await screen.press({ testID: 'twice' });
  await screen.advance(560);
  // on its way back in the second round
  const back = Number(screen.at('box', 'opacity'));
  assert.ok(back > 0.2 && back < 0.7, String(back));
  await screen.press({ testID: 'pause' });
  const held = Number(screen.at('box', 'opacity'));
  await screen.advance(300);
  near(screen.at('box', 'opacity'), held, 0.001);
  assert.equal(await said(), '1 paused');
  await screen.press({ testID: 'back' });
  await screen.advance(100);
  assert.ok(Number(screen.at('box', 'opacity')) > held);
});

test('a height by its name in the direction of the text moves as well', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
export default function Fold() {
  const box = useRef<HTMLDivElement>(null);
  return <div><div ref={box} data-testid="box" style={{ height: 80 }} /><button data-testid="go" onClick={() => box.current?.animate([{ blockSize: '80px' }, { blockSize: '0px' }], { duration: 400, easing: 'linear', fill: 'forwards' })}>Go</button></div>;
}`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  await screen.advance(200);
  const half = Number(screen.at('box', 'height'));
  assert.ok(half > 15 && half < 60, String(half));
  await screen.advance(400);
  near(screen.at('box', 'height'), 0, 0.5);
});

test('an element nobody animates stays plain, and what a phone cannot move is refused', async () => {
  const c = await converted(`
import { useRef } from 'react';
export function A() {
  const box = useRef<HTMLDivElement>(null);
  const other = useRef<HTMLDivElement>(null);
  const run = () => {
    if (typeof box.current?.animate === 'function') box.current?.animate({ opacity: [0, 1] }, 200);
    other.current?.animate([{ clipPath: 'inset(0)' }, { clipPath: 'inset(50%)' }], 200);
    other.current?.animate([{ transform: 'translateX(4px) scale(2)' }, { transform: 'scale(1)' }], 200);
    other.current?.focus();
  };
  return <div onClick={run}><div ref={box}><hr/></div><div ref={other}><hr/></div></div>;
}`);
  assert.deepEqual(c.said('native-node'), ['error 8', 'error 9']);
  assert.equal(c.code.match(/<Playing>/g)?.length, 1);
  assert.match(c.code, /<View ref=\{other\}/);
  assert.match(c.code, /if \(true\)|\n\s+box\.current \? animate\(box\.current, \{/);
});

test('the output holds up against the types of the packages', needsKit, async () => {
  const { files } = await toNative({ 'src.tsx': SHAKE });
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.code !== 'rn-text-maybe'), []);
});

test('a handler with a name animates the element it stands on, and hands it on', needsKit, async () => {
  const screen = await moving(`import type { MouseEvent } from 'react';
  export default function Jelly() {
    const settle = (el: HTMLElement) => { el.animate([{ opacity: 0 }, { opacity: 1 }], 400); };
    const press = (event: MouseEvent<HTMLButtonElement>) => settle(event.currentTarget);
    return <button data-testid="go" onClick={press}>Go</button>;
  }`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  await screen.advance(200);
  assert.ok(Number(screen.at('go', 'opacity')) < 0.9);
  await screen.advance(400);
  assert.equal(screen.at('go', 'opacity'), 1);
});

test('an element that plays leaves the screen, and its ref is empty then', needsKit, async () => {
  const screen = await moving(`import { useRef, useState } from 'react';
  export default function Gone() {
    const box = useRef<HTMLDivElement>(null);
    const [on, setOn] = useState(true);
    const [said, setSaid] = useState('');
    return <div>
      {on && <div ref={box} data-testid="box"><hr /></div>}
      <button data-testid="go" onClick={() => { box.current?.animate([{ opacity: 0 }, { opacity: 1 }], 900); setOn(false); }}>Go</button>
      <button data-testid="ask" onClick={() => setSaid(box.current ? 'there' : 'gone')}>Ask</button>
      <p data-testid="said">{said}</p>
    </div>;
  }`);
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  await screen.advance(1000);
  await screen.press({ testID: 'ask' });
  assert.equal(screen.get({ testID: 'said' }).text, 'gone');
});

const PLAY = (body: string, buttons: Record<string, string>, style = '{}') => `import { useRef, useState } from 'react';
export default function Play() {
  const box = useRef<HTMLDivElement>(null);
  const [said, setSaid] = useState('');
  ${body}
  return <div>
    <div ref={box} data-testid="box" style={${style}}><hr /></div>
    ${Object.entries(buttons).map(([name, does]) => `<button data-testid="${name}" onClick={() => { ${does} }}>${name}</button>`).join('\n    ')}
    <p data-testid="said">{said}</p>
  </div>;
}`;

test('an easing goes the way its points and steps say', needsKit, async () => {
  const fade = (easing: string): string => `box.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000, easing: '${easing}' });`;
  const screen = await moving(PLAY('', { plain: fade('linear'), points: fade('linear(0, 0.9 10%, 1)'), even: fade('linear(0, 0.8, 0.2, 1)'), both: fade('steps(3, jump-both)'), none: fade('steps(3, jump-none)') }));
  assert.deepEqual(errors(screen), []);
  const after = async (testID: string, ms: number): Promise<unknown> => {
    await screen.press({ testID });
    await screen.advance(ms);
    const value = screen.at('box', 'opacity');
    await screen.advance(1500);
    return value;
  };
  // the press takes a moment itself: the straight line says how far the time is
  const at = Number(await after('plain', 500));
  assert.ok(at > 0.4 && at < 0.66, String(at));
  // 0.9 at a tenth, then slowly to 1
  near(await after('points', 500), 0.9 + (0.1 * (at - 0.1)) / 0.9, 0.003);
  // the points in between stand at a third and two thirds, and the way goes down from 0.8 to 0.2
  near(await after('even', 500), 0.8 - 0.6 * (at * 3 - 1), 0.03);
  // three steps with a jump at both ends: a quarter, a half, three quarters
  near(await after('both', 500), 0.5, 0.001);
  // and with none at the ends: 0, a half, 1
  near(await after('none', 800), 1, 0.001);
});

test('an open beginning starts where an earlier animation holds the element, and those that are covered are let go', needsKit, async () => {
  const screen = await moving(PLAY(
    `const kept = useRef<Animation | null>(null);
  const to = (x: number) => box.current!.animate({ transform: \`translateX(\${x}px)\` }, { duration: 200, fill: 'forwards' });`,
    { a: 'to(100);', b: 'to(200);', keep: 'kept.current = to(150); kept.current.persist();', dim: "box.current!.animate([{ opacity: 1 }, { opacity: 0.2 }], { duration: 200, fill: 'forwards' });", count: 'setSaid(String(box.current!.getAnimations().length));' },
  ));
  assert.deepEqual(errors(screen), []);
  const count = async (): Promise<string> => {
    await screen.press({ testID: 'count' });
    return screen.get({ testID: 'said' }).text;
  };
  await screen.press({ testID: 'a' });
  await screen.advance(300);
  assert.equal(screen.at('box', 'translateX'), 100);
  await screen.press({ testID: 'b' });
  const seen: number[] = [];
  for (let i = 0; i < 12; i++) {
    seen.push(Number(screen.at('box', 'translateX')));
    await screen.advance(20);
  }
  assert.ok(seen.every((x, i) => x >= 100 && x <= 200 && x >= (seen[i - 1] ?? 0)), seen.join(' '));
  assert.ok(seen.some((x) => x > 110 && x < 190), seen.join(' '));
  assert.equal(seen[seen.length - 1], 200);
  assert.equal(await count(), '1');
  for (let i = 0; i < 6; i++) {
    await screen.press({ testID: i % 2 ? 'a' : 'b' });
    await screen.advance(300);
  }
  assert.equal(await count(), '1');
  // one that moves something else covers nothing
  await screen.press({ testID: 'dim' });
  await screen.advance(300);
  assert.equal(await count(), '2');
  assert.equal(screen.at('box', 'translateX'), 100);
  near(screen.at('box', 'opacity'), 0.2, 1e-9);
  // and one that the code keeps stays
  await screen.press({ testID: 'keep' });
  await screen.advance(300);
  await screen.press({ testID: 'a' });
  await screen.advance(300);
  assert.equal(await count(), '3');
});

test('keyframes that are held in constants are read as if they stood in the call', needsKit, async () => {
  const run = (frames: string): string => `import { useRef } from 'react';
export default function A({ dx = 40 }: { dx?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const shut = { transform: \`translate(\${dx}px, 0px) scale(0.5, 0.5)\`, opacity: 0 };
  const full = { transform: 'none', opacity: 1 };
  const turned = { transform: 'scale(2) translate(4px, 0px)', opacity: 1 };
  const grow = () => { const a = box.current!.animate(${frames}, { duration: 400, easing: 'linear' }); a.pause(); a.play(); };
  return <div><div ref={box} data-testid="box"><hr/></div><button data-testid="go" onClick={grow}>go</button></div>;
}`;
  const screen = await moving(run('[shut, { ...full, offset: 1 }]'));
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  await screen.advance(200);
  const seen = Number(screen.at('box', 'opacity'));
  assert.ok(seen > 0.4 && seen < 0.8, String(seen));
  near(screen.at('box', 'translateX'), 40 * (1 - seen), 0.5);
  near(screen.at('box', 'scaleX'), 0.5 + seen / 2, 0.05);
  // other steps than those it began with, which a browser mixes as a matrix
  assert.deepEqual((await converted(run('[shut, turned]').replace('export default function', 'export function'))).said('native-node'), ['error 7']);
});

test('a value of a keyframe that a phone cannot read is refused with its line', async () => {
  const refused = ["{ width: 'calc(100% - 20px)' }", "{ width: '4rem' }", "{ height: 'auto' }", "{ color: 'var(--x)' }", "{ color: 'currentColor' }", "{ transform: 'translateX(calc(1px + 2%))' }", '{ width: `calc(${n}px + 1%)` }', "{ opacity: 0, transform: 'matrix(1, 0, 0, 1, 0, 0)' }"];
  const read = ["{ width: '50%' }", '{ width: `${n}px` }', "{ opacity: 0.5, transform: 'translate(-50%, .5px) rotate(-1.5turn)' }", "{ color: 'rebeccapurple' }", "{ backgroundColor: 'rgb(0 0 0 / 50%)' }", "{ boxShadow: '0 1px 4px rgba(0, 0, 0, 0.4)' }", "{ filter: 'blur(4px)' }", "{ transform: 'none' }", '{ opacity: n }', "{ color: ['red', '#fff'] }"];
  for (const [frames, wanted] of [[refused, ['error 4']], [read, []]] as const) for (const frame of frames) {
    const c = await converted(`import { useRef } from 'react';
export function A({ n }: { n: number }) {
  const box = useRef<HTMLDivElement>(null);
  const run = () => { box.current!.animate(${frame}, 200); };
  return <div ref={box} onClick={run}><hr/></div>;
}`);
    assert.deepEqual(c.said('native-node'), wanted, frame);
  }
});

// rows in the markup of the list play on the UI thread; which ones a component of its own makes shows only when it runs
for (const [what, row, said] of [['rows of a list', `<li key={name} data-testid={name} style={{ opacity: 0.5 }}><hr /></li>`, 0], ['rows that are only found when the app runs', `<Row key={name} name={name} />`, 1]] as const) test(`${what} glide from where they were, and end at their own style`, needsKit, async () => {
  const screen = await moving(`import { useLayoutEffect, useRef, useState } from 'react';
const Row = ({ name }: { name: string }) => <li data-testid={name} style={{ opacity: 0.5 }}><hr /></li>;
void Row;
export default function List() {
  const [names, setNames] = useState(['ann', 'bob']);
  const [ended, setEnded] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const isFirst = useRef(true);
  useLayoutEffect(() => {
    if (isFirst.current) return void (isFirst.current = false);
    for (const row of Array.from(list.current!.children)) {
      const gliding = row.animate([{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 0.5, transform: 'none' }], { duration: 200, easing: 'linear' });
      gliding.onfinish = () => setEnded((n) => n + 1);
    }
  }, [names]);
  return <div>
    <ul ref={list}>{names.map((name) => ${row})}</ul>
    <button data-testid="turn" onClick={() => setNames([...names].reverse())}>turn</button>
    <p>{ended} ended</p>
  </div>;
}`);
  assert.deepEqual(errors(screen), []);
  assert.equal(screen.diagnostics.filter((d) => d.code === 'native-animation').length, said);
  await screen.press({ testID: 'turn' });
  // both go together, as far down as they are faded: 20 points at nothing, their own place at a half
  const down = (name: string): number => Number(screen.at(name, 'translateY'));
  const began = down('ann');
  assert.ok(began > 0 && began <= 20, String(began));
  for (const name of ['ann', 'bob']) near(screen.at(name, 'opacity'), (20 - down(name)) / 40, 0.01);
  await screen.advance(60);
  near(down('ann'), began - 6, 3);
  await screen.advance(200);
  assert.equal(screen.at('ann', 'opacity'), 0.5);
  assert.equal(screen.at('ann', 'translateY'), undefined);
  assert.match(screen.text(), /2 ended/);
  await screen.unmount();
});

test('a dialog is animated from the moment it opens, before its box is there, and closes when that has played back', needsKit, async () => {
  const screen = await moving(`import { useRef } from 'react';
export default function Sheet() {
  const sheet = useRef<HTMLDialogElement>(null);
  const fade = (back: boolean) => sheet.current!.animate([{ opacity: back ? 1 : 0 }, { opacity: back ? 0 : 1 }], { duration: 200, fill: 'both' });
  const open = () => { sheet.current!.showModal(); fade(false); };
  const close = () => { fade(true).onfinish = () => sheet.current!.close(); };
  return <main><button data-testid="open" onClick={open}>Open</button><dialog ref={sheet} data-testid="sheet"><button data-testid="close" onClick={close}>Close</button></dialog></main>;
}`);
  assert.deepEqual(errors(screen), []);
  for (let round = 0; round < 2; round++) {
    await screen.press({ testID: 'open' });
    // the press took a moment of its own
    const soon = Number(screen.at('sheet', 'opacity'));
    assert.ok(soon >= 0 && soon < 0.6, `it shows at ${soon} before it has played`);
    await screen.advance(40);
    const later = Number(screen.at('sheet', 'opacity'));
    assert.ok(later > soon && later < 1, `${soon} then ${later}`);
    await screen.advance(300);
    assert.equal(screen.at('sheet', 'opacity'), 1);
    await screen.press({ testID: 'close' });
    await screen.advance(400);
    assert.deepEqual(screen.findAll({ testID: 'sheet' }), []);
  }
  await screen.unmount();
});

test('the way to `none` is one to a filter or a shadow that does nothing', needsKit, async () => {
  const screen = await moving(`import { useEffect, useRef } from 'react';
export default function Comes() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.animate([{ filter: 'brightness(3)', boxShadow: '0 0 8px #000000' }, { filter: 'none', boxShadow: 'none' }], { duration: 400 }); }, []);
  return <div ref={box} data-testid="box" className="size-10 bg-white" />;
}`);
  assert.deepEqual(errors(screen), []);
  await screen.advance(200);
  const bright = parseFloat(String(screen.at('box', 'filter')).replace('brightness(', ''));
  near(bright, 2, 0.2);
  assert.match(String(screen.at('box', 'boxShadow')), /^0 0 [34](?:\.\d+)?px rgba\(0, 0, 0, 0\.[45]/);
  await screen.unmount();
});
