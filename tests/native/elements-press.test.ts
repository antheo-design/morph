import assert from 'node:assert/strict';
import { test } from 'node:test';
import { converted } from './converted.js';

test('a handler that asks nothing of its event is the onPress itself; one that does gets the event it knows', async () => {
  const c = await converted(`
import type { MouseEvent } from 'react';
export function A({ onOpen }: { onOpen: () => void }) { return <button type="button" onClick={onOpen}>Open</button>; }
export function B({ at }: { at: (x: number) => void }) { return <button type="button" onClick={(e) => at(e.clientX)}>Open</button>; }
export function C({ onClick }: { onClick?: (e: MouseEvent<HTMLButtonElement>) => void }) { return <button type="button" onClick={onClick}>Open</button>; }`);
  c.is('A', '<Pressable role="button" onPress={onOpen}><Text>Open</Text></Pressable>');
  c.is('B', '<Pressable role="button" onPress={press((e) => at(e.clientX))}><Text>Open</Text></Pressable>');
  c.is('C', '<Pressable role="button" onPress={press(onClick)}><Text>Open</Text></Pressable>');
});

test('a press inside a clickable box reaches the box unless it is stopped', async () => {
  const c = await converted(`
export function Heard({ open, star }: { open: () => void; star: () => void }) {
  return <div onClick={open}><button type="button" onClick={star}>Star</button></div>;
}
export function Stopped({ open, star }: { open: () => void; star: () => void }) {
  return <div onClick={open}><button type="button" onClick={(e) => { e.stopPropagation(); star(); }}>Star</button></div>;
}
export function Alone({ open }: { open: () => void }) { return <div onClick={open}><hr/></div>; }`);
  // the phone gives a press to the innermost element only: the button passes it on, the box listens
  c.is('Heard', '<Pressable {...pressArea(open)}><Pressable role="button" onPress={press(star)}><Text>Star</Text></Pressable></Pressable>');
  // stopping it is what the phone does by itself; the box is not one element for a screen reader, which would hide the button
  c.is('Stopped', '<Pressable onPress={open} accessible={false}><Pressable role="button" onPress={() => star()}><Text>Star</Text></Pressable></Pressable>');
  c.is('Alone', '<Pressable onPress={open}><View role="separator"/></Pressable>');
});

test('a clickable component around a button hears it as well', async () => {
  const c = await converted(`
import type { ReactNode } from 'react';
function Card({ onClick, children }: { onClick: () => void; children: ReactNode }) { return <article onClick={onClick}>{children}</article>; }
export function List({ open, star }: { open: () => void; star: () => void }) {
  return <Card onClick={open}><button type="button" onClick={star}>Star</button></Card>;
}`);
  c.is('Card', '<Pressable {...pressArea(onClick)} role="article"><Content>{children}</Content></Pressable>');
  // in the box of the card the button is as wide as its word, as on the page: a line holds it
  c.is('List', `<Card onClick={open}><View style={{flexDirection:'row',flexWrap:'wrap',alignItems:'center'}}><Pressable role="button" onPress={press(star)}><Text>Star</Text></Pressable></View></Card>`);
});

test('links open their address after their handler', async () => {
  const c = await converted(`
export function Out() { return <a href="https://a.dev" target="_blank" rel="noreferrer">Site</a>; }
export function Both({ track }: { track: () => void }) { return <a href="/orders" onClick={track}>Orders</a>; }
export function Card() { return <a href="/a"><div>Block</div></a>; }
export function Jump() { return <a href="#part">Part</a>; }
export function Nowhere() { return <a href="#">Part</a>; }`);
  c.is('Out', `<Text role="link" onPress={() => openLink('https://a.dev')}>Site</Text>`);
  c.is('Both', `<Text role="link" onPress={press(track, () => openLink('/orders'))}>Orders</Text>`);
  c.is('Card', `<Pressable role="link" onPress={() => openLink('/a')}><Text>Block</Text></Pressable>`);
  c.is('Jump', `<Text role="link" onPress={jumpTo('part')}>Part</Text>`);
  c.is('Nowhere', '<Text role="link">Part</Text>');
  assert.deepEqual(c.said('native-link'), []);
});

test('double click, context menu, pointer and touch handlers get the events they read', async () => {
  const c = await converted(`
export function A({ go }: { go: (what: string) => void }) {
  return <div onDoubleClick={() => go('two')} onContextMenu={(e) => { e.preventDefault(); go('menu'); }}><hr/></div>;
}
export function Drag({ move, end }: { move: (x: number) => void; end: () => void }) {
  return <div onPointerDown={(e) => move(e.clientX)} onPointerUp={end} style={{ touchAction: 'none' }}><hr/></div>;
}`);
  c.is('A', `<Pressable onPress={doublePress(() => go('two'))} onLongPress={holdPress((e) => { e.preventDefault(); go('menu'); })}><View role="separator"/></Pressable>`);
  // with touch-action none the finger stays with this element, whatever scrolls around it, and on Android too
  assert.match(c.code, /onTouchStart=\{pointer\('pointerdown', \(e\) => move\(e\.clientX\)\)\}\s+onTouchEnd=\{end\}\s+onStartShouldSetResponder=\{\(\) => true\}\s+onResponderGrant=\{\(\) => true\}\s+onResponderTerminationRequest=\{\(\) => false\}/);
});

