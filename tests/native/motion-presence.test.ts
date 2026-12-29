import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit } from '../native.js';
import { moving, near } from './moving.js';

const FADE = "initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2, ease: 'linear' }}";
const head = (names: string): string => `import { ${names} } from 'motion/react';\n`;

test('what leaves stays until its exit is over, and is then really gone', needsKit, async () => {
  let gone = 0;
  const done = (): void => void gone++;
  const screen = await moving(
    `${head('AnimatePresence, motion')}
export function Note({ open, done }: { open: boolean; done: () => void }) {
  return <AnimatePresence onExitComplete={done}>{open && <motion.p data-testid="note" ${FADE}>Saved</motion.p>}</AnimatePresence>;
}`,
    { props: { open: true, done } },
  );
  await screen.advance(220);
  assert.equal(screen.at('note', 'opacity'), 1);
  await screen.update({ open: false, done });
  await screen.advance(96);
  near(screen.at('note', 'opacity'), 0.5, 0.1);
  assert.equal(gone, 0);
  await screen.advance(140);
  assert.equal(screen.find({ testID: 'note' }) ?? null, null);
  assert.equal(gone, 1);
});

test('one that comes back while it is leaving stays, and goes back from where it is', needsKit, async () => {
  let gone = 0;
  const done = (): void => void gone++;
  const screen = await moving(
    `${head('AnimatePresence, motion')}
export function Note({ open, done }: { open: boolean; done: () => void }) {
  return <AnimatePresence onExitComplete={done}>{open && <motion.p key="note" data-testid="note" ${FADE}>Saved</motion.p>}</AnimatePresence>;
}`,
    { props: { open: true, done } },
  );
  await screen.advance(220);
  await screen.update({ open: false, done });
  await screen.advance(96);
  const low = Number(screen.at('note', 'opacity'));
  await screen.update({ open: true, done });
  near(screen.at('note', 'opacity'), low, 0.17, 'it does not jump');
  await screen.advance(260);
  assert.equal(screen.at('note', 'opacity'), 1);
  assert.equal(gone, 0);
});

test('wait: the next one comes only when the last has gone', needsKit, async () => {
  const screen = await moving(
    `${head('AnimatePresence, motion')}
export function Step({ at }: { at: string }) {
  return <AnimatePresence mode="wait" initial={false}><motion.div key={at} data-testid={at} ${FADE} /></AnimatePresence>;
}`,
    { props: { at: 'one' } },
  );
  // initial={false}: the first is there without coming in
  assert.equal(screen.at('one', 'opacity'), 1);
  await screen.update({ at: 'two' });
  await screen.advance(96);
  assert.equal(screen.find({ testID: 'two' }) ?? null, null);
  await screen.advance(130);
  assert.equal(screen.find({ testID: 'one' }) ?? null, null);
  assert.ok(Number(screen.at('two', 'opacity')) < 0.3);
  await screen.advance(240);
  assert.equal(screen.at('two', 'opacity'), 1);
});

test('custom reaches the exit of what is gone from the markup already', needsKit, async () => {
  const screen = await moving(
    `${head('AnimatePresence, motion')}
const slide = { enter: (way: number) => ({ x: way * 100 }), here: { x: 0 }, leave: (way: number) => ({ x: way * -100 }) };
export function Slides({ at, way }: { at: string; way: number }) {
  return <AnimatePresence initial={false} custom={way}><motion.div key={at} data-testid={at} custom={way} variants={slide} initial="enter" animate="here" exit="leave" transition={{ duration: 0.2, ease: 'linear' }} /></AnimatePresence>;
}`,
    { props: { at: 'one', way: 1 } },
  );
  // the way turns with the same render that takes the first away: it goes the new way
  await screen.update({ at: 'two', way: -1 });
  await screen.advance(96);
  near(screen.at('one', 'translateX'), 50, 10);
  near(screen.at('two', 'translateX'), -50, 10);
});

test('popLayout: what leaves stands apart at its place, and the others close the gap at once', needsKit, async () => {
  const screen = await moving(
    `${head('AnimatePresence, motion')}
export function List({ items }: { items: string[] }) {
  return <ul><AnimatePresence mode="popLayout" initial={false}>{items.map((item) => <motion.li layout key={item} data-testid={item} ${FADE}>{item}</motion.li>)}</AnimatePresence></ul>;
}`,
    { props: { items: ['a', 'b'] }, layout: ({ props }) => (props['testID'] === 'a' ? { x: 5, y: 10, width: 300, height: 44 } : null) },
  );
  assert.equal(screen.at('a', 'position'), undefined);
  await screen.update({ items: ['b'] });
  await screen.advance(64);
  assert.deepEqual([screen.at('a', 'position'), screen.at('a', 'left'), screen.at('a', 'top'), screen.at('a', 'width'), screen.at('a', 'height')], ['absolute', 5, 10, 300, 44]);
  assert.equal(screen.at('b', 'position'), undefined);
  await screen.advance(200);
  assert.equal(screen.find({ testID: 'a' }) ?? null, null);
});

test('one that leaves waits for the exits inside it, and a presence inside another plays its own', needsKit, async () => {
  const screen = await moving(
    `${head('AnimatePresence, motion')}
export function Dialog({ open, tip }: { open: boolean; tip: boolean }) {
  return <AnimatePresence>{open && <div key="d" data-testid="dialog"><motion.div data-testid="panel" ${FADE.replace('0.2', '0.4')} /><AnimatePresence>{tip && <motion.i key="t" data-testid="tip" ${FADE} />}</AnimatePresence></div>}</AnimatePresence>;
}`,
    { props: { open: true, tip: true } },
  );
  await screen.advance(440);
  await screen.update({ open: true, tip: false });
  await screen.advance(96);
  near(screen.at('tip', 'opacity'), 0.5, 0.1);
  await screen.advance(140);
  assert.equal(screen.find({ testID: 'tip' }) ?? null, null);
  await screen.update({ open: false, tip: false });
  await screen.advance(300);
  near(screen.at('panel', 'opacity'), 0.25, 0.1);
  await screen.advance(140);
  assert.equal(screen.find({ testID: 'dialog' }) ?? null, null);
});

test('usePresence lets a component leave when it says so, and useIsPresent tells that it is leaving', needsKit, async () => {
  const screen = await moving(
    `import { useEffect } from 'react';
${head('AnimatePresence, useIsPresent, usePresence')}
function Item() {
  const [isPresent, safeToRemove] = usePresence();
  const here = useIsPresent();
  useEffect(() => {
    if (isPresent) return;
    const timer = setTimeout(safeToRemove, 300);
    return () => clearTimeout(timer);
  }, [isPresent, safeToRemove]);
  return <p data-testid="item">{here ? 'here' : 'leaving'}</p>;
}
export function List({ open }: { open: boolean }) { return <AnimatePresence>{open && <Item key="i" />}</AnimatePresence>; }`,
    { component: 'List', props: { open: true } },
  );
  assert.equal(screen.get({ testID: 'item' }).text, 'here');
  await screen.update({ open: false });
  await screen.advance(250);
  assert.equal(screen.get({ testID: 'item' }).text, 'leaving');
  await screen.advance(100);
  assert.equal(screen.find({ testID: 'item' }) ?? null, null);
});
