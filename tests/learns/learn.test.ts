import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { keepRule, learn, loadRules, type RuleRequest } from '../../src/learns/index.js';
import { compileFile } from '../../src/pipeline.js';
import type { Target } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { PICKED, ROWS, WRAPPED, WRONG } from './rules.js';

const FILES = {
  'src/money.ts': 'export const money = (cents: number): string => `${(cents / 100).toFixed(2)} EUR`;\n',
  'src/Invoice.tsx': `import { useState } from 'react';
import { money } from './money';

interface Line { id: string; title: string; cents: number }

/** Secret plans for Acme. */
export function Invoice({ lines, customer }: { lines: Line[]; customer: string }) {
  const [open, setOpen] = useState(true);
  let total = <b className="total">{money(lines.length * 100)}</b>;
  if (lines.length > 1) total = <a href="#acme">{total} in all</a>;
  return (
    <section aria-label={customer}>
      <button onClick={() => setOpen(!open)}>{open ? 'Hide the Acme lines' : 'Show the Acme lines'}</button>
      {open && (
        <div className="grid">
          {lines.map((line) => <span key={line.id}>{line.title}</span>)}
          {total}
        </div>
      )}
    </section>
  );
}
`,
};
const targets: Target[] = ['vue', 'svelte', 'angular'];
const cacheOf = (dir: string): string => join(dir, 'cache');

describe('learning from a file that is refused', () => {
  it('asks about its smallest piece, refuses a wrong answer with the reason, and keeps a right one', async () => {
    const project = tempProject(FILES);
    try {
      const file = project.file('src/Invoice.tsx');
      const compile = { root: project.dir, targets, typecheck: false };
      const before = await compileFile(file, compile);
      assert.deepEqual(before.targets.map((x) => x.status), ['unsupported', 'unsupported', 'unsupported']);

      const asked: RuleRequest[] = [];
      const answers = ['I cannot.', JSON.stringify(WRONG.find((w) => w.rule.name === 'wrapped-other-way')!.rule), `Here it is:\n\`\`\`json\n${JSON.stringify(WRAPPED)}\n\`\`\``];
      const learned = await learn(file, { root: project.dir, targets, writer: (request) => Promise.resolve(answers[asked.push(request) - 1]!) });

      assert.equal(learned.kept?.path, '.morph/rules/wrapped-if.json');
      assert.deepEqual(learned.refused.map((r) => r.reason.replace(/:.*/s, '')), ['The answer is no JSON object', 'The two sides are not the same']);
      assert.match(asked[2]!.prompt, /Answer 2 was refused[^]*Why: The two sides are not the same/);
      // nothing that is the project's own is told to anybody
      const told = asked.map((a) => a.prompt.replace(/Answer \d was refused\.[^]*?Why: /g, '')).join('\n');
      assert.doesNotMatch(told, /Acme|Secret|Invoice|money|cents|customer|lines|total|EUR/i);
      assert.match(told, /if \(name\d+\.length > 1\) name\d+ = <a>\{name\d+\}<\/a>/);
      assert.ok(learned.piece!.code.split('\n').length < 16, learned.piece!.code);

      // from now on nobody is asked
      const { rules, problems } = await loadRules(project.dir, { cache: cacheOf(project.dir) });
      assert.deepEqual([rules.map((r) => r.name), problems], [['wrapped-if'], []]);
      const after = await compileFile(file, { ...compile, rules });
      assert.deepEqual(after.targets.map((x) => x.status), ['clean', 'clean', 'clean']);
      const notes = after.targets.map((x) => x.diagnostics.filter((d) => d.code === 'rule').map((d) => `${d.file}:${d.line}`));
      assert.deepEqual(notes, [['src/Invoice.tsx:9'], ['src/Invoice.tsx:9'], ['src/Invoice.tsx:9']]);
      assert.match(after.targets[0]!.files.find((f) => f.path.endsWith('Invoice.vue'))!.contents, /<a v-if="lines\.length > 1" href="#acme"\s*>/);
    } finally {
      project.remove();
    }
  });

  it('does not use a rule on a file that converts as it is', async () => {
    const project = tempProject({ 'src/Rows.tsx': 'export function Rows({ list }: { list: string[] }) { return <ul>{list.map((r) => { return [<li key="a">{r}</li>, <li key="b">b</li>]; })}</ul>; }\n' });
    try {
      const compile = { root: project.dir, targets, typecheck: false };
      const before = await compileFile(project.file('src/Rows.tsx'), compile);
      const after = await compileFile(project.file('src/Rows.tsx'), { ...compile, rules: [ROWS] });
      assert.deepEqual(after.targets.map((x) => [x.status, x.files, x.diagnostics]), before.targets.map((x) => ['clean', x.files, x.diagnostics]));
    } finally {
      project.remove();
    }
  });

  it('only makes the question when nobody is there to answer it, and nothing for a file that converts', async () => {
    const project = tempProject({ ...FILES, 'src/Fine.tsx': 'export function Fine() { return <p>fine</p>; }\n' });
    try {
      const question = await learn(project.file('src/Invoice.tsx'), { root: project.dir, targets });
      assert.equal(question.kept, null);
      assert.match(question.question!.prompt, /^Morph refuses this for Vue:/);
      const fine = await learn(project.file('src/Fine.tsx'), { root: project.dir, targets, writer: () => assert.fail('nobody is asked') });
      assert.deepEqual(fine, { piece: null, question: null, kept: null, refused: [] });
    } finally {
      project.remove();
    }
  });

  it('does not keep a right rule that is no help', async () => {
    const project = tempProject(FILES);
    try {
      const learned = await learn(project.file('src/Invoice.tsx'), { root: project.dir, targets, tries: 1, writer: () => Promise.resolve(JSON.stringify(PICKED)) });
      assert.deepEqual([learned.kept, learned.refused.map((r) => r.reason)], [null, ['It is right, but nothing in the file is like its "from".']]);
    } finally {
      project.remove();
    }
  });
});

