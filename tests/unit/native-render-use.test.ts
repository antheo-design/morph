import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faultOf, needsKit, screenOf } from '../native.js';

const RN = "import { Alert, AppState, BackHandler, Dimensions, FlatList, Image, Linking, Modal, Pressable, ScrollView, SectionList, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View, useColorScheme, useWindowDimensions } from 'react-native';\n";

test('a press runs the innermost handler around the element, and state shows in the tree', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [n, set] = useState(0);
    return <Pressable testID="card" onPress={() => set(100)}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: n > 1 }} onPress={() => set(n + 1)}><Text>Add</Text></Pressable>
      <Text>{n} times</Text>
    </Pressable>;
  }`);
  assert.equal(screen.text(), 'Add 0 times');
  await screen.press('Add');
  await screen.press('Add');
  assert.equal(screen.text(), 'Add 2 times');
  assert.deepEqual(screen.find({ role: 'button' })?.states, { selected: true });
  await screen.press('2 times');
  assert.equal(screen.text(), 'Add 100 times');
});

test('press in, the pressed look, press and press out come in the order of a finger', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [log, set] = useState('');
    const say = (what: string) => () => set((before) => before + what);
    return <View><Pressable accessibilityLabel="Go" onPressIn={say('in ')} onPress={say('press ')} onPressOut={say('out ')} onLongPress={say('long ')} style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })} /><Text>{log}</Text></View>;
  }`);
  await screen.press('Go');
  assert.equal(screen.text(), 'in press out ');
  assert.equal(screen.find('Go')?.style['opacity'], 1);
  await screen.longPress('Go');
  // a long press takes the place of the press
  assert.equal(screen.text(), 'in press out in long out ');
  // a press slower than the 130 ms React Native shows one for is out before it runs
  await screen.press('Go', { hold: 200 });
  assert.equal(screen.text(), 'in press out in long out in out press ');
});

test('a disabled control takes no press, and a missing one says what is there', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() { const [n, set] = useState(0); return <View><Pressable accessibilityLabel="Off" disabled onPress={() => set(1)} /><Text>{n}</Text></View>; }`);
  assert.equal(await screen.press('Off'), false);
  assert.equal(screen.text(), '0');
  assert.deepEqual(screen.find('Off')?.states, { disabled: true });
  await assert.rejects(screen.press('On'), /Nothing on the screen is "On"[\s\S]*Pressable \("Off" disabled=true/);
  await assert.rejects(screen.press('0'), /Nothing at "0" reacts to a press/);
});

test('typing goes key by key through a controlled input, which may refuse a key', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [text, set] = useState('');
    const [sent, send] = useState('');
    return <View><TextInput placeholder="Code" value={text} maxLength={4} onChangeText={(t) => set(t.replace(/[^0-9]/g, ''))} onSubmitEditing={(e) => send(e.nativeEvent.text)} /><Text>{sent}</Text></View>;
  }`);
  await screen.type('Code', '1a23');
  assert.equal(screen.find('Code')?.value, '123');
  await screen.type('Code', '45\b\b9');
  assert.equal(screen.find('Code')?.value, '129');
  await screen.submit('Code');
  assert.equal(screen.text(), '129');
});

test('an uncontrolled input keeps what is typed, and a controlled one that never sets state does not', needsKit, async () => {
  const screen = await screenOf(`${RN}export const Box = () => <View><TextInput placeholder="Free" defaultValue="a" /><TextInput placeholder="Stuck" value="b" /><TextInput placeholder="Closed" editable={false} /></View>;`);
  await screen.type('Free', 'x');
  await screen.type('Stuck', 'x');
  assert.equal(screen.find('Free')?.value, 'ax');
  assert.equal(screen.find('Stuck')?.value, 'b');
  await assert.rejects(screen.type('Closed', 'x'), /cannot be edited/);
});

