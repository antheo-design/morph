import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faultOf, needsKit, screenOf } from '../native.js';

const RN = "import { Pressable, Text, View } from 'react-native';\n";
/** A component that runs `work`, which may wait, on a press of Go, and shows what it returns. */
const does = (imports: string, work: string): string => `${RN}${imports}\nexport function Box() { const [t, set] = useState(''); return <Pressable accessibilityLabel="Go" onPress={async () => { set(String(await (async () => { ${work} })())); }}><Text>{t}</Text></Pressable>; }`;

test('Expo modules run as installed; what they ask of the phone is recorded and answered', needsKit, async () => {
  const copy = await screenOf(does("import * as Clipboard from 'expo-clipboard';", "await Clipboard.setStringAsync('hey'); return Clipboard.getStringAsync();"));
  await copy.press('Go');
  assert.equal(copy.text(), 'hey');
  assert.deepEqual(copy.calls.map((c) => [c.name, c.args[0]]).slice(0, 1), [['setStringAsync', 'hey']]);

  const buzz = await screenOf(does("import * as Haptics from 'expo-haptics';", 'return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);'));
  await buzz.press('Go');
  assert.deepEqual(buzz.calls.map((c) => [c.name, c.args[0]]), [['impactAsync', 'light']]);
});

test('a picker is dismissed unless the test answers it', needsKit, async () => {
  const code = does("import * as DocumentPicker from 'expo-document-picker';", "const r = await DocumentPicker.getDocumentAsync({}); return r.canceled ? 'dismissed' : r.assets[0]!.name;");
  const alone = await screenOf(code);
  await alone.press('Go');
  assert.equal(alone.text(), 'dismissed');
  const asked: unknown[] = [];
  const answered = await screenOf(code, { answers: { 'expo-document-picker.getDocumentAsync': (options: unknown) => { asked.push(options); return { canceled: false, assets: [{ name: 'cv.pdf', uri: 'file:///cv.pdf' }] }; } } });
  await answered.press('Go');
  assert.equal(answered.text(), 'cv.pdf');
  assert.equal(asked.length, 1);
});

test('fetch stays open until the test answers it', needsKit, async () => {
  const code = `${RN}export function Box() { const [t, set] = useState('loading'); useEffect(() => { fetch('https://example.com/me').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then((j) => set(j.name), (e) => set('failed ' + e.message)); }, []); return <Text>{t}</Text>; }`;
  assert.equal((await screenOf(code)).text(), 'loading');
  assert.equal((await screenOf(code, { answers: { fetch: { name: 'Ada' } } })).text(), 'Ada');
  assert.equal((await screenOf(code, { answers: { fetch: (url: string) => (url.endsWith('/me') ? { status: 404 } : {}) } })).text(), 'failed 404');
});

test('sound, storage, fonts, safe areas and routes answer as a phone does', needsKit, async () => {
  const sound = await screenOf(`${RN}import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';\nexport function Box() { const p = useAudioPlayer('https://example.com/a.mp3'); const s = useAudioPlayerStatus(p); return <Pressable accessibilityLabel="Go" onPress={() => (s.playing ? p.pause() : p.play())}><Text>{s.playing ? 'playing' : 'still'}</Text></Pressable>; }`);
  assert.equal(sound.text(), 'still');
  await sound.press('Go');
  assert.equal(sound.text(), 'playing');
  await sound.press('Go');
  assert.equal(sound.text(), 'still');

  const kept = await screenOf(does("import AsyncStorage from '@react-native-async-storage/async-storage';", "const before = await AsyncStorage.getItem('a'); await AsyncStorage.setItem('a', '1'); return before + ' ' + (await AsyncStorage.getItem('a'));"));
  await kept.press('Go');
  assert.equal(kept.text(), 'null 1');

  const font = await screenOf(`${RN}import { useFonts } from 'expo-font';\nexport function Box() { const [ready, error] = useFonts({ Inter: 5 }); return <Text>{ready ? 'ready' : error ? error.message : 'waiting'}</Text>; }`);
  assert.equal(font.text(), 'ready');

  const safe = await screenOf(`${RN}import { useSafeAreaInsets } from 'react-native-safe-area-context';\nexport const Box = () => <Text>{useSafeAreaInsets().bottom > 0 ? 'inset' : 'flat'}</Text>;`);
  assert.equal(safe.text(), 'inset');

  const route = await screenOf(`${RN}import { Link } from 'expo-router';\nexport const Box = () => <Link href={{ pathname: '/user/[id]', params: { id: 4, tab: 'a' } }}>Open</Link>;`);
  await route.press('Open');
  assert.match(JSON.stringify(route.calls), /\/user\/4\?tab=a/);
});

