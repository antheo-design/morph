import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ConvertOutcome } from '../../src/browser.js';
import type { Target, TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * The bundle the playground runs, made by its own script and run here: Node's modules are swapped for shims in it, so a
 * writer that starts to use one more of them fails here and not on the page.
 */

let folder = '';
let convertSource: (files: Record<string, string>, entry: string, targets: readonly Target[]) => Promise<ConvertOutcome>;

before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'morph-browser-build-'));
  const file = join(folder, 'convert.mjs');
  execFileSync(process.execPath, [join(PACKAGE_ROOT, 'scripts', 'build-browser.mjs'), '--esm-only', file], { stdio: ['ignore', 'ignore', 'inherit'] });
  ({ convertSource } = await import(pathToFileURL(file).href));
});
after(() => rmSync(folder, { recursive: true, force: true }));

async function convert(files: Record<string, string>, target: Target): Promise<TargetResult> {
  const outcome = await convertSource(files, Object.keys(files)[0] ?? '', [target]);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const [result] = outcome.result.targets;
  assert.ok(result);
  return result;
}
const textOf = (result: TargetResult, name: string): string => result.files.find((f) => f.path.endsWith(name))?.contents ?? '';

const CARD = `
import { useState } from 'react';
export function Card({ title }: { title: string }) {
  const [on, setOn] = useState(false);
  return <div className="rounded-xl bg-zinc-900 p-4"><button className={on ? 'px-3 bg-red-500' : 'px-3'} onClick={() => setOn(!on)}>{title}</button></div>;
}`;

test('every target is written in the browser build', async () => {
  for (const target of ['vue', 'svelte', 'angular'] as const) assert.equal((await convert({ 'src/Card.tsx': CARD }, target)).status, 'clean', target);
});

test('React Native output has the styles of its Tailwind classes, and says that its types were not checked', async () => {
  const result = await convert({ 'src/Card.tsx': CARD }, 'react-native');
  const code = textOf(result, 'Card.tsx');
  assert.match(code, /padding: 16,\s+borderRadius: 12,\s+backgroundColor: '#18181b'/);
  assert.match(code, /paddingHorizontal: 12/);
  assert.deepEqual(result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['rn-not-type-checked']);
});

test("the project's own theme counts, and a configuration file, which is code, is not run", async () => {
  const theme = '@import "tailwindcss";\n@config "../tailwind.config.js";\n@theme { --color-brand: #ff0044; }';
  const result = await convert({ 'src/Tag.tsx': 'export const Tag = () => <p className="text-brand p-2">x</p>;', 'src/index.css': theme, 'tailwind.config.js': 'globalThis.morphRan = true; module.exports = {};' }, 'react-native');
  assert.match(textOf(result, 'Tag.tsx'), /color: '#ff0044'/);
  assert.ok(result.diagnostics.some((d) => d.severity === 'warning' && d.message.includes('tailwind.config.js could not be loaded: it is code')), JSON.stringify(result.diagnostics));
  assert.equal(Reflect.get(globalThis, 'morphRan'), undefined);
});

test('what only a web view could show is an error with its place, for the build cannot write one', async () => {
  const chart = "import { LineChart, Line } from 'recharts';\nexport const Chart = ({ data }: { data: { x: number }[] }) => <LineChart data={data}><Line dataKey=\"x\" /></LineChart>;";
  const result = await convert({ 'src/Chart.tsx': chart }, 'react-native');
  assert.equal(result.status, 'unsupported');
  assert.ok(result.diagnostics.some((d) => d.severity === 'error' && d.message.includes('recharts')), JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some((d) => d.code === 'no-web-view'));
});