test('focus moves from one input to the next, with its events', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [log, set] = useState<string[]>([]);
    const second = useRef<TextInput>(null);
    const say = (w: string) => () => set((l) => [...l, w]);
    return <View><TextInput accessibilityLabel="A" autoFocus onFocus={say('+a')} onBlur={say('-a')} onSubmitEditing={() => second.current?.focus()} submitBehavior="submit" /><TextInput ref={second} accessibilityLabel="B" onFocus={say('+b')} /><Text>{log.join(' ')}</Text></View>;
  }`);
  assert.equal(screen.text(), '+a');
  await screen.submit('A');
  assert.equal(screen.text(), '+a -a +b');
});

test('time moves only when it is told to, and every timer comes at its own moment', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [log, set] = useState<number[]>([]);
    const [on, stop] = useState(true);
    useEffect(() => { const from = Date.now(); const id = setInterval(() => set((l) => [...l, Date.now() - from]), 100); return () => clearInterval(id); }, [on]);
    useEffect(() => { const id = setTimeout(() => stop(false), 250); return () => clearTimeout(id); }, []);
    return <Text>{log.join(' ')}{on ? '' : ' again'}</Text>;
  }`);
  assert.equal(screen.text(), '');
  await screen.advance(99);
  assert.equal(screen.text(), '');
  await screen.advance(1);
  assert.equal(screen.text(), '100');
  await screen.advance(260);
  // the interval began anew at 250
  assert.equal(screen.text(), '100 200 100 again');
});

test('a Modal covers the rest, and the back button asks it to close', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [open, set] = useState(false);
    return <View><Pressable accessibilityLabel="Open" onPress={() => set(true)} /><Modal visible={open} transparent onRequestClose={() => set(false)}><Text>inside</Text></Modal></View>;
  }`);
  assert.equal(await screen.back(), false);
  await screen.press('Open');
  assert.equal(screen.text(), 'inside');
  assert.equal(screen.find({ type: 'Modal' })?.role, 'dialog');
  await assert.rejects(screen.press('Open'), /behind an open Modal/);
  assert.equal(await screen.back(), true);
  assert.equal(screen.text(), '');
});

test('lists draw their rows, and scrolling tells the code where it is', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [y, set] = useState(0);
    return <View><FlatList testID="list" data={['a', 'b']} keyExtractor={(i) => i} renderItem={({ item, index }) => <Text>{index}{item}</Text>} ItemSeparatorComponent={() => <Text>-</Text>} ListHeaderComponent={<Text>top</Text>} onScroll={(e) => set(e.nativeEvent.contentOffset.y)} /><SectionList sections={[{ title: 'S', data: [1] }]} renderSectionHeader={({ section }) => <Text>{section.title}</Text>} renderItem={({ item }) => <Text>{item}</Text>} /><Text>at {y}</Text></View>;
  }`);
  assert.equal(screen.text(), 'top 0a - 1b S 1 at 0');
  await screen.scroll({ testID: 'list' }, { y: 40 });
  assert.match(screen.text(), /at 40$/);
  assert.match(await faultOf(`${RN}export const Box = () => <FlatList data={[1]} renderItem={({ item }) => <Text>{item}</Text>} keyExtractor={(i) => i as unknown as string} />;`), /^prop .*keyExtractor of a list gives number/);
});

test('sizes come from the style, the phone or the test, and onLayout tells of them', needsKit, async () => {
  const code = `${RN}export function Box() { const [w, set] = useState(0); const { width } = useWindowDimensions(); return <View accessibilityLabel="Track" accessible style={{ width: '50%' }} onLayout={(e) => set(e.nativeEvent.layout.width)}><Text>{w} of {width}</Text></View>; }`;
  const screen = await screenOf(code, { phone: { window: { width: 400, height: 800 } } });
  assert.equal(screen.text(), '200 of 400');
  await screen.change({ window: { width: 800, height: 400 } });
  assert.equal(screen.text(), '400 of 800');
  assert.equal((await screenOf(code, { layout: (view) => (view.name === 'Track' ? { width: 77 } : null) })).text(), '77 of 390');
});

