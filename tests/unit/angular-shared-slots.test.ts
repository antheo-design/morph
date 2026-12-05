/**
 * Children on Angular: a component that renders `{children}` in two branches of a test gets one `<ng-content>` inside
 * an `<ng-template>` that each branch renders (Angular projects a parent's content into the last `<ng-content>` of a
 * selector only, so the other branch showed nothing: the build workspace's panels rendered empty). And children a parent
 * projects into an element that spaces its children (`space-y-3`) keep that space: their host is a box there, as for a
 * child written in place.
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

const KIT = `
import { useState, type ReactNode } from 'react';
export function Panel({ title, children, collapsible = false }: { title: string; children: ReactNode; collapsible?: boolean }) {
  const [open, setOpen] = useState(true);
  if (!collapsible) {
    return (
      <section>
        <h3>{title}</h3>
        <div className="space-y-3">{children}</div>
      </section>
    );
  }
  return (
    <section>
      <button type="button" onClick={() => setOpen(!open)}>{title}</button>
      {open && <div className="space-y-3">{children}</div>}
    </section>
  );
}
export function Chip({ label }: { label: string }) {
  return <span className="chip">{label}</span>;
}
`;

test('Angular: children rendered in two branches are one ng-content in a template each branch renders', async () => {
  const ng = await angular({
    'Kit.tsx': KIT,
    'Entry.tsx': `
import { Chip, Panel } from './Kit';
export default function Entry() {
  return <Panel title="Parts"><Chip label="Fan" /><Chip label="Mesh" /></Panel>;
}
`,
  });
  const kit = ng.files.find((f) => /kit\.ts$/.test(f.path))?.contents ?? '';
  assert.equal((kit.match(/<ng-content/g) ?? []).length, 1);
  assert.match(kit, /<ng-template #childrenSlot><ng-content \/><\/ng-template>/);
  assert.equal((kit.match(/\*ngTemplateOutlet="childrenSlot"/g) ?? []).length, 2);
  // the projected chips sit in a div that spaces its children: (M5) each chip is its own span (`span[uiChip]`), which
  // takes the space as in React, with no host made a box
  const entry = ng.files.find((f) => /entry\.ts$/.test(f.path))?.contents ?? '';
  assert.equal((entry.match(/<span uiChip \[label\]="'(Fan|Mesh)'"><\/span>/g) ?? []).length, 2);
  assert.doesNotMatch(entry, /display: block/);
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
});

test('Angular: a child component with several root elements under a parent that spaces its children is a warning', async () => {
  const ng = await angular({
    'Entry.tsx': `
export function Pair({ a, b }: { a: string; b: string }) {
  return (
    <>
      <section className="p">{a}</section>
      <section className="p">{b}</section>
    </>
  );
}
export default function Entry() {
  return <div className="space-y-4"><Pair a="one" b="two" /><p>three</p></div>;
}
`,
  });
  const warning = ng.diagnostics.find((d) => d.code === 'angular-host-spacing' && d.severity === 'warning');
  assert.ok(warning, ng.diagnostics.map((d) => `${d.code}: ${d.message}`).join('; '));
  assert.match(warning.message, /<Pair> renders several elements at the root/);
  assert.equal(ng.status, 'partial');
});
