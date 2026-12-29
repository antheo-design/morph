import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_PAGE } from '../readers/page.js';
import { CALLED } from '../readers/side-by-side.js';
import { besideReact } from './beside.js';

/**
 * React puts an element of a list into a ref like any other. Vue collects the elements of a list in an array instead, and
 * hands a function its elements while it draws: the one that comes in an earlier row before the one that goes from a later.
 */
const list = (field: string, start = 'useRef<HTMLElement>(null)'): string => `import { useEffect, useRef, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [on, setOn] = useState<number | null>(null);
  const field = ${start};
  useEffect(() => {
    field.current?.focus();
    onLog(on + ' ' + (field.current ? field.current.tagName : 'none'));
  }, [on]);
  return (
    <div>
      <ul>{[1, 2, 3].map((id) => <li key={id}>${field}<button onClick={() => setOn(id)}>edit {id}</button></li>)}</ul>
      <button onClick={() => setOn(null)}>stop</button>
    </div>
  );
}
`;
const SHAPES: Record<string, string> = {
  'the field of the row that is edited': list('{on === id ? <input ref={field} defaultValue={\'row \' + id} /> : <i>{id}</i>}', 'useRef<HTMLInputElement>(null)'),
  'a function that puts it in the ref': list('{on === id && <input ref={(el) => { field.current = el; }} />}', 'useRef<HTMLInputElement | null>(null)'),
  'a ref only the chosen row is given': list('<b tabIndex={0} ref={on === id ? field : undefined}>{id}</b>'),
  'a list in a list': `import { useEffect, useRef, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [on, setOn] = useState('');
  const cell = useRef<HTMLInputElement>(null);
  useEffect(() => { cell.current?.focus(); onLog(cell.current ? cell.current.value : 'none'); }, [on]);
  return <div>{['a', 'b'].map((row) => <p key={row}>{[1, 2].map((n) => on === row + n ? <input key={n} ref={cell} defaultValue={row + n} /> : <button key={n} onClick={() => setOn(row + n)}>{row}{n}</button>)}</p>)}</div>;
}
`,
  'components and a ref that is handed on': `import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
const Field = forwardRef<HTMLInputElement, { start: string }>(function Field({ start }, ref) { return <input ref={ref} defaultValue={start} />; });
const Player = forwardRef<{ say: () => string }, { id: string }>(function Player({ id }, ref) { useImperativeHandle(ref, () => ({ say: () => 'I am ' + id }), [id]); return <b>{id}</b>; });
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [on, setOn] = useState('b');
  const field = useRef<HTMLInputElement>(null);
  const player = useRef<{ say: () => string }>(null);
  useEffect(() => { field.current?.focus(); onLog(on + ' ' + (player.current ? player.current.say() : 'nobody')); }, [on]);
  return <div>{['a', 'b', 'c'].map((id) => <div key={id}>{on === id ? <Field ref={field} start={id} /> : <button onClick={() => setOn(id)}>{id}</button>}{on === id && <Player ref={player} id={id} />}</div>)}</div>;
}
`,
};
/** One ref on every row: React has the element that came last, and nothing once one has gone, until the next comes. */
const EVERY = `import { useEffect, useRef, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [rows, setRows] = useState([1, 2]);
  const last = useRef<HTMLLIElement>(null);
  useEffect(() => { onLog(last.current ? last.current.textContent! : 'none'); }, [rows]);
  return (
    <div>
      <ul>{rows.map((id) => <li key={id} ref={last}>row {id}</li>)}</ul>
      <button onClick={() => setRows([rows.length + 10, ...rows])}>before</button>
      <button onClick={() => setRows([...rows, rows.length + 20])}>after</button>
      <button onClick={() => setRows(rows.slice(1))}>drop first</button>
      <button onClick={() => setRows(rows.slice(0, -1))}>drop last</button>
      <button onClick={() => setRows([...rows].reverse())}>turn</button>
    </div>
  );
}
`;
const PLAY = { props: { onLog: CALLED }, ownNames: { onLog: 'onLog' }, actions: 14 };

describe('a ref on an element of a list', () => {
  for (const [name, code] of Object.entries(SHAPES)) {
    // (a ref that is written, and a handle asked for twice in one expression, do not pass Angular's types, which it says)
    const targets = name === 'a function that puts it in the ref' || name === 'components and a ref that is handed on' ? { targets: ['vue', 'svelte'] as ('vue' | 'svelte')[] } : {};
    it(name, { skip: NO_PAGE }, async () => void (await besideReact({ 'T.tsx': code }, 'T.tsx', { ...PLAY, ...targets })));
  }

  it('one ref on every row', { skip: NO_PAGE }, async () => {
    const made = await besideReact({ 'T.tsx': EVERY }, 'T.tsx', { ...PLAY, targets: ['vue'] });
    assert.match(made.vue!['T.vue']!, /<li v-for="id in rows" :key="id" :ref="setLast\(\)">/);
  });

  it('outside a list it stays the ref Vue fills by its name', { skip: NO_PAGE }, async () => {
    const code = `import { useEffect, useRef, useState } from 'react';
export default function T({ onLog }: { onLog: (said: string) => void }) {
  const [on, setOn] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); onLog(field.current ? field.current.value : 'none'); }, [on]);
  return <div>{on && <input ref={field} defaultValue="a" />}<button onClick={() => setOn(!on)}>turn</button></div>;
}
`;
    const made = await besideReact({ 'T.tsx': code }, 'T.tsx', { ...PLAY, targets: ['vue'] });
    assert.match(made.vue!['T.vue']!, /ref="field"/);
    assert.doesNotMatch(made.vue!['T.vue']!, /listRef/);
  });
});
