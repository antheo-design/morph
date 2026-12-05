/**
 * Children Angular projects: a choice between the children and a fallback is `<ng-content>` with fallback content
 * (Angular shows it when the parent projects nothing); a wrapper rendered only when children were given has no exact
 * form and stays reported.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { tempProject } from '../helpers.js';

async function angular(files: Record<string, string>, entry = 'Entry.tsx'): Promise<{ ng: TargetResult; code: string }> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['angular'], validate: false });
    const ng = r.targets[0];
    assert.ok(ng, 'angular compiled');
    return { ng, code: ng.files.map((f) => f.contents).join('\n') };
  } finally {
    p.remove();
  }
}

async function assertCompiles(ng: TargetResult): Promise<void> {
  const { problems } = await compileAngular(ng.files);
  assert.deepEqual(problems.map((p) => `${p.path}: ${p.message}`), []);
}

test('Angular children: the children or a fallback is <ng-content> holding the fallback, never a test read as given', async () => {
  const { ng, code } = await angular({
    'Entry.tsx': `
import type { ReactNode } from 'react';
export function Card({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div>
      <p>{title}</p>
      {children ?? <span className="empty">Nothing here</span>}
    </div>
  );
}
export function Note({ children }: { children?: ReactNode }) {
  return <i>{children || 'empty'}</i>;
}
export function Pick({ children }: { children?: ReactNode }) {
  return <section>{children ? children : <em>none</em>}</section>;
}
`,
  });
  await assertCompiles(ng);
  assert.match(code, /<ng-content>\s*<span class="empty">Nothing here<\/span>\s*<\/ng-content>/);
  assert.match(code, /<i><ng-content>empty<\/ng-content><\/i>/);
  assert.match(code, /<section>\s*<ng-content>\s*<em>none<\/em>\s*<\/ng-content>\s*<\/section>/);
  // no test of the children survives as a constant (`@if (true != null)`, `{{ true }}`)
  assert.doesNotMatch(code, /@if \(true|\{\{ true/);
  const notes = ng.diagnostics.filter((d) => d.code === 'angular-children-test');
  assert.ok(notes.length > 0 && notes.every((d) => d.severity === 'warning' && /fallback content/.test(d.message)), notes.map((d) => d.message).join(' | '));
});

test('Angular children: a wrapper shown only when children were given stays reported, and a literal test is decided', async () => {
  const { ng, code } = await angular({
    'Entry.tsx': `
import type { ReactNode } from 'react';
export function Alert({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div role="status">
      <p>{title}</p>
      {children && <div className="body">{children}</div>}
      {children != null && <hr />}
    </div>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.match(code, /<div class="body">\s*<ng-content \/>\s*<\/div>/);
  assert.doesNotMatch(code, /@if \(true/);
  assert.ok(ng.diagnostics.some((d) => d.code === 'angular-children-test' && d.severity === 'warning' && /reads as given/.test(d.message)));
});
