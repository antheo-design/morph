/**
 * A file Angular refuses still gets output that compiles: what is not converted is a placeholder of the same name, never
 * a dangling one. Refused files skip the Angular compiler in a conversion, so the test runs it on the output itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { validateAngular } from '../../src/validate.js';
import { tempProject } from '../helpers.js';

test('React APIs Angular does not convert stay declared as placeholders, so the refused output compiles', async () => {
  const p = tempProject({
    'Counter.tsx': [
      "import { useState } from 'react';",
      "import { flushSync } from 'react-dom';",
      '',
      'export default function Counter() {',
      '  const [count, setCount] = useState(0);',
      '  return (',
      '    <button type="button" onClick={() => flushSync(() => setCount(count + 1))}>',
      '      {count}',
      '    </button>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Counter.tsx'), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng);
    assert.ok(ng.diagnostics.some((d) => d.code === 'react-api' && d.severity === 'error' && /flushSync/.test(d.message)), ng.diagnostics.map((d) => d.message).join(' | '));
    const code = ng.files.map((f) => f.contents).join('\n');
    assert.match(code, /const flushSync = \(\.\.\._args: unknown\[\]\) => undefined;/);
    assert.deepEqual((await validateAngular(ng.files, p.dir)).map((d) => d.message), []);
  } finally {
    p.remove();
  }
});
