import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PHONE_GAPS } from '../../src/native-check/gaps.js';
import { PHONE_GLOBALS } from '../../src/native-check/phone.js';
import { findings, needsKit, said } from '../native.js';

/** The names the check reports in a component whose body is `body`. */
const names = (body: string, imports = 'Pressable, ScrollView, Text, TextInput, View'): string[] =>
  said('names', `import * as React from 'react';\nimport { useRef } from 'react';\nimport { ${imports} } from 'react-native';\nexport function A() {\n${body}\n}\nvoid [React, useRef, ${imports}];\n`);

test('a browser global is an error where it is read, called and constructed', () => {
  assert.match(names("  document.title = 'x';")[0] ?? '', /^error 5: document does not exist on a phone, so reading it throws/);
  assert.match(names("  return matchMedia('(min-width: 600px)').matches;")[0] ?? '', /matchMedia does not exist on a phone/);
  assert.match(names('  return new ResizeObserver(() => {});')[0] ?? '', /ResizeObserver does not exist on a phone.*onLayout/);
  assert.match(names("  return localStorage.getItem('a');")[0] ?? '', /localStorage does not exist on a phone.*AsyncStorage/);
});

test('members of window that a phone lacks are errors, the ones it has are not', () => {
  assert.match(names('  return window.innerWidth / 2;')[0] ?? '', /window\.innerWidth is undefined on a phone, so arithmetic with it gives NaN/);
  assert.match(names("  window.addEventListener('resize', () => {});")[0] ?? '', /window\.addEventListener does not exist on a phone, so calling it throws/);
  assert.match(names('  const { innerHeight } = window;\n  return innerHeight;')[0] ?? '', /window\.innerHeight is undefined on a phone/);
  assert.deepEqual(names('  window.setTimeout(() => {}, 10);\n  return globalThis.performance.now() + Date.now();'), []);
});

test('the window is known under another name, through brackets and as a default', () => {
  assert.match(names('  const w = window as any;\n  return w.innerWidth / 2;')[0] ?? '', /^error 6: w\.innerWidth is undefined on a phone, so arithmetic with it gives NaN/);
  assert.match(names("  const w: any = window;\n  w.addEventListener('resize', () => {});")[0] ?? '', /^error 6: w\.addEventListener does not exist on a phone, so calling it throws/);
  assert.match(names("  return (window as any)['innerWidth'];")[0] ?? '', /^error 5: .*innerWidth is undefined on a phone/);
  assert.match(names('  const { document: doc } = window;\n  return doc.title;')[0] ?? '', /^error 5: window\.document/);
  assert.match(names('  const wide = (w: any = window) => w.innerWidth;\n  return wide();')[0] ?? '', /^error 5: w\.innerWidth/);
  // a name that holds something of the author's
  assert.deepEqual(names("  const w = { innerWidth: 4 };\n  return w.innerWidth + w['innerWidth'];"), []);
});

test('a browser value that is only tested gives the wrong answer, so the test is an error', () => {
  assert.match(names('  const off = !navigator.onLine;\n  return off;')[0] ?? '', /^error 5: navigator\.onLine is undefined on a phone, so this test always says no/);
  assert.match(names("  return window.innerWidth ? 'web' : 'none';")[0] ?? '', /^error 5: window\.innerWidth is undefined on a phone, so this test always says no/);
  // testing whether a function or an object is there is safe, and what depends on it is lost
  assert.match(names("  return window.visualViewport ? 'yes' : 'no';")[0] ?? '', /^warning 5: window\.visualViewport is tested for, and it does not exist on a phone, so the test always says no/);
  assert.equal(names("  if (window.matchMedia) return window.matchMedia('x');\n  return null;").length, 1, 'the test and the use behind it are one finding');
  assert.deepEqual(names("  return typeof navigator !== 'undefined' ? 1 : 2;"), []);
  // asked by name, a value is not read: the answer is right, and the width is never there
  assert.match(names("  return window.innerWidth === undefined ? 0 : 1;")[0] ?? '', /^warning 5: window\.innerWidth is tested for/);
});

test('what Hermes leaves out of Intl is an error, and what it has is not', () => {
  assert.match(names("  return new Intl.RelativeTimeFormat('en').format(-1, 'day');")[0] ?? '', /^error 5: Intl\.RelativeTimeFormat is undefined in the JavaScript engine of a phone, so using it throws/);
  for (const name of ['ListFormat', 'PluralRules', 'Segmenter', 'DisplayNames']) assert.match(names(`  return new Intl.${name}('en', {} as any);`)[0] ?? '', new RegExp(`^error 5: Intl\\.${name} `));
  assert.match(names("  const { PluralRules } = Intl;\n  return new PluralRules('en').select(1);")[0] ?? '', /^error 5: .*PluralRules/);
  assert.match(names("  return typeof Intl.Segmenter === 'function' ? 1 : 2;")[0] ?? '', /^warning 5: /);
  assert.deepEqual(names("  const day = new Intl.DateTimeFormat('en');\n  return [day.format(0), new Intl.NumberFormat('en').format(1), new Intl.Collator('en').compare('a', 'b'), Intl.getCanonicalLocales('en')].join();"), []);
});

