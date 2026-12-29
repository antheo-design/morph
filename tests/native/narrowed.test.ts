import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toNative } from '../native-helpers.js';

const STYLE = `<style>{\`.link { color: var(--ink) }\`}</style>`;
const TYPES = `type Row = { link?: { label: string; href: string }; points?: number };\ndeclare function said(points: number): string;`;

test('what an early return has shown to be there is still known in a function written around the element', async () => {
  const { text } = await toNative({ 'src.tsx': `${TYPES}
const cell = (row: Row, kind: string) => {
  switch (kind) {
    case 'link':
      if (!row.link) return null;
      return <a className="link" href={row.link.href}>{row.link.label}</a>;
    default:
      if (row.points === undefined) return null;
      return <span className="link">{said(row.points)} {row.points + 1}</span>;
  }
};
export function Table({ row, ink }: { row: Row; ink: string }) { return <div style={{ '--ink': ink } as object}>${STYLE}{cell(row, 'link')}{cell(row, 'points')}</div>; }` });
  const code = text('src.tsx');
  assert.match(code, /row\.link!\.href/);
  assert.match(code, /\{row\.link!\.label\}/);
  assert.match(code, /said\(row\.points!\)/);
  assert.match(code, /row\.points! \+ 1/);
  // the test itself, and what stands outside of the function, are as they were
  assert.match(code, /if \(!row\.link\) return null/);
});

test('nothing is written where no condition has shown it, nor in a function of the source', async () => {
  const { text } = await toNative({ 'src.tsx': `${TYPES}
export function Cell({ row, open, ink }: { row: { link: { label: string } }; open: Row; ink: string }) {
  return <div style={{ '--ink': ink } as object}>${STYLE}<span className="link">{row.link.label}</span>{open.link && <button onClick={() => alert(open.link?.href)}>Open</button>}</div>;
}` });
  assert.doesNotMatch(text('src.tsx'), /link!/);
});
