/** What one Angular conversion works with (its context, the type oracle and its TypeScript program) goes with it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import type { WebTarget } from '../../src/types.js';
import { collectGarbage, tempProject } from '../helpers.js';

/** every oracle that was asked something, for as long as it lives */
const asked: WeakRef<TypeOracle>[] = [];
const proto = TypeOracle.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
for (const name of Object.getOwnPropertyNames(proto)) {
  const method = proto[name];
  if (name === 'constructor' || typeof method !== 'function') continue;
  proto[name] = function (this: TypeOracle, ...args: unknown[]) {
    asked.push(new WeakRef(this));
    return method.apply(this, args);
  };
}

test('no type oracle outlives its conversion, on any web target', { timeout: 240_000 }, async () => {
  const p = tempProject({
    'tones.ts': "export function pick(n: number) {\n  return n > 1 ? { tone: 'loud', n } : { tone: 'calm', n };\n}\n",
    'Tone.tsx': `import { useState } from 'react';
import { pick } from './tones';
export function Tone({ size }: { size: number }) {
  const [chosen, setChosen] = useState(() => pick(size));
  return <button onClick={() => setChosen(pick(size + 1))}>{chosen.tone}</button>;
}
`,
  });
  try {
    for (const target of ['vue', 'svelte', 'angular'] satisfies WebTarget[]) {
      asked.length = 0;
      const r = await compile(p.file('Tone.tsx'), { targets: [target] });
      assert.equal(r.targets[0]?.status, 'clean');
      assert.ok(asked.length > 0, `${target}: the state's type is only known to the checker`);
      await collectGarbage();
      assert.equal(asked.filter((ref) => ref.deref() !== undefined).length, 0, `${target}: an oracle is still held`);
    }
  } finally {
    p.remove();
  }
});