test('every way to ask for a name before using it is understood', () => {
  for (const body of [
    "  return typeof window.matchMedia === 'function' && window.matchMedia('x');",
    "  if (typeof window.matchMedia !== 'function') return null;\n  return window.matchMedia('x');",
    "  const dom = typeof document !== 'undefined';\n  return dom ? document.title : null;",
    "  return 'matchMedia' in window ? window.matchMedia('x') : null;",
    "  return window.matchMedia !== undefined ? window.matchMedia('x') : null;",
  ]) {
    const found = names(body);
    assert.equal(found.length, 1, `${body}\n${found.join('\n')}`);
    assert.match(found[0] ?? '', /^warning \d+: .* is behind a test for it/, body);
  }
  // the test the other way round proves the opposite
  assert.match(names("  return typeof window.matchMedia === 'undefined' ? window.matchMedia('x') : null;")[0] ?? '', /^error 5: /);
  assert.match(names("  return typeof window.matchMedia !== 'function' && window.matchMedia('x');")[0] ?? '', /^error 5: /);
});

test('an import under another name is no use of the browser name', needsKit, () => {
  // `Image` is a browser constructor as well as a component
  assert.deepEqual(said('names', "import { Image as Picture } from 'react-native';\nexport const A = () => <Picture source={{ uri: 'a' }} />;\n", { types: true }), []);
});

test('a tag that is one of two native elements is held to the rules of both', () => {
  const found = names('  const Tag: any = Math.random() < 1 ? Pressable : View;\n  return <Tag className="a" onClick={() => {}} />;');
  assert.match(found[0] ?? '', /^error 6: onClick on Tag is not called when a phone is touched/);
  assert.match(found[1] ?? '', /^warning 6: className on a native element does nothing/);
});

test('a name of the author is never taken for the browser one', () => {
  assert.deepEqual(names("  const document = { title: 'a' };\n  const window = { innerWidth: 4 };\n  return document.title + window.innerWidth;"), []);
  assert.deepEqual(said('names', "import { document } from './doc';\nexport const a = document.title;\n", { beside: { 'doc.ts': "export const document = { title: 'a' };\n" } }), []);
  assert.deepEqual(names('  const at = { document: 1, location: 2 };\n  return at.document + at.location;'), []);
});

test('a browser name used as a type only is left to the type check', () => {
  assert.deepEqual(names('  const el: HTMLDivElement | null = null;\n  return el;'), []);
});

test('code behind a test for the name does not crash: a warning that it never runs', () => {
  for (const body of [
    "  if (typeof window !== 'undefined' && window.matchMedia) return window.matchMedia('x');",
    "  if (typeof document === 'undefined') return null;\n  return document.title;",
    '  return navigator.vibrate?.(8);',
  ]) {
    const found = names(body);
    assert.equal(found.length, 1, `${body}\n${found.join('\n')}`);
    assert.match(found[0] ?? '', /^warning \d+: .* is behind a test for it, and it does not exist on a phone, so this code never runs there/);
  }
  // `window` is there on a phone, so testing for it proves nothing about its members
  assert.match(names("  if (typeof window === 'undefined') return 0;\n  return window.innerWidth;")[0] ?? '', /^error 6: window\.innerWidth is undefined/);
});

test('what a ref of a native element does not have is an error', () => {
  const ref = (line: string): string => names(`  const box = useRef<any>(null);\n  const go = () => { ${line} };\n  return <View ref={box} onLayout={go} />;`)[0] ?? '';
  assert.match(ref("box.current.style.opacity = '0';"), /style of box\.current does not exist on a native element, so writing a style through the ref throws/);
  assert.match(ref('box.current.scrollTop = 0;'), /scrollTop of box\.current is read only/);
  assert.match(ref("box.current.classList.add('on');"), /classList of box\.current/);
  assert.match(ref("box.current?.querySelector('a');"), /querySelector of box\.current/);
  assert.match(ref("box.current!.setAttribute('a', 'b');"), /setAttribute of box\.current/);
  assert.match(ref("box.current.addEventListener('scroll', go);"), /addEventListener of box\.current/);
  // reading the offset works, and so do focus and measure
  assert.equal(ref('return box.current.scrollTop + box.current.measure(() => {});'), '');
});

test('the same members on something that is no native element are fine', () => {
  assert.deepEqual(names("  const box = useRef({ style: { opacity: 1 }, value: 2, remove: () => {} });\n  box.current.style.opacity = 0;\n  box.current.remove();\n  return box.current.value;"), []);
  assert.deepEqual(names("  const all = [document2()];\n  return all[0].closest;\n  function document2() { return { closest: 1 }; }"), []);
});

test('the element is followed through constants, callback refs and typed parameters', () => {
  assert.match(names("  const box = useRef<any>(null);\n  const go = () => { const node = box.current; node.style.width = 4; };\n  return <View ref={box} onLayout={go} />;")[0] ?? '', /style of node/);
  assert.match(names('  return <View ref={(node: any) => { node.classList.add("a"); }} />;')[0] ?? '', /classList of node/);
  assert.match(names('  const measure = (el: HTMLElement) => el.closest("a");\n  return measure;')[0] ?? '', /closest of el/);
});

