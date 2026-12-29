import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faultOf, needsKit, screenOf } from '../native.js';
import { RenderError } from '../../src/native-check/render/index.js';

// Every fault here is planted in a component that is right but for it: what stops a phone must stop the render check.
const RN = "import { Pressable, Switch, Text, TextInput, View } from 'react-native';\n";
const go = (extra = '') => `<Pressable accessibilityLabel="Go" onPress={() => { ${extra} }}><Text>Go</Text></Pressable>`;
const press = (screen: { press: (q: string) => Promise<unknown> }): Promise<unknown> => screen.press('Go');

test('text outside Text is a fault, wherever the text comes from', needsKit, async () => {
  assert.match(await faultOf(`${RN}export const Box = () => <View>loose</View>;`), /^text components\/box\.tsx:3: Text strings must be rendered within a <Text> component/);
  assert.match(await faultOf(`${RN}export const Box = ({ n }: { n: number }) => <View>{n}</View>;`, undefined, { props: { n: 0 } }), /^text /);
  assert.match(await faultOf(`${RN}export const Box = ({ children }: { children: React.ReactNode }) => <Pressable>{children}</Pressable>;`, undefined, { props: { children: ['Save ', 3] } }), /^text /);
  // a View inside Text ends the text around it
  assert.match(await faultOf(`${RN}export const Box = () => <Text>a <View>b</View></Text>;`), /^text /);
  // and it is found when it comes later
  assert.match(await faultOf(`${RN}export function Box() { const [on, set] = useState(false); return <View>${go('set(true)')}{on && 'late'}</View>; }`, press), /^text /);
  assert.equal(await faultOf(`${RN}export const Box = () => <View><Text>a <Text>b</Text> {1}</Text>{false}{null}{''}</View>;`), 'no fault');
});

test('a web tag is a fault with its name', needsKit, async () => {
  assert.match(await faultOf(`${RN}export const Box = () => <View><div>a</div></View>;`), /^element components\/box\.tsx:3: <div> is a web element/);
});

test('a prop of the wrong kind is a fault with its place', needsKit, async () => {
  const fault = (markup: string): Promise<string> => faultOf(`${RN}export const Box = () => ${markup};`);
  assert.match(await fault('<Text numberOfLines="2">a</Text>'), /^prop components\/box\.tsx:3: numberOfLines of <Text> is '2' where it takes a number/);
  assert.match(await fault('<Pressable disabled="yes" />'), /disabled of <Pressable> is 'yes' where it takes true or false/);
  assert.match(await fault('<Pressable onPress="go" />'), /onPress of <Pressable> is 'go' where it takes a function/);
  assert.match(await fault('<Switch value="on" />'), /value of <Switch> is 'on'/);
  assert.match(await fault('<TextInput value={4} />'), /value of <TextInput> is 4/);
  assert.match(await fault('<View role="main thing" />'), /role of <View> is 'main thing'/);
  assert.equal(await fault('<Text numberOfLines={2} selectable accessibilityRole="header">a</Text>'), 'no fault');
});

test('a style value a phone cannot read is a fault', needsKit, async () => {
  const fault = (style: string): Promise<string> => faultOf(`${RN}export const Box = () => <View style={${style}} />;`);
  assert.match(await fault("{ width: '2rem' }"), /^prop components\/box\.tsx:3: The style of <View> is wrong: width: '2rem' is not a length/);
  assert.match(await fault("{ backgroundColor: 'oklch(0.7 0.1 200)' }"), /backgroundColor/);
  assert.match(await fault("[{ padding: 4 }, { color: 'var(--ink)' }]"), /color/);
  assert.match(await fault("{ transform: [{ rotate: 45 }] }"), /45 is not an angle/);
  assert.match(await fault('{ width: NaN }'), /width/);
  assert.match(await fault("'p-4'"), /'p-4' is no style object/);
  // React Native reads these texts itself and drops a shadow or a filter whole for one unit it does not know
  assert.match(await fault("{ boxShadow: '0 1rem 2rem black' }"), /^prop components\/box\.tsx:3: .*boxShadow/);
  assert.match(await fault("{ filter: 'blur(1rem)' }"), /^prop components\/box\.tsx:3: .*filter/);
  assert.match(await fault("{ boxShadow: [{ offsetX: 0, offsetY: '1rem' }] }"), /boxShadow/);
  assert.match(await fault("{ filter: [{ blur: '1rem' }] }"), /filter/);
  assert.equal(await fault("{ boxShadow: '0 1px 2px rgba(0,0,0,0.2), inset 0 0 4px red', filter: 'blur(4px) brightness(0.8)' }"), 'no fault');
  assert.equal(await fault("{ boxShadow: [{ offsetX: 0, offsetY: 1, blurRadius: 2, color: '#000' }], filter: [{ blur: 4 }] }"), 'no fault');
  assert.equal(await fault("[{ width: '50%', backgroundColor: '#123' }, null, [{ transform: [{ rotate: '45deg' }] }]]"), 'no fault');
});

