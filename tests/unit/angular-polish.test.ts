/**
 * Angular output read in review: each shape prints the plain form a person would write, and still compiles with the real
 * compiler (ngtsc, strict templates).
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

test('Angular polish: a row value moved into the branch its early return ruled out reads the value without the guard', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
type Row = { id: string; meta?: { note: string } };
export default function Notes({ rows }: { rows: Row[] }) {
  return (
    <ul>
      {rows.map((r) => {
        if (!r.meta) return <li key={r.id}>none</li>;
        const note = r.meta.note.trim();
        return <li key={r.id}>{note}</li>;
      })}
    </ul>
  );
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.match(code, /@else \{\s*@let note = r\.meta\.note\.trim\(\);/);
  assert.doesNotMatch(code, /undefined!/);
});

test('Angular polish: branches that render the same markup once the provider moved into the class are written once', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
import { createContext, useContext } from 'react';
const Fan = createContext({ speed: 1 });
const STILL = { speed: 0 };
function Blade() {
  const { speed } = useContext(Fan);
  return <i data-speed={speed} />;
}
export default function Rotor({ spin }: { spin: boolean }) {
  return <div>{spin ? <Blade /> : <Fan.Provider value={STILL}><Blade /></Fan.Provider>}</div>;
}
`,
  });
  await assertCompiles(ng);
  assert.ok(ng.validated, loud(ng).join(' | '));
  const code = src('entry.ts');
  assert.doesNotMatch(code, /@if \(spin\(\)\)/);
  // (M5: Blade is its root element, `i[uiBlade]`)
  assert.equal(code.match(/<i uiBlade><\/i>/g)?.length, 1, code);
  // the provider still decides the value the blade reads
  assert.match(code, /fanValue = computed\(\(\) => \(!this\.spin\(\) \? STILL : this\.fanAbove\(\)\)\)/);
  // a context destructured by plain names reads each member of it, with no intermediate member
  assert.match(code, /speed = computed\(\(\) => this\.\w+\(\)\.speed\)/);
  assert.doesNotMatch(code, /speedSource/);
});

test('Angular polish: a type named like a component of the file takes another name, the class keeps its own', async () => {
  const { ng, src } = await angular({
    'Entry.tsx': `
export type Signup = { email: string; topics: string[] };
export function Signup({ onDone }: { onDone: (signup: Signup) => void }) {
  return <button type="button" onClick={() => onDone({ email: 'a@b.c', topics: [] })}>Join</button>;
}
`,
  });
  await assertCompiles(ng);
  assert.deepEqual(loud(ng), []);
  const entry = src('entry.ts');
  assert.match(entry, /export type SignupData = \{/);
  assert.match(entry, /export class Signup \{/);
  assert.match(entry, /output<SignupData>\(\)/);
  assert.doesNotMatch(entry, /export type Signup = /);
  const note = ng.diagnostics.find((d) => d.code === 'angular-type-renamed');
  assert.ok(note && note.severity === 'info' && /it is SignupData here/.test(note.message), JSON.stringify(note));
});
