import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { editLines, runLive } from '../../src/cli/live.js';
import type { LiveEdit, LiveVersion } from '../../src/live/session.js';
import { tempProject } from '../helpers.js';

const CODE = `import { useState } from 'react';
export function Counter() {
  const [count, setCount] = useState(0);
  return <button onClick={() => setCount(count + 1)}>{count}</button>;
}
`;
const CLI = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..', 'src', 'cli.js');
const run = (...args: string[]): { code: number | null; error: string } => {
  const { status, stderr } = spawnSync(process.execPath, [CLI, 'live', ...args], { encoding: 'utf8', timeout: 60_000 });
  return { code: status, error: stderr };
};

describe('antheo-morph live', () => {
  it('says where the page is, then each edit, and ends when it is told to', async () => {
    const project = tempProject({ 'Counter.tsx': CODE });
    const lines: string[] = [];
    const ended = new AbortController();
    const until = async (said: RegExp): Promise<string> => {
      for (let i = 0; i < 1500; i++) {
        const line = lines.find((l) => said.test(l));
        if (line) return line;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`never said ${said}: ${lines.join('\n')}`);
    };
    const running = runLive(project.file('Counter.tsx'), { root: project.dir, say: (line) => void lines.push(line), signal: ended.signal });
    try {
      const url = /http:\S+/.exec(await until(/http:/))![0];
      assert.match(lines[0]!, /^Ready in \d+ ms$/);
      assert.equal((await fetch(url)).status, 200);
      writeFileSync(project.file('Counter.tsx'), CODE.replace('useState(0)', 'useState(5)'));
      assert.match(await until(/changed in/), /^React and Vue changed in \d+ ms\. Started anew: count$/);
      writeFileSync(project.file('Counter.tsx'), CODE.replace('return <', 'return <<'));
      await until(/^Not changed: /);
      ended.abort();
      await running;
      await assert.rejects(fetch(url), 'the server is gone');
    } finally {
      ended.abort();
      await running.catch(() => undefined);
      project.remove();
    }
  });

  it('says how to start the phone app also when the file had an error at first', async () => {
    const project = tempProject({ 'Counter.tsx': CODE.replace('return <', 'return <<') });
    const lines: string[] = [];
    const ended = new AbortController();
    const phone = project.file('phone');
    const free = createServer().listen(0, '127.0.0.1');
    await once(free, 'listening');
    const { port: phonePort } = free.address() as AddressInfo;
    await new Promise((resolve) => free.close(resolve));
    const running = runLive(project.file('Counter.tsx'), { root: project.dir, phone, phonePort, say: (line) => void lines.push(line), signal: ended.signal });
    const said = async (what: RegExp): Promise<void> => {
      for (let i = 0; i < 1500 && !lines.some((l) => what.test(l)); i++) await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(lines.some((l) => what.test(l)), `never said ${what}: ${lines.join('\n')}`);
    };
    try {
      await said(/http:/);
      assert.match(lines[0]!, /^Nothing to show yet: /);
      assert.ok(!lines.some((l) => /Start it:/.test(l)));
      writeFileSync(project.file('Counter.tsx'), CODE);
      await said(/Start it: cd .* && npm install && npx expo start/);
      assert.ok(existsSync(join(phone, 'src/component/Counter.tsx')));
      // and once only; a file that is missing leaves the app as it is
      writeFileSync(project.file('Counter.tsx'), CODE.replace("from 'react';", "from 'react';\nimport { gone } from './gone';").replace('{count}</', '{count}{gone}</'));
      await said(/Phone: Counter\.tsx: Could not resolve \.\/gone/);
      assert.doesNotMatch(readFileSync(join(phone, 'src/component/Counter.tsx'), 'utf8'), /gone/);
      assert.equal(lines.filter((l) => /Start it:/.test(l)).length, 1);
    } finally {
      ended.abort();
      await running.catch(() => undefined);
      project.remove();
    }
  });

  it('names what a version could not take', () => {
    const edit: LiveEdit = { number: 1, ms: 12, changed: ['react', 'vue'], anew: [], problem: null };
    const vue = { framework: 'vue', status: 'partial', problem: null, diagnostics: [{ severity: 'warning', code: 'x', message: 'The scroll is not kept.', file: 'A.tsx', line: 4 }, { severity: 'info', code: 'y', message: 'Fine.', file: 'A.tsx' }] } as unknown as LiveVersion;
    assert.deepStrictEqual(editLines(edit, [vue]), ['Ready in 12 ms', '  Vue: partial', '    The scroll is not kept. (A.tsx, line 4)']);
    assert.deepStrictEqual(editLines({ ...edit, number: 2, changed: [] }, []), ['Saved, and no version is different']);
  });

  it('refuses arguments it has no use for, by name', () => {
    assert.match(run('A.tsx', '--port', '99999').error, /--port takes a port from 1 to 65535, not "99999"/);
    assert.match(run('A.tsx', '--props', '[1]').error, /--props takes a JSON object/);
    assert.match(run('A.tsx', '--out', 'x').error, /--out applies to .*, not live/);
    assert.match(run('A.tsx', '--target', 'react-native').error, /Unknown value "react-native"/);
    const missing = run('A.tsx');
    assert.equal(missing.code, 1);
    assert.match(missing.error, /File not found: A\.tsx/);
  });
});
