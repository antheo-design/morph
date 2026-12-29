import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { needsKit } from '../native.js';
import { toNative } from '../native-helpers.js';
import { moving } from './moving.js';

/** Elements that code hides and shows again, whose own opacity hangs on something. */

const ROWS = `import { useRef } from 'react';
interface Row { id: string; faint: number }
export default function Rows({ rows }: { rows: Row[] }) {
  const nodes = useRef(new Map<string, HTMLDivElement>());
  const all = (value: string) => () => { for (const node of nodes.current.values()) node.style.visibility = value; };
  const fade = () => { for (const node of nodes.current.values()) node.style.opacity = '0.1'; };
  return (
    <div>
      {rows.map((row) => (
        <div key={row.id} data-testid={row.id} ref={(node) => { if (node) nodes.current.set(row.id, node); else nodes.current.delete(row.id); }} style={{ height: 20, opacity: row.faint }} />
      ))}
      <button data-testid="hide" onClick={all('hidden')}>hide</button>
      <button data-testid="show" onClick={all('visible')}>show</button>
      <button data-testid="fade" onClick={fade}>fade</button>
    </div>
  );
}`;

test('each row comes back with the opacity of its own, a hidden one stays hidden when its component says another, and a new one wins over what was written', needsKit, async () => {
  const screen = await moving(ROWS, { props: { rows: [{ id: 'a', faint: 0.4 }, { id: 'b', faint: 1 }] } });
  assert.deepEqual(screen.diagnostics.filter((d) => d.severity !== 'info'), []);
  const seen = (): unknown[] => ['a', 'b'].map((id) => screen.at(id, 'opacity'));
  assert.deepEqual(seen(), [0.4, 1]);
  await screen.press('hide');
  assert.deepEqual(seen(), [0, 0]);
  await screen.press('show');
  assert.deepEqual(seen(), [0.4, 1]);
  await screen.press('hide');
  await screen.update({ rows: [{ id: 'a', faint: 0.7 }, { id: 'b', faint: 1 }] });
  assert.deepEqual(seen(), [0, 0], 'what code has hidden stays hidden');
  await screen.press('show');
  assert.deepEqual(seen(), [0.7, 1]);
  await screen.press('fade');
  assert.deepEqual(seen(), [0.1, 0.1]);
  await screen.press('hide');
  await screen.press('show');
  assert.deepEqual(seen(), [0.1, 0.1], 'what was written shows again');
  await screen.update({ rows: [{ id: 'a', faint: 0.9 }, { id: 'b', faint: 1 }] });
  assert.deepEqual(seen(), [0.9, 0.1], 'a new value of the component wins');
});

test('rows that each have another opacity of their own are told apart, and the output holds up against the types', needsKit, async () => {
  const { text, files } = await toNative({ 'src.tsx': ROWS }, 'src.tsx', { webViews: false });
  assert.match(text('src.tsx'), /<Showing\s+key=\{row\.id\}>/);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
});
