import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import type { CompileResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { plainly as angularly, playAngular } from '../readers/angular/beside.js';
import { NO_PAGE } from '../readers/page.js';
import { firstDifference, load, play } from '../readers/side-by-side.js';
import { playSvelte, plainly as sveltely } from '../readers/svelte/beside.js';
import { playVue, plainly as vuely } from '../readers/vue/beside.js';

/**
 * A memo is worked out again when its list changes and for nothing else. `next()` counts how often it was, so an answer
 * that was made again, or was not, is seen.
 */
const memo = (code: string, more = ''): string => `import { useMemo, useState } from 'react';
let made = 0;
const next = (): number => { made += 1; return made; };
${more}export default function T({ words }: { words: string[] }) {
  const [round, setRound] = useState(0);
  const [other, setOther] = useState(0);
  ${code}
  return <div><button onClick={() => setRound(round + 1)}>round {round}</button><button onClick={() => setOther(other + 1)}>other {other}</button><p>{shown}</p></div>;
}
`;
const PROPS = { words: ['a', 'b'] };

const MEMOS: Record<string, string> = {
  'a list that holds what is not read': memo('const shown = useMemo(() => next(), [round]);'),
  'the same in a block': memo('const shown = useMemo(() => { const n = next(); return "no. " + n; }, [round]);'),
  'the same, taken apart': memo('const { n: shown } = useMemo(() => ({ n: next() }), [round]);'),
  'an empty list, and state it reads': memo('const shown = useMemo(() => next() + " in " + round, []);'),
  'an empty list, and state it reads in a block': memo('const shown = useMemo(() => { const n = next(); return n + " in " + round + words.join(); }, []);'),
  'an empty list that reads nothing': memo('const shown = useMemo(() => next(), []);'),
  'a list that holds what a function reads': memo('const tell = () => other + 1;\n  const shown = useMemo(() => tell() + " " + next(), [other, round]);'),
  'an empty list around an instance with private parts': memo('const made = useMemo(() => new Count(words.length + round), []);\n  const shown = made.read() + other;', 'class Count {\n  #n: number;\n  constructor(n: number) { this.#n = n; }\n  read(): number { return this.#n; }\n}\n'),
  'a list that holds all that is read of an object': memo('const user = { id: round, seen: other };\n  const at = useMemo(() => next(), [round]);\n  const shown = useMemo(() => user.id + ":" + at, [user.id, at]);'),
  'a list with a value worked out from what is read': memo('const twice = round * 2;\n  const shown = useMemo(() => round + ":" + next(), [twice]);'),
};

async function converted(code: string): Promise<CompileResult> {
  const project = tempProject({ 'T.tsx': code });
  try {
    return await compileFile(project.file('T.tsx'), { root: project.dir, targets: ['vue', 'svelte', 'angular'], typecheck: false });
  } finally {
    project.remove();
  }
}
const SIDES = {
  vue: { main: 'T.vue', run: playVue, plainly: vuely },
  svelte: { main: 'T.svelte', run: playSvelte, plainly: sveltely },
  angular: { main: 't.ts', run: playAngular, plainly: angularly },
} as const;

describe('a memo follows its list', () => {
  for (const [name, code] of Object.entries(MEMOS)) {
    it(name, { skip: NO_PAGE }, async () => {
      const { targets } = await converted(code);
      const inReact = await play((await load(code, 'T.tsx', null)).default, PROPS, 12);
      for (const x of targets) {
        assert.deepEqual(x.diagnostics, [], x.target);
        assert.equal(x.validated, true, x.target);
        const files = Object.fromEntries(x.files.map((f) => [f.path, f.contents]));
        const { main, run, plainly } = SIDES[x.target as keyof typeof SIDES];
        const apart = firstDifference(plainly(inReact), plainly(await run({ files, main, props: PROPS, actions: 12 })));
        assert.equal(apart, null, `${x.target} ${JSON.stringify(apart, null, 1)}\n${files[main]}`);
      }
    });
  }

  it('one whose list holds all it reads stays a plain computed value', async () => {
    const [vue] = (await converted(memo('const shown = useMemo(() => words.filter((w) => w.length > round).join(), [words, round]);'))).targets;
    assert.match(vue!.files.map((f) => f.contents).join('\n'), /const shown = computed\(\(\) => words\.filter\(/);
  });

  it('says so where the list holds a part of what is read', async () => {
    for (const x of (await converted(memo('const shown = useMemo(() => next() + round + other, [round]);'))).targets) {
      const said = x.diagnostics.filter((d) => d.code === 'memo-list');
      assert.deepEqual(said.map((d) => [d.severity, d.line]), [['warning', 7]], x.target);
      assert.match(said[0]!.message, /does not hold other, which it reads/);
    }
  });

  it('says so where the list holds one member of what is read', async () => {
    const said = async (code: string): Promise<[string, string][]> => (await converted(memo(code))).targets.flatMap((x) => x.diagnostics.map((d): [string, string] => [x.target, `${d.code} ${/does not hold (.*?), which/.exec(d.message)?.[1]}`]));
    const each = (text: string): [string, string][] => ['vue', 'svelte', 'angular'].map((target) => [target, text]);
    assert.deepEqual(await said('const shown = useMemo(() => words.join("-"), [words.length]);'), each('memo-list words'));
    assert.deepEqual(await said('const [user] = useState({ id: 1, seen: 0 });\n  const shown = useMemo(() => user.id + user.seen, [user.id]);'), each('memo-list user.seen'));
    // all that is read is in the list, or it is only asked whether it is there
    assert.deepEqual(await said('const shown = useMemo(() => "no. " + words.length, [words.length]);'), []);
    assert.deepEqual(await said('const [user] = useState<{ name: string } | null>(null);\n  const shown = useMemo(() => (user ? user.name : "nobody"), [user?.name]);'), []);
    assert.deepEqual(await said('const [user] = useState({ name: "bob" });\n  const shown = useMemo(() => user.name.toUpperCase() + user.name.length, [user.name]);'), []);
  });

  it('says so where markup that is kept holds a value that is another one each time', async () => {
    const places = memo('const shown = useMemo(() => [1, 2].map((x) => <i key={x} style={{ left: place() }} />), []);', 'const place = (): number => Math.random() * 100;\n');
    for (const x of (await converted(places)).targets) assert.deepEqual(x.diagnostics.map((d) => [d.code, d.severity, d.line]), [['memo-markup', 'warning', 8]], x.target);
    const same = memo('const shown = useMemo(() => [1, 2].map((x) => <i key={x} style={{ left: x * 100 }} />), []);');
    for (const x of (await converted(same)).targets) assert.deepEqual(x.diagnostics, [], x.target);
  });
});
