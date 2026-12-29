import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import type { CompileResult, Diagnostic } from '../../src/types.js';
import { tempProject } from '../helpers.js';

/** A parent hands a function to a part whose effect lists it. React makes a plain one anew on each render of the parent. */
const list = (made: string, handed: string, effect: string, parent = 'const [rows, setRows] = useState(initial);'): string => `import { useCallback, useEffect, useState } from 'react';
function Row({ id, onGone }: { id: string; onGone: (id: string) => void }) {
  ${effect}
  return <li>{id}</li>;
}
export default function T({ initial }: { initial: string[] }) {
  ${parent}
  ${made}
  return <ul>{rows.map((id) => <Row key={id} id={id} onGone={${handed}} />)}</ul>;
}
`;
const TIMER = 'useEffect(() => { const wait = setTimeout(() => onGone(id), 5000); return () => clearTimeout(wait); }, [id, onGone]);';
const DROP = 'const drop = (id: string) => setRows((now) => now.filter((x) => x !== id));';

async function said(files: Record<string, string>, entry = 'T.tsx'): Promise<Record<string, Diagnostic[]>> {
  const project = tempProject(files);
  try {
    const result: CompileResult = await compileFile(project.file(entry), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
    return Object.fromEntries(result.targets.map((x) => [x.target, x.diagnostics.filter((d) => d.code === 'effect-function-prop')]));
  } finally {
    project.remove();
  }
}

describe('a function handed to a part whose effect lists it', () => {
  it('is said for each framework where the parent makes it anew, with the line that hands it over', async () => {
    for (const [target, found] of Object.entries(await said({ 'T.tsx': list(DROP, 'drop', TIMER) }))) {
      assert.deepEqual(found.map((d) => [d.severity, d.file, d.line]), [['warning', 'T.tsx', 9]], target);
      assert.match(found[0]!.message, /^T gives Row drop as onGone, .* \(its list is on line 3\) .* With useCallback around drop /, target);
    }
  });

  const SAID: Record<string, string> = {
    'a function written in place': list('', '(id) => setRows(rows.filter((x) => x !== id))', TIMER),
    'a list that holds it through useCallback': list(DROP, 'drop', 'const gone = useCallback(() => onGone(id), [onGone, id]); useEffect(() => { const wait = setTimeout(gone, 5000); return () => clearTimeout(wait); }, [gone]);'),
    'a prop the part has under another name': list(DROP, 'drop', TIMER.replaceAll('onGone', 'gone')).replace('{ id, onGone }', '{ id, onGone: gone }'),
    'a listener that is put on beside something else': list(DROP, 'drop', 'useEffect(() => { document.title = id; const f = () => onGone(id); addEventListener("blur", f); return () => removeEventListener("blur", f); }, [id, onGone]);'),
  };
  const NOT_SAID: Record<string, string> = {
    'useCallback keeps it': list('const drop = useCallback((id: string) => setRows((now) => now.filter((x) => x !== id)), []);', 'drop', TIMER),
    'the effect does not list it': list(DROP, 'drop', 'useEffect(() => { document.title = id; }, [id]);'),
    'the effect only listens': list(DROP, 'drop', 'useEffect(() => { if (!id) return; const f = (e: Event) => { if (e.type) onGone(id); }; document.addEventListener("keydown", f); return () => document.removeEventListener("keydown", f); }, [id, onGone]);'),
    'the parent never renders again': list('const drop = (id: string) => console.log(id);', 'drop', TIMER, 'const rows = ["a", "b"];').replace('{ initial }: { initial: string[] }', ''),
  };
  for (const [name, code] of Object.entries(SAID)) {
    it(`said: ${name}`, async () => {
      for (const [target, found] of Object.entries(await said({ 'T.tsx': code }))) assert.equal(found.length, 1, target);
    });
  }
  for (const [name, code] of Object.entries(NOT_SAID)) {
    it(`not said: ${name}`, async () => {
      for (const [target, found] of Object.entries(await said({ 'T.tsx': code }))) assert.deepEqual(found, [], target);
    });
  }

  it('is said across files, in the file of the parent', async () => {
    const whole = list(DROP, 'drop', TIMER);
    const row = whole.slice(whole.indexOf('function Row'), whole.indexOf('export default'));
    const files = {
      'Row.tsx': `import { useEffect } from 'react';\nexport ${row}`,
      'T.tsx': whole.replace(row, '').replace("from 'react';", "from 'react';\nimport { Row } from './Row';"),
    };
    for (const [target, found] of Object.entries(await said(files))) assert.deepEqual(found.map((d) => d.file), ['T.tsx'], target);
  });
});
