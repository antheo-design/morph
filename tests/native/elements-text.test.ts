import assert from 'node:assert/strict';
import { test } from 'node:test';
import { converted } from './converted.js';

test('words in a box get a Text; an element that is only words, and draws nothing, is one', async () => {
  const c = await converted(`
export function A({ name }: { name: string }) {
  return <div>Hello {name}<p>One</p><section className="border"><span>Two</span></section></div>;
}`);
  c.is('A', '<View><Text>Hello {name}</Text><Text>One</Text><View className="border"><Text>Two</Text></View></View>');
});

test('a sentence with elements in it stays one paragraph, spaces and line breaks as the browser shows them', async () => {
  const c = await converted(`
export function A({ n }: { n: number }) {
  return (
    <p>
      You have <b>{n}</b> new
      {' '}messages, <em>all <code>unread</code></em>.<br />
      Bye
    </p>
  );
}`);
  c.is('A', `<Text>You have <Text>{n}</Text> new messages, <Text>all <Text>unread</Text></Text>.{'\\n'}Bye</Text>`);
});

test('an icon inside a sentence stays in it; a button with a look of its own does not', async () => {
  const c = await converted(`
export function Icon() { return <p>Press <svg className="inline" viewBox="0 0 1 1" width="8" height="8"/> now</p>; }
export function Broken() { return <p>Press <svg viewBox="0 0 1 1" width="8" height="8"/> now</p>; }
export function Word() { return <p>No account? <button type="button" onClick={go}>Sign up</button></p>; }
export function Pill() { return <div>Size <button type="button" className="rounded-full border px-2" onClick={go}>Pick</button></div>; }
declare function go(): void;`);
  c.is('Icon', '<Text>Press <Svg className="inline" viewBox="0 0 1 1" width="8" height="8"/> now</Text>');
  // Tailwind makes every svg a block, which breaks the sentence into three lines
  c.is('Broken', '<View><Text>Press</Text><Svg viewBox="0 0 1 1" width="8" height="8"/><Text>now</Text></View>');
  c.is('Word', '<Text>No account? <Text role="button" onPress={go}>Sign up</Text></Text>');
  c.is('Pill', '<View><Text>Size</Text><Pressable className="rounded-full border px-2" role="button" onPress={go}><Text>Pick</Text></Pressable></View>');
});

test('a button far from any words is a button, not a word of them', async () => {
  const c = await converted(`
export function A({ many }: { many: boolean }) {
  return <section>{many ? 'many' : 'few'}<div>box</div><button type="button" onClick={() => {}}>Less</button></section>;
}`);
  c.is('A', `<View><Text>{many ? 'many' : 'few'}</Text><Text>box</Text><Pressable role="button" onPress={() => {}}><Text>Less</Text></Pressable></View>`);
});

test('items of a flex row are not joined into one sentence', async () => {
  const c = await converted(`
export function A() { return <div className="flex gap-2">Left <b>bold</b> right</div>; }
export function B() { return <div>Left <b>bold</b> right</div>; }`);
  c.is('A', '<View className="flex gap-2"><Text>Left</Text><Text>bold</Text><Text>right</Text></View>');
  c.is('B', '<Text>Left <Text>bold</Text> right</Text>');
});

test('a count before && shows its 0 as the web does, and is never bare in a box', async () => {
  const c = await converted(`
export function Count({ n }: { n: number }) { return <div>{n && <hr/>}</div>; }
export function Compared({ n }: { n: number }) { return <div>{n > 0 && <hr/>}</div>; }
export function Text({ s }: { s: string }) { return <div>{s && <hr/>}</div>; }`);
  c.is('Count', '<View>{n ? <View role="separator"/> : <NativeText>{n}</NativeText>}</View>');
  c.is('Compared', '<View>{n > 0 && <View role="separator"/>}</View>');
  c.is('Text', '<View>{s && <View role="separator"/>}</View>');
});

test('a count that may be missing, and children before &&, keep what the web shows', async () => {
  const c = await converted(`
import type { ReactNode } from 'react';
export function Maybe({ n }: { n?: number }) { return <div>{n && <hr/>}</div>; }
export function Around({ children }: { children?: ReactNode }) { return <div>{children && <section>{children}</section>}</div>; }`);
  // undefined shows nothing on the web, 0 shows "0"
  c.is('Maybe', '<View>{n ? <View role="separator"/> : n === 0 && <Text>0</Text>}</View>');
  // whether there are children is all that is asked: a string of them must not be left bare in the box
  c.is('Around', '<View>{!!children && <View><Content>{children}</Content></View>}</View>');
});

