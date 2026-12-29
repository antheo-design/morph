import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render, RenderError } from '../../src/native-check/render/index.js';
import { findings, needsKit } from '../native.js';

// The static checks read the code, the render check runs it. Each pair below is one way to write a fault and the nearest
// code that is right: both checks must refuse the first and let the second stand. So neither can drift from the other,
// and a rule of the static check that is too strict fails here as well as one that is too loose.

interface Written {
  /** what stands above App */
  before?: string;
  /** what App returns, when it needs no statements of its own */
  jsx?: string;
  /** the whole body of App otherwise */
  body?: string;
  beside?: Record<string, string>;
}
type Pair = [name: string, wrong: Written, right: Written];

const HEAD = `import { Component, Suspense, createContext, forwardRef, memo, useEffect, useMemo, useReducer, useState, type ComponentType, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedScrollHandler, useAnimatedStyle, useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
`;
const codeOf = ({ before = '', jsx, body }: Written): string => `${HEAD}${before}\nexport function App() {\n  ${body ?? `return ${jsx};`}\n}\n`;

/** What each check makes of it: the errors of one, the fault of the other. */
async function verdicts(written: Written): Promise<{ read: string[]; ran: string }> {
  const code = codeOf(written);
  const read = findings(code, { types: true, beside: written.beside })
    .filter((f) => f.severity === 'error')
    .map((f) => `${f.path}:${f.line} ${f.message}`);
  const files = Object.entries({ ...written.beside, 'App.tsx': code }).map(([path, contents]) => ({ path, contents, kind: 'component' as const }));
  try {
    const screen = await render(files, { component: 'App', entry: 'App.tsx' });
    await screen.unmount();
    return { read, ran: 'stands' };
  } catch (error) {
    if (error instanceof RenderError) return { read, ran: `${error.fault} ${error.at}: ${error.message.split('\n')[0]}` };
    throw error;
  }
}

async function agree(pairs: readonly Pair[]): Promise<void> {
  const off: string[] = [];
  for (const [name, wrong, right] of pairs) {
    const bad = await verdicts(wrong);
    if (!bad.read.length) off.push(`${name}: the static check lets it through`);
    if (bad.ran === 'stands') off.push(`${name}: the render check lets it through`);
    const good = await verdicts(right);
    if (good.read.length) off.push(`${name}, right: the static check refuses it: ${good.read.join(' | ')}`);
    if (good.ran !== 'stands') off.push(`${name}, right: the render check refuses it: ${good.ran}`);
  }
  assert.deepEqual(off, []);
}

const LABEL = 'function Label({ children }: { children?: ReactNode }) { return <>{children}</>; }\n';
const STATUS = "const Status = () => 'All good';\n";
const LETTERS = 'const Letters = ({ text }: { text: string }) => <>{text}</>;\n';

