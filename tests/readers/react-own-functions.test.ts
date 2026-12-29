import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writtenCode, writtenView } from '../../src/form/text.js';
import { SOURCES } from '../../src/writers/react/live/helpers.js';
import { readUnit } from './react-helpers.js';

const card = (helpers: string, view = "<b className={classes('a', className)}>{toText(title)}</b>"): string => `export function Card({ className, title }: { className?: string; title?: string | null }) {
  return ${view};
}
${helpers}`;
const { classes, toText, inText } = SOURCES;

test('a function Morph wrote into a file is read as the call of the form it stands for, and is gone', () => {
  const unit = readUnit(card(classes + toText + inText));
  assert.deepEqual(unit.unread, []);
  assert.match(writtenView(unit.components[0]!.view), /class=\{\$class\('a', className\)\}>\s*\{\$text\(title\)\}/);
  assert.deepEqual(unit.module.map(writtenCode).filter((s) => /classes|toText/.test(s)), []);
  assert.deepEqual(unit.trusted?.map((x) => x.message.split(':')[0]), ['classes is written by Morph', 'toText is written by Morph']);
});

test('however it is formatted, and under the name it got in a file that has the name already', () => {
  const renamed = classes.replace(/\bclasses\b/g, 'classes2').replace(/'/g, '"').replace(/;\n/g, '\n');
  const unit = readUnit(card(`const classes = 'mine';\n${renamed}`, "<b className={classes2('a', className)}>{classes}</b>"));
  assert.match(writtenView(unit.components[0]!.view), /\$class\('a', className\)/);
});

test('one that somebody changed is code of the file, and so is one with the name alone', () => {
  for (const helper of [classes.replace(".join(' ')", ".join('-')"), 'const classes = (...names: unknown[]) => names.join(" ");']) {
    const unit = readUnit(card(helper, "<b className={classes('a', className)}/>"));
    assert.match(writtenView(unit.components[0]!.view), /class=\{classes\('a', className\)\}/);
    assert.ok(unit.module.some((s) => writtenCode(s).includes('classes')));
    assert.equal(unit.trusted, undefined);
  }
});

test('it stays where other code of the file still needs it', () => {
  const unit = readUnit(card(`${classes}\nexport const names = [1].map(() => classes);`, "<b className={classes('a', className)}/>"));
  assert.deepEqual(unit.unread, []);
  assert.ok(unit.module.some((s) => writtenCode(s).includes('function classes')));
});