test('a shape of a drawing hears two quick presses and a long one', async () => {
  const c = await converted(`
export function A({ go }: { go: (what: string) => void }) {
  return <svg viewBox="0 0 9 9"><g onClick={() => go('one')} onDoubleClick={() => go('two')} onContextMenu={(e) => { e.preventDefault(); go('menu'); }}><circle r="3" /></g></svg>;
}`);
  assert.match(c.code, /<G\s+onPress=\{doublePress\(\s*\(\) => go\('two'\),\s*\(\) => go\('one'\),?\s*\)\}\s+onLongPress=\{holdPress\(/);
  assert.deepEqual(c.said('native-event'), []);
});

test('hover, keys and the wheel are left out with a note, and so is what only they used', async () => {
  const c = await converted(`
import { useState } from 'react';
export function A() {
  const [on, setOn] = useState(false);
  const wheel = () => console.log('wheel');
  return (
    <div
      onMouseEnter={() => setOn(true)}
      onMouseLeave={() => setOn(false)}
      onWheel={wheel}
      onKeyDown={() => {}}
      tabIndex={0}
    >
      {on ? 'on' : 'off'}
    </div>
  );
}`);
  c.is('A', `<View {...whileTouched(() => setOn(true), () => setOn(false))}><Text>{on ? 'on' : 'off'}</Text></View>`);
  assert.doesNotMatch(c.code, /wheel/);
  assert.deepEqual([...c.said('native-hover'), ...c.said('native-event'), ...c.said('native-tab-order')], ['info 8', 'info 10', 'info 11', 'info 12']);
});

test('dropping files: a note where pressing still works, a warning where nothing does', async () => {
  const c = await converted(`
export function A({ pick }: { pick: () => void }) { return <div onDragOver={(e) => e.preventDefault()} onDrop={pick} onClick={pick}><hr/></div>; }
export function B({ pick }: { pick: () => void }) { return <div onDragOver={(e) => e.preventDefault()} onDrop={pick}><hr/></div>; }`);
  assert.deepEqual(c.said('native-event'), ['info 2', 'warning 3']);
});

test('a small icon button gets a touch area of 44 points, one with room does not', async () => {
  const c = await converted(`
export function Small() { return <div><button type="button" onClick={() => {}} aria-label="Close" className="h-8 w-8"><hr/></button></div>; }
export function Large() { return <div><button type="button" onClick={() => {}} aria-label="Close" className="h-12 w-12"><hr/></button></div>; }`);
  // h-8 is 32 points: 6 more on each side make 44
  assert.match(c.code, /function Small[\s\S]*hitSlop=\{6\}[\s\S]*function Large/);
  assert.doesNotMatch(c.code.slice(c.code.indexOf('function Large')), /hitSlop/);
});

test('keys typed in a field reach the box around it, from the inside out', async () => {
  const c = await converted(`
import { useState } from 'react';
export function A({ outer, inner }: { outer: () => void; inner: () => void }) {
  const [q, setQ] = useState('');
  return <div onKeyDown={outer}><input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={inner} /></div>;
}`);
  c.is('A', '<View><TextField value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={upward(inner, outer)}/></View>');
  assert.deepEqual(c.said('native-event'), []);
});

test('pictures: sizes known, unknown, pressed, and a file of the website', async () => {
  const c = await converted(`
export function Known({ src }: { src: string }) { return <img src={src} alt="A" width="40" height={30} loading="lazy" />; }
export function Free({ src }: { src: string }) { return <img src={src} alt="A" />; }
export function Pressed({ src, open }: { src: string; open: () => void }) { return <img src={src} alt="A" width={4} height={3} onClick={open} />; }
export function Local() { return <img src="/logo.png" alt="" width={4} height={3} />; }`);
  c.is('Known', '<Image src={src} alt="A" width={40} height={30}/>');
  c.is('Free', '<Picture src={src} alt="A"/>');
  c.is('Pressed', '<Picture src={src} alt="A" width={4} height={3} onClick={open}/>');
  assert.deepEqual(c.said('native-image'), ['error 5']);
});

test('a button runs its onClickCapture before its onClick; one on a box around buttons is said not to run', async () => {
  const c = await converted(`
export function Both({ first, then }: { first: () => void; then: () => void }) { return <button type="button" onClickCapture={first} onClick={then}>Go</button>; }
export function Only({ moved }: { moved: { current: boolean } }) { return <button type="button" onClickCapture={(e) => { if (moved.current) e.preventDefault(); }}>Go</button>; }
export function Around({ first, then }: { first: () => void; then: () => void }) { return <div onClickCapture={first}><button type="button" onClick={then}>Go</button></div>; }`);
  c.is('Both', '<Pressable role="button" onPress={press(inTurn(first, then))}><Text>Go</Text></Pressable>');
  c.is('Only', '<Pressable role="button" onPress={press((e) => { if (moved.current) e.preventDefault(); })}><Text>Go</Text></Pressable>');
  assert.deepEqual(c.said('native-event'), ['warning 4']);
});