test('hooks where React forbids them are faults', needsKit, async () => {
  assert.match(await faultOf(`${RN}export function Box() { useMemo(() => { useState(0); return 1; }, []); return <View />; }`), /^hook components\/box\.tsx:3: Do not call Hooks inside/);
  assert.match(await faultOf(`${RN}export function Box() { const [on, set] = useState(false); if (on) useRef(0); useId(); return <View>${go('set(true)')}</View>; }`, press), /^hook components\/box\.tsx:3: /);
  assert.match(await faultOf(`${RN}export function Box() { const [on, set] = useState(true); if (on) useRef(0); return <View>${go('set(false)')}</View>; }`, press), /^hook /);
  assert.match(await faultOf(`${RN}export function Box() { return <View>${go('useState(0)')}</View>; }`, press), /^hook /);
  // a list calls renderItem in the render of a class, and draws ListItemComponent as a component
  const list = (row: string): string => `import { FlatList, SectionList, Text } from 'react-native';\nconst Row = () => { const [a] = useState(1); return <Text>{a}</Text>; };\nvoid [FlatList, SectionList, Row];\nexport const Box = () => ${row};`;
  assert.match(await faultOf(list('<FlatList data={[1]} renderItem={() => Row()} />')), /^hook /);
  assert.match(await faultOf(list('<SectionList sections={[{ data: [1] }]} renderItem={() => <Row />} renderSectionHeader={() => Row()} />')), /^hook /);
  assert.equal(await faultOf(list('<FlatList data={[1]} renderItem={() => <Row />} ListHeaderComponent={Row} />')), 'no fault');
  assert.equal(await faultOf(list('<FlatList data={[1]} ListItemComponent={Row} />')), 'no fault');
});

test('what a phone has not is not there', needsKit, async () => {
  assert.match(await faultOf(`${RN}export function Box() { useEffect(() => { document.title = 'a'; }, []); return <View />; }`), /^thrown components\/box\.tsx:3: document is not defined/);
  assert.match(await faultOf(`${RN}export function Box() { return <View>${go("localStorage.setItem('a', '1')")}</View>; }`, press), /^thrown components\/box\.tsx:3: localStorage is not defined/);
  assert.match(await faultOf(`${RN}export function Box() { useEffect(() => { window.addEventListener('resize', () => {}); }, []); return <View />; }`), /^thrown .*addEventListener is not a function/);
  assert.match(await faultOf(`${RN}export function Box() { const box = useRef<any>(null); useEffect(() => { box.current.style.opacity = '1'; }, []); return <View ref={box} />; }`), /^thrown .*Cannot set properties of undefined/);
  assert.match(await faultOf(`${RN}export function Box() { const box = useRef<any>(null); useEffect(() => { box.current.classList.add('a'); }, []); return <View ref={box} />; }`), /^thrown /);
  assert.match(await faultOf(`${RN}export function Box() { const box = useRef<any>(null); useEffect(() => { box.current.scrollTop = 4; }, []); return <View ref={box} />; }`), /^thrown /);
  assert.match(await faultOf(`${RN}const plural = new Intl.PluralRules('en');\nexport const Box = () => <Text>{plural.select(1)}</Text>;`), /^\S+ .*Intl\.PluralRules is not a constructor/);
  assert.equal(await faultOf(`${RN}export const Box = () => <Text>{new Intl.NumberFormat('en').format(1)}</Text>;`), 'no fault');
  // Hermes has no WebAssembly, and Node's own names do not leak in
  assert.match(await faultOf(`${RN}export const Box = () => <Text>{String(WebAssembly)}</Text>;`), /^thrown .*WebAssembly is not defined/);
  assert.match(await faultOf(`${RN}export const Box = () => <Text>{String(Buffer)}</Text>;`), /^thrown .*Buffer is not defined/);
});