test('text that reaches a view through components of the author, and the same text on its way into a Text', needsKit, () =>
  agree([
    ['children', { before: LABEL, jsx: '<View><Label>Name</Label></View>' }, { before: LABEL, jsx: '<Text><Label>Name</Label></Text>' }],
    ['a component that is a word', { before: STATUS, jsx: '<View><Status /></View>' }, { before: STATUS, jsx: '<View><Text><Status /></Text></View>' }],
    ['one use in a text and one beside it', { before: STATUS, jsx: '<View><Text><Status /></Text><Status /></View>' }, { before: STATUS, jsx: '<View><Text><Status /></Text><Text><Status /></Text></View>' }],
    ['a prop', { before: LETTERS, jsx: '<View><Letters text="a" /></View>' }, { before: LETTERS, jsx: '<Text><Letters text="a" /></Text>' }],
    ['a prop left to its default', { before: "const L = ({ text = 'Hi' }: { text?: string }) => <>{text}</>;", jsx: '<View><L /></View>' }, { before: "const L = ({ text = 'Hi' }: { text?: string }) => <>{text}</>;", jsx: '<Text><L /></Text>' }],
    [
      'two components deep',
      { before: `${LABEL}const Outer = ({ children }: { children?: ReactNode }) => <Label>{children}</Label>;`, jsx: '<View><Outer>Name</Outer></View>' },
      { before: `${LABEL}const Outer = ({ children }: { children?: ReactNode }) => <Text><Label>{children}</Label></Text>;`, jsx: '<View><Outer>Name</Outer></View>' },
    ],
    [
      'a slot',
      { before: 'const Row = ({ icon }: { icon: ReactNode }) => <View>{icon}</View>;', jsx: '<Row icon="x" />' },
      { before: 'const Row = ({ icon }: { icon: ReactNode }) => <View>{icon}</View>;', jsx: '<Row icon={<Text>x</Text>} />' },
    ],
    [
      'children wrapped when they are a string, and a list of them',
      { before: "const Box = ({ children }: { children?: ReactNode }) => <View>{typeof children === 'string' ? <Text>{children}</Text> : children}</View>;", jsx: '<Box>Save {1}</Box>' },
      { before: "const Box = ({ children }: { children?: ReactNode }) => <View>{typeof children === 'string' ? <Text>{children}</Text> : children}</View>;", jsx: '<Box>Save</Box>' },
    ],
    ['memo', { before: 'const M = memo(({ text }: { text: string }) => <>{text}</>);', jsx: '<View><M text="a" /></View>' }, { before: 'const M = memo(({ text }: { text: string }) => <Text>{text}</Text>);', jsx: '<View><M text="a" /></View>' }],
    [
      'forwardRef',
      { before: 'const F = forwardRef<View, { text: string }>(({ text }, _ref) => <>{text}</>);', jsx: '<View><F text="a" /></View>' },
      { before: 'const F = forwardRef<View, { text: string }>(({ text }, _ref) => <Text>{text}</Text>);', jsx: '<View><F text="a" /></View>' },
    ],
    [
      'a class',
      { before: 'class C extends Component<{ text: string }> { render() { return this.props.text; } }', jsx: '<View><C text="a" /></View>' },
      { before: 'class C extends Component<{ text: string }> { render() { return <Text>{this.props.text}</Text>; } }', jsx: '<View><C text="a" /></View>' },
    ],
    ['a part of a compound component', { before: `${LABEL}const Card = { Title: Label };`, jsx: '<View><Card.Title>a</Card.Title></View>' }, { before: `${LABEL}const Card = { Title: Label };`, jsx: '<Text><Card.Title>a</Card.Title></Text>' }],
    ['a context', { before: 'const Ctx = createContext(0);', jsx: '<View><Ctx.Provider value={1}>a</Ctx.Provider></View>' }, { before: 'const Ctx = createContext(0);', jsx: '<Text><Ctx.Provider value={1}>a</Ctx.Provider></Text>' }],
    ['Suspense', { jsx: '<View><Suspense fallback={null}>a</Suspense></View>' }, { jsx: '<View><Suspense fallback={null}><Text>a</Text></Suspense></View>' }],
    ['a row of a list', { before: LETTERS, jsx: "<FlatList data={['a']} renderItem={({ item }) => <Letters text={item} />} />" }, { jsx: "<FlatList data={['a']} renderItem={({ item }) => <Text>{item}</Text>} />" }],
    ['a list with nothing in it', { before: STATUS, jsx: '<FlatList data={[] as string[]} renderItem={() => null} ListEmptyComponent={Status} />' }, { jsx: '<FlatList data={[] as string[]} renderItem={() => null} ListEmptyComponent={<Text>None</Text>} />' }],
    ['an element held in a constant', { before: `${STATUS}const el = <Status />;`, jsx: '<View>{el}</View>' }, { before: 'const el = <Text>a</Text>;', jsx: '<View>{el}</View>' }],
    ['a value kept by useMemo', { body: "const t = useMemo(() => 'a', []); return <View>{t}</View>;" }, { body: 'const t = useMemo(() => <Text>a</Text>, []); return <View>{t}</View>;' }],
    ['a function that draws', { before: 'const draw = (t: string): ReactNode => t;', jsx: "<View>{draw('a')}</View>" }, { before: 'const draw = (t: string): ReactNode => <Text>{t}</Text>;', jsx: "<View>{draw('a')}</View>" }],
    [
      'a component that draws itself',
      { before: "function Tree({ deep }: { deep: number }): ReactNode { return deep > 0 ? <Tree deep={deep - 1} /> : 'leaf'; }", jsx: '<View><Tree deep={2} /></View>' },
      { before: 'function Tree({ deep }: { deep: number }): ReactNode { return <View><Text>{deep}</Text>{deep > 0 && <Tree deep={deep - 1} />}</View>; }', jsx: '<Tree deep={2} />' },
    ],
    [
      'a component of another file',
      { before: "import { Label } from './label';", jsx: '<View><Label>a</Label></View>', beside: { 'label.tsx': `import type { ReactNode } from 'react';\nexport ${LABEL}` } },
      { before: "import { Label } from './label';", jsx: '<View><Label>a</Label></View>', beside: { 'label.tsx': "import { Text } from 'react-native';\nimport type { ReactNode } from 'react';\nexport const Label = ({ children }: { children?: ReactNode }) => <Text>{children}</Text>;" } },
    ],
  ]));

