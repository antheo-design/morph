import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as t from '@babel/types';
import { parseSource, print } from '../../src/analyzer/parse.js';
import { toNative } from '../native-helpers.js';

const texts = (code: string): t.StringLiteral[] => {
  const found: t.StringLiteral[] = [];
  t.traverseFast(parseSource(code, 'a.tsx'), (node) => void (t.isStringLiteral(node) && found.push(node)));
  return found;
};

test('a text of an attribute that stands in code now is printed as code', () => {
  const [entity, lines, quoted] = texts(`<a title="a &amp; b" d="M0 0\n  L1 1" id='say "x"' />`);
  assert.ok(entity && lines && quoted);
  const value = (code: string): unknown => (t.isStringLiteral(texts(`x(${code})`)[0]) ? texts(`x(${code})`)[0]?.value : undefined);
  assert.equal(value(print(entity)), 'a & b');
  assert.equal(value(print(lines)), 'M0 0\n  L1 1');
  assert.equal(value(print(quoted)), 'say "x"');
});

test('an attribute, and a text of code with marks in it, stay as they are written', () => {
  for (const code of [`<a title="a &amp; b" d="M0 0\n  L1 1" />;`, `const a = '\\u00e9\\n';`]) assert.equal(print(parseSource(code, 'a.tsx')), code);
});

test('a drawing whose path stands on several lines is a file that parses on React Native', async () => {
  const out = await toNative({ 'a.tsx': `export function A({ className }: { className?: string }) { return <svg viewBox="0 0 9 9" className={className} aria-label="this &amp; that"><path d="\n  M0 0\n  L1 1" /></svg>; }` });
  const code = out.text('a.tsx');
  assert.doesNotThrow(() => parseSource(code, 'a.tsx'));
  assert.doesNotMatch(code, /&amp;/);
  assert.match(code, /this & that/);
});
