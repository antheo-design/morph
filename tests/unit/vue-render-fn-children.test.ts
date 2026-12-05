/**
 * React's element functions inside markup the Vue target writes as a render function (render-fn/h): `Children.map`,
 * `Children.count`, `Children.toArray` over the component's children read the default slot through `slotChildren`,
 * `isValidElement` is `isVNode`, `cloneElement` is `cloneVNode` where Vue's merge equals React's replacement. Each case
 * compiles end to end (the real @vue/compiler-sfc and the strict type check run inside `compile`). Where Vue merges
 * what React replaces (class, style, handlers), the error stays.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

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

function flat(code: string): string {
  return code.replace(/\s+/g, ' ').replace(/,\s*([}\])])/g, ' $1').replace(/([([]) /g, '$1').replace(/ ([)\]])/g, '$1');
}

const problems = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`);

test('Children.map and Children.count over children read the default slot, each child placed on its ring', async () => {
  const r = await vue(`import React from 'react';
export function Ring({ children, radius = 40 }: { children?: React.ReactNode; radius?: number }) {
  return (
    <div className="ring">
      {React.Children.map(children, (child, index) => {
        const angle = (360 / React.Children.count(children)) * index;
        return (
          <div className="ring-item" style={{ transform: \`rotate(\${angle}deg) translateY(-\${radius}px)\` }}>
            {child}
          </div>
        );
      })}
    </div>
  );
}
`);
  assert.deepEqual(problems(r), []);
  assert.equal(r.status, 'clean');
  assertAllCompile('vue', r.files);
  const out = flat(r.files.find((f) => f.path.endsWith('Ring.vue'))?.contents ?? '');
  assert.match(out, /const slots = useSlots\(\);/);
  assert.match(out, /function slotChildren\(nodes: VNode\[\] \| undefined\): \(VNode \| null\)\[\]/);
  assert.match(out, /slotChildren\(slots\.default\?\.\(\)\)\.map\(\(child/);
  assert.match(out, /const angle = \(360 \/ slotChildren\(slots\.default\?\.\(\)\)\.length\) \* index;/);
  assert.match(out, /<component :is="renderBlock\(\)" \/>/);
});

test('cloneElement that sets plain props is cloneVNode; one that sets a class keeps its error', async () => {
  const ok = await vue(`import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
export function Sized({ children, size }: { children?: ReactNode; size: number }) {
  return <div>{Children.map(children, (child) => <span className="slot">{isValidElement(child) ? cloneElement(child, { ...child.props, title: String(size) }) : child}</span>)}</div>;
}
`);
  assert.deepEqual(problems(ok), []);
  assertAllCompile('vue', ok.files);
  const out = flat(ok.files.find((f) => f.path.endsWith('Sized.vue'))?.contents ?? '');
  assert.match(out, /isVNode\(child\) \? cloneVNode\(child, \{ title: String\(size\) \}\) : child/);

  const merged = await vue(`import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
export function Tinted({ children }: { children?: ReactNode }) {
  return <div>{Children.map(children, (child) => <span className="slot">{isValidElement(child) ? cloneElement(child, { className: 'tint' }) : child}</span>)}</div>;
}
`);
  assert.equal(merged.status, 'unsupported');
  assert.ok(merged.diagnostics.some((d) => d.severity === 'error' && /joins it with the element's own/.test(d.message)), problems(merged).join('\n'));
});
