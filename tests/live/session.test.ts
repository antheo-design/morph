import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { LiveSession, type LiveVersion } from '../../src/live/session.js';
import { tempProject } from '../helpers.js';

const COUNTER = `import { useState } from 'react';
import { Label } from './Label';
export function Counter({ step = 1 }: { step?: number }) {
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  return <div className="p-4 text-red-600"><button onClick={() => setCount(count + step)}>{count}</button>{open && <Label text="hi" />}<i onClick={() => setOpen(!open)} /></div>;
}
`;
const LABEL = `export function Label({ text }: { text: string }) { return <b>{text}</b>; }\n`;

describe('live session', () => {
  it('follows edits: what changed, what starts anew, what is wrong', async () => {
    const project = tempProject({ 'Counter.tsx': COUNTER, 'Label.tsx': LABEL });
    const ready: LiveVersion['framework'][] = [];
    const session = new LiveSession(project.file('Counter.tsx'), { targets: ['react', 'vue'], root: project.dir, ready: (v) => void ready.push(v.framework) });
    try {
      const first = await session.update();
      assert.deepStrictEqual([first.number, first.problem, [...first.changed].sort(), first.anew], [1, null, ['react', 'vue'], []]);
      assert.deepStrictEqual([...ready].sort(), ['react', 'vue']);
      assert.equal(session.name, 'Counter');
      assert.deepStrictEqual([...session.files].sort(), [project.file('Counter.tsx'), project.file('Label.tsx')].sort());
      const at = (framework: 'react' | 'vue'): LiveVersion => session.versions.get(framework)!;
      for (const framework of ['react', 'vue'] as const) {
        assert.equal(at(framework).version, 1);
        assert.match(at(framework).js, /morphFrame/);
        assert.match(at(framework).css, /\.text-red-600/);
      }
      assert.ok(at('vue').files.some((f) => f.path.endsWith('Counter.vue')));
      assert.ok(!at('vue').files.some((f) => f.contents.includes('capsule')), 'the files people get hold nothing of Live');

      // the same text again: nothing to do
      writeFileSync(project.file('Counter.tsx'), COUNTER);
      assert.deepStrictEqual((await session.update()).changed, []);

      // a first value was edited: only that state starts anew
      writeFileSync(project.file('Counter.tsx'), COUNTER.replace('useState(0)', 'useState(5)'));
      const second = await session.update();
      assert.deepStrictEqual([[...second.changed].sort(), second.anew], [['react', 'vue'], ['Counter/count']]);
      assert.equal(at('vue').version, 2);

      // another file of the component
      writeFileSync(project.file('Label.tsx'), LABEL.replace('<b>', '<b title="new">'));
      const third = await session.update();
      assert.deepStrictEqual([[...third.changed].sort(), third.anew], [['react', 'vue'], []]);
      assert.match(at('vue').js, /title: "new"/);

      // half an edit: every version stays as it was, and says why
      writeFileSync(project.file('Counter.tsx'), COUNTER.replace('return <div', 'return <div <'));
      const broken = await session.update();
      assert.equal(broken.problem, 'Counter.tsx, line 6: Unexpected token (column 15)');
      assert.deepStrictEqual([broken.changed, at('react').version, at('react').problem], [[], 3, broken.problem]);
      writeFileSync(project.file('Counter.tsx'), COUNTER);
      const mended = await session.update();
      assert.deepStrictEqual([mended.problem, at('react').problem, at('vue').problem], [null, null, null]);
    } finally {
      await session.close();
      project.remove();
    }
  });

  it('keeps a framework that cannot follow an edit as it was, and the others go on', async () => {
    const project = tempProject({ 'Counter.tsx': COUNTER, 'Label.tsx': LABEL });
    const session = new LiveSession(project.file('Counter.tsx'), { targets: ['react', 'vue'], root: project.dir });
    try {
      await session.update();
      // a package the project does not have: React's own version needs it, and Vue is shown without it
      writeFileSync(project.file('Counter.tsx'), `import { Switch } from '@base-ui/react/switch';\nexport function Counter() { return <Switch.Root><Switch.Thumb /></Switch.Root>; }\n`);
      await session.update();
      const [react, vue] = [session.versions.get('react'), session.versions.get('vue')];
      assert.deepEqual([react?.version, react?.problem], [1, 'The project has no @base-ui/react/switch: install it to see this version.']);
      assert.deepEqual([vue?.version, vue?.status], [2, 'unsupported']);
    } finally {
      await session.close();
      project.remove();
    }
  });

  it('keeps every version while a file the component names is missing or half written, and waits for that file', async () => {
    const project = tempProject({ 'Counter.tsx': COUNTER, 'Label.tsx': LABEL, 'Broken.tsx': 'export function Broken() { return <p; }\n' });
    const session = new LiveSession(project.file('Counter.tsx'), { targets: ['react', 'vue', 'svelte'], root: project.dir });
    const all = (): [number, string | null][] => ['react', 'vue', 'svelte'].map((f) => session.versions.get(f as 'react')!).map((v) => [v.version, v.problem]);
    const using = (name: string): string => COUNTER.replace("from './Label';", `from './Label';\nimport { ${name} } from './${name}';`).replace('{count}</button>', `{count}</button><${name} />`);
    try {
      await session.update();
      assert.deepStrictEqual(all(), [[1, null], [1, null], [1, null]]);
      for (const name of ['Broken', 'Part']) {
        writeFileSync(project.file('Counter.tsx'), using(name));
        assert.deepStrictEqual((await session.update()).changed, []);
        for (const [version, problem] of all()) assert.ok(version === 1 && problem?.includes(name) && !problem.includes(project.dir), `${version}: ${problem}`);
        assert.doesNotMatch(session.versions.get('vue')!.js, /Broken|Part/);
        assert.ok(session.files.includes(project.file(`${name}.tsx`)), `${name}.tsx is one of ${session.files.join(', ')}`);
      }
      assert.match(session.versions.get('vue')!.problem!, /^Counter\.tsx: Could not resolve \.\/Part\./);
      writeFileSync(project.file('Part.tsx'), 'export function Part() { return <em>now</em>; }\n');
      assert.deepStrictEqual([...(await session.update()).changed].sort(), ['react', 'svelte', 'vue']);
      assert.deepStrictEqual(all(), [[2, null], [2, null], [2, null]]);
      // a file it was made of already
      writeFileSync(project.file('Part.tsx'), 'export function Part() { return <em>now</em; }\n');
      await session.update();
      assert.ok(all().every(([version, problem]) => version === 2 && problem !== null));
      assert.ok(session.files.includes(project.file('Part.tsx')));
    } finally {
      await session.close();
      project.remove();
    }
  });

  it('names in every version what none of them can hand on', async () => {
    const project = tempProject({ 'Counter.tsx': COUNTER.replace("from './Label';", "from './Label';\nlet presses = 0;").replace('onClick={() => ', 'onClick={() => ++presses && '), 'Label.tsx': LABEL });
    const session = new LiveSession(project.file('Counter.tsx'), { targets: ['react', 'vue', 'svelte'], root: project.dir });
    try {
      await session.update();
      const presses = { owner: 'Counter.tsx', name: 'presses', why: 'it is a variable of the file and no state of a component, so every version has its own' };
      for (const framework of ['react', 'vue', 'svelte'] as const) assert.deepStrictEqual(session.versions.get(framework)?.staying, [presses], framework);
    } finally {
      await session.close();
      project.remove();
    }
  });

  it('follows style sheets and data too', async () => {
    const project = tempProject({ 'Box.tsx': "import './box.css';\nimport words from './words.json';\nexport function Box() { return <p className=\"box\">{words.hi}</p>; }\n", 'box.css': '.box { color: teal; }\n', 'words.json': '{ "hi": "hello" }\n' });
    const session = new LiveSession(project.file('Box.tsx'), { targets: ['react', 'vue'], root: project.dir });
    try {
      await session.update();
      assert.deepStrictEqual([...session.files].sort(), ['Box.tsx', 'box.css', 'words.json'].map(project.file).sort());
      writeFileSync(project.file('box.css'), '.box { color: tomato; }\n');
      assert.deepStrictEqual([...(await session.update()).changed].sort(), ['react', 'vue']);
      assert.match(session.versions.get('vue')!.css, /tomato/);
    } finally {
      await session.close();
      project.remove();
    }
  });

  it('does edits that come while it works once more, not once each', async () => {
    const project = tempProject({ 'Counter.tsx': COUNTER, 'Label.tsx': LABEL });
    const session = new LiveSession(project.file('Counter.tsx'), { targets: ['react'], root: project.dir });
    try {
      const first = session.update();
      const more = [session.update(), session.update(), session.update()];
      assert.equal((await first).number, 1);
      assert.deepStrictEqual((await Promise.all(more)).map((e) => e.number), [2, 2, 2]);
    } finally {
      await session.close();
      project.remove();
    }
  });

  it('leaves nothing behind', async () => {
    const project = tempProject({ 'Counter.tsx': COUNTER, 'Label.tsx': LABEL });
    const session = new LiveSession(project.file('Counter.tsx'), { targets: ['vue'], root: project.dir });
    await session.update();
    const { dir } = (session as unknown as { folder: { dir: string } }).folder;
    assert.ok(existsSync(dir));
    await session.close();
    assert.ok(!existsSync(dir));
    assert.equal((await session.update()).problem, 'Live is closed.');
    project.remove();
  });
});