describe('what is sent', () => {
  /** Refused markup, and beside it what nobody outside may read. */
  const SECRET = `const PLAN = /acme-\\d+/;
export function AcmeBilling({ acmeRow, paidAcme, chargeAcme }: { acmeRow: string; paidAcme: boolean; chargeAcme: (id: string, key: string) => void }) {
  let acmeLine = <b data-acme-tenant="t-991" onClick={(e) => chargeAcme((e.target as HTMLElement).id, 'sk-live-ACME-991')}>Owed by Müller 4111 {String(PLAN)}</b>;
  if (paidAcme) acmeLine = <a href="#acme">{acmeLine} {acmeRow}</a>;
  return <p>{acmeLine}</p>;
}
`;
  const rule = (to: string): string => JSON.stringify({ ...WRAPPED, name: 'wrapped-two', to });

  it('has nothing of the project in it, after a refusal either', async () => {
    const project = tempProject({ 'src/Billing.tsx': SECRET });
    try {
      const asked: string[] = [];
      const answers = ['No.', rule('const inside = $inner; const $x = $test ? inside : $wrapped(inside);'), rule(WRAPPED.from)];
      const learned = await learn(project.file('src/Billing.tsx'), { root: project.dir, targets: ['vue'], writer: ({ prompt }) => Promise.resolve(answers[asked.push(prompt) - 1]!) });
      assert.equal(asked.length, 3);
      assert.equal(learned.refused.length, 3);
      for (const prompt of asked) assert.doesNotMatch(prompt, /acme|billing|991|tenant|ller|4111|owed|sk-live/i);
    } finally {
      project.remove();
    }
  });

  it('names what the file is still refused for by its kind only', async () => {
    const files = {
      'src/Billing.tsx': `import { acmePlan } from './acme-plan-991';
export function AcmeRows({ acmeRows }: { acmeRows: string[] }) {
  let acmeLine = <li>{acmeRows[0]}</li>;
  if (acmeRows.length > 1) acmeLine = <b>{acmeLine} Owed</b>;
  return <ul title={acmePlan}>{acmeLine}</ul>;
}
`,
    };
    const project = tempProject(files);
    try {
      const asked: string[] = [];
      const learned = await learn(project.file('src/Billing.tsx'), { root: project.dir, targets: ['vue'], tries: 2, writer: ({ prompt }) => Promise.resolve([JSON.stringify(WRAPPED), 'No.'][asked.push(prompt) - 1]!) });
      assert.match(learned.refused[0]!.reason, /still refused: Could not resolve \.\/acme-plan-991/);
      assert.match(asked[1]!, /Why: It applies, but the file is still refused, with the error unresolved-import\./);
      for (const prompt of asked) assert.doesNotMatch(prompt, /acme|billing|99\d|owed|sk-live/i);
    } finally {
      project.remove();
    }
  });
});

describe('the rules of a project', () => {
  it('are proved again here, whatever their files say', async () => {
    const project = tempProject({});
    try {
      const folder = join(project.dir, '.morph/rules');
      keepRule(project.dir, ROWS);
      // a wrong rule that says it was proved, with a hash that fits
      keepRule(project.dir, WRONG.find((w) => w.rule.name === 'wrapped-other-way')!.rule);
      assert.match(readFileSync(join(folder, 'wrapped-other-way.json'), 'utf8'), /"verdict": "proved"/);
      writeFileSync(join(folder, 'broken.json'), '{');
      writeFileSync(join(folder, 'large.json'), `"${'x'.repeat(70_000)}"`);
      const { rules, problems } = await loadRules(project.dir, { cache: cacheOf(project.dir) });
      assert.deepEqual(rules.map((r) => r.name), ['rows-of-parts']);
      assert.deepEqual(problems.map((p) => [p.file, p.severity, /not used: (.{12})/.exec(p.message)?.[1]]), [
        ['.morph/rules/broken.json', 'warning', "Expected pro"],
        ['.morph/rules/large.json', 'warning', 'the file is '],
        ['.morph/rules/wrapped-other-way.json', 'warning', 'The two side'],
      ]);
    } finally {
      project.remove();
    }
  });

  it('do not write over each other', () => {
    const project = tempProject({});
    try {
      mkdirSync(join(project.dir, '.morph/rules'), { recursive: true });
      assert.equal(keepRule(project.dir, ROWS), '.morph/rules/rows-of-parts.json');
      assert.equal(keepRule(project.dir, { ...ROWS, why: 'said better' }), '.morph/rules/rows-of-parts.json');
      assert.equal(keepRule(project.dir, { ...PICKED, name: 'rows-of-parts' }), '.morph/rules/rows-of-parts-2.json');
    } finally {
      project.remove();
    }
  });
});
