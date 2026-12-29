import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement } from '../../src/native-check/render/index.js';
import { toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/* A `filter` that Motion moves: SwiftUI draws it on iOS, inside the box that Motion moves; Android draws the style. */

const HEAD = `import { motion, AnimatePresence, useMotionValue } from 'motion/react';\nvoid [AnimatePresence, useMotionValue];\n`;
const said = async (body: string): Promise<string[]> => (await toNative({ 'src.tsx': `${HEAD}${body}` }, 'src.tsx', { webViews: false })).diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);

async function shown(body: string, props: Record<string, unknown> = {}, platform: 'ios' | 'android' = 'ios') {
  const { files, text, diagnostics } = await toNative({ 'src.tsx': `${HEAD}${body}` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', props, phone: { platform } });
  const propsOf = (e: NativeElement) => e.props as Record<string, any>;
  const radii = (): number[] => screen.findAll({}).flatMap((e) => (propsOf(e)['modifiers'] ? [propsOf(e)['modifiers'].find((m: any) => m.$type === 'blur')?.radius ?? 0] : []));
  const styles = () => screen.findAll({}).map((e) => e.style as Record<string, any>);
  return { code: text('src.tsx'), screen, radii, styles };
}

const COMES = `export function A({ words = 'One' }: { words?: string }) { return <div className="w-80"><motion.p data-testid="it" className="p-2" initial={{ opacity: 0, y: 8, filter: 'blur(8px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: 1, ease: 'linear' }}>{words}</motion.p></div>; }`;

test('words that come out of a blur: SwiftUI blurs them, in a box that Motion moves', needsKit, async () => {
  const { code, screen, radii, styles } = await shown(COMES);
  assert.match(code, /createMotion\(Text, \{\s*soft: softly\('height'\)/);
  assert.deepEqual(radii(), [8]);
  await screen.advance(500);
  const [half = 0] = radii();
  assert.ok(half > 3 && half < 5, `halfway it is ${half}`);
  const moved = styles().filter((s) => typeof s['opacity'] === 'number');
  assert.equal(moved.length, 1, 'one box is moved');
  assert.ok(moved[0]!['opacity'] > 0.35 && moved[0]!['opacity'] < 0.65);
  assert.equal(moved[0]!['padding'], undefined, 'and what is painted is inside the filter');
  await screen.advance(700);
  assert.deepEqual(radii(), [0]);
  assert.equal(screen.get({ type: 'Text' }).text, 'One');
  assert.ok(screen.find({ testID: 'it' }));
  await screen.unmount();
});

test('Android draws it by the style, and gets no other view', needsKit, async () => {
  const { screen, radii, styles } = await shown(COMES, {}, 'android');
  assert.deepEqual(radii(), []);
  assert.ok(styles().some((s) => s['filter'] === 'blur(8px)' && s['opacity'] === 0));
  await screen.unmount();
});

test('what leaves is blurred on its way out, and a button in it still reacts', needsKit, async () => {
  const { screen, radii } = await shown(`import { useState } from 'react';
export function A() { const [on, set] = useState(true); const soft = 6; return <div className="flex h-40 w-40"><AnimatePresence>{on && <motion.button key="b" onClick={() => set(false)} animate={{ opacity: 1 }} exit={{ opacity: 0, filter: \`blur(\${soft}px)\` }} transition={{ duration: 1, ease: 'linear' }}>Go</motion.button>}</AnimatePresence></div>; }`);
  assert.deepEqual(radii(), [0]);
  await screen.press({ role: 'button' });
  await screen.advance(500);
  const [half = 0] = radii();
  assert.ok(half > 2 && half < 4, `halfway it is ${half}`);
  await screen.advance(800);
  assert.equal(screen.find({ role: 'button' }), null);
  await screen.unmount();
});

test('a motion value as the filter of a style', needsKit, async () => {
  const { screen, radii } = await shown(`import { useEffect } from 'react';
export function A({ to }: { to: string }) { const filter = useMotionValue('blur(2px)'); useEffect(() => filter.set(to), [to]); return <motion.div className="size-10" style={{ filter }}><p>One</p></motion.div>; }`, { to: 'blur(5px)' });
  await screen.advance(50);
  assert.deepEqual(radii(), [5]);
  await screen.unmount();
});

test('a box that opens to the height of its words out of a blur', needsKit, async () => {
  const { files, diagnostics } = await toNative({ 'src.tsx': `${HEAD}export function A() { return <motion.div className="overflow-hidden bg-white p-2" initial={{ height: 0, filter: 'blur(4px)' }} animate={{ height: 'auto', filter: 'blur(0px)' }} transition={{ duration: 1, ease: 'linear' }}><p>One</p></motion.div>; }` }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  const screen = await render(files, { entry: 'src.tsx', component: 'A', layout: () => ({ width: 200, height: 80 }) });
  await screen.advance(500);
  const styles = screen.findAll({}).map((e) => e.style as Record<string, any>);
  const [outer] = styles.filter((s) => typeof s['height'] === 'number');
  assert.ok(outer && outer['height'] > 30 && outer['height'] < 50, `halfway it is ${outer?.['height']} high`);
  assert.equal(outer?.['backgroundColor'], undefined);
  assert.equal(styles.filter((s) => s['backgroundColor'] && s['overflow'] === 'hidden').length, 1);
  await screen.unmount();
});

test('where it cannot, it is said', needsKit, async () => {
  const card = (target: string, more = ''): string => `export function A({ look }: { look: string }) { return <motion.div className="size-10" ${more} initial={{ ${target} }} animate={{ opacity: 1 }}><p>{look}</p></motion.div>; }`;
  assert.deepEqual(await said(card(`filter: 'blur(4px)'`)), []);
  // the box that Motion moves is outside the filter, so what it paints would not be blurred
  assert.match((await said(card(`backgroundColor: '#ff0000', filter: 'blur(4px)'`))).join(), /blur\(\) in a target of <motion\.div> shows on Android only/);
  assert.match((await said(card(`backgroundColor: '#ff0000', filter: look`))).join(), /filter in a target of <motion\.div>: what it does shows only when it runs/);
  assert.match((await said(card(`filter: 'sepia(1) blur(4px)'`))).join(), /sepia\(\) in a target of <motion\.div> shows on Android only/);
  assert.match((await said(card(`filter: 'blur(4px)'`, `style={{ maskImage: 'linear-gradient(#000, transparent)' }}`))).join(), /blur\(\) in a target/);
  // the component that Motion moves draws what it likes, and nothing here says what
  assert.match((await said(`function Card(p: { children: string }) { return <div>{p.children}</div>; }
const Moved = motion.create(Card);
export function A() { return <Moved initial={{ filter: 'blur(4px)', color: 'var(--ink)' }} animate={{ filter: 'blur(0px)' }}>One</Moved>; }`)).join(), /var\(--ink\) in a target of <Moved> is left out.*blur\(\) in a target of <Moved> shows on Android only|blur\(\) in a target of <Moved> shows on Android only.*var\(--ink\) in a target of <Moved> is left out/);
});
