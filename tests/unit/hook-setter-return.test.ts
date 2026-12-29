/**
 * A hook that returns its own state setter by name (`return { value, set: setValue }`): every target returns a function
 * that sets the state, and its parameter never shadows the state (a state named `value` beside a `value` parameter
 * would set the parameter, or read a name that does not exist).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const SRC = `import { useState } from 'react';

function useCommitted(initial: string) {
  const [value, setCommitted] = useState(initial);
  return { value, set: setCommitted };
}

export function Field() {
  const field = useCommitted('a');
  return <button type="button" onClick={() => field.set(field.value + 'b')}>{field.value}</button>;
}
`;

test('a state setter returned by name is a setter function on Vue, Svelte and Angular, clean and type-checked', async () => {
  const p = tempProject({ 'Field.tsx': SRC });
  try {
    const r = await compile(p.file('Field.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${tr.diagnostics.map((d) => d.message).join(' | ')}`);
      assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), [], tr.target);
      const code = tr.files.map((f) => f.contents).join('\n');
      assert.doesNotMatch(code, /setCommitted/, tr.target);
    }
    const code = (target: string): string => r.targets.find((x) => x.target === target)?.files.map((f) => f.contents).join('\n') ?? '';
    assert.match(code('vue'), /set: \(next: typeof value\.value \| \(\(previous: typeof value\.value\) => typeof value\.value\)\) =>\s*\(value\.value = typeof next === 'function' \? next\(value\.value\) : next\)/);
    assert.match(code('svelte'), /set: \(next: typeof value \| \(\(previous: typeof value\) => typeof value\)\) =>\s*\(value = typeof next === 'function' \? next\(value\) : next\)/);
    // (React's setter takes a function of the previous value too, and a caller may hand it one)
    assert.match(code('angular'), /set: \(next: string \| \(\(previous: string\) => string\)\) =>\s*value\.update\(\(previous\) => \(typeof next === 'function' \? next\(previous\) : next\)\)/);
  } finally {
    p.remove();
  }
});
