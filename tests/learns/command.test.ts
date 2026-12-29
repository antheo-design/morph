import assert from 'node:assert/strict';
import { it } from 'node:test';
import { rulesFor, runLearn, runTeach, usedLines } from '../../src/cli/learn.js';
import { keepRule } from '../../src/learns/index.js';
import { tempProject } from '../helpers.js';
import { WRAPPED } from './rules.js';

it('learn prints the question when no provider is named, and convert finds the rules of the project', async () => {
  const project = tempProject({ 'src/Rows.tsx': 'export function Rows({ list }: { list: string[] }) { let row = <li>{list[0]}</li>; if (list.length > 1) row = <b title="secret">{row}</b>; return <ul>{row}</ul>; }\n', 'src/Fine.tsx': 'export const Fine = () => <p>fine</p>;\n' });
  try {
    const { lines, result } = await runLearn(project.file('src/Rows.tsx'), { say: () => {} });
    assert.equal(result.kept, null);
    assert.match(lines[0]!, /^The smallest piece Morph refuses, without anything of the project/);
    assert.match(lines.at(-1)!, /if \(name\d\.length > 1\) name\d = <b/);
    assert.doesNotMatch(lines.join('\n'), /secret/);
    assert.deepEqual((await runLearn(project.file('src/Fine.tsx'), { say: () => {} })).lines.map((l) => l.replace(/.*[\\/]/, '')), ['Fine.tsx is not refused: there is nothing to learn from it.']);
    keepRule(project.dir, WRAPPED);
    assert.deepEqual((await rulesFor(project.file('src/Rows.tsx'))).rules.map((r) => r.name), ['wrapped-if']);
    assert.deepEqual((await rulesFor(project.dir, true)).rules.map((r) => r.name), ['wrapped-if']);
  } finally {
    project.remove();
  }
  assert.deepEqual(usedLines([{ code: 'rule', severity: 'info', message: 'The learned rule a-b was used here: x', file: 'a.tsx', line: 3 }, { code: 'rule', severity: 'info', message: 'The learned rule a-b was used here: x', file: 'b.tsx', line: 9 }]), ['    learned rule a-b used at a.tsx:3, b.tsx:9']);
});

it('learn --rule judges a rule that is written already, and learn starts no command line of a vendor', async () => {
  const project = tempProject({
    'src/Rows.tsx': 'export function Rows({ list }: { list: string[] }) { let row = <li>{list[0]}</li>; if (list.length > 1) row = <b title="b">{row}</b>; return <ul>{row}</ul>; }\n',
    'wrong.json': JSON.stringify({ ...WRAPPED, to: WRAPPED.from }),
    'right.json': JSON.stringify(WRAPPED),
    'broken.json': '{ "name": ',
  });
  const teach = (rule: string): ReturnType<typeof runTeach> => runTeach(project.file('src/Rows.tsx'), project.file(rule), {});
  try {
    const wrong = await teach('wrong.json');
    assert.equal(wrong.result.path, null);
    assert.match(wrong.lines.join('\n'), /^Not kept: ./);
    await assert.rejects(teach('broken.json'), /is not valid JSON/);
    const right = await teach('right.json');
    assert.equal(right.result.path, '.morph/rules/wrapped-if.json');
    assert.match(right.lines.join('\n'), /vue: was refused, is now clean/);
    for (const provider of ['claude-cli', 'codex-cli', 'gemini-cli'] as const) await assert.rejects(runLearn(project.file('src/Rows.tsx'), { provider, say: () => {} }), /starts nobody's \w+ for them.*morph_learn/);
  } finally {
    project.remove();
  }
});