test('the phone can change: dark mode, a rotation, the back button, an alert', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const scheme = useColorScheme();
    const [said, set] = useState('');
    useEffect(() => { const sub = BackHandler.addEventListener('hardwareBackPress', () => { set('back'); return true; }); return () => sub.remove(); }, []);
    return <View><Text>{scheme} {said}</Text><Pressable accessibilityLabel="Delete" onPress={() => Alert.alert('Sure?', undefined, [{ text: 'No' }, { text: 'Yes', onPress: () => set('gone') }])} /></View>;
  }`);
  assert.equal(screen.text(), 'light ');
  await screen.change({ colorScheme: 'dark' });
  assert.equal(screen.text(), 'dark ');
  assert.equal(await screen.back(), true);
  assert.equal(screen.text(), 'dark back');
  await screen.press('Delete');
  await assert.rejects(screen.answer('Maybe'), /no button "Maybe". It has "No", "Yes"/);
  await screen.answer('Yes');
  assert.equal(screen.text(), 'dark gone');
});

test('the tree says role, name, state and one flat style, whichever way they were written', needsKit, async () => {
  const screen = await screenOf(`${RN}const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 4 } });
  export const Box = () => <View>
    <Pressable role="checkbox" aria-checked aria-label="One" style={[styles.row, { padding: 8 }, false]} />
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: true }} accessibilityLabel="Two" />
    <Pressable accessibilityRole="button"><Text>Save <Text>all</Text></Text><Text>now</Text></Pressable>
    <Text accessibilityRole="header">Title</Text>
    <View style={{ display: 'none' }}><Text>hidden</Text></View>
    <Image source={{ uri: 'https://example.com/a.png' }} alt="A cat" style={{ width: 10, height: 10 }} />
  </View>;`);
  assert.deepEqual(screen.findAll({ role: 'checkbox' }).map((e) => [e.name, e.states]), [['One', { checked: true }], ['Two', { checked: true }]]);
  assert.deepEqual(screen.find('One')?.style, { flexDirection: 'row', padding: 8 });
  assert.equal(screen.find({ role: 'button' })?.name, 'Save all now');
  assert.equal(screen.find({ role: 'heading' })?.text, 'Title');
  assert.equal(screen.find({ role: 'img' })?.name, 'A cat');
  assert.doesNotMatch(screen.text(), /hidden/);
  // plain data: it can be stored and compared
  assert.deepEqual(JSON.parse(JSON.stringify(screen.tree())), screen.tree());
});

test('new props keep the state, and the props a component gives its parent are called', needsKit, async () => {
  const heard: string[] = [];
  const screen = await screenOf(`${RN}export function Box({ label, onChange }: { label: string; onChange: (t: string) => void }) { const [n, set] = useState(0); return <Pressable accessibilityLabel="Go" onPress={() => { set(n + 1); onChange(label + n); }}><Text>{label} {n}</Text></Pressable>; }`, { props: { label: 'a', onChange: (t: string) => heard.push(t) } });
  await screen.press('Go');
  await screen.update({ label: 'b', onChange: (t: string) => heard.push(t) });
  assert.equal(screen.text(), 'b 1');
  await screen.press('Go');
  assert.deepEqual(heard, ['a0', 'b1']);
});

test('touchAll finds the crash of a control nobody wrote a test for, and says how it got there', needsKit, async () => {
  const code = (inside: string): string => `${RN}export function Box() { const [open, set] = useState(false); return <View><Pressable accessibilityLabel="Menu" onPress={() => set(true)} /><TextInput placeholder="Find" /><Modal visible={open} onRequestClose={() => set(false)}><Pressable accessibilityLabel="Copy" onPress={() => { ${inside} }} /></Modal></View>; }`;
  const screen = await screenOf(code(''));
  assert.deepEqual(await screen.touchAll(), ['press "Menu"', 'press "Copy"', 'go back', 'type into "Find"', 'wait', 'leave the screen']);
  await assert.rejects((await screenOf(code("navigator.clipboard.writeText('a')"))).touchAll(), (error: { fault: string; during: string }) => error.fault === 'thrown' && error.during === 'press "Copy"');
  await assert.rejects((await screenOf(code("setTimeout(() => { throw new Error('late'); }, 3000)"))).touchAll(), /late/);
});

test('the same component gives the same tree every time', needsKit, async () => {
  const code = `${RN}export function Box() { const id = useId(); const [r] = useState(() => Math.random()); return <Text>{id} {r} {new Date().toISOString()} {Date.now()}</Text>; }`;
  const [one, two] = [await screenOf(code), await screenOf(code)];
  assert.deepEqual(one.tree(), two.tree());
  assert.match(one.text(), /2026-01-01T09:00:00\.000Z/);
});

test('two elements say which of them comes first, as the DOM does', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box() {
    const [log, set] = useState('');
    const [box, a, b] = [useRef<any>(null), useRef<any>(null), useRef<any>(null)];
    const ask = () => set([a.current.compareDocumentPosition(b.current), b.current.compareDocumentPosition(a.current), box.current.compareDocumentPosition(b.current), b.current.compareDocumentPosition(box.current), a.current.compareDocumentPosition(a.current)].join(' '));
    return <View ref={box}><Pressable ref={a} accessibilityLabel="Ask" onPress={ask} /><View ref={b}><Text>{log}</Text></View></View>;
  }`);
  await screen.press('Ask');
  // follows; precedes; contains and precedes, seen from the box: is contained by and follows; the other way round; itself
  assert.equal(screen.text(), '4 2 20 10 0');
});