test('tags that are web elements, or native elements that hold no text, however the tag is chosen', needsKit, () => {
  const box = (tag: string): string => `function Box({ as: Tag = ${tag}, children }: { as?: any; children?: ReactNode }) { return <Tag>{children}</Tag>; }`;
  return agree([
    ['the default of a prop', { before: box("'div'"), jsx: '<Box><Text>a</Text></Box>' }, { before: box('View'), jsx: '<Box><Text>a</Text></Box>' }],
    ['a name made from a number', { body: "const Tag = `h${2}` as unknown as ComponentType<{ children?: ReactNode }>; return <Tag><Text>a</Text></Tag>;" }, { body: 'const Tag = View as ComponentType<{ children?: ReactNode }>; return <Tag><Text>a</Text></Tag>;' }],
    ['a view by default, with text in it', { before: box('View'), jsx: '<Box>Name</Box>' }, { before: box('View'), jsx: '<Box as={Text}>Name</Box>' }],
    ['one of two', { body: 'const Tag = Math.random() < 2 ? Pressable : View; return <Tag>Save</Tag>;' }, { body: 'const Tag = Math.random() < 2 ? Pressable : View; return <Tag><Text>Save</Text></Tag>;' }],
    [
      'one of a table',
      { before: "const TAGS: Record<'p' | 'b', any> = { p: 'p', b: 'b' };\nfunction Box({ kind }: { kind: 'p' | 'b' }) { const Tag = TAGS[kind]; return <Tag />; }", jsx: '<Box kind="p" />' },
      { before: "const TAGS: Record<'p' | 'b', any> = { p: Text, b: Text };\nfunction Box({ kind }: { kind: 'p' | 'b' }) { const Tag = TAGS[kind]; return <Tag>a</Tag>; }", jsx: '<Box kind="p" />' },
    ],
  ]);
});

test('style values, wherever they are written', needsKit, () => {
  const at = (value: string): Record<string, string> => ({ 't.ts': `export const brand = '${value}';\nexport const box = { backgroundColor: '${value}' };\nexport default { brand: '${value}' };\n` });
  const both = (name: string, before: string, jsx: string): Pair => [name, { before, jsx, beside: at('oklch(0.7 0.1 200)') }, { before, jsx, beside: at('#46a') }];
  const tone = (before: string, value: string): Written => ({ before, jsx: `<Box tone="${value}" />` });
  const plain = 'const Box = ({ tone }: { tone: string }) => <View style={{ backgroundColor: tone }} />;';
  const mapped = "const MAP: Record<string, string> = { 'var(--a)': '#fff' };\nconst Box = ({ tone }: { tone: string }) => <View style={{ backgroundColor: MAP[tone] ?? '#000' }} />;";
  return agree([
    both('a constant of another file', "import { brand } from './t';", '<View style={{ backgroundColor: brand }} />'),
    both('a member of it', "import * as t from './t';", '<View style={{ backgroundColor: t.brand }} />'),
    both('its default export', "import t from './t';", '<View style={{ backgroundColor: t.brand }} />'),
    both('a whole style', "import { box } from './t';", '<View style={[box, { width: 4 }]} />'),
    both('a sheet that reads it', "import { brand } from './t';\nconst s = StyleSheet.create({ box: { backgroundColor: brand } });", '<View style={s.box} />'),
    ['a value a caller gives', tone(plain, 'var(--a)'), tone(plain, '#fff')],
    ['a value the component looks up first', tone(plain, 'var(--a)'), tone(mapped, 'var(--a)')],
    ['a style made by a function', { before: 'const box = (n: number): any => ({ width: `${n}rem` });', jsx: '<View style={box(4)} />' }, { before: 'const box = (n: number): any => ({ width: `${n}%` });', jsx: '<View style={box(4)} />' }],
    ['a shadow in rem', { jsx: "<View style={{ boxShadow: '0 1rem 2rem black' }} />" }, { jsx: "<View style={{ boxShadow: '0 1px 2px black' }} />" }],
    ['a shadow in an object', { jsx: "<View style={{ boxShadow: [{ offsetX: 0, offsetY: '1em', color: '#000' }] }} />" }, { jsx: "<View style={{ boxShadow: [{ offsetX: 0, offsetY: 1, color: '#000' }] }} />" }],
    ['a blur in rem', { jsx: "<View style={{ filter: 'blur(1rem)' }} />" }, { jsx: "<View style={{ filter: 'blur(4px)' }} />" }],
  ]);
});

