/** The type oracle reads a component's own declaration of a name before a nested function's of the same name. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as t from '@babel/types';
import { TypeOracle } from '../../src/ir/oracle.js';
import { makeProject } from '../../src/analyzer/deps.js';
import { tempProject } from '../helpers.js';

test("typeOf prefers the component's own `s` to a nested function's `s`", () => {
  const proj = tempProject({
    'Radar.tsx': `
export default function Radar({ lead }: { lead?: { sent: string } }) {
  const scale = (n: number) => {
    const s = Math.round(n);
    return s * 2;
  };
  const s = lead ? lead.sent : undefined;
  return <p data-scale={scale(2)}>{s}</p>;
}
`,
  });
  try {
    const file = proj.file('Radar.tsx');
    const oracle = new TypeOracle(makeProject(file), [file]);
    const type = oracle.typeOf(file, 'Radar', 's');
    assert.ok(type && t.isTSUnionType(type), `a union: ${type?.type}`);
    assert.ok(type.types.some((m) => t.isTSStringKeyword(m)) && type.types.some((m) => t.isTSUndefinedKeyword(m)));
  } finally {
    proj.remove();
  }
});