test('code that does not load is a fault of its own, with its line', needsKit, async () => {
  assert.match(await faultOf(`${RN}const a = 1;\nconst a = 2;\nexport const Box = () => <Text>{a}</Text>;`), /^load components\/box\.tsx:4: The symbol "a" has already been declared/);
  assert.match(await faultOf(`${RN}import { cn } from '../lib/gone';\nexport const Box = () => <Text>{cn()}</Text>;`), /^load components\/box\.tsx: components\/box\.tsx imports \.\.\/lib\/gone, which is not part of the output/);
  assert.match(await faultOf(`${RN}import x from 'no-such-package';\nexport const Box = () => <Text>{x}</Text>;`), /^load .*no-such-package is imported .* and is not installed/);
  assert.match(await faultOf(`import { Marquee, View } from 'react-native';\nexport const Box = () => <View><Marquee /></View>;`), /^load components\/box\.tsx:3: react-native has no export Marquee/);
  assert.match(await faultOf(`${RN}const later = first + 1;\nconst first = 1;\nexport const Box = () => <Text>{later}</Text>;`), /^thrown components\/box\.tsx:3: Cannot access 'first' before initialization/);
});

test('an error is found whenever it happens: in a handler, a timer, a promise, an effect or its clean up', needsKit, async () => {
  assert.match(await faultOf(`${RN}export const Box = () => <View>${go("throw new Error('handler')")}</View>;`, press), /^thrown components\/box\.tsx:3: handler/);
  assert.match(await faultOf(`${RN}export const Box = () => <View>${go("setTimeout(() => { throw new Error('timer'); }, 300)")}</View>;`, async (s) => { await s.press('Go'); await s.advance(300); }), /^thrown components\/box\.tsx:3: timer/);
  assert.match(await faultOf(`${RN}const work = async () => { await null; throw new Error('promise'); };\nexport const Box = () => <Pressable accessibilityLabel="Go" onPress={() => work()} />;`, press), /^thrown components\/box\.tsx:3: promise/);
  assert.match(await faultOf(`${RN}export function Box() { useEffect(() => () => { throw new Error('clean up'); }, []); return <View />; }`, (s) => s.unmount()), /^thrown components\/box\.tsx:3: clean up/);
  assert.match(await faultOf(`${RN}export function Box() { const [n, set] = useState(0); useEffect(() => { set(n + 1); }); return <Text>{n}</Text>; }`), /^thrown .*Maximum update depth exceeded/);
});

test('a fault names the components around it, and an error boundary that catches it ends it', needsKit, async () => {
  const code = `${RN}function Inner(): React.ReactNode { throw new Error('boom'); }\nexport const Box = () => <View><Inner /></View>;`;
  await assert.rejects(screenOf(code, { component: 'Box' }), (error: unknown) => error instanceof RenderError && error.fault === 'thrown' && error.components.join() === 'Inner,Box');
  const caught = `${RN}function Inner(): React.ReactNode { throw new Error('boom'); }\nclass Edge extends Component<{ children: React.ReactNode }> { state = { failed: false }; static getDerivedStateFromError() { return { failed: true }; } render() { return this.state.failed ? <Text>sorry</Text> : this.props.children; } }\nexport const Box = () => <Edge><Inner /></Edge>;`;
  const screen = await screenOf(caught, { component: 'Box' });
  assert.equal(screen.text(), 'sorry');
  assert.match(screen.log.map((l) => l.text).join('\n'), /An error boundary caught: boom/);
});

test('what a phone ignores is listed, not thrown', needsKit, async () => {
  const screen = await screenOf(`${RN}export const Box = () => <View {...{ className: 'p-4', title: 'a' }} style={{ gridTemplateColumns: '1fr' } as object}><Text>a</Text></View>;`);
  assert.deepEqual([...screen.ignored].sort(), ['View className', 'View style.gridTemplateColumns', 'View title']);
});

test('a gap of the check is called one, even when the code catches it', needsKit, async () => {
  assert.match(await faultOf(`import { Text, Settings } from 'react-native';\nexport const Box = () => <Text>{String(Settings)}</Text>;`), /^stand-in components\/box\.tsx:3: The render check has no stand-in for Settings of react-native/);
  assert.match(await faultOf(`import * as RN from 'react-native';\nlet x = 'none';\ntry { x = String(RN.Settings); } catch {}\nexport const Box = () => <RN.Text>{x}</RN.Text>;`), /^stand-in /);
});
