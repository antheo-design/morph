/**
 * Module-level markup in lowering (wave 2, V2):
 * - M6: an array whose entries are records holding markup (`[{ label, icon: <svg/> }]`, one entry or every entry) is
 *   data, not an element list: its markup becomes module markup values, as when one entry holds none.
 * - M3: `lowerModuleMarkup` lowers one JSX expression of module code, its enclosing function's names as plain reads.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as t from '@babel/types';
import { compile } from '../../src/index.js';
import { lowerModule, lowerModuleMarkup } from '../../src/ir/lower.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const lower = (code: string) => lowerModule(code, { file: '/virtual/Demo.tsx', importedHook: () => null });

const OPTIONS = `import type { ReactNode } from 'react';
export interface Option { label: string; icon: ReactNode }
export function Options({ options }: { options: Option[] }) {
  return <ul>{options.map((o) => <li key={o.label}>{o.icon}<span>{o.label}</span></li>)}</ul>;
}
`;

test('M6: a one-entry array of records holding markup is data, its markup a module value', () => {
  const mod = lower(`import { Options } from './Options';
const OPTIONS = [{ label: 'Bolt', icon: <svg viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg> }];
export default function Demo() {
  return <Options options={OPTIONS} />;
}
`);
  assert.equal(mod.moduleJsx.lists?.has('OPTIONS') ?? false, false);
  assert.deepEqual(mod.markupValues?.map((v) => v.name), ['optionsIcon']);
  assert.deepEqual(mod.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code), []);
});

test('M6: an array of elements is still an element list (`HAIR[i]`)', () => {
  const mod = lower(`const HAIR = [null, <path d="M0 0h2" />, <circle r={2} />];
export default function Demo({ i }: { i: number }) {
  return <svg>{HAIR[i % HAIR.length]}</svg>;
}
`);
  assert.equal(mod.moduleJsx.lists?.get('HAIR'), 3);
  assert.equal(mod.markupValues?.length ?? 0, 0);
});

async function compileDemo(demo: string, targets: WebTarget[]): Promise<Map<WebTarget, TargetResult>> {
  const proj = tempProject({ 'Options.tsx': OPTIONS, 'Demo.tsx': demo });
  try {
    const r = await compile(proj.file('Demo.tsx'), { targets });
    return new Map(r.targets.map((x) => [x.target as WebTarget, x]));
  } finally {
    proj.remove();
  }
}

test('M6: the receiver renders the one-entry table on Vue and Svelte, clean and type-checked', async () => {
  const out = await compileDemo(`import { Options } from './Options';
const OPTIONS = [{ label: 'Bolt', icon: <svg viewBox="0 0 8 8"><circle cx="4" cy="4" r="3" /></svg> }];
export default function Demo() {
  return <Options options={OPTIONS} />;
}
`, ['vue', 'svelte']);
  for (const [target, r] of out) {
    const loud = r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
    assert.deepEqual(loud, [], `${target} ${r.status}`);
    assertAllCompile(target, r.files);
    const demo = r.files.find((f) => /Demo\.(vue|svelte)$/.test(f.path))?.contents ?? '';
    assert.match(demo, /optionsIcon/);
  }
});

test('M3: lowerModuleMarkup lowers a helper body with its parameters as reads, in source order', () => {
  const code = `const SIZE = 16;
export function renderIcon(icon: string, label: string) {
  return <span title={label} style={{ width: SIZE }}><i className={icon} /></span>;
}
export default function Demo() { return <b>x</b>; }
`;
  const mod = lower(code);
  const fn = mod.moduleBody.flatMap((s) => (t.isExportNamedDeclaration(s) && t.isFunctionDeclaration(s.declaration) ? [s.declaration] : []))[0];
  assert.ok(fn);
  const ret = fn.body.body[0];
  assert.ok(t.isReturnStatement(ret) && ret.argument);
  const out = lowerModuleMarkup(mod, ret.argument, new Set(['icon', 'label']));
  assert.deepEqual(out.reads, ['label', 'icon']);
  assert.deepEqual(out.diagnostics, []);
  assert.equal(out.template.type, 'element');
  assert.ok(!out.moduleNames.includes('icon') && !out.moduleNames.includes('label'));
});

test('M3: a local shadowing a module element constant is a plain read, not the constant', () => {
  const mod = lower(`import { Options } from './Options';
const badge = <em>module</em>;
export function wrap(badge: string) {
  return <p>{badge}</p>;
}
export default function Demo() { return <Options options={[]} />; }
`);
  const fn = mod.moduleBody.flatMap((s) => (t.isExportNamedDeclaration(s) && t.isFunctionDeclaration(s.declaration) ? [s.declaration] : []))[0];
  const ret = fn?.body.body[0];
  assert.ok(t.isReturnStatement(ret) && ret.argument);
  const out = lowerModuleMarkup(mod, ret.argument, new Set(['badge']));
  assert.deepEqual(out.reads, ['badge']);
  assert.equal(JSON.stringify(out.template).includes('module'), false);
});
