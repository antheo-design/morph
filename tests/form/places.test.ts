import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { placesOf, putPlaces } from '../../src/form/places.js';
import type { FormUnit } from '../../src/form/types.js';
import { walkUnit } from '../../src/form/walk.js';
import { readUnit } from '../readers/react-helpers.js';

const LINES = [
  "import { useRef, useState } from 'react';", // 1
  'type Size = 1 | 2;', // 2
  '// how large', // 3
  'const LIMIT = 3;', // 4
  'export function Card({ size }: { size: Size }) {', // 5
  '  const [open, setOpen] = useState(size > LIMIT);', // 6
  '  const box = useRef<HTMLDivElement>(null);', // 7
  '  const icons = { a: <b', // 8
  '    title="x">{size}</b> };', // 9
  '  return <div ref={box} onClick={() => setOpen(true)}>', // 10
  '    {open && icons.a}', // 11
  '  </div>;', // 12
  '}', // 13
];
const parts = (unit: FormUnit): (FormUnit | FormUnit['components'][number])[] => [unit, ...unit.components];
const lists = (unit: FormUnit): string[] => parts(unit).map((p) => placesOf(p, unit.file));

test('the places of a form are listed in the order that is written down', () => {
  const [file, card] = lists(readUnit(LINES.join('\n')));
  assert.equal(file, '2:0-2:18 3:0-4:16', 'types, then statements, each from the comment above it');
  const starts = card!.split(' ').map((p) => p.split('-')[0]);
  // the component, its prop, its steps with the markup in the last one, then the view: the div, its event, its ref, the value in it
  assert.deepEqual(starts, ['5:7', '5:23', '6:8', '7:8', '8:8', '8:21', '9:4', '9:15', '10:9', '10:24', '10:19', '11:5']);
});

test('places come back after they are lost, and the code of each part stands where the part does', () => {
  const unit = readUnit(LINES.join('\n'));
  const kept = lists(unit);
  const moved = readUnit(`\n\n\n${LINES.join('\n')}`);
  assert.notDeepEqual(lists(moved), kept);
  parts(moved).forEach((p, i) => assert.equal(putPlaces(p, kept[i]!, moved.file), null));
  assert.deepEqual(lists(moved), kept);
  const [toggle] = moved.components[0]!.view.kind === 'element' ? moved.components[0]!.view.events : [];
  assert.equal(toggle!.handler.loc!.start.line, 10);
  walkUnit(moved, { enter: (n) => assert.ok(!n.loc || n.loc.start.line <= LINES.length, `${n.type} stands on line ${n.loc?.start.line}`) });
});

test('a list that does not fit is refused and changes nothing', () => {
  const unit = readUnit(LINES.join('\n'));
  const [, card] = parts(unit);
  const kept = placesOf(card!, unit.file);
  assert.match(putPlaces(card!, kept.split(' ').slice(1).join(' '), unit.file)!, /11 places for 12 parts/);
  assert.match(putPlaces(card!, `${kept} 1:0-1:1`, unit.file)!, /13 places for 12 parts/);
  assert.match(putPlaces(card!, '', unit.file)!, /0 places/);
  for (const bad of ['1', '1:0', '-1:0-1:1', '1:0-1:99999999', '1e3:0-1:1', 'a:b-c:d']) assert.match(putPlaces(card!, kept.replace(/^\S+/, bad), unit.file)!, /is not written line:column/, bad);
  assert.equal(placesOf(card!, unit.file), kept);
});

test('a statement ends where it did', () => {
  const unit = readUnit(LINES.join('\n'));
  const statement = unit.module[0]!;
  putPlaces(unit, '2:0-2:18 30:2-31:9', unit.file);
  assert.deepEqual([statement.leadingComments![0]!.loc!.start.line, statement.loc!.start.line, statement.loc!.end.line, statement.loc!.end.column], [30, 31, 31, 9]);
  assert.ok(t.isVariableDeclaration(statement));
});

test('a key has a place of its own, and each side of one that is a choice', () => {
  const unit = readUnit(`export function Card({ items }: { items: string[] }) {
  return items.map((item, i) =>
    item === '-' ? (
      <hr key={\`line-\${i}\`} />
    ) : (
      <li title="a" key={item} />
    ),
  );
}`);
  const [, card] = parts(unit);
  const kept = placesOf(card!, unit.file);
  assert.match(kept, /(?:^| )4:15-4:26(?: |$)/);
  assert.match(kept, /(?:^| )6:25-6:29(?: |$)/);
  putPlaces(card!, kept.replaceAll(/\d+:\d+-/g, '1:0-').replaceAll(/-\d+:/g, '-1:'), unit.file);
  assert.doesNotMatch(placesOf(card!, unit.file), /4:15/);
  assert.equal(putPlaces(card!, kept, unit.file), null);
  assert.equal(placesOf(card!, unit.file), kept);
});
