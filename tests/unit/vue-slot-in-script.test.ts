/**
 * A markup prop Vue renders as a slot (markup arrives as the slot, text as the prop) that script code also reads
 * (`header !== undefined ? 28 : 0`): given markup, the Vue script sees undefined where React saw the element. Not
 * silent: a located `slot-in-script` warning, so the file is partial. A prop only the template reads stays clean.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

async function vue(code: string): Promise<TargetResult> {
  const proj = tempProject({ 'Entry.tsx': code });
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets: ['vue'] });
    const out = r.targets[0];
    assert.ok(out);
    return out;
  } finally {
    proj.remove();
  }
}

test('a slot-rendered markup prop read in script carries a located slot-in-script warning', async () => {
  const r = await vue(`import { useMemo, type ReactNode } from 'react';
interface FrameProps { header?: ReactNode; headerHeight?: number }
export default function Frame({ header, headerHeight = 28 }: FrameProps) {
  const top = useMemo(() => (header !== undefined ? headerHeight : 0), [header, headerHeight]);
  return (
    <div>
      {header !== undefined && <div style={{ height: headerHeight }}>{header}</div>}
      <div style={{ marginTop: top }}>body</div>
    </div>
  );
}
`);
  const warned = r.diagnostics.filter((d) => d.code === 'slot-in-script');
  assert.equal(warned.length, 1, r.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.equal(warned[0]?.severity, 'warning');
  assert.equal(warned[0]?.line, 4);
  assert.match(warned[0]?.message ?? '', /"header" is read in script code/);
  assert.equal(r.status, 'partial');
});

test('a markup prop only the template reads carries no slot-in-script warning', async () => {
  const r = await vue(`import type { ReactNode } from 'react';
export default function Card({ header }: { header?: ReactNode }) {
  return <div>{header !== undefined && <div>{header}</div>}</div>;
}
`);
  assert.equal(r.diagnostics.filter((d) => d.code === 'slot-in-script').length, 0);
});
