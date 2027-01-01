import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ProofReport } from '../../src/form/proof-types.js';
import { faultsOf } from '../../src/proof/faults.js';
import { prove } from '../../src/proof/index.js';
import { readerOf } from '../../src/readers/index.js';

const READERS = { react: await readerOf('react'), 'react-native': await readerOf('react-native') };

/*
 * A page and a phone show other elements, so Proof reduces both to what they share. Every pair here is written by hand:
 * the phone's side is what a person who knows React Native would write, not what Morph writes. Each comes with files that
 * look alike and do something else, which must never be called the same.
 */
type Files = Record<string, string>;
const units = (framework: 'react' | 'react-native', files: Files) => {
  const all = new Map(Object.entries(files));
  return [...all].map(([file, code]) => READERS[framework]!({ file, code, files: all }));
};
const compare = (react: string | Files, native: string | Files): ProofReport[] =>
  prove(units('react', typeof react === 'string' ? { 'part.tsx': react } : react), units('react-native', typeof native === 'string' ? { 'part.tsx': native } : native));
const wrong = (reports: ProofReport[]): string[] => reports.flatMap((r) => r.obligations.filter((o) => o.verdict !== 'proved').map((o) => `${o.verdict}: ${o.what}: ${o.reason ?? ''}`));
const isSame = (react: string | Files, native: string | Files): void => assert.deepEqual(wrong(compare(react, native)), []);
const isNotSame = (react: string | Files, native: string | Files, says: RegExp): void => {
  const found = wrong(compare(react, native));
  assert.ok(found.some((f) => says.test(f)), `${says} is not among:\n${found.join('\n') || '(all proved)'}`);
};
/** Each change is made to the phone's file, and must be there to be made. */
const notSameWhen = (react: string, native: string, changes: [from: string, to: string, says: RegExp][]): void => {
  isSame(react, native);
  for (const [from, to, says] of changes) {
    assert.ok(native.includes(from), `nothing to change: ${from}`);
    isNotSame(react, native.replace(from, () => to), says);
  }
};

const COUNTER = `import { useState } from 'react';
export function Counter({ label, onCount }: { label: string; onCount?: (n: number) => void }) {
  const [n, setN] = useState(0);
  return (
    <section className="flex gap-2 rounded-xl p-4">
      <h2 className="text-lg">{label}</h2>
      {n > 3 && <p className="text-red-500">That is a lot</p>}
      <button type="button" className="px-3" onClick={() => { setN(n + 1); onCount?.(n + 1); }}>Add one, {n} so far</button>
    </section>
  );
}`;
const COUNTER_NATIVE = `import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
export function Counter({ label, onCount }: { label: string; onCount?: (n: number) => void }) {
  const [n, setN] = useState(0);
  return (
    <View style={styles.box}>
      <Text role="heading" style={styles.title}>{label}</Text>
      {n > 3 && <Text style={styles.much}>That is a lot</Text>}
      <Pressable role="button" style={styles.button} onPress={() => { setN(n + 1); onCount?.(n + 1); }}>
        <View><Text>Add one, {n} so far</Text></View>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({ box: { gap: 8 }, title: { fontSize: 18 }, much: { color: 'red' }, button: { padding: 12 } });`;

const FIELD = `import { useId, useState } from 'react';
export function Mail({ label, onSend }: { label: string; onSend: (mail: string) => void }) {
  const id = useId();
  const [mail, setMail] = useState('');
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} type="email" value={mail} placeholder="you@example.com" onChange={(e) => setMail(e.target.value)} />
      <button type="button" disabled={!mail} onClick={() => onSend(mail)}>Send</button>
    </div>
  );
}`;
const FIELD_NATIVE = `import { useId, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { TextField } from './morph-native/form-text';
import { pressLabel } from './morph-native/form-scope';
export function Mail({ label, onSend }: { label: string; onSend: (mail: string) => void }) {
  const id = useId();
  const [mail, setMail] = useState('');
  return (
    <View>
      <Text onPress={pressLabel(id)}>{label}</Text>
      <TextField id={id} type="email" aria-label={label} value={mail} placeholder="you@example.com" onChange={(e) => setMail(e.target.value)} />
      <Pressable role="button" disabled={!mail} onPress={() => onSend(mail)}><Text>Send</Text></Pressable>
    </View>
  );
}`;

