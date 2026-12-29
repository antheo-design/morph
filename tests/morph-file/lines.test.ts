import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesOf } from '../../src/morph-file/lines.js';
import { writeReact } from '../../src/writers/react/index.js';
import { readUnit } from '../readers/react-helpers.js';

const SOURCE = `

import { useState }
  from 'react';

// a comment that takes
// a few lines

export function Card({
  items,
}: {
  items: string[];
}) {


  const [open, setOpen] = useState(false);

  return (
    <ul>


      {items.map((item) => (
        <li
          key={item}
          onClick={() => {

            setOpen(true);
          }}
        >
          {open
            ? <b>{item}</b>
            : null}
        </li>
      ))}
    </ul>
  );
}
`;

test('a line of the written code leads back to the line of the source', async () => {
  const unit = readUnit(SOURCE);
  const { code } = await writeReact(unit);
  const lines = linesOf([unit], new Map([[unit.file, code!]]));
  const lineOf = (text: string, piece: string): number => text.split('\n').findIndex((l) => l.includes(piece)) + 1;
  let moved = 0;
  // where several parts begin on one line, it is the line of the first: the choice, and not the <b> in it
  for (const [piece, first] of [['useState(false)'], ['<ul>'], ['<li'], ['onClick'], ['<b>', '{open']] as [string, string?][]) {
    const [written, source] = [lineOf(code!, piece), lineOf(SOURCE, first ?? piece)];
    assert.ok(written && source, piece);
    if (written !== source) moved++;
    assert.equal(lines(unit.file, written), source, `${piece}, on line ${written} of what was written`);
  }
  assert.ok(moved >= 4, 'the two files are laid out otherwise');
});

test('a line inside a part is that of the part, and one that belongs to none is not made up', async () => {
  const unit = readUnit(SOURCE);
  const { code } = await writeReact(unit);
  const lines = linesOf([unit], new Map([[unit.file, code!]]));
  const at = code!.split('\n').findIndex((l) => l.includes('setOpen(true)')) + 1;
  const click = SOURCE.split('\n').findIndex((l) => l.includes('onClick')) + 1;
  assert.ok([click, click + 2].includes(lines(unit.file, at)!));
  assert.equal(lines(unit.file, 1), undefined, 'the import of React');
  assert.equal(lines('other.tsx', 3), undefined);
});

test('a written file that is not the one of the form leads nowhere', () => {
  const unit = readUnit(SOURCE);
  const lines = linesOf([unit], new Map([[unit.file, 'export function Card() {\n  return <p>Hi</p>;\n}\n']]));
  assert.equal(lines(unit.file, 2), undefined);
});
