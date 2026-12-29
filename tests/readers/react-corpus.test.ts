import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readReactFile } from '../../src/readers/react/index.js';
import { PACKAGE } from './side-by-side.js';

/** The components of the site this package grew up beside. They are not published with it, so elsewhere this is skipped. */
const SITE = join(PACKAGE, '..', '..', 'src', 'components');
const DIRS = JSON.parse(readFileSync(join(PACKAGE, 'scripts', 'corpus-dirs.json'), 'utf8')) as string[];
const there = DIRS.every((d) => existsSync(join(SITE, d)));

function filesIn(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const at = join(dir, name);
    return statSync(at).isDirectory() ? filesIn(at) : /\.tsx$/.test(name) ? [at] : [];
  });
}

test('every file of the site is read whole or says what is not read, and no more is unread than before', { skip: there ? false : 'the site is not beside this package' }, () => {
  const files = DIRS.flatMap((d) => filesIn(join(SITE, d)));
  const unread: string[] = [];
  let mistakes = 0;
  for (const file of files) {
    const { unit } = readReactFile({ file, code: readFileSync(file, 'utf8'), files: new Map() });
    if (unit.unread.length) unread.push(`${file.slice(SITE.length + 1).replaceAll('\\', '/')}: ${[...new Set(unit.unread.map((u) => u.code))].join(', ')}`);
    if (unit.unread.some((u) => u.code === 'react-reader-mistake' || u.code === 'react-not-read')) mistakes++;
  }
  assert.equal(mistakes, 0, 'the reader lost or misread something it did not notice while reading');
  assert.ok(files.length >= 380, `only ${files.length} files are there`);
  // a class component, which has no function to be read as, and a component made inside a function
  assert.ok(unread.length <= 2, unread.join('\n'));
});
