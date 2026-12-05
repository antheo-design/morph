/**
 * A value a component computes from its props that React's types say may be an element (`const picture =
 * isPerState(art) ? art[state] : art`, rendered `{picture}`), on Angular: it holds a parent's markup as often as text,
 * so the input takes a template and the value renders through `ngTemplateOutlet` where it holds one, whether or not the
 * component tests elements with isValidElement. React's brand test `'$$typeof' in x` is an element test too. Where a
 * read cannot be followed, the value still prints as text, and that is said (a warning), never silent.
 * Each output is checked by the real Angular compiler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<TargetResult> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return ng;
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
const file = (ng: TargetResult, re: RegExp): string => ng.files.find((f) => re.test(f.path))?.contents ?? '';

async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

const LENS = `
import type { ReactNode } from 'react';
type Mood = 'good' | 'bad';
export interface LensProps {
  mood: Mood;
  /** One picture, or one for each mood. */
  art?: ReactNode | Partial<Record<Mood, ReactNode>>;
}
const isPerState = (art: LensProps['art']): art is Partial<Record<Mood, ReactNode>> =>
  !!art && typeof art === 'object' && !('$$typeof' in art) && !Array.isArray(art) && ['good', 'bad'].some((k) => k in art);
export function Lens({ mood, art }: LensProps) {
  const picture = isPerState(art) ? (art[mood] ?? art.good) : art;
  return <section>{picture && <div className="art">{picture}</div>}</section>;
}
`;

test('Angular: a derived value that may hold markup, told apart by a module function with React\'s brand test, renders a parent\'s markup as a template', async () => {
  const ng = await angular({
    'Lens.tsx': LENS,
    'Entry.tsx': `
import { Lens } from './Lens';
export default function Demo({ ink }: { ink: boolean }) {
  return <Lens mood="bad" art={ink ? { good: <b>good</b>, bad: <i>bad</i> } : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const lens = file(ng, /lens\.ts$/);
  const entry = file(ng, /entry\.ts$/);
  // the input and the module function's parameter take a template; the brand test is the template test
  const at = lens.indexOf('art = input<');
  const artInput = lens.slice(at, lens.indexOf('>();', at));
  assert.match(artInput, /\| TemplateRef<unknown>\n/);
  assert.match(artInput, /Partial<Record<Mood, [^>]*TemplateRef<unknown>>>/);
  // the type the function narrows to takes a template in each entry too
  assert.match(lens, /\): art is Partial<Record<Mood, [^>]*TemplateRef<unknown>>> =>/);
  assert.match(lens, /const isPerState = \(\s*art:[^)]*TemplateRef<unknown>/s);
  assert.match(lens, /!\(art instanceof TemplateRef\)/);
  assert.doesNotMatch(lens, /\$\$typeof/);
  assert.match(lens, /pictureTemplate\(\); as template\) \{\s*<ng-container \*ngTemplateOutlet="template" \/>/);
  // the parent: each piece is a template of its own markup, passed in the data
  assert.match(entry, /<ng-template #artGood>/);
  assert.match(entry, /<ng-template #artBad>/);
  await assertCompiles(ng);
});

test('Angular: a derived value that only carries a prop (`chosen ?? art`), with no element test at all, takes a template too', async () => {
  const ng = await angular({
    'Entry.tsx': `
import type { ReactNode } from 'react';
export default function Plan({ art, own, pick }: { art?: ReactNode; own?: ReactNode; pick: boolean }) {
  const picture = (pick ? own : undefined) ?? art;
  return <div>{picture ? <figure>{picture}</figure> : <p>none</p>}</div>;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const plan = file(ng, /entry\.ts$/);
  assert.match(plan, /art = input<[^>]*TemplateRef<unknown>>\(\)/);
  assert.match(plan, /own = input<[^>]*TemplateRef<unknown>>\(\)/);
  assert.match(plan, /\*ngTemplateOutlet="template"/);
  await assertCompiles(ng);
});

test('Angular: a derived value that may hold markup, read where a template cannot be followed, prints as text and says so (warning)', async () => {
  const ng = await angular({
    'Entry.tsx': `
import type { ReactNode } from 'react';
const describe = (art: ReactNode) => (typeof art === 'string' ? art.toUpperCase() : art);
export default function Tag({ art }: { art?: ReactNode }) {
  const picture = describe(art);
  return <span>{picture}</span>;
}
`,
  });
  const warned = loud(ng).filter((d) => d.startsWith('angular-markup-text:'));
  assert.equal(warned.length, 1, loud(ng).join('\n'));
  assert.equal(ng.status, 'partial');
  const tag = file(ng, /entry\.ts$/);
  assert.doesNotMatch(tag, /TemplateRef/);
  await assertCompiles(ng);
});

test('Angular: markup passed only while a test holds to a component that tells it apart itself is a template; its falsy-number branch of a compound value prints a number', async () => {
  const ng = await angular({
    'Task.tsx': `
import type { ReactNode } from 'react';
type Phase = 'run' | 'done';
const isPerPhase = (art: TaskProps['art']): art is Partial<Record<Phase, ReactNode>> =>
  !!art && typeof art === 'object' && !('$$typeof' in art) && !Array.isArray(art);
export interface TaskProps { phase: Phase; art?: ReactNode | Partial<Record<Phase, ReactNode>>; icon?: ReactNode }
export function Task({ phase, art, icon }: TaskProps) {
  const picture = isPerPhase(art) ? art[phase] : art;
  return (
    <section>
      {picture && <div className="art">{picture}</div>}
      {!picture && icon && <span className="icon">{icon}</span>}
    </section>
  );
}
`,
    'Entry.tsx': `
import { Task } from './Task';
export default function Demo({ ink }: { ink: boolean }) {
  return <Task phase="run" icon="*" art={ink ? <svg viewBox="0 0 4 4"><rect width="4" height="4" /></svg> : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const task = file(ng, /task\.ts$/);
  const entry = file(ng, /entry\.ts$/);
  assert.match(task, /pictureTemplate\(\); as template/);
  assert.match(task, /typeof \(!picture\(\) && icon\(\)\) === 'number'/);
  assert.match(entry, /<ng-template #artTemplate>/);
  assert.match(entry, /\[art\]="ink\(\) \? artTemplate : undefined"/);
  await assertCompiles(ng);
});
