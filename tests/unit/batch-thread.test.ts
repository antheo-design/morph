/**
 * The thread a batch compiles in: kept from file to file (waste that is not collected yet is no reason to end it),
 * replaced once it holds a lot of memory, and a file that runs out of the memory a used thread has left is tried in a
 * new one before it is called a failure.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CompileThread } from '../../src/batch.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

const LABEL = 'export function Label({ text }: { text: string }) {\n  return <span className="label">{text}</span>;\n}\n';
const FILE_LIMIT = 120_000;

test('one thread serves file after file, until it holds more than it may', { timeout: 240_000 }, async () => {
  const p = tempProject({ 'Label.tsx': LABEL });
  const convert = async (thread: CompileThread): Promise<string[]> => {
    const contents: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await thread.compile(p.file('Label.tsx'), { targets: ['vue'], root: p.dir }, FILE_LIMIT);
      assert.equal(r.targets[0]?.status, 'clean');
      contents.push(...r.targets.flatMap((t) => t.files.map((f) => f.contents)));
    }
    await thread.close();
    return contents;
  };
  try {
    const kept = new CompileThread();
    const replaced = new CompileThread(undefined, 1);
    // the same output from a warm thread and from new ones
    assert.deepEqual(await convert(kept), await convert(replaced));
    assert.equal(kept.started, 1);
    assert.equal(replaced.started, 3);
  } finally {
    p.remove();
  }
});

test('a thread is kept while most of its memory is waste', { timeout: 240_000 }, async () => {
  // after these four about 600 MB are in use and under 300 are held (parsed libraries, and what the compilers keep)
  const thread = new CompileThread(undefined, 400);
  const root = join(PACKAGE_ROOT, 'benchmark');
  try {
    for (const name of ['accordion', 'dialog', 'select', 'tag-input']) {
      const r = await thread.compile(join(root, 'components', `${name}.tsx`), { targets: ['vue', 'svelte'], root }, FILE_LIMIT);
      assert.deepEqual(r.targets.map((t) => t.status), ['clean', 'clean']);
    }
    assert.equal(thread.started, 1);
  } finally {
    await thread.close();
  }
});

/** Compiles the file in a process of its own: a heap size given to this one by its command line would win over a thread's. */
function inProcess(nodeArgs: string[], heapMb: number, file: string, root: string): { status?: string; code?: string; message?: string; started: number } {
  const batch = new URL('../../src/batch.js', import.meta.url).href;
  const code = `
    const { CompileThread } = await import(${JSON.stringify(batch)});
    const thread = new CompileThread(${heapMb});
    const answer = await thread.compile(${JSON.stringify(file)}, { targets: ['vue'], root: ${JSON.stringify(root)} }, ${FILE_LIMIT}).then(
      (r) => ({ status: r.targets[0]?.status }),
      (e) => ({ code: e.code, message: e.message }),
    );
    await thread.close();
    process.stdout.write('ANSWER' + JSON.stringify({ ...answer, started: thread.started }));`;
  // (a script file, not --eval: a thread starts with its process's own flags)
  const script = join(root, 'compile.mjs');
  writeFileSync(script, code);
  const { NODE_OPTIONS: _none, ...env } = process.env;
  const out = execFileSync(process.execPath, [...nodeArgs, script], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('ANSWER') + 6)) as ReturnType<typeof inProcess>;
}

test('a file that runs out of its thread memory is compiled in a new thread, and the batch lives', { timeout: 240_000 }, () => {
  const p = tempProject({ 'Label.tsx': LABEL });
  try {
    assert.deepEqual(inProcess([], 40, p.file('Label.tsx'), p.dir), { status: 'clean', started: 2 });
    // where a thread of its own has not enough either, it is this file's failure, said plainly
    const refused = inProcess(['--max-old-space-size=100'], 40, p.file('Label.tsx'), p.dir);
    assert.equal(refused.code, 'compile-crash');
    assert.match(refused.message ?? '', /more memory than there is/);
    assert.equal(refused.started, 2);
  } finally {
    p.remove();
  }
});