test('children that may be text go through Content; a prop that is text goes into a Text', async () => {
  const c = await converted(`
import type { ReactElement, ReactNode } from 'react';
export function Box({ children, title, icon }: { children: ReactNode; title: string; icon: ReactElement }) {
  return <div><header>{title}</header>{icon}<div>{children}</div></div>;
}`);
  c.is('Box', '<View><Text role="banner">{title}</Text>{icon}<View><Content>{children}</Content></View></View>');
});

test('a value that may be nothing leaves no empty Text behind', async () => {
  const c = await converted(`
export function A({ hint, open }: { hint?: string; open: boolean }) {
  return <div><hr/>{hint}<hr/>{open ? 'Open' : <i className="block h-2 w-2 bg-black"/>}<hr/></div>;
}`);
  c.is('A', `<View><View role="separator"/>{hint ? <Text>{hint}</Text> : null}<View role="separator"/>{open ? <Text>Open</Text> : <View className="block h-2 w-2 bg-black"/>}<View role="separator"/></View>`);
});

test('a component that returns words returns a Text, in a fragment too', async () => {
  const c = await converted(`
export function Words({ n }: { n: number }) { return <>{n} left</>; }
export function Two() { return <>One<p>Two</p></>; }
export function Uses() { return <div><Words n={2}/></div>; }`);
  c.is('Words', '<Text>{n} left</Text>');
  c.is('Two', '<><Text>One</Text><Text>Two</Text></>');
  // what a component gives back as words is part of the line it stands in
  c.is('Uses', '<Text><Words n={2}/></Text>');
});

test('a space that code puts between boxes in a line is a Text; between items, or boxes with a line of their own, there is none', async () => {
  const c = await converted(`import { Fragment } from 'react';
const box = { display: 'inline-block', padding: 4 } as const;
export function Line({ words }: { words: string[] }) { return <p>{words.map((w, i) => <Fragment key={w}>{i > 0 && ' '}<span style={box}>{w}</span></Fragment>)}</p>; }
export function After({ words }: { words: string[] }) { return <p>{words.map((w) => <Fragment key={w}><span style={box}>{w}</span>{' '}</Fragment>)}</p>; }
export function Items({ two }: { two: boolean }) { return <div style={{ display: 'flex' }}><i>a</i>{two ? ' ' : null}<i>b</i></div>; }
export function Rows({ words }: { words: string[] }) { return <div>{words.map((w, i) => <Fragment key={w}>{i > 0 && ' '}<div>{w}</div></Fragment>)}</div>; }
export function Said({ words }: { words: string[] }) { return <p>{words.map((w, i) => <Fragment key={w}>{i > 0 && ' '}<b>{w}</b></Fragment>)}</p>; }`);
  const flat = c.code.replace(/\s*\n\s*/g, '');
  for (const part of ['{i > 0 && <Text> </Text>}<Text style={box}>{w}</Text>', '<Text style={box}>{w}</Text><Text> </Text>', '<Text>a</Text>{two ? null : null}<Text>b</Text>', '{i > 0 && null}<Text>{w}</Text>', "{i > 0 && ' '}<Text>{w}</Text>"]) assert.ok(flat.includes(part), `${part} is not in\n${c.code}`);
});

test('a word that is turned where it stands is a box in its sentence; a plain span is not turned on the web either', async () => {
  const c = await converted(`
export function A() {
  return <p>one <span style={{ display: 'inline-block', transform: 'rotate(6deg)' }}>word</span> and <span style={{ transform: 'rotate(6deg)' }}>another</span></p>;
}`);
  assert.match(c.code.replace(/\s*\n\s*/g, ''), /one\{' '\}<View[^>]*><Text>word<\/Text><\/View>\{' '\}and\{?'? ?'?\}?<Text[^>]*>another<\/Text>/);
});

test('pre keeps its lines; everything else folds them', async () => {
  const c = await converted(`
export function A() { return <pre>{'a\\n  b'}</pre>; }
export function B() { return <p>{'a  b'}</p>; }`);
  c.is('A', "<Text>{'a\\n  b'}</Text>");
  c.is('B', '<Text>a b</Text>');
});