test('names read before their line, by code that runs at once', needsKit, () =>
  agree([
    ['a function written further down', { body: "const first = label(); const word = 'hi'; function label() { return word; } return <Text>{first}</Text>;" }, { body: "const word = 'hi'; const first = label(); function label() { return word; } return <Text>{first}</Text>;" }],
    ['two of them', { body: "const first = one(); const word = 'hi'; function one() { return two(); } function two() { return word; } return <Text>{first}</Text>;" }, { body: "useEffect(() => { one(); }, []); const word = 'hi'; function one() { return two(); } function two() { return word; } return <Text>a</Text>;" }],
    ['one given by its name', { body: "const all = [1].map(row); const word = 'hi'; function row(n: number) { return word + n; } return <Text>{all.join()}</Text>;" }, { body: "const word = 'hi'; const all = [1].map(row); function row(n: number) { return word + n; } return <Text>{all.join()}</Text>;" }],
    ['the start of a reducer', { body: 'const [n] = useReducer((v: number) => v, 0, () => start); const start = 3; return <Text>{n}</Text>;' }, { body: 'const start = 3; const [n] = useReducer((v: number) => v, 0, () => start); return <Text>{n}</Text>;' }],
    ['a module', { before: "const first = label();\nconst word = 'hi';\nfunction label() { return word; }", jsx: '<Text>{first}</Text>' }, { before: "const word = 'hi';\nconst first = label();\nfunction label() { return word; }", jsx: '<Text>{first}</Text>' }],
  ]));

// The worklets plugin copies what a worklet reads into it when it is made, so a later name is read too early even though
// the worklet runs much later.
test('names a worklet takes with it before their line', needsKit, () => {
  const Y = 'const y = useSharedValue(0);';
  const late = (name: string, made: string, end: string): Pair => [name, { body: `${made} ${Y} ${end}` }, { body: `${Y} ${made} ${end}` }];
  return agree([
    late('an animated style', 'const style = useAnimatedStyle(() => ({ opacity: y.value }));', 'return <Animated.View style={style} />;'),
    late('a reaction', 'const x = useSharedValue(0); useAnimatedReaction(() => x.value, () => { y.value = 1; });', 'return <Text>a</Text>;'),
    late('a gesture', 'const pan = Gesture.Pan().onUpdate((e) => { y.value = e.x; });', 'return <GestureDetector gesture={pan}><View /></GestureDetector>;'),
    late('a scroll handler', 'const onScroll = useAnimatedScrollHandler((e) => { y.value = e.contentOffset.y; });', 'return <Animated.ScrollView onScroll={onScroll} />;'),
    late('a frame callback', 'useFrameCallback(() => { y.value = 1; }, false);', 'return <Text>a</Text>;'),
    late('a function marked as one', "const go = () => { 'worklet'; y.value = 1; };", 'void go; return <Text>a</Text>;'),
  ]);
});

test('hooks in every place a component can be written', needsKit, () => {
  const hi = "const [a] = useState('hi');";
  const call = "function word() { const [a] = useState('hi'); return a; }";
  return agree([
    ['a class', { before: `class Word extends Component { render() { ${hi} return <Text>{a}</Text>; } }`, jsx: '<Word />' }, { before: `const Word = () => { ${hi} return <Text>{a}</Text>; };`, jsx: '<Word />' }],
    ['a function with a plain name', { before: call, body: 'const [on, setOn] = useState(false); useEffect(() => { word(); setOn(true); }, []); return <Text>{on ? 1 : 2}</Text>;' }, { before: call, jsx: '<Text>{word()}</Text>' }],
    ['a component another function makes', { before: `const make = () => { ${hi} return () => <Text>{a}</Text>; };\nconst Word = make();`, jsx: '<Word />' }, { before: `const make = (said: string) => () => { const [a] = useState(said); return <Text>{a}</Text>; };\nconst Word = make('hi');`, jsx: '<Word />' }],
    [
      'a wrapper of the author',
      { before: `const wrap = (C: ComponentType) => C;\nconst Word = wrap(() => { useEffect(() => { useState(1); }, []); return <Text>a</Text>; });`, jsx: '<Word />' },
      { before: `const wrap = (C: ComponentType) => C;\nconst Word = wrap(() => { ${hi} return <Text>{a}</Text>; });`, jsx: '<Word />' },
    ],
    [
      'a row and a header of a list',
      { jsx: `<FlatList data={[1]} renderItem={({ item }) => { ${hi} return <Text>{a}{item}</Text>; }} />` },
      { jsx: `<FlatList data={[1]} renderItem={({ item }) => <Text>{item}</Text>} ListHeaderComponent={() => { ${hi} return <Text>{a}</Text>; }} />` },
    ],
    ['Object.assign', { before: `const Word = Object.assign(() => { useEffect(() => { useState(1); }, []); return <Text>a</Text>; }, { Part: View });`, jsx: '<Word />' }, { before: `const Word = Object.assign(() => { ${hi} return <Text>{a}</Text>; }, { Part: View });`, jsx: '<Word />' }],
  ]);
});
