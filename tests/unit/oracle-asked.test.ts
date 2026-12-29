import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import * as t from '@babel/types';
import { makeProject } from '../../src/analyzer/deps.js';
import { parseSource } from '../../src/analyzer/parse.js';
import { TypeOracle } from '../../src/ir/oracle.js';
import { tempProject } from '../helpers.js';

/** Whether the place of each object asks for a style, by the `width` that marks the object. */
function asked(source: string): Record<string, boolean> {
  const dir = tempProject({ 'a.tsx': source });
  try {
    const entry = resolve(dir.file('a.tsx'));
    const oracle = new TypeOracle(makeProject(entry, {}), [entry]);
    const out: Record<string, boolean> = {};
    t.traverseFast(parseSource(source, entry).program, (node) => {
      if (!t.isObjectExpression(node)) return;
      const mark = node.properties.find((p): p is t.ObjectProperty => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'width' }))?.value;
      if (t.isStringLiteral(mark)) out[mark.value] = oracle.askedTypes(entry, node.loc).has('CSSProperties');
    });
    return out;
  } finally {
    dir.remove();
  }
}

test('the place of an object asks for the type that is written for it, wherever that is', () => {
  assert.deepEqual(asked(`import { useMemo, type CSSProperties } from 'react';
interface Vars extends CSSProperties { '--x'?: string }
const a: CSSProperties = { width: 'constant' };
const b: Record<string, Partial<CSSProperties>> = { one: { width: 'row' } };
const c = (): CSSProperties | undefined => ({ width: 'returned' });
const d = { width: 'asserted', '--x': 1 } as CSSProperties;
const e: Vars = { width: 'extended' };
const f: Omit<CSSProperties, 'color'> = { width: 'another type' };
const g = { width: 'no type' };
function Box({ bodyStyle }: { bodyStyle?: CSSProperties; size?: { width: string } }) { return <div style={bodyStyle} />; }
export function Page() {
  const h = useMemo<CSSProperties>(() => ({ width: 'argument' }), []);
  return <><Box bodyStyle={{ width: 'prop' }} size={{ width: 'size' }} />{[a, b.one, c(), d, e, f, g, h].map((style, i) => <div key={i} style={style} />)}</>;
}
`), { constant: true, row: true, returned: true, asserted: true, extended: true, 'another type': false, 'no type': false, argument: true, prop: true, size: false });
});
