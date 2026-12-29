/**
 * Markup a parent holds as a value and a child renders, on Angular: each shape the emitter prints as a template
 * (`<ng-template>` read through a `TemplateRef` input and rendered with `ngTemplateOutlet`), each checked by the real
 * Angular compiler, and the shapes it still refuses keep a precise error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<{ ng: TargetResult; src: (path: string) => string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'] });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, src: (path) => ng.files.find((f) => f.path === path)?.contents ?? '' };
  } finally {
    p.remove();
  }
}

const loud = (ng: TargetResult): string[] => ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);

async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

const CARD = `
import type { ReactNode } from 'react';
export function Card({ title, art, icon }: { title: string; art?: ReactNode; icon?: ReactNode }) {
  return (
    <section>
      {art && <div className="art">{art}</div>}
      <header>
        {!art && icon && <span className="icon">{icon}</span>}
        <h2>{title}</h2>
      </header>
    </section>
  );
}
`;

test('Angular: a node prop tested for presence beside another value (`!art && icon`) takes the template a parent passes under a test', async () => {
  const { ng, src } = await angular({
    'Card.tsx': CARD,
    'Entry.tsx': `
import { Card } from './Card';
export default function Demo({ ink }: { ink: boolean }) {
  return <Card title="Hi" art={ink ? <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg> : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const card = ng.files.find((f) => /card\.ts$/.test(f.path))?.contents ?? '';
  const entry = ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? src('entry.ts');
  // the child: the input takes a template, rendered where the prop goes; the falsy-number test reads only presence
  assert.match(card, /art = input<[^>]*TemplateRef<unknown>>\(\)/);
  assert.match(card, /\*ngTemplateOutlet="template"/);
  assert.match(card, /typeof \(!art\(\) && icon\(\)\) === 'number'/);
  // the parent: the markup is a template, passed only while the test holds
  assert.match(entry, /<ng-template #artTemplate>/);
  assert.match(entry, /\[art\]="ink\(\) \? artTemplate : undefined"/);
  await assertCompiles(ng);
});

const PICTURE = `
import { isValidElement, type ReactNode } from 'react';
type Step = 'list' | 'created';
export function Panel({ art, step }: { art?: ReactNode | Partial<Record<Step, ReactNode>>; step: Step }) {
  const picture =
    art && typeof art === 'object' && !isValidElement(art) && !Array.isArray(art)
      ? (art as Partial<Record<Step, ReactNode>>)[step]
      : (art as ReactNode);
  return (
    <section>
      {picture && <div className="art">{picture}</div>}
      <p>{step}</p>
    </section>
  );
}
`;

test('Angular: a component that tells markup apart with isValidElement takes templates: instanceof TemplateRef, rendered with the outlet', async () => {
  const { ng } = await angular({ 'Entry.tsx': PICTURE });
  assert.deepEqual(loud(ng), []);
  const out = ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';
  // React's element test is the template test; ReactNode in the prop and in the casts also takes a template
  assert.match(out, /!\(art instanceof TemplateRef\)/);
  assert.match(out, /Partial<Record<Step, string \| number \| boolean \| null \| undefined \| TemplateRef<unknown>>>/);
  assert.doesNotMatch(out, /isValidElement/);
  // the value is rendered as its template where it holds one, else as text; the falsy-number branch prints the number
  assert.match(out, /@if \(pictureTemplate\(\); as template\) \{\s*<ng-container \*ngTemplateOutlet="template" \/>\s*\} @else \{\s*\{\{ picture\(\) \}\}\s*\}/);
  assert.match(out, /typeof picture\(\) === 'number'\) \{\s*\{\{ picture\(\) \}\}/);
  assert.match(out, /changeDetection: ChangeDetectionStrategy\.OnPush/);
  await assertCompiles(ng);
});

test('Angular: a component that hands a value that may hold markup to a callback keeps the element-test warning, with the line', async () => {
  const { ng } = await angular({
    'Entry.tsx': `
import { isValidElement, type ReactNode } from 'react';
type Step = 'a' | 'b';
export function Panel({ art, steps }: { art?: ReactNode | Partial<Record<Step, ReactNode>>; steps: Step[] }) {
  const pictures = art && typeof art === 'object' && !isValidElement(art) && !Array.isArray(art) ? (art as Partial<Record<Step, ReactNode>>) : null;
  const picture = pictures ? steps.map((s) => pictures[s]).find(Boolean) : (art as ReactNode);
  return <section>{picture}</section>;
}
`,
  });
  assert.ok(loud(ng).some((m) => /^react-element-test: .*the test is false .*a template in its place cannot be followed: a value that may hold markup is used at line 6/.test(m)), loud(ng).join('\n'));
  await assertCompiles(ng);
});

// (needs for-ir.md section 33 applied: pipeline.ts no longer empties ComponentIR.markupValues for Angular)
test('Angular: markup held in a prop\'s data is an <ng-template> of the parent, read by name, when the receiver tells markup apart', async () => {
  const { ng } = await angular({
    'Panel.tsx': PICTURE,
    'Entry.tsx': `
import { Panel } from './Panel';
export default function Demo({ ink = true, done = false }: { ink?: boolean; done?: boolean }) {
  const draw = (label: string) => <svg viewBox="0 0 10 10" aria-label={label}><circle cx="5" cy="5" r="4" /></svg>;
  return <Panel step={done ? 'created' : 'list'} art={ink ? { list: draw('list'), created: <b>done</b> } : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const out = ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';
  const names = /\[art\]="ink\(\) \? \{ list: (\w+), created: (\w+) \} : undefined"/.exec(out);
  assert.ok(names, out);
  const [, list = '', created = ''] = names;
  assert.match(out, new RegExp(`<ng-template #${list}>\\s*<svg viewBox="0 0 10 10" aria-label="list">`));
  assert.match(out, new RegExp(`<ng-template #${created}>\\s*<b>done</b>\\s*</ng-template>`));
  assert.doesNotMatch(out, /viewChild/);
  await assertCompiles(ng);
});

test('Angular: markup held in a prop\'s data for a receiver that does not tell markup apart keeps a precise jsx-in-expression error', async () => {
  const { ng } = await angular({
    'Panel.tsx': `
import type { ReactNode } from 'react';
type Step = 'list' | 'created';
export function Panel({ art, step }: { art?: Partial<Record<Step, ReactNode>>; step: Step }) {
  return <section>{art?.[step]}</section>;
}
`,
    'Entry.tsx': `
import { Panel } from './Panel';
export default function Demo({ ink = true }: { ink?: boolean }) {
  return <Panel step="list" art={ink ? { list: <i>a</i>, created: <b>b</b> } : undefined} />;
}
`,
  });
  assert.ok(
    loud(ng).some((m) => /^jsx-in-expression: Demo passes data holding markup \(.+\): .*<Panel> renders art as text, not as a template \(Panel does not tell markup apart \(no isValidElement test\)\)\. Not converted/.test(m)),
    loud(ng).join('\n'),
  );
  await assertCompiles(ng);
});

test('Angular: a node prop whose value the child prints beside another (`{art || icon}`) draws the one there is, a template or not', async () => {
  const { ng } = await angular({
    'Card.tsx': `
import type { ReactNode } from 'react';
export function Card({ art, icon }: { art?: ReactNode; icon?: ReactNode }) {
  return <section>{art || icon}</section>;
}
`,
    'Entry.tsx': `
import { Card } from './Card';
export default function Demo({ ink }: { ink: boolean }) {
  return <Card art={ink ? <b>art</b> : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const [card, entry] = [/card\.ts$/, /entry\.ts$/].map((name) => ng.files.find((f) => name.test(f.path))?.contents ?? '');
  assert.match(card!, /@if \(art\(\)\) \{\s*@if \(artTemplate\(\); as template\)[\s\S]*@else \{\s*@if \(iconTemplate\(\); as template\)/);
  assert.match(entry!, /\[art\]="ink\(\) \? artTemplate : undefined"/);
  await assertCompiles(ng);
});

const GATE = `
import type { ReactNode } from 'react';
export function Gate({ preview, art, icon }: { preview?: ReactNode; art?: ReactNode; icon?: ReactNode }) {
  const look = preview ?? (art ? <div className="art">{art}</div> : null);
  return (
    <section>
      {look && <div className="band">{look}</div>}
      {!look && icon && <span className="icon">{icon}</span>}
    </section>
  );
}
`;

test('Angular: markup derived from node props (`look = preview ?? (art ? <div>{art}</div> : null)`) and tested takes the templates a parent passes', async () => {
  const { ng } = await angular({
    'Gate.tsx': GATE,
    'Entry.tsx': `
import { Gate } from './Gate';
export default function Demo({ ink }: { ink: boolean }) {
  return <Gate preview={ink ? undefined : <p>mock</p>} art={ink ? <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg> : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const gate = ng.files.find((f) => /gate\.ts$/.test(f.path))?.contents ?? '';
  const entry = ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';
  // the child: the test of the derived value reads each prop for its presence only, and each renders with the outlet
  assert.match(gate, /@if \(preview\(\) \?\? \(art\(\) \? true : null\)\)/);
  assert.match(gate, /preview = input<[^>]*TemplateRef<unknown>>\(\)/);
  assert.match(gate, /art = input<[^>]*TemplateRef<unknown>>\(\)/);
  assert.match(gate, /@if \(previewTemplate\(\); as template\)/);
  assert.match(gate, /@if \(artTemplate\(\); as template\)/);
  // the parent: each piece of markup is a template, passed only while its test holds
  assert.match(entry, /<ng-template #previewTemplate>/);
  assert.match(entry, /\[preview\]="!ink\(\) \? previewTemplate : undefined"/);
  assert.match(entry, /\[art\]="ink\(\) \? artTemplate : undefined"/);
  await assertCompiles(ng);
});

test('Angular: a node prop whose `??` result the child prints (`{preview ?? icon}`) draws the one there is, a template or not', async () => {
  const { ng } = await angular({
    'Card.tsx': `
import type { ReactNode } from 'react';
export function Card({ preview, icon }: { preview?: ReactNode; icon?: ReactNode }) {
  return <section>{preview ?? icon}</section>;
}
`,
    'Entry.tsx': `
import { Card } from './Card';
export default function Demo({ ink }: { ink: boolean }) {
  return <Card preview={ink ? <b>mock</b> : undefined} />;
}
`,
  });
  assert.deepEqual(loud(ng), []);
  const [card, entry] = [/card\.ts$/, /entry\.ts$/].map((name) => ng.files.find((f) => name.test(f.path))?.contents ?? '');
  assert.match(card!, /@if \(previewTemplate\(\); as template\)[\s\S]*@if \(iconTemplate\(\); as template\)/);
  assert.match(entry!, /\[preview\]="ink\(\) \? previewTemplate : undefined"/);
  await assertCompiles(ng);
});
