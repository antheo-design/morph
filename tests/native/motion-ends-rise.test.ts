import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moving, type Moving } from './moving.js';
import { needsKit } from './shown.js';

const errors = ({ diagnostics }: Moving): string[] => diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message);

const RULES = `<style>{\`
  .r[data-beat='no'] { animation: shake 300ms linear; }
  .r[data-beat='no'] .in { animation: rip 600ms linear; }
  .r[data-beat='no'] .in::after { content: ''; position: absolute; inset: 0; animation: ring 900ms linear; }
  @keyframes shake { 50% { transform: translateX(5px); } }
  @keyframes rip { 50% { opacity: 0; } }
  @keyframes ring { 50% { opacity: 0; } }
\`}</style>`;

test('the end of an animation is heard by the elements around, also that of an ::after', needsKit, async () => {
  const heard: string[] = [];
  const screen = await moving(`export default function Box({ tell }: { tell: (name: string) => void }) {
    return <section onAnimationEnd={() => tell('section')}>
      ${RULES}
      <div data-testid="box" className="r" onClick={(e) => { e.currentTarget.dataset.beat = 'no'; }}
        onAnimationEnd={(e) => { tell(e.animationName); if (/^r/.test(e.animationName)) e.currentTarget.removeAttribute('data-beat'); }}>
        <div className="in" style={{ height: 10 }} />
      </div>
    </section>;
  }`, { props: { tell: (name: string) => void heard.push(name) } });
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'box' });
  await screen.advance(350);
  assert.deepEqual(heard, ['shake', 'section']);
  await screen.advance(300);
  assert.deepEqual(heard, ['shake', 'section', 'rip', 'section']);
  // the attribute is gone, and the last ring with it
  await screen.advance(1000);
  assert.deepEqual(heard, ['shake', 'section', 'rip', 'section']);
});

test('one that asks whether the event is its own hears nothing of what is inside', needsKit, async () => {
  const heard: string[] = [];
  const screen = await moving(`export default function Box({ tell }: { tell: (name: string) => void }) {
    return <div>
      ${RULES}
      <div className="r" data-beat="no" onAnimationEnd={(e) => e.target === e.currentTarget && tell(e.animationName)}><div className="in" style={{ height: 10 }} /></div>
    </div>;
  }`, { props: { tell: (name: string) => void heard.push(name) } });
  assert.deepEqual(errors(screen), []);
  await screen.advance(1200);
  assert.deepEqual(heard, ['shake']);
});

test('a transition of something inside is heard, and one that nothing plays is told', needsKit, async () => {
  const heard: string[] = [];
  const screen = await moving(`import { useState } from 'react';
  export default function Box({ tell }: { tell: (name: string) => void }) {
    const [on, setOn] = useState(false);
    return <div onTransitionEnd={(e) => tell(e.propertyName)}>
      <button data-testid="go" onClick={() => setOn(true)}>Go</button>
      <div style={{ height: 10, opacity: on ? 1 : 0.5, transition: 'opacity 200ms linear' }} />
    </div>;
  }`, { props: { tell: (name: string) => void heard.push(name) } });
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'go' });
  await screen.advance(400);
  assert.deepEqual(heard, ['opacity']);
  const none = await moving(`export default function Box({ done }: { done: () => void }) { return <div onTransitionEnd={done}><p>Still</p></div>; }`);
  assert.equal(none.diagnostics.filter((d) => d.severity === 'error').length, 1);
});

test('an element with a different animation at each moment says which of them is over', needsKit, async () => {
  const heard: string[] = [];
  const screen = await moving(`import { useState } from 'react';
  export default function Box({ tell }: { tell: (name: string) => void }) {
    const [beat, setBeat] = useState('');
    return <div>
      <style>{'.b[data-beat="a"] { animation: up 200ms linear; } .b[data-beat="b"] { animation: down 200ms linear; } @keyframes up { 50% { opacity: 0.5; } } @keyframes down { 50% { opacity: 0.2; } }'}</style>
      <div className="b" data-beat={beat} style={{ height: 10 }} onAnimationEnd={(e) => tell(e.animationName)} />
      <button data-testid="a" onClick={() => setBeat('a')}>A</button>
      <button data-testid="b" onClick={() => setBeat('b')}>B</button>
    </div>;
  }`, { props: { tell: (name: string) => void heard.push(name) } });
  assert.deepEqual(errors(screen), []);
  await screen.press({ testID: 'a' });
  await screen.advance(400);
  await screen.press({ testID: 'b' });
  await screen.advance(400);
  assert.deepEqual(heard, ['up', 'down']);
});