test('fields of a mouse or keyboard event are undefined on the event a native handler is given', () => {
  assert.match(names('  return <Pressable onPress={(e: any) => console.log(e.clientX)} />;')[0] ?? '', /e\.clientX is undefined on a native event/);
  assert.match(names('  return <Pressable onPress={({ shiftKey }: any) => console.log(shiftKey)} />;')[0] ?? '', /shiftKey of the event is undefined on a native event/);
  assert.match(names('  return <TextInput onChange={(e: any) => console.log(e.target.value)} />;')[0] ?? '', /value of e\.target does not exist on a native element/);
  assert.deepEqual(names('  return <TextInput onKeyPress={(e) => console.log(e.nativeEvent.key)} onChange={(e) => console.log(e.nativeEvent.text)} />;'), []);
  // a handler of the author's own component keeps the author's own event
  assert.deepEqual(names('  return <Slider onMove={(e: any) => console.log(e.clientX)} />;\n  function Slider(_: { onMove: (e: any) => void }) { return null; }'), []);
});

test('props only a browser calls: an error when the behaviour is gone, a warning for hover and the pointer', () => {
  assert.match(names('  return <View {...{}} onClick={() => {}} />;')[0] ?? '', /^error 5: onClick on View is not called when a phone is touched\. Use onPress/);
  assert.match(names('  return <Pressable onHoverIn={() => {}} />;')[0] ?? '', /^warning 5: onHoverIn on Pressable is never called on a phone/);
  // called what the output calls it, a default import of a package included
  assert.match(said('names', "import Svg from 'react-native-svg';\nexport const A = () => <Svg onAnimationEnd={() => {}} />;")[0] ?? '', /^\w+ 2: onAnimationEnd on Svg /);
  assert.match(names('  return <View onPointerMove={() => {}} />;')[0] ?? '', /^warning 5: onPointerMove on View/);
  assert.deepEqual(names('  return <Pressable onPress={() => {}} onPressIn={() => {}} onLongPress={() => {}} />;'), []);
  assert.deepEqual(names('  return <Slot onClick={() => {}} />;\n  function Slot(_: { onClick: () => void }) { return null; }'), []);
});

test('packages that draw HTML are errors, type imports of them are not', () => {
  assert.match(said('names', "import { createPortal } from 'react-dom';\nexport const a = createPortal;\n")[0] ?? '', /react-dom does not run on a phone/);
  assert.match(said('names', "import { Check } from 'lucide-react';\nexport const a = Check;\n")[0] ?? '', /lucide-react-native/);
  assert.match(said('names', "import * as Dialog from '@radix-ui/react-dialog';\nexport const a = Dialog;\n")[0] ?? '', /@radix-ui\/react-dialog draws HTML elements/);
  assert.deepEqual(said('names', "import type { Variants } from 'framer-motion';\nexport const a: Variants = {};\n"), []);
});

test('className is said once per file, with how many elements it leaves without a style', () => {
  const found = findings("import { Text, View } from 'react-native';\nexport const A = () => <View className=\"p-4\"><Text className=\"x\">a</Text></View>;\n");
  assert.deepEqual(found.map((f) => [f.code, f.severity]), [['rn-class-name', 'warning']]);
  assert.match(found[0]?.message ?? '', /2 elements have no style from it/);
});

test('no name is in the list of gaps and in the list of what a phone has', () => {
  const missing = PHONE_GAPS.flatMap((g) => (g.use.on === 'global' ? g.use.names : []));
  assert.deepEqual(missing.filter((n) => n in PHONE_GLOBALS), []);
  assert.equal(new Set(missing).size, missing.length, 'a name is listed twice');
});

test('the globals the check allows are the ones React Native itself declares', needsKit, () => {
  // a use of each, with the real package installed: none may be reported as undeclared
  const uses = Object.keys(PHONE_GLOBALS).map((n) => `void ${n};`).join('\n');
  assert.deepEqual(said('scope', `import 'react-native';\n${uses}\nexport {};\n`, { types: true }), []);
});

test('a member an event says its element has is no gap; one of a plain native element is', needsKit, () => {
  const check = (type: string): string[] =>
    said('names', `import { Pressable } from 'react-native';\ninterface Field { value: string }\nfunction Box({ onChange }: { onChange: (event: { currentTarget: Field }) => void }) { return <Pressable onPress={() => onChange({ currentTarget: { value: '' } })} />; }\nexport const A = () => <Box onChange={(e${type}) => { console.log(e.currentTarget.value); }} />;\nvoid Pressable;\n`, { types: true });
  assert.deepEqual(check(''), []);
  assert.match(check(': any')[0] ?? '', /value of e\.currentTarget does not exist on a native element/);
  assert.match(names('  return <Pressable onPress={(e) => { console.log(e.currentTarget.value); }} />;')[0] ?? '', /value of e\.currentTarget does not exist on a native element/);
});