test('a list, its items and a map of them', async () => {
  const c = await converted(`
export function A({ items }: { items: { id: string; name: string }[] }) {
  return <ul>{items.map((item) => <li key={item.id}>{item.name}</li>)}</ul>;
}
export function Marked() { return <ol className="list-decimal"><li>One</li><li><p>Two</p><p>lines</p></li></ol>; }`);
  c.is('A', '<View role="list">{items.map((item) => <Text key={item.id} role="listitem">{item.name}</Text>)}</View>');
  c.is('Marked', '<List className="list-decimal" marker="decimal"><Text role="listitem">One</Text><View role="listitem"><Text>Two</Text><Text>lines</Text></View></List>');
});

test('a table is rows and cells, and says what it cannot keep', async () => {
  const c = await converted(`
export function A() {
  return <table><caption>Stock</caption><thead><tr><th>Name</th></tr></thead><tbody><tr><th scope="row">Tea</th><td rowSpan={2}>4</td></tr></tbody></table>;
}`);
  c.is('A', `<View role="table"><Text>Stock</Text>
    <View role="rowgroup"><View role="row"><View role="columnheader"><Text>Name</Text></View></View></View>
    <View role="rowgroup"><View role="row"><View role="rowheader"><Text>Tea</Text></View><View role="cell"><Text>4</Text></View></View></View></View>`);
  assert.deepEqual(c.said('native-table'), ['warning 3']);
});

test('a tag that is a value goes through Element', async () => {
  const c = await converted(`
import type { ElementType, ReactNode } from 'react';
export function Heading({ as: Tag = 'h2', children }: { as?: ElementType; children: ReactNode }) { return <Tag>{children}</Tag>; }
export function Card({ children }: { children: ReactNode }) { return <Heading as="h3">{children}</Heading>; }`);
  c.is('Heading', '<Element as={Tag}>{children}</Element>');
  c.is('Card', '<Heading as="h3">{children}</Heading>');
});

test('what has no counterpart is an error with its line, and what is inside it still shows', async () => {
  const c = await converted(`
export function A() {
  return (
    <div>
      <my-chart>Sales</my-chart>
      <object data="a.pdf" />
    </div>
  );
}`);
  assert.deepEqual(c.said('native-element'), ['error 5', 'error 6']);
  assert.match(c.code, /<Text>Sales<\/Text>/);
});

test('a link whose content comes with its attributes gives the text among it a Text', async () => {
  const c = await converted(`export function Crumb({ isActive, ...props }: { isActive?: boolean } & React.ComponentProps<'a'>) { return <a aria-current={isActive ? 'page' : undefined} className="flex p-2 text-sm" {...props} />; }
export function Mark({ href }: { href: string }) { const rest = { href }; return <a className="flex p-2" {...rest}><svg viewBox="0 0 1 1"/></a>; }`);
  assert.match(c.code, /<Anchor[^>]*aria-current=\{isActive \? 'page' : undefined\}[^>]*\{\.\.\.props\}/);
  // one whose content is written stays what it was
  assert.match(c.code, /<Pressable[^>]*\{\.\.\.linkProps\(rest\)\}/);
});

test('a space written out in a fragment beside a box gets a Text of its own', async () => {
  const c = await converted(`
export function A({ note, on }: { note: string; on: boolean }) {
  return <div className="flex">{on && (<>{' '}<button className="border" onClick={go}>Go</button></>)}<p>{note}{on && (<>{note ? ' ' : ''}<button className="border" onClick={go}>Go</button></>)}</p></div>;
}
declare function go(): void;`);
  assert.doesNotMatch(c.code, /\{' '\}|\? ' '/);
  assert.match(c.code, /\{note \? <Text> <\/Text> : ''\}/);
});

test('the space inside bold words shows beside what stands in their line, also where the box around them has a Text of its own', async () => {
  const c = await converted(`
const people = ['Ann', 'Bo'];
export function Total({ name, on, count }: { name: string; on: boolean; count: number }) {
  return (
    <div className="border">
      <strong>Name: </strong>{name}{on && <small> (sending)</small>}
      <p>Middle</p>
      <b> first </b><i>second</i> <u> third</u>
      <hr />
      {people.map((one) => <em key={one}>{one} </em>)}
    </div>
  );
}
export function Row() { return <div className="flex border"><b> a </b><b> b </b></div>; }`);
  c.is('Total', `<View className="border"><Text><Text>Name: </Text>{name}{on && <Text> (sending)</Text>}</Text><Text>Middle</Text><Text><Text>first </Text><Text>second</Text> <Text>third</Text></Text><View role="separator"/><Text>{people.map((one) => <Text key={one}>{one} </Text>)}</Text></View>`);
  c.is('Row', '<View className="flex border"><Text>a</Text><Text>b</Text></View>');
});
