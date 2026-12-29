/**
 * Children Angular projects: a choice between the children and a fallback is `<ng-content>` with fallback content
 * (Angular shows it when the parent projects nothing); a component that asks whether children were given has an input,
 * hasChildren, that every use sets.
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
  assert.match(code, /<i>\s*<ng-content>empty<\/ng-content>\s*<\/i>/);
  assert.match(code, /<section>\s*<ng-content>\s*<em>none<\/em>\s*<\/ng-content>\s*<\/section>/);
  // no test of the children survives as a constant (`@if (true != null)`, `{{ true }}`)
  assert.doesNotMatch(code, /@if \(true|\{\{ true/);
  const notes = ng.diagnostics.filter((d) => d.code === 'angular-children-test');
  assert.ok(notes.length > 0 && notes.every((d) => d.severity === 'info' && /fallback content/.test(d.message)), notes.map((d) => d.message).join(' | '));
});

test('Angular children: a component that asks whether it is given children has an input that says it, which every use sets', async () => {
  const { ng, code } = await angular({
    'Entry.tsx': `
import { useState, type ReactNode } from 'react';
export function Alert({ title, children }: { title: string; children?: ReactNode }) {
  const [n, setN] = useState(0);
  return (
    <div role="status" onClick={() => setN(n + 1)}>
      <p>{title}{n}</p>
      {children && <div className="body">{children}</div>}
      {children != null && <hr />}
    </div>
  );
}
export function Page({ user }: { user?: { name: string } }) {
  return <main><Alert title="none" /><Alert title="one"><b>x</b></Alert><Outer /><Outer>{user && <i>{user.name}</i>}</Outer></main>;
}
function Outer({ children }: { children?: ReactNode }) {
  const [n, setN] = useState(0);
  return <section onClick={() => setN(n + 1)}>{n}<Plain>{children}</Plain></section>;
}
function Plain({ children }: { children?: ReactNode }) {
  const [n, setN] = useState(0);
  return <p onClick={() => setN(n + 1)}>{n}{children ? <u>{children}</u> : 'nothing'}</p>;
}
`,
  });
  await assertCompiles(ng);
  assert.match(code, /@if \(hasChildren\(\)\) \{\s*<div class="body">\s*<ng-content \/>/);
  assert.match(code, /@if \(hasChildren\(\)\) \{\s*<hr>/);
  assert.match(code, /\[hasChildren\]="false" \[title\]="'none'"/);
  assert.doesNotMatch(code, /hasChildren[^>]*'one'/);
  // handed on: the component in between has the input too, and passes it along
  assert.match(code, /uiPlain \[hasChildren\]="hasChildren\(\)"/);
  assert.match(code, /uiOuter \[hasChildren\]="!!/);
  assert.deepEqual(ng.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  // the class is used by hand too, so its input is told of
  assert.ok(ng.diagnostics.some((d) => d.code === 'angular-children-input' && d.message.startsWith('Alert ')));
});

test('Angular children: where hasChildren is a prop of its own, a test of the children stays reported', async () => {
  const { ng } = await angular({
    'Entry.tsx': `
import type { ReactNode } from 'react';
export function Alert({ hasChildren, children }: { hasChildren?: boolean; children?: ReactNode }) {
  return <div>{hasChildren && <hr />}{children && <p>{children}</p>}</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.diagnostics.some((d) => d.code === 'angular-children-test' && d.severity === 'warning' && /reads as given/.test(d.message)));
});
