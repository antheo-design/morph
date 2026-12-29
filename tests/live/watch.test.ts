import assert from 'node:assert/strict';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { FileWatch } from '../../src/live/watch.js';
import { tempProject } from '../helpers.js';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('watching the files of a component', () => {
  const ends: (() => void)[] = [];
  afterEach(() => ends.splice(0).forEach((end) => end()));

  /** `every`: how often it looks by itself; long, unless the test is about that. */
  function watched(names: string[], every = 60_000): { file: (name: string) => string; seen: string[][]; watch: FileWatch; until: (count: number) => Promise<void> } {
    const project = tempProject(Object.fromEntries(['A.tsx', 'B.tsx', 'other.txt'].map((name) => [name, `${name} 1`])));
    const seen: string[][] = [];
    const watch = new FileWatch((files) => void seen.push(files.map((file) => basename(file)).sort()), 15, every);
    watch.set(names.map(project.file));
    ends.push(() => (watch.close(), project.remove()));
    const until = async (count: number): Promise<void> => {
      for (let i = 0; i < 100 && seen.length < count; i++) await sleep(20);
      assert.equal(seen.length, count, JSON.stringify(seen));
    };
    return { file: project.file, seen, watch, until };
  }

  it('tells of an edit, of several together once, and of nothing else', async () => {
    const { file, seen, until } = watched(['A.tsx', 'B.tsx']);
    await sleep(50);
    writeFileSync(file('A.tsx'), 'A 2');
    await until(1);
    writeFileSync(file('A.tsx'), 'A 3');
    writeFileSync(file('B.tsx'), 'B 3');
    await until(2);
    writeFileSync(file('other.txt'), 'x');
    await sleep(200);
    assert.deepStrictEqual(seen, [['A.tsx'], ['A.tsx', 'B.tsx']]);
  });

  it('follows a file that is replaced, as many editors save', async () => {
    const { file, until } = watched(['A.tsx']);
    for (const text of ['A 2', 'A 3']) {
      writeFileSync(file('A.tsx.tmp'), text);
      renameSync(file('A.tsx.tmp'), file('A.tsx'));
      await until(text === 'A 2' ? 1 : 2);
      await sleep(60);
    }
  });

  it('waits for a file that is emptied first and written then', async () => {
    const { file, seen, until } = watched(['A.tsx']);
    await sleep(50);
    writeFileSync(file('A.tsx'), '');
    await sleep(40);
    assert.deepStrictEqual(seen, []);
    writeFileSync(file('A.tsx'), 'A 2');
    await until(1);
    // one that stays empty is believed in the end
    writeFileSync(file('A.tsx'), '');
    await until(2);
  });

  it('tells of a file that goes and comes', async () => {
    const { file, until } = watched(['A.tsx']);
    rmSync(file('A.tsx'));
    await until(1);
    writeFileSync(file('A.tsx'), 'back');
    await until(2);
  });

  it('looks by itself where the system says nothing', async () => {
    const { file, watch, until } = watched(['A.tsx'], 40);
    for (const watcher of (watch as unknown as { folders: Map<string, { close: () => void } | null> }).folders.values()) watcher?.close();
    writeFileSync(file('A.tsx'), 'A 2');
    await until(1);
  });

  it('takes other files, and nothing once it is closed', async () => {
    const { file, seen, watch, until } = watched(['A.tsx']);
    watch.set([file('B.tsx')]);
    await sleep(50);
    writeFileSync(file('A.tsx'), 'A 2');
    writeFileSync(file('B.tsx'), 'B 2');
    await until(1);
    assert.deepStrictEqual(seen, [['B.tsx']]);
    watch.close();
    writeFileSync(file('B.tsx'), 'B 3');
    await sleep(150);
    assert.equal(seen.length, 1);
  });
});
