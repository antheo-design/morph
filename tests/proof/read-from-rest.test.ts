import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileFile } from '../../src/pipeline.js';
import { proveFile } from '../../src/proof/index.js';
import type { WebTarget } from '../../src/types.js';
import { told } from './told.js';

/** A prop that React reads from its rest and the output takes by name is the same prop, and what is done with it is still compared. */
const made: string[] = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const folder = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'morph-rest-'));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
};

const REACT = `import { useState, type ComponentPropsWithoutRef } from 'react';
export default function Press({ tone, ...rest }: { tone: string } & ComponentPropsWithoutRef<'button'>) {
  const [n, setN] = useState(0);
  return <button {...rest} className={rest.disabled ? 'off' : tone} onClick={() => setN(n + 1)}>{n}</button>;
}
`;
const FILES: Record<'vue' | 'svelte', string> = { vue: 'Press.vue', svelte: 'Press.svelte' };

for (const target of ['vue', 'svelte'] as const) {
  test(`${target}: a prop read from the rest, and a handler written after it`, async () => {
    const dir = folder({ 'package.json': '{}', 'Press.tsx': REACT });
    const { targets } = await compileFile(join(dir, 'Press.tsx'), { root: dir, targets: [target as WebTarget], typecheck: false });
    const files = Object.fromEntries(targets[0]!.files.map((f) => [f.path, f.contents]));
    const main = files[FILES[target]]!;
    const prove = async (text: string): Promise<{ verdict: string; text: string }> => {
      const { reports, problem } = await proveFile(join(dir, 'Press.tsx'), target, { output: folder({ ...files, [FILES[target]]: text }) });
      assert.equal(reports.length, 1, problem ?? 'no report');
      return { verdict: reports[0]!.verdict, text: told(reports[0]!) };
    };
    const right = await prove(main);
    assert.equal(right.verdict, 'proved', `${right.text}\n${main}`);
    const wrong: Record<string, [string | RegExp, string]> = {
      'the other class': [/disabled \? 'off' : tone/, "disabled ? tone : 'off'"],
      'a prop that is not handed on': [/ (:disabled="disabled"|\{disabled\}|disabled=\{disabled\})/, ''],
    };
    for (const [what, [from, to]] of Object.entries(wrong)) {
      const text = main.replace(from, to);
      assert.notEqual(text, main, `${what}: nothing was changed\n${main}`);
      assert.notEqual((await prove(text)).verdict, 'proved', `${what} was not noticed\n${text}`);
    }
  });
}

/** The same in a component beside the one that is exported, which has a name of its own in Vue and Svelte. */
const HELPER = `import { useState, type ComponentPropsWithoutRef } from 'react';
function Guard({ children, ...props }: ComponentPropsWithoutRef<'button'>) {
  const [n, setN] = useState(0);
  return <button {...props} onClick={(e) => { setN(n + 1); if (n % 2) props.onClick?.(e); }}>{children} {n}</button>;
}
export default function Press() { const [m, setM] = useState(0); return <Guard title="t" onClick={() => setM(m + 1)}>{m}</Guard>; }
`;
const HANDLER: Record<WebTarget, [RegExp, string]> = { vue: [/n\w* % 2/, 'n.value > 5'], svelte: [/n\w* % 2/, 'n > 5'], angular: [/n\w* % 2/, 'this.n() > 5'] };

for (const target of ['vue', 'svelte', 'angular'] as const) {
  test(`${target}: a handler that calls the one in the rest is not called different`, async () => {
    const dir = folder({ 'package.json': '{}', 'Press.tsx': HELPER });
    const { targets } = await compileFile(join(dir, 'Press.tsx'), { root: dir, targets: [target], typecheck: false });
    const files = Object.fromEntries(targets[0]!.files.map((f) => [f.path, f.contents]));
    const prove = async (of: Record<string, string>): Promise<string[]> => {
      const { reports, problem } = await proveFile(join(dir, 'Press.tsx'), target, { output: folder(of) });
      assert.ok(reports.length, problem ?? 'no report');
      return reports.flatMap((r) => r.obligations.filter((o) => o.verdict === 'differs').map((o) => o.what));
    };
    assert.deepEqual(await prove(files), [], Object.values(files).join('\n'));
    const [from, to] = HANDLER[target];
    const wrong = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replace(from, to)]));
    assert.notDeepEqual(wrong, files, 'nothing was changed');
    assert.notDeepEqual(await prove(wrong), [], 'another condition was not noticed');
  });
}