test('an element is asked where it is now, not where it was: moved, wrapped and gone', needsKit, async () => {
  const code = `import { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
export const Box = () => {
  const [step, setStep] = useState(0);
  const [said, setSaid] = useState('');
  const a = useRef<any>(null), b = useRef<any>(null);
  const kept = useRef<any>(null);
  const ask = () => setSaid([a.current && a.current.compareDocumentPosition(b.current), kept.current.isConnected, kept.current.parentElement?.id ?? 'none', kept.current.getBoundingClientRect().x].join(' '));
  const one = <View key="a" ref={(el: any) => { a.current = el; if (el) kept.current = el; }} />;
  const two = <View key="b" ref={b} />;
  return (
    <View>
      <View id="row" style={{ left: step * 10 }}>{step === 0 ? [one, two] : step === 1 ? [two, one] : [two]}</View>
      <Pressable accessibilityLabel="ask" onPress={ask} /><Pressable accessibilityLabel="next" onPress={() => setStep(step + 1)} />
      <Text testID="said">{said}</Text>
    </View>
  );
};`;
  const screen = await screenOf(code);
  const answers: string[] = [];
  for (let step = 0; step < 3; step++) {
    await screen.press({ name: 'ask' });
    answers.push(screen.get({ testID: 'said' }).text);
    await screen.press({ name: 'next' });
  }
  assert.deepEqual(answers, ['4 true row 0', '2 true row 10', ' false none 0']);
});

test('a press is a finger: what is under it hears it come down and go, after the one that answers', needsKit, async () => {
  const screen = await screenOf(`${RN}export function Box({ off = false }: { off?: boolean }) {
    const [log, set] = useState('');
    const say = (what: string) => () => set((before) => before + what + ' ');
    return <View testID="around" onTouchStart={say('around-down')} onTouchEnd={say('around-up')}>
      <Pressable accessibilityLabel="Go" disabled={off} onTouchStart={say('down')} onTouchEnd={say('up')} onPressIn={say('in')} onPress={say('press')} onPressOut={say('out')} />
      <Text>{log}</Text></View>;
  }`);
  await screen.press('Go');
  assert.equal(screen.text().trim(), 'in down around-down press up around-up out');
  // a disabled one answers nothing, and the finger is there all the same
  await screen.update({ off: true });
  assert.equal(await screen.press('Go'), false);
  assert.equal(screen.text().trim().split(' ').slice(7).join(' '), 'down around-down up around-up');
});

test('a view that only listens to touches can be pressed, and touchAll finds what crashes in it', needsKit, async () => {
  const code = `${RN}export function Box({ crash = false }: { crash?: boolean }) {
    const [n, set] = useState(0);
    return <View testID="pad" accessibilityLabel="Pad" onTouchStart={() => set(n + 1)} onTouchEnd={() => { if (crash) throw new Error('no pad'); set(n + 10); }}><Text>{n}</Text></View>;
  }`;
  const screen = await screenOf(code);
  await screen.press('Pad');
  // each handler is the one of the render it is called in
  assert.equal(screen.text(), '11');
  const other = await screenOf(code);
  await other.update({ crash: true });
  await assert.rejects(other.touchAll(), (error: { during: string; message: string }) => error.during === 'touch "Pad"' && /no pad/.test(error.message));
});
