/**
 * Vue: a module function that builds elements in statements (`marked(text, ranges)` pushing strings and `<mark>`s) and
 * is read only as a component's child is render-function code (each call builds new VNodes), rendered through
 * markupNodes; any other read keeps the module-jsx error. Compiled by the real @vue/compiler-sfc and the strict type
 * check inside `compile`.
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

const problems = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code}: ${d.message}`);
const errors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code);
const file = (r: TargetResult, name: string): string => r.files.find((f) => f.path.endsWith(name))?.contents ?? '';

const MARKED = `import { useState, type ReactNode } from 'react';
type Range = [number, number];
function marked(text: string, ranges: Range[]) {
  if (!ranges.length) return text;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([s, e], i) => {
    if (s > at) out.push(text.slice(at, s));
    out.push(<mark key={i} className="m">{text.slice(s, e)}</mark>);
    at = e;
  });
  if (at < text.length) out.push(text.slice(at));
  return out;
}
export default function List({ items }: { items: string[] }) {
  const [q, setQ] = useState('');
  return (
    <div>
      <input value={q} onChange={(e) => setQ(e.target.value)} />
      <ul>
        {items.map((item) => {
          const at = q ? item.indexOf(q) : -1;
          return <li key={item}>{marked(item, at >= 0 ? [[at, at + q.length]] : [])}</li>;
        })}
      </ul>
    </div>
  );
}
`;

test('a module function building elements in statements, read as a child, is render-function code', async () => {
  const r = await vue(MARKED);
  assert.deepEqual(problems(r), []);
  assertAllCompile('vue', r.files);
  const out = file(r, 'List.vue');
  assert.match(out, /out\.push\(\s*h\(\s*'mark',\s*\{\s*key: i,\s*class: 'm',?\s*\},\s*\[text\.slice\(s, e\)\],?\s*\),?\s*\)/);
  assert.match(out, /const out: VNodeChild\[\] = \[\];/);
  assert.match(out, /<component :is="markupNodes\(marked\(/);
  assert.match(out, /function markupNodes\(value: VNodeChild\): VNode \{/);
  assert.doesNotMatch(out, /not converted/);
});

test('the same function also read by script code keeps its module-jsx error', async () => {
  const r = await vue(MARKED.replace("const [q, setQ] = useState('');", "const [q, setQ] = useState('');\n  const first = marked(items[0] ?? '', []);\n  void first;"));
  assert.ok(errors(r).includes('module-jsx'), problems(r).join('\n'));
});

test('an exported function keeps its module-jsx error', async () => {
  const r = await vue(MARKED.replace('function marked(', 'export function marked('));
  assert.ok(errors(r).includes('module-jsx'), problems(r).join('\n'));
});

test('a function that writes module state keeps its module-jsx error', async () => {
  const r = await vue(MARKED.replace('type Range = [number, number];', 'type Range = [number, number];\nlet calls = 0;').replace('if (!ranges.length) return text;', 'calls++;\n  if (!ranges.length) return text;'));
  assert.ok(errors(r).includes('module-jsx'), problems(r).join('\n'));
});

test('a function whose child may itself be markup keeps its module-jsx error', async () => {
  const r = await vue(MARKED.replace('function marked(text: string, ranges: Range[]) {', 'function marked(text: string, ranges: Range[], icon?: ReactNode) {').replace('if (at < text.length) out.push(text.slice(at));', 'if (at < text.length) out.push(<b>{icon}</b>);'));
  assert.ok(errors(r).includes('module-jsx'), problems(r).join('\n'));
});
