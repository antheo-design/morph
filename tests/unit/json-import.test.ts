/**
 * A JSON import is plain data: the component keeps the import and the JSON file is written beside it, unchanged, so
 * the output reads the same data (it used to stop the whole conversion with a parse error).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const FILES = {
  'data/slides.json': '{\n  "title": "Paths",\n  "slides": [{ "id": 1, "label": "One" }, { "id": 2, "label": "Two" }]\n}\n',
  'Entry.tsx': "import data from './data/slides.json';\n\nexport default function Slides() {\n  return (\n    <ul aria-label={data.title}>\n      {data.slides.map((s) => (\n        <li key={s.id}>{s.label.toUpperCase()}</li>\n      ))}\n    </ul>\n  );\n}\n",
};

test('a JSON import converts: the import stays and the file is written beside the output', async () => {
  const p = tempProject(FILES);
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
      // typed from the file's shape: `s.label.toUpperCase()` checks
      assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], tr.target);
      const json = tr.files.find((f) => f.path.endsWith('data/slides.json'));
      assert.ok(json, `${tr.target}: the JSON file is emitted`);
      assert.equal(json.contents, FILES['data/slides.json']);
      const component = tr.files.find((f) => f.kind === 'component');
      assert.match(component?.contents ?? '', /import data from '\.\/data\/slides\.json';/, tr.target);
    }
  } finally {
    p.remove();
  }
});

test('a dependency too large to read is a located diagnostic, not a throw', async () => {
  const big = `export const DATA = ${JSON.stringify('x'.repeat(600 * 1024))};\n`;
  const p = tempProject({ 'big.ts': big, 'Entry.tsx': "import { DATA } from './big';\n\nexport default function Big() {\n  return <i>{DATA.length}</i>;\n}\n" });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue'], validate: false });
    const tr = r.targets[0];
    assert.ok(tr);
    assert.ok(tr.diagnostics.some((d) => d.severity === 'error' && d.file === 'big.ts'), tr.diagnostics.map((d) => `${d.code} ${d.file}: ${d.message}`).join('\n'));
  } finally {
    p.remove();
  }
});

test('a JSON file that does not parse is a located diagnostic, not a throw', async () => {
  const p = tempProject({ ...FILES, 'data/slides.json': '{ "title": ' });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue'] });
    const tr = r.targets[0];
    assert.ok(tr);
    assert.ok(tr.diagnostics.some((d) => d.severity === 'error' && d.file?.endsWith('slides.json')), tr.diagnostics.map((d) => d.message).join('\n'));
  } finally {
    p.remove();
  }
});