test('a native slider moves, and a dialog of @rn-primitives opens in its portal and closes', needsKit, async () => {
  const slider = await screenOf(`${RN}import Slider from '@react-native-community/slider';\nexport function Box() { const [v, set] = useState(3); return <View><Slider accessibilityLabel="Volume" value={v} minimumValue={0} maximumValue={10} onValueChange={set} /><Text>{v}</Text></View>; }`);
  assert.equal(slider.get('Volume').props['value'], 3);
  await slider.fire('Volume', 'onRNCSliderValueChange', { value: 7 });
  assert.equal(slider.text(), '7');
  assert.equal(slider.get('Volume').props['value'], 7);

  const dialog = await screenOf(`${RN}import * as Dialog from '@rn-primitives/dialog';\nimport { PortalHost } from '@rn-primitives/portal';\nexport const Box = () => <View><Dialog.Root><Dialog.Trigger><Text>Open</Text></Dialog.Trigger><Dialog.Portal><Dialog.Overlay><Dialog.Content><Dialog.Title>Hello</Dialog.Title><Dialog.Close><Text>Close</Text></Dialog.Close></Dialog.Content></Dialog.Overlay></Dialog.Portal></Dialog.Root><PortalHost /></View>;`);
  assert.equal(dialog.find('Hello'), null);
  await dialog.press('Open');
  assert.ok(dialog.find('Hello'));
  await dialog.press('Close');
  assert.equal(dialog.find('Hello'), null);
});

test('icons draw, and one that does not exist is a load fault', needsKit, async () => {
  const icon = await screenOf(`${RN}import { Check } from 'lucide-react-native';\nexport const Box = () => <Check size={20} color="#111" strokeWidth={2} />;`);
  assert.equal(icon.get({ type: 'Svg' }).props['width'], 20);
  assert.ok(icon.findAll({ type: 'Path' }).length > 0);
  assert.match(await faultOf(`${RN}import { NoSuchIcon } from 'lucide-react-native';\nexport const Box = () => <NoSuchIcon />;`), /^(?:load|thrown) components\/box\.tsx/);
});

test("a test's own package wins over the installed one", needsKit, async () => {
  const code = `${RN}import { name } from 'expo-application';\nexport const Box = () => <Text>{name}</Text>;`;
  assert.equal((await screenOf(code, { modules: { 'expo-application': () => ({ name: 'mine' }) } })).text(), 'mine');
  // and a name it lacks is no silent undefined
  assert.match(await faultOf(code, undefined, { modules: { 'expo-application': () => ({ other: 1 }) } }), /^stand-in .*no stand-in for name of expo-application/);
});

test("a page with 'use dom' stands on the screen as a web view with what it was given, and none of it runs", needsKit, async () => {
  const page = { path: 'components/page.tsx', kind: 'web' as const, contents: "'use dom';\nexport default function Page({ given }: { given: string; dom?: object }) { document.title = given; return <div>{given}</div>; }\n" };
  const box = `import { View } from 'react-native';\nimport Page from './page';\nexport const Box = () => <View><Page given="hey" dom={{ matchContents: true, style: { opacity: 0.5 } }} /></View>;`;
  const screen = await screenOf(box, {}, [page]);
  const [view] = screen.tree();
  const web = JSON.stringify(view);
  assert.match(web, /WebView/);
  assert.match(web, /page\.tsx/);
  assert.match(web, /hey/);
  assert.doesNotMatch(web, /<div>|"div"/);
  // the same file without the directive is code of the app, and a phone has no <div>
  await assert.rejects(screenOf(box, {}, [{ ...page, contents: page.contents.replace("'use dom';\n", '').replace('document.title = given; ', '') }]), /<div> is a web element/);
});

test('a file asked for with import() is loaded when the code comes to it', needsKit, async () => {
  const late = { path: 'components/late.ts', contents: "export const word = 'late';\nexport default (name: string) => `hello ${name}`;", kind: 'component' as const };
  const screen = await screenOf(does('', "const { word, default: greet } = await import('./late'); return `${word}: ${greet('Ada')}`;"), {}, [late]);
  assert.equal(screen.text(), '');
  await screen.press('Go');
  assert.equal(screen.text(), 'late: hello Ada');
});
