/**
 * Svelte removes whitespace at the start and end of an element, a block or a snippet (`<b>Note: </b>` renders
 * "Note:"), where React keeps it. The output writes that whitespace as an expression, which Svelte keeps: checked
 * through the real Svelte compiler's server output, which holds the text the page shows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile as compileSvelte } from 'svelte/compiler';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const svelteOf = async (files: Record<string, string>, entry: string) => {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    return tr;
  } finally {
    p.remove();
  }
};

test('whitespace at the edge of an element or a block is kept, as React renders it', async () => {
  const code = `export function Note({ text, unit, on }: { text: string; unit: string; on: boolean }) {
  return (
    <p>
      <b>Note: </b>
      {text}
      <i> end</i>
      {on && <span>{unit} </span>}
      <em>{' '}</em>
    </p>
  );
}
`;
  const tr = await svelteOf({ 'Note.tsx': code }, 'Note.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Note.svelte'))?.contents ?? '';
  assert.match(out, /<b>Note:\{' '\}<\/b>/);
  assert.match(out, /<i>\{' '\}end<\/i/);
  assert.match(out, /<span>\{unit\}\{' '\}<\/span>/);
  assert.match(out, /<em>\{' '\}<\/em\s*>/);
  const server = compileSvelte(out, { filename: 'Note.svelte', generate: 'server', runes: true }).js.code;
  assert.match(server, /<b>Note: <\/b>/);
  assert.match(server, /<i> end<\/i>/);
  assert.match(server, /<em> <\/em>/);
});

test('whitespace between nodes stays as written', async () => {
  const code = `export function Line({ a, b }: { a: string; b: string }) {
  return <p>{a} and {b}</p>;
}
`;
  const tr = await svelteOf({ 'Line.tsx': code }, 'Line.tsx');
  const out = tr.files.find((f) => f.path.endsWith('Line.svelte'))?.contents ?? '';
  assert.match(out, /<p>\{a\} and \{b\}<\/p>/);
});