describe('a page and a phone', () => {
  it('are the same when the parts, the words, the state and the handlers are, whatever boxes stand around them', () => {
    notSameWhen(COUNTER, COUNTER_NATIVE, [
      ['n > 3', 'n >= 3', /That is a lot|shown|condition/i],
      ['That is a lot', 'That is a lot!', /the same text/],
      ['setN(n + 1);', 'setN(n + 2);', /click/],
      [' onCount?.(n + 1);', '', /click/],
      ['<Pressable role="button"', '<Pressable', /role/],
      ['role="heading" ', '', /role|parts/],
      ['useState(0)', 'useState(1)', /starts/],
      ['Add one, {n}', 'Add one,{n}', /the same text/],
    ]);
    const [report] = compare(COUNTER, COUNTER_NATIVE);
    assert.ok(report!.outside.some((s) => s.startsWith('How it looks and which boxes')), 'the report says what it leaves out');
  });

  it('take a field for the same when it shows, stores and is called the same', () => {
    notSameWhen(FIELD, FIELD_NATIVE, [
      ['aria-label={label} ', '', /a screen reader has a name for <input>/],
      ['disabled={!mail}', 'disabled={!!mail}', /disabled/],
      ['value={mail} ', '', /value/],
      ['setMail(e.target.value)', 'setMail(e.target.value.trim())', /input/],
      ['type="email"', 'type="text"', /type/],
      ['onPress={pressLabel(id)}', '', /same parts/],
    ]);
  });

  it('hold no hover and no keys on a phone, and the report says so; a finger is a pointer', () => {
    const page = `import { useState } from 'react';
export function Pad({ onMove }: { onMove: (x: number) => void }) {
  const [down, setDown] = useState(false);
  const [over, setOver] = useState(false);
  return (
    <div className={over ? 'bg-zinc-100' : ''} onMouseEnter={() => setOver(true)} onMouseLeave={() => setOver(false)} onKeyDown={(e) => { if (e.key === 'Escape') setDown(false); }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDown(true); }} onPointerMove={(e) => { if (down) onMove(e.clientX); }} onPointerUp={() => setDown(false)}>
      {down ? 'Dragging' : 'Still'}
    </div>
  );
}`;
    const phone = `import { useState } from 'react';
import { Text, View } from 'react-native';
import { pointer, whileTouched } from './morph-native/element-pointer';
export function Pad({ onMove }: { onMove: (x: number) => void }) {
  const [down, setDown] = useState(false);
  const [over, setOver] = useState(false);
  return (
    <View {...whileTouched(() => setOver(true), () => setOver(false))} style={over && { backgroundColor: '#f4f4f5' }}
      onTouchStart={() => setDown(true)} onTouchMove={pointer('pointermove', (e) => { if (down) onMove(e.clientX); })} onTouchEnd={() => setDown(false)}>
      <Text>{down ? 'Dragging' : 'Still'}</Text>
    </View>
  );
}`;
    notSameWhen(page, phone, [
      ['e.clientX', 'e.clientY', /touchmove/],
      ['if (down) ', '', /touchmove/],
      [' onTouchEnd={() => setDown(false)}', '', /touchend/],
    ]);
    const said = compare(page, phone)[0]!.outside.join('\n');
    for (const about of [/pointer rests/, /Keys pressed/, /setPointerCapture/]) assert.match(said, about);
  });

  it('have a space beside a box as a gap, and one between words as a space', () => {
    const page = (inner: string) => `export function Row({ name, on }: { name: string; on: boolean }) { return <div>${inner}</div>; }`;
    const phone = (inner: string) => `import { Pressable, Text, TextInput, View } from 'react-native';\nexport function Row({ name, on }: { name: string; on: boolean }) { return <View>${inner}</View>; }`;
    const add = '<Pressable role="button"><Text>Add</Text></Pressable>';
    isSame(page(`<p>{name}</p>{' '}<button>Add</button>{' '}<p>now</p>`), phone(`<Text>{name}</Text>${add}<Text>now</Text>`));
    isSame(page('Name: <button>Add</button> now'), phone(`<Text>Name:</Text>${add}<Text>now</Text>`));
    isSame(page(`{on && <p>on</p>} <span>{name}</span>`), phone(`{on && <Text>on</Text>}<Text>{name}</Text>`));
    isSame(page('<p> {name} </p><button> Add </button>'), phone(`<Text>{name}</Text>${add}`));
    isNotSame(page('<span>{name} </span><i>now</i>'), phone('<Text>{name}<Text>now</Text></Text>'), /text/);
    // words that stand in one line need theirs, whatever tags they are in
    isSame(page('<b>{name}</b> <i>now</i>'), phone('<Text><Text>{name}</Text> <Text>now</Text></Text>'));
    isNotSame(page('<b>{name}</b> <i>now</i>'), phone('<Text><Text>{name}</Text><Text>now</Text></Text>'), /same text/);
    isNotSame(page('{name} <a href="/a">more</a> here'), phone('<Text>{name}<Text>more</Text>here</Text>'), /text/);
    isNotSame(page('<p className="inline">{name}</p> <span>now</span>'), phone('<Text>{name}<Text>now</Text></Text>'), /same text/);
    isNotSame(page(`<pre>{name}{'\\n'}<button>Add</button></pre>`), phone(`<Text>{name}</Text>${add}`), /text/);
    // a space that cannot be broken is a letter
    isNotSame(page(`Name:{'\\u00a0'}<button>Add</button>`), phone(`<Text>Name:</Text>${add}`), /text/);
    isNotSame(page('Name: <button>Add</button>'), phone(`<Text>Names:</Text>${add}`), /text/);
  });

  it('are asked which of the parts around a press hear it too', () => {
    const card = (inner: string) => `export function Card({ onOpen, onLike }: { onOpen: () => void; onLike: () => void }) {
  return <div onClick={onOpen}>A card <button onClick={${inner}}>Like</button></div>;
}`;
    const phone = (outer: string, inner: string) => `import { Pressable, Text } from 'react-native';
import { hearPresses, press } from './morph-native/element-events';
export function Card({ onOpen, onLike }: { onOpen: () => void; onLike: () => void }) {
  return <Pressable ${outer}><Text>A card </Text><Pressable role="button" onPress={${inner}}><Text>Like</Text></Pressable></Pressable>;
}`;
    const hears = 'ref={hearPresses(onOpen)} onPress={onOpen}';
    // a click goes up to the card, and with stopPropagation it does not
    isSame(card('onLike'), phone(hears, 'press(onLike)'));
    isSame(card('(e) => { e.stopPropagation(); onLike(); }'), phone('onPress={onOpen}', '() => { onLike(); }'));
    isNotSame(card('onLike'), phone('onPress={onOpen}', 'onLike'), /press-also-reaches/);
    isNotSame(card('(e) => { e.stopPropagation(); onLike(); }'), phone(hears, 'press(() => { onLike(); })'), /press-also-reaches/);
  });

  it('follow a link, and read what is spread through a helper', () => {
    const page = `import type { AnchorHTMLAttributes } from 'react';
export function More({ to, ...props }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <p><a href={to}>Read more</a><span aria-label="new" {...props} /></p>;
}`;
    const phone = `import { Text, View } from 'react-native';
import { openLink } from './morph-native/element-link';
import { textProps } from './morph-native/element-props';
import type { LinkAttributes } from './morph-native/element-types';
export function More({ to, ...props }: { to: string } & LinkAttributes) {
  return <View><Text role="link" onPress={() => openLink(to)}>Read more</Text><Text {...textProps({ 'aria-label': 'new', ...props })} /></View>;
}`;
    notSameWhen(page, phone, [
      ['openLink(to)', "openLink(to + '?ref=app')", /href/],
      ["'aria-label': 'new', ...props", "...props, 'aria-label': 'new'", /aria-label/],
      [' role="link"', '', /role/],
    ]);
  });

  it('let content ride in the rest of the props on both sides, and show no part a phone does not have', () => {
    const page = `import type { HTMLAttributes } from 'react';
export const Card = ({ tone, ...props }: { tone: string } & HTMLAttributes<HTMLDivElement>) => <section data-tone={tone} {...props} />;`;
    const phone = `import { View, type ViewProps } from 'react-native';
export const Card = ({ tone, ...props }: { tone: string } & ViewProps) => <View {...props} />;`;
    notSameWhen(page, phone, [
      [' {...props} />', ' />', /./],
      ['<View {', '<section {', /./],
    ]);
  });

  it('know which parts hear a press: a View takes an `onPress` and never calls it', () => {
    const page = `export const Row = ({ onPick }: { onPick: () => void }) => <div onClick={() => onPick()}>Pick</div>;`;
    const phone = (part: string, hears = 'onPress={() => onPick()}') => `import { Pressable, ScrollView, Text, View } from 'react-native';
import { hearPresses } from './morph-native/element-events';
import { MotionPressable, MotionView } from './morph-native/motion-elements';
export const Row = ({ onPick }: { onPick: () => void }) => <${part} ${hears}><Text>Pick</Text></${part}>;`;
    for (const part of ['Pressable', 'Text', 'MotionPressable']) isSame(page, phone(part));
    for (const part of ['View', 'ScrollView', 'MotionView']) isNotSame(page, phone(part), /React shows <part> where React Native shows the text/);
    isSame(page, phone('View', 'ref={hearPresses(() => onPick())}'));
  });

  it('see an empty box, for it is a dot, a line or a bar', () => {
    const page = `export const Bell = ({ unread }: { unread: number }) => <span>Bell{unread > 0 && <span className="h-2 w-2 rounded-full bg-red-500" />}</span>;`;
    const phone = `import { Text, View } from 'react-native';
export const Bell = ({ unread }: { unread: number }) => <View><Text>Bell</Text>{unread > 0 && <View style={{ width: 8, height: 8 }} />}</View>;`;
    notSameWhen(page, phone, [
      ['unread > 0', 'unread > 1', /./],
      ['{unread > 0 && <View style={{ width: 8, height: 8 }} />}', '', /./],
    ]);
  });

  it('leave out the space at the ends of words in a row, which a page does not show, and no other', () => {
    const page = (row: string) => `export const Change = ({ by }: { by: number }) => <p className="${row}">{by}% <span>since May</span></p>;`;
    const phone = (space: string) => `import { Text, View } from 'react-native';
export const Change = ({ by }: { by: number }) => <View><Text>{by}%${space}</Text><Text>since May</Text></View>;`;
    isSame(page('inline-flex gap-1'), phone(''));
    isSame(page('text-sm'), phone("{' '}"));
    isNotSame(page('text-sm'), phone(''), /the same text/);
    // only a row at some widths
    isNotSame(page('md:flex'), phone(''), /the same text/);
  });

  it('keep looks and more in one table', () => {
    const page = `import { Info, X } from 'lucide-react';
const kinds = { info: { box: 'bg-sky-50', icon: Info }, error: { box: 'bg-red-50', icon: X } };
export function Note({ kind }: { kind: keyof typeof kinds }) {
  const { box, icon: Icon } = kinds[kind];
  return <div className={box}><Icon className="h-4 w-4" /></div>;
}`;
    const phone = `import { Info, X } from 'lucide-react-native';
import { View } from 'react-native';
const kinds = { info: { icon: Info }, error: { icon: X } };
const colors = { info: '#f0f9ff', error: '#fef2f2' };
export function Note({ kind }: { kind: keyof typeof kinds }) {
  const { icon: Icon } = kinds[kind];
  return <View style={{ backgroundColor: colors[kind] }}><Icon size={16} /></View>;
}`;
    notSameWhen(page, phone, [['error: { icon: X }', 'error: { icon: Info }', /kinds/]]);
  });

  it('draw on a canvas, and know the screen by another name', () => {
    const page = `import { useEffect, useRef } from 'react';
export function Dot({ size = 4 }: { size?: number }) {
  const drawn = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = drawn.current?.getContext('2d');
    if (!drawn.current || !ctx) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    drawn.current.width = window.innerWidth * density;
    ctx.scale(density, density);
    ctx.arc(size, size, size, 0, Math.PI * 2);
    ctx.fill();
  }, [size]);
  return <canvas ref={drawn} className="h-8 w-8" />;
}`;
    const phone = `import { useEffect, useRef } from 'react';
import { Dimensions, PixelRatio } from 'react-native';
import { Canvas2D } from './morph-native/canvas-2d';
import type { CanvasElement } from './morph-native/canvas-element';
export function Dot({ size = 4 }: { size?: number }) {
  const drawn = useRef<CanvasElement>(null);
  useEffect(() => {
    const ctx = drawn.current?.getContext('2d');
    if (!drawn.current || !ctx) return;
    const density = Math.min(PixelRatio.get() || 1, 2);
    drawn.current.width = Dimensions.get('window').width * density;
    ctx.scale(density, density);
    ctx.arc(size, size, size, 0, Math.PI * 2);
    ctx.fill();
  }, [size]);
  return <Canvas2D ref={drawn} style={{ height: 32, width: 32 }} />;
}`;
    notSameWhen(page, phone, [
      ['PixelRatio.get() || 1', '1', /effect/],
      ["Dimensions.get('window').width", "Dimensions.get('window').height", /effect/],
      ["Dimensions.get('window')", "Dimensions.get('screen')", /effect/],
      ['ctx.fill()', 'ctx.stroke()', /effect/],
      ['<Canvas2D ref={drawn}', '<Canvas2D', /ref|canvas/i],
    ]);
  });

  it('look through what only stands around an element, at the element', () => {
    const react = `import { useState } from 'react';
export function Tile({ onOpen, label }: { onOpen: () => void; label: string }) {
  const [n, setN] = useState(0);
  return (
    <div className="scene group/tile dark:bg-black">
      <button type="button" className="active:scale-95" onClick={() => { setN(n + 1); onOpen(); }}>{label}</button>
      <h2 className="bg-clip-text">{n} opened</h2>
      <table><colgroup><col /></colgroup><tbody><tr><td onContextMenu={onOpen}>{label}</td></tr></tbody></table>
    </div>
  );
}`;
    const native = `import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { press, holdPress } from './morph-native/element-events';
import { each } from './morph-native/element-pointer';
import { Deep } from './morph-native/look-deep';
import { GroupScope } from './morph-native/look-group';
import { Held } from './morph-native/look-held';
import { GradientText } from './morph-native/look-mask';
import { Now } from './morph-native/look-now';
import { Col, Cols, MeasuredCell, MeasuredRow, MeasuredTable } from './morph-native/look-table';
import { Layers } from './morph-native/skin-layers';
import { Skin } from './morph-native/skin-box';
export function Tile({ onOpen, label }: { onOpen: () => void; label: string }) {
  const [n, setN] = useState(0);
  return (
    <GroupScope name="tile" says={{}}>
      <Deep perspective={600}>
        <Held>{([held, setHeld]) => (
          <Skin of={Pressable} under={<Layers backgroundImage="url(a.png)" />} role="button" style={held && { opacity: 0.5 }} onPressIn={() => setHeld(true)} onPressOut={() => setHeld(false)} onPress={press(() => { setN(n + 1); onOpen(); })}>
            <Text>{label}</Text>
          </Skin>
        )}</Held>
        <Now>{(phone) => <GradientText gradient="linear-gradient(red, blue)"><Text role="heading" style={{ opacity: phone.dark ? 1 : 0.5 }}>{n} opened</Text></GradientText>}</Now>
        <MeasuredTable><Cols><Col /></Cols><MeasuredRow><MeasuredCell of={Pressable} onLongPress={holdPress(onOpen)}><Text>{label}</Text></MeasuredCell></MeasuredRow></MeasuredTable>
      </Deep>
    </GroupScope>
  );
}`;
    notSameWhen(react, native, [
      ['<Skin of={Pressable}', '<Skin of={View}', /click/],
      [' role="button"', '', /role/],
      ['onPressIn={() => setHeld(true)}', 'onPressIn={() => { setHeld(true); onOpen(); }}', /touchstart/],
      ['<Text>{label}</Text>\n          </Skin>', '<Text>{held ? label : null}</Text>\n          </Skin>', /held|shows|same/],
      ['{n} opened', '{n} open', /open/],
      ['<MeasuredCell of={Pressable}', '<MeasuredCell', /same parts/],
      ['holdPress(onOpen)', 'holdPress(() => setN(0))', /contextmenu/],
    ]);
    // what a part of another make shows is not known, and that is said
    isNotSame(react, native.replace("import { Now } from './morph-native/look-now'", "import { Now } from './morph-native/look-other'"), /no counterpart/);
  });

  it('read a drawing that is handed over as its text', () => {
    const react = `import { useId } from 'react';
export function Grain({ much = 0.7, soft }: { much?: number; soft: boolean }) {
  const id = useId();
  return (
    <svg viewBox="0 0 90 60" className="grain" aria-label="Grain &amp; dust">
      <filter id={id}><feTurbulence type="fractalNoise" baseFrequency={much} />{soft ? <feGaussianBlur stdDeviation="1" /> : <feOffset dx={2} />}</filter>
      <rect width="100%" height="100%" fillOpacity={0.5} filter={\`url(#\${id})\`} />
    </svg>
  );
}`;
    const native = `import { useId } from 'react';
import { Sketch } from './morph-native/element-sketch';
export function Grain({ much = 0.7, soft }: { much?: number; soft: boolean }) {
  const id = useId();
  return <Sketch svg={\`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 60"><filter id="\${id}"><feTurbulence type="fractalNoise" baseFrequency="\${much}"/>\${soft ? '<feGaussianBlur stdDeviation="1"/>' : '<feOffset dx="2"/>'}</filter><rect width="100%" height="100%" fill-opacity="0.5" filter="url(#\${id})"/></svg>\`} accessibilityLabel="Grain & dust" style={{ opacity: 0.5 }} />;
}`;
    notSameWhen(react, native, [
      ['baseFrequency="${much}"', 'baseFrequency="0.7"', /baseFrequency/],
      ['fill-opacity="0.5"', 'fill-opacity="0.6"', /fill-opacity/],
      [' fill-opacity="0.5"', '', /fill-opacity/],
      ["soft ? ", "!soft ? ", /feGaussianBlur/],
      ['<feOffset dx="2"/>', '', /feOffset/],
      ['url(#${id})', 'url(#b)', /filter/],
      ['Grain & dust', 'Grain', /aria-label/],
      ['0 0 90 60', '0 0 60 90', /viewBox/],
      ['</filter><rect', '<rect', /could not be read/],
      ["soft ? '<feGaussianBlur stdDeviation=\"1\"/>' : '<feOffset dx=\"2\"/>'", 'String(soft)', /could not be read/],
    ]);
  });

  it('know a drag between elements, and a link to a place on the page', () => {
    const react = `import { useState } from 'react';
export function Tray({ onLeave }: { onLeave: () => void }) {
  const [got, setGot] = useState('');
  return (
    <div>
      <b draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', 'one')}>One</b>
      <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => setGot(e.dataTransfer.getData('text/plain'))}>{got}</div>
      <a href="#caf%C3%A9" onClick={onLeave}>Prices</a>
      <a href="#top">Up</a>
    </div>
  );
}`;
    const native = `import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Drags } from './morph-native/element-drag';
import { press } from './morph-native/element-events';
import { jumpTo } from './morph-native/element-jump';
export function Tray({ onLeave }: { onLeave: () => void }) {
  const [got, setGot] = useState('');
  return (
    <View>
      <Drags drag={{ draggable: true, onDragStart: (e) => e.dataTransfer.setData('text/plain', 'one') }}><View><Text>One</Text></View></Drags>
      <Drags drag={{ onDragOver: (e) => e.preventDefault(), onDrop: (e) => setGot(e.dataTransfer.getData('text/plain')) }}><View><Text>{got}</Text></View></Drags>
      <Pressable role="link" onPress={press(onLeave, jumpTo('caf\u00e9'))}><Text>Prices</Text></Pressable>
      <Pressable role="link" onPress={jumpTo('top')}><Text>Up</Text></Pressable>
    </View>
  );
}`;
    notSameWhen(react, native, [
      ['draggable: true, ', '', /draggable/],
      ["'one'", "'two'", /dragstart/],
      ['onDragOver: (e) => e.preventDefault(), ', '', /dragover/],
      ["setGot(e.dataTransfer.getData('text/plain'))", "setGot('')", /drop/],
      ["jumpTo('top')", "jumpTo('bottom')", /href/],
      ["press(onLeave, jumpTo('caf\u00e9'))", "jumpTo('caf\u00e9')", /click/],
      ["press(onLeave, jumpTo('caf\u00e9'))", 'press(onLeave)', /href/],
    ]);
    // where nothing can be dragged, only a file from outside could be dropped, and no app is given one
    const drop = (rest: string): string => `export function Box({ take }: { take: () => void }) { return ${rest}; }`;
    assert.match(compare(drop('<div onDrop={take}>x</div>'), `import { Text } from 'react-native';\n${drop('<Text>x</Text>')}`)[0]!.outside.join('\n'), /dragged over it from another window/);
  });

  it('compare what runs in a web view with the original as it is', () => {
    const field = (dots: string) => `import { useEffect, useRef } from 'react';
export function Dots({ count = 60 }: { count?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { ref.current?.getContext('2d')?.fillRect(0, 0, ${dots}, 1); }, [count]);
  return <div className="h-full"><canvas ref={ref} className="w-full" /></div>;
}`;
    const phone = (inside: string): Files => ({
      'dots.tsx': `import { WebPart } from './morph-native/web-part';
import DotsPage from './morph-web/dots.page';
import type { ComponentProps } from 'react';
import type { Dots as OnTheWeb } from './morph-web/dots';
export function Dots({ dom, ...given }: ComponentProps<typeof OnTheWeb> & { dom?: object }) {
  return <WebPart page={DotsPage} given={given} dom={dom} />;
}`,
      'morph-web/dots.page.tsx': `'use dom';
import { useGiven } from '../morph-native/web-page';
import { Dots } from './dots';
export default function DotsPage(page: object) {
  const given = useGiven(page);
  return <Dots {...given} />;
}`,
      'morph-web/dots.tsx': inside,
    });
    isSame({ 'dots.tsx': field('count') }, phone(field('count')));
    isNotSame({ 'dots.tsx': field('count') }, phone(field('60')), /effect/);
    assert.match(compare({ 'dots.tsx': field('count') }, phone(field('count')))[0]!.outside.join('\n'), /`Dots` runs as the page's own code in a web view/);
  });
});

describe('faults planted in a phone\'s file', () => {
  /** changes that a person would not notice either, each with the reason */
  const UNNOTICED = [
    /^attribute-(left-out|changed) (style|role|id|type)/, // looks, a role written twice, an id nobody asks for
    /^attribute-changed aria-label/, // the words of a name are not compared, and the report says so
    /^prop-left-out|^default-/, // a prop's default that is empty anyway
  ];
  it('are seen, all but those nobody could notice', () => {
    for (const [react, native] of [[COUNTER, COUNTER_NATIVE], [FIELD, FIELD_NATIVE]] as const) {
      const [page, [phone]] = [units('react', { 'part.tsx': react }), units('react-native', { 'part.tsx': native })];
      let planted = 0;
      const missed: string[] = [];
      for (const fault of faultsOf({ ...phone!, module: [] })) {
        planted++;
        const reports = prove(page, [{ ...fault.unit, module: phone!.module }]);
        const name = `${fault.kind} ${fault.what} at line ${fault.at?.line}`;
        if (reports.every((r) => r.verdict === 'proved') && !UNNOTICED.some((u) => u.test(name))) missed.push(name);
      }
      assert.ok(planted > 30, `only ${planted} planted`);
      assert.deepEqual(missed, []);
    }
  });
});

describe('phone: drawings and texts that code writes to', () => {
  const CLOCK = `import { useEffect, useRef } from 'react';
export function Clock({ every }: { every: number }) {
  const words = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const id = setInterval(() => { if (words.current) words.current.textContent = \`\${every}s\`; }, every);
    return () => clearInterval(id);
  }, [every]);
  return <p>Since <span ref={words}>0s</span></p>;
}`;
  const CLOCK_NATIVE = `import { useEffect, useRef } from 'react';
import { Text } from 'react-native';
import type { HostInstance } from 'react-native';
import { WrittenWords, writeWords } from './morph-native/element-words';
export function Clock({ every }: { every: number }) {
  const words = useRef<HostInstance>(null);
  useEffect(() => {
    const id = setInterval(() => { if (words.current) writeWords(words.current, \`\${every}s\`); }, every);
    return () => clearInterval(id);
  }, [every]);
  return <Text>Since <WrittenWords><Text ref={words}>0s</Text></WrittenWords></Text>;
}`;

  it('compares written words, and only where a phone can write them', () => {
    notSameWhen(CLOCK, CLOCK_NATIVE, [
      ['writeWords(words.current, `${every}s`)', 'writeWords(words.current, `${every}`)', /effect/],
      ['writeWords(words.current, `${every}s`);', 'void 0;', /effect/],
      // nothing hears the write there
      ['<WrittenWords><Text ref={words}>0s</Text></WrittenWords>', '<Text ref={words}>0s</Text>', /effect/],
    ]);
  });

  const ROAD = `import { useEffect, useRef } from 'react';
export function Road({ at, late }: { at: number; late: boolean }) {
  const van = useRef<SVGGElement>(null);
  useEffect(() => { van.current?.setAttribute('transform', \`translate(\${at} 0)\`); }, [at]);
  return (
    <svg viewBox="0 0 100 20" role="img" aria-label="The way" data-late={late || undefined}>
      <path className="road" d="M0 10H100" />
      <circle className="dot" cx="4" cy="4" r="2" fill="red" />
      <g ref={van}><path d="M0 0h4v4z" /></g>
    </svg>
  );
}`;
  const ROAD_NATIVE = `import { useEffect, useRef } from 'react';
import { useColorScheme } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { writeShape } from './morph-native/element-shape';
export function Road({ at, late }: { at: number; late: boolean }) {
  const dark = useColorScheme() === 'dark';
  const van = useRef<G<object>>(null);
  useEffect(() => { writeShape(van.current, { transform: \`translate(\${at} 0)\` }); }, [at]);
  return (
    <Svg viewBox="0 0 100 20" role="img" aria-label="The way">
      <Path d="M0 10H100" fill="none" stroke={dark ? 'white' : 'black'} strokeWidth={3} />
      <Circle cx="4" cy="4" r="2" fill="red" />
      <G ref={van}><Path d="M0 0h4v4z" /></G>
    </Svg>
  );
}`;

  it('leaves out paint that the page has from a class, says so, and compares the paint it writes', () => {
    notSameWhen(ROAD, ROAD_NATIVE, [
      ['r="2" fill="red"', 'r="2" fill="blue"', /`fill` of <circle>/],
      ['r="2" fill="red"', 'r="2"', /`fill` of <circle>/],
      ['d="M0 10H100"', 'd="M0 10H90"', /`d` of <path>/],
      ['translate(${at} 0)', 'translate(0 ${at})', /effect/],
      ['{ transform: ', '{ opacity: ', /effect/],
    ]);
    const [report] = compare(ROAD, ROAD_NATIVE);
    assert.ok(report!.outside.some((x) => /paint of drawings that the page has from a class/.test(x)), report!.outside.join('\n'));
  });

  it('reads what is typed into a field of React Native as the value of the page\'s field, and a hook that only asks where a part stands', () => {
    notSameWhen(
      `import { useState } from 'react';
export function Find({ onFind }: { onFind: (word: string) => void }) {
  const [word, setWord] = useState('');
  const [mail, setMail] = useState('');
  return <div className="space-y-2"><input type="search" value={word} onChange={(e) => { setWord(e.target.value); onFind(e.target.value.trim()); }} /><input type="email" value={mail} onChange={(e) => setMail(e.target.value)} /></div>;
}`,
      `import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { usePlace } from './morph-native/look-place';
export function Find({ onFind }: { onFind: (word: string) => void }) {
  const [word, setWord] = useState('');
  const [mail, setMail] = useState('');
  const place = usePlace();
  return <View ref={place.ref()} style={!place.last && styles.apart}><TextInput inputMode="search" value={word} onChangeText={(text) => { setWord(text); onFind(text.trim()); }} /><TextInput inputMode="email" value={mail} onChangeText={setMail} /></View>;
}
const styles = StyleSheet.create({ apart: { marginBottom: 8 } });`,
      [
        ['onFind(text.trim())', 'onFind(text)', /input/],
        ['setWord(text); ', '', /input/],
        ['onChangeText={setMail}', 'onChangeText={setWord}', /input/],
        ['inputMode="email"', 'secureTextEntry', /`type`/],
        ['inputMode="search"', '', /`type`/],
      ],
    );
  });

  it('knows a component that waits for what was saved as itself, however it is exported', () => {
    const page = (start: string, end = ''): string => `import { useEffect, useState } from 'react';
${start} { const [n, setN] = useState(0); useEffect(() => { localStorage.setItem('n', String(n)); }, [n]); return <button onClick={() => setN(n + 1)}>{n}</button>; }${end}`;
    const phone = (start: string, end = ''): string => `import { useEffect, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { afterStorage, localStorage as saved } from './morph-native/browser-storage';
${start} { const [n, setN] = useState(0); useEffect(() => { saved.setItem('n', String(n)); }, [n]); return <Pressable role="button" onPress={() => setN(n + 1)}><Text>{n}</Text></Pressable>; }${end}`;
    const changes: [string, string, RegExp][] = [["setItem('n'", "setItem('m'", /effect/], ['n + 1', 'n + 2', /click/]];
    notSameWhen(page('export function Count()'), phone('function CountNow()', '\nexport const Count = afterStorage(CountNow);'), changes);
    notSameWhen(page('export default function Count()'), phone('function CountNow()', '\nexport default afterStorage(CountNow);'), changes);
    notSameWhen(page('export const Count = () =>'), phone('export const Count = afterStorage(() =>', ');'), changes);
  });

  it('takes the parts of a library a phone has for the library, says so, and compares what they are given', () => {
    const page = `import * as Dialog from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import { toast } from 'sonner';
export function Ask({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <><Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Trigger>Ask</Dialog.Trigger><Dialog.Content className="p-4"><Dialog.Title>Sure?</Dialog.Title><Dialog.Close onClick={() => toast('Done')}>Yes</Dialog.Close></Dialog.Content></Dialog.Root><Command><Command.Input className="placeholder:text-red-500" /></Command></>;
}`;
    const phone = `import * as Dialog from './morph-native/lib-dialog';
import { Command } from './morph-native/lib-command';
import { toast } from './morph-native/lib-sonner';
import { MOVING } from './morph-native/lib-moved';
export function Ask({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <><Dialog.Root open={open} onOpenChange={onOpenChange}><Dialog.Trigger>Ask</Dialog.Trigger><Dialog.Content moving={MOVING} style={{ padding: 16 }}><Dialog.Title>Sure?</Dialog.Title><Dialog.Close onClick={() => toast('Done')}>Yes</Dialog.Close></Dialog.Content></Dialog.Root><Command><Command.Input placeholderTextColor="red" /></Command></>;
}`;
    notSameWhen(page, phone, [
      ['lib-dialog', 'lib-alert-dialog', /Dialog/],
      ['open={open} ', '', /open/],
      ['Sure?', 'Sure', /text/],
      ["toast('Done')", "toast('done')", /onClick/],
      ['<Dialog.Title>Sure?</Dialog.Title>', '<Dialog.Description>Sure?</Dialog.Description>', /Dialog/],
    ]);
    const [report] = compare(page, phone);
    assert.ok(report!.outside.some((x) => /`@radix-ui\/react-dialog`, `cmdk`, `sonner`/.test(x)), report!.outside.join('\n'));
  });

  it('knows what opens and closes by itself', () => {
    notSameWhen(
      `export function More({ a, onOpen }: { a: string; onOpen: () => void }) { return <details open onToggle={() => onOpen()}><summary className="p-2">More</summary><p>{a}</p></details>; }`,
      `import { Text } from 'react-native';
import { Details, Summary } from './morph-native/element-details';
export function More({ a, onOpen }: { a: string; onOpen: () => void }) { return <Details open onToggle={() => onOpen()}><Summary style={{ padding: 8 }}>More</Summary><Text>{a}</Text></Details>; }`,
      [
        ['>More<', '>Less<', /text/],
        ['onOpen()}>', 'onOpen}>', /./],
        ['<Text>{a}</Text>', '', /./],
        ['<Summary style={{ padding: 8 }}>More</Summary>', '<Text>More</Text>', /./],
      ],
    );
  });

  it('knows a component that hands all of its props on, whose class a phone looks up', () => {
    notSameWhen(
      `import type { ComponentProps } from 'react';
export function Card(props: ComponentProps<'div'>) { return <div {...props} />; }
export function Page({ name }: { name: string }) { return <Card role="status" className="p-2">{name}</Card>; }`,
      `import type { ComponentProps } from 'react';
import { useLook } from './morph-native/classes';
import { Box } from './morph-native/element-box';
export function Card(props: ComponentProps<typeof Box>) {
  const look = useLook();
  return <Box {...props} style={[look(props.className), props.style]} />;
}
export function Page({ name }: { name: string }) { return <Card role="status" className="p-2">{name}</Card>; }`,
      [
        ['{...props} ', '', /spread/],
        ['{...props} ', '{...props} role="alert" ', /role/],
        ['role="status" ', '', /role/],
      ],
    );
  });

  it('reads the fields of a form as the page does', () => {
    notSameWhen(
      `export function Ask({ send }: { send: (name: string) => void }) {
  return <form onSubmit={(e) => { e.preventDefault(); send(String(new FormData(e.currentTarget).get('name'))); }}><input name="name" /></form>;
}`,
      `import { Form, formData } from './morph-native/form-form';
import { Input } from './morph-native/form-input';
export function Ask({ send }: { send: (name: string) => void }) {
  return <Form onSubmit={(e) => { e.preventDefault(); send(String(formData(e.currentTarget).get('name'))); }}><Input name="name" /></Form>;
}`,
      [
        ["get('name')", "get('names')", /submit/],
        ['formData(e.currentTarget)', 'formData(null)', /submit/],
      ],
    );
  });

  it('reads a helper that scrolls an element as the method it stands for, and the words in a row without the space around them', () => {
    notSameWhen(
      `import { useEffect, useRef } from 'react';
export function Log({ n, on, turn }: { n: number; on: boolean; turn: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [n]);
  return <main><label className="flex gap-2"><input type="checkbox" checked={on} onChange={turn} /> Follow <b>me</b></label><div ref={end} /></main>;
}`,
      `import { useEffect, useRef } from 'react';
import { Text, View, type HostInstance } from 'react-native';
import { scrollIntoView } from './morph-native/browser-box';
import { Checkbox } from './morph-native/form-choice';
import { Label } from './morph-native/form-label';
export function Log({ n, on, turn }: { n: number; on: boolean; turn: () => void }) {
  const end = useRef<HostInstance>(null);
  useEffect(() => { scrollIntoView(end.current, { behavior: 'smooth' }); }, [n]);
  return <View role="main"><Label row><Checkbox checked={on} onChange={turn} /> Follow <Text>me</Text></Label><View ref={end} /></View>;
}`,
      [
        ["{ behavior: 'smooth' }", "{ behavior: 'auto' }", /effect/],
        ['end.current, ', 'null, ', /effect/],
        [' Follow ', ' Follows ', /text/],
        ['<Label row>', '<Label>', /text/],
      ],
    );
  });

  it('knows a drawing whose size a style says, and what only asks what stands in it or puts it on the page', () => {
    notSameWhen(
      `export function Row({ on }: { on: boolean }) { return <label className="has-[:checked]:border"><svg viewBox="0 0 4 4" className="h-4" role="img" aria-label="Dot"><path d="M0 0h4" /></svg>{on ? 'On' : 'Off'}</label>; }`,
      `import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Path } from 'react-native-svg';
import { Drawing } from './morph-native/element-drawing';
import { Holdable, HoldScope } from './morph-native/look-holds';
import { PageText, ScopedText } from './morph-native/text-scope';
export function Row({ on }: { on: boolean }) {
  const [holds, setHolds] = useState(false);
  return (
    <HoldScope name="checked" set={setHolds}>
      <View style={holds && styles.held}>
        <Holdable name="checked" fits={on}><Drawing viewBox="0 0 4 4" style={styles.dot} role="img" aria-label="Dot"><Path d="M0 0h4" /></Drawing></Holdable>
        <PageText><ScopedText>{on ? 'On' : 'Off'}</ScopedText></PageText>
      </View>
    </HoldScope>
  );
}
const styles = StyleSheet.create({ dot: { height: 16 }, held: { borderWidth: 1 } });`,
      [
        ['d="M0 0h4"', 'd="M0 0h3"', /`d` of <path>/],
        ["'On' : 'Off'", "'Off' : 'On'", /./],
        ['aria-label="Dot"', '', /./],
      ],
    );
  });

  it('does not leave paint out where no class can have given it', () => {
    isNotSame(
      `export function Dot() { return <svg viewBox="0 0 4 4" role="img" aria-label="Dot"><path d="M0 0h4" /></svg>; }`,
      `import Svg, { Path } from 'react-native-svg';
export function Dot() { return <Svg viewBox="0 0 4 4" role="img" aria-label="Dot"><Path d="M0 0h4" fill="red" /></Svg>; }`,
      /`fill` of <path>/,
    );
  });
});

describe('phone: markup that code holds', () => {
  const GRID = `import type { ReactNode } from 'react';
const MARK: Record<string, ReactNode> = { done: <b className="mark">Done</b>, late: <i>Late</i> };
export function Grid({ n, state, onPick }: { n: number; state: string; onPick: (i: number) => void }) {
  const cells: ReactNode[] = [];
  for (let i = 0; i < n; i++) cells.push(<button key={i} aria-label={\`Cell \${i}\`} className="cell" onClick={() => onPick(i)}>{i * 2}</button>);
  const note = n > 3 ? <p role="status">Many</p> : null;
  return <section>{cells}{note}{MARK[state]}</section>;
}`;
  const GRID_NATIVE = `import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
const styles = StyleSheet.create({ cell: { padding: 4 }, mark: { fontWeight: '700' } });
const MARK: Record<string, ReactNode> = { done: <Text style={styles.mark}>Done</Text>, late: <Text>Late</Text> };
export function Grid({ n, state, onPick }: { n: number; state: string; onPick: (i: number) => void }) {
  const cells: ReactNode[] = [];
  for (let i = 0; i < n; i++) cells.push(<Pressable key={i} role="button" aria-label={\`Cell \${i}\`} style={styles.cell} onPress={() => onPick(i)}><Text>{i * 2}</Text></Pressable>);
  const note = n > 3 ? <Text role="status" aria-live="polite">Many</Text> : null;
  return <View>{cells}{note}{MARK[state]}</View>;
}`;

  it('is compared like the rest: words, names, presses, keys and conditions', () => {
    notSameWhen(GRID, GRID_NATIVE, [
      ['{i * 2}', '{i * 3}', /./],
      ['`Cell ${i}`', '`Cell ${n}`', /./],
      ['onPick(i)}>', 'onPick(n)}>', /./],
      ['onPress={() => onPick(i)}', '', /./],
      ['key={i}', 'key={n}', /./],
      ['>Many<', '>Few<', /./],
      ['n > 3 ?', 'n > 4 ?', /./],
      ['>Done<', '>Late<', /./],
      ['{cells}{note}', '{note}{cells}', /./],
    ]);
  });
});

describe('phone: what a page asks of its window and its canvases', () => {
  const WAVE = `import { useEffect, useRef } from 'react';
const still = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export function Wave({ speed }: { speed: number }) {
  const at = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (still() || document.hidden || !('IntersectionObserver' in window)) return;
    const id = setInterval(() => console.log(at.current, speed), 100);
    return () => clearInterval(id);
  }, [speed]);
  return <canvas ref={at} />;
}`;
  const WAVE_NATIVE = `import { useRef } from 'react';
import { pageHidden } from './morph-native/browser-app';
import { matchMedia as nativeMatchMedia } from './morph-native/browser-media';
import { useCanvasEffect } from './morph-native/canvas-effect';
import { Canvas, type CanvasElement } from './morph-native/canvas-any';
const still = () => nativeMatchMedia('(prefers-reduced-motion: reduce)').matches;
export function Wave({ speed }: { speed: number }) {
  const at = useRef<CanvasElement>(null);
  useCanvasEffect([at], () => {
    if (still() || pageHidden()) return;
    const id = setInterval(() => console.log(at.current, speed), 100);
    return () => clearInterval(id);
  }, [speed]);
  return <Canvas ref={at} />;
}`;

  it('is the same on a phone in the words of its helpers, which the report tells', () => {
    notSameWhen(WAVE, WAVE_NATIVE, [
      ['[speed])', '[])', /effect/],
      ['|| pageHidden()', '|| !pageHidden()', /effect/],
      ['return () => clearInterval(id);', '', /effect/],
      ['at.current, speed), 100', 'at.current, speed), 200', /effect/],
      ["still = () => nativeMatchMedia('(prefers-reduced-motion: reduce)').matches", 'still = () => false', /./],
    ]);
    const [report] = compare(WAVE, WAVE_NATIVE);
    assert.ok(report!.outside.some((x) => /on a server/.test(x)), report!.outside.join('\n'));
  });
});

describe('Proof: what a part asks of the screen and what a browser does by itself', () => {
  const NOTE = `import { useRef, useState, type ReactNode } from 'react';
export function Note({ children, onSave }: { children?: ReactNode; onSave: (text: string) => void }) {
  const icon = useRef<SVGSVGElement>(null);
  const [text, setText] = useState('');
  return (
    <div>
      <div className="grid has-[>svg]:gap-3">{children}</div>
      <svg ref={icon} viewBox="0 0 8 8" className="last:opacity-50"><path d="M0 0" /></svg>
      <button onClick={() => console.log(icon.current)}>Where</button>
      <input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onSave(text)} />
    </div>
  );
}`;
  const NOTE_NATIVE = `import { useRef, useState, type ReactNode } from 'react';
import { Pressable, Text, View, type HostInstance } from 'react-native';
import { Path, Svg } from 'react-native-svg';
import { svgView } from './morph-native/element-svg';
import { leaveField } from './morph-native/form-leave';
import { TextField } from './morph-native/form-text';
import { cell } from './morph-native/look-cell';
import { Grid } from './morph-native/look-grid';
import { usePlace } from './morph-native/look-place';
export function Note({ children, onSave }: { children?: ReactNode; onSave: (text: string) => void }) {
  const icon = useRef<HostInstance>(null);
  const [text, setText] = useState('');
  const place = usePlace(false, '> svg');
  const place2 = usePlace();
  return (
    <View onTouchStart={leaveField}>
      <View ref={place.ref()}><Grid ref={cell} columns={1} style={place.holds('svg') && { gap: 12 }}>{children}</Grid></View>
      <Svg ref={svgView(place2.ref(icon))} viewBox="0 0 8 8" style={place2.last && { opacity: 0.5 }}><Path d="M0 0" /></Svg>
      <Pressable role="button" onPress={() => console.log(icon.current)}><Text>Where</Text></Pressable>
      <TextField value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onSave(text)} />
    </View>
  );
}`;

  it('is the same with a place that is asked for, and a field that is left', () => {
    notSameWhen(NOTE, NOTE_NATIVE, [
      ['svgView(place2.ref(icon))', 'svgView(place2.ref())', /ref|icon/],
      ['onTouchStart={leaveField}', "onTouchStart={() => onSave('')}", /touchstart/],
      [' onBlur={() => onSave(text)}', '', /blur|focusout/],
      ['<Grid ref={cell} columns={1} style={place.holds(\'svg\') && { gap: 12 }}>{children}</Grid>', '', /children|shows/],
    ]);
  });
});

describe('what a screen reader is told of a state', () => {
  const PAGE = `export function Save({ off, busy }: { off?: boolean; busy?: boolean }) {
  return <button type="button" aria-disabled={off ? 'true' : 'false'} aria-busy={busy}>Save</button>;
}`;
  const PHONE = `import { Pressable, Text } from 'react-native';
export function Save({ off, busy }: { off?: boolean; busy?: boolean }) {
  return <Pressable role="button" aria-disabled={off ? 'true' : undefined} aria-busy={busy}><Text>Save</Text></Pressable>;
}`;
  it('"not disabled" and "not busy" are what nothing says', () => {
    notSameWhen(PAGE, PHONE, [
      ["off ? 'true' : undefined", "off ? undefined : 'true'", /aria-disabled/],
      ["off ? 'true' : undefined", "busy ? 'true' : undefined", /aria-disabled/],
      ['aria-busy={busy}', 'aria-busy={!busy}', /aria-busy/],
      [' aria-busy={busy}', '', /aria-busy/],
    ]);
  });
  it('"not checked" is said, so it cannot be left out', () => {
    const page = `export function Tick({ on }: { on: boolean }) {
  return <button type="button" role="checkbox" aria-label="Tick" aria-checked={on ? 'true' : 'false'} />;
}`;
    const phone = `import { Pressable } from 'react-native';
export function Tick({ on }: { on: boolean }) {
  return <Pressable role="checkbox" aria-label="Tick" aria-checked={on ? 'true' : 'false'} />;
}`;
    notSameWhen(page, phone, [["on ? 'true' : 'false'", "on ? 'true' : undefined", /aria-checked/]]);
  });
});
