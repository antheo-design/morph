/**
 * Render helpers kept as module code on Angular (`export function renderBadge(badge, size)`, a function returning a
 * helper's value): the function stays a function, each element it returns is a value of the file's template bank, and
 * React's `isValidElement` is the runtime's `isMarkup`. Where the values go (a `{renderBadge(…)}` render, a component
 * prop that the component renders) prints through `[morphNode]`; any other use keeps the module-jsx error, with the
 * reason. Each converted output is checked by the real Angular compiler.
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

const KIT = `
import { isValidElement, type ReactNode } from 'react';
/** A badge: a word, or your own element. */
export type Badge = string | ReactNode;
export function renderBadge(badge: Badge | undefined, size: number): ReactNode {
  if (badge == null || badge === false) return null;
  if (typeof badge === 'string') return <span className="badge" style={{ fontSize: size }}>{badge}</span>;
  return isValidElement(badge) ? badge : null;
}
export const pick = (badge: Badge | 'none') => (badge === 'none' ? null : renderBadge(badge, 12));
export function Chip({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <button type="button" data-icon={icon ? '' : undefined}>
      {icon && <i className="icon">{icon}</i>}
      {label}
    </button>
  );
}
`;

test('Angular: an exported render helper and a function returning its value become bank values, rendered through morphNode', async () => {
  const ng = await angular({
    'Kit.tsx': KIT,
    'Entry.tsx': `
import { Chip, pick, renderBadge } from './Kit';
export default function Demo({ word }: { word: string }) {
  return (
    <div>
      <Chip icon={pick(word)} label="Save" />
      <p>{renderBadge('new', 10)}</p>
    </div>
  );
}
`,
  });
  assert.deepEqual(loud(ng), []);
  assert.equal(ng.status, 'clean');
  const kit = file(ng, /kit\.ts$/);
  // the context: the names the element reads, in the order it reads them
  assert.match(kit, /markup\(KitMarkup, 'renderBadge_1', \{\s*size,\s*badge,?\s*\}\)/);
  assert.match(kit, /isMarkup\(badge\)/);
  assert.match(kit, /<ng-template #renderBadge_1 let-size="size" let-badge="badge">/);
  // the receiver renders the prop through the bank's directive, inside the projection's fallback
  assert.match(kit, /<ng-container \[morphNode\]="icon\(\)" \/>/);
  const entry = file(ng, /entry\.ts$/);
  assert.match(entry, /\[morphNode\]="renderBadge\('new', 10\)"/);
  await assertCompiles(ng);
});

test('Angular: a render helper whose value script code keeps stays refused, and the error says why', async () => {
  const ng = await angular({
    'Kit.tsx': KIT,
    'Entry.tsx': `
import { renderBadge } from './Kit';
export default function Demo({ word }: { word: string }) {
  const shown = renderBadge(word, 10);
  return <p>{shown}</p>;
}
`,
  });
  const refusal = ng.diagnostics.find((d) => d.code === 'module-jsx' && d.severity === 'error');
  assert.ok(refusal, loud(ng).join('\n'));
  assert.match(refusal.message, /template bank, but Demo reads one in its script code/);
});

test('Angular: an element a helper builds outside its returned values keeps the helper refused, with the reason', async () => {
  const ng = await angular({
    'Entry.tsx': `
import type { ReactNode } from 'react';
export function rows(items: string[]): ReactNode {
  const out: ReactNode[] = [];
  for (const i of items) out.push(<li key={i}>{i}</li>);
  return out;
}
export default function Demo() {
  return <ul>{rows(['a', 'b'])}</ul>;
}
`,
  });
  const refusal = ng.diagnostics.find((d) => d.code === 'module-jsx' && d.severity === 'error');
  assert.ok(refusal, loud(ng).join('\n'));
  assert.match(refusal.message, /builds an element that is not one of the values it returns/);
});

test('Angular: useMotionTemplate written inline in the markup is a located motion-hook error, not an undeclared call', async () => {
  const ng = await angular({
    'Entry.tsx': [
      "import { motion, useMotionTemplate, useMotionValue } from 'framer-motion';",
      'export default function Glow() {',
      '  const x = useMotionValue(0);',
      '  return (',
      '    <motion.div',
      '      onPointerMove={(e) => x.set(e.clientX)}',
      '      style={{ background: useMotionTemplate`radial-gradient(circle at ${x}px 50%, red, transparent)` }}',
      '    />',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  const refusal = ng.diagnostics.find((d) => d.code === 'motion-hook' && d.severity === 'error');
  assert.ok(refusal, loud(ng).join('\n'));
  assert.match(refusal.message, /written inline/);
  assert.equal(refusal.line, 7);
  assert.equal(ng.status, 'unsupported');
});

test('Angular: a destructured handler parameter typed by a type named like the component it is passed to takes that type under its Angular name', async () => {
  const ng = await angular({
    'Signup.tsx': [
      'export type Signup = { email: string; topics: string[] };',
      'export function Signup({ onSubscribe }: { onSubscribe: (signup: Signup) => void | Promise<void> }) {',
      "  return <button type=\"button\" onClick={() => onSubscribe({ email: 'a@b.co', topics: [] })}>Join</button>;",
      '}',
      '',
    ].join('\n'),
    'Entry.tsx': [
      "import { useState } from 'react';",
      "import { Signup } from './Signup';",
      'export default function Demo() {',
      "  const [note, setNote] = useState('');",
      '  return (',
      '    <div>',
      '      <Signup',
      '        onSubscribe={({ email, topics }) =>',
      '          new Promise<void>((resolve) => {',
      '            setNote(`${email} ${topics.length}`);',
      '            resolve();',
      '          })',
      '        }',
      '      />',
      '      <p>{note}</p>',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  assert.deepEqual(loud(ng), []);
  const entry = file(ng, /entry\.ts$/);
  assert.match(entry, /type SignupData/);
  assert.match(entry, /\(\{ email, topics \}: SignupData\)/);
  await assertCompiles(ng);
});

test('Angular: markup projected into a component whose test of the prop guards its own slot is a located error (never rendered)', async () => {
  const ng = await angular({
    'Chip.tsx': [
      "import type { ReactNode } from 'react';",
      'export function Chip({ icon, label }: { icon: ReactNode; label: string }) {',
      '  return (',
      "    <button type=\"button\" data-icon={icon ? '' : undefined}>",
      '      {icon && <i className="icon">{icon}</i>}',
      '      {label}',
      '    </button>',
      '  );',
      '}',
      '',
    ].join('\n'),
    'Entry.tsx': [
      "import { Chip } from './Chip';",
      'export default function Demo() {',
      '  return <Chip icon={<b className="mine">*</b>} label="Mine" />;',
      '}',
      '',
    ].join('\n'),
  });
  // `{icon && <i>{icon}</i>}`: the input is unset when the markup is projected, so the test is false on Angular and the
  // markup never shows (a wrong render, refused with the place of the test)
  const error = ng.diagnostics.find((d) => d.code === 'angular-projected-read');
  assert.ok(error, loud(ng).join('\n'));
  assert.equal(error.severity, 'error');
  assert.match(error.message, /<Chip> renders its "icon" prop only while icon holds \(Chip\.tsx:5\)/);
  assert.equal(ng.status, 'unsupported');
});

test('Angular: markup projected into a component that reads the prop elsewhere than its slot guard is a located warning', async () => {
  const ng = await angular({
    'Chip.tsx': [
      "import type { ReactNode } from 'react';",
      'export function Chip({ icon, label }: { icon: ReactNode; label: string }) {',
      '  return (',
      "    <button type=\"button\" data-icon={icon ? '' : undefined}>",
      '      <i className="icon">{icon}</i>',
      '      {label}',
      '    </button>',
      '  );',
      '}',
      '',
    ].join('\n'),
    'Entry.tsx': [
      "import { Chip } from './Chip';",
      'export default function Demo() {',
      '  return <Chip icon={<b className="mine">*</b>} label="Mine" />;',
      '}',
      '',
    ].join('\n'),
  });
  const warning = ng.diagnostics.find((d) => d.code === 'angular-projected-read');
  assert.ok(warning, loud(ng).join('\n'));
  assert.equal(warning.severity, 'warning');
  assert.match(warning.message, /<Chip> reads its "icon" prop/);
  assert.equal(ng.status, 'partial');
});

test('Angular: classes that count or cross element positions around a component host are located warnings, only where present', async () => {
  const ng = await angular({
    'Parts.tsx': [
      'export function Label({ text }: { text: string }) {',
      '  return <label className="text-sm peer-disabled:opacity-50">{text}</label>;',
      '}',
      'export function Pill({ text }: { text: string }) {',
      '  return <span className="px-2 first:pl-0">{text}</span>;',
      '}',
      'export function Plain({ text }: { text: string }) {',
      '  return <span className="px-2">{text}</span>;',
      '}',
      '',
    ].join('\n'),
    'Entry.tsx': [
      "import { Label, Pill, Plain } from './Parts';",
      'export default function Demo({ items }: { items: string[] }) {',
      '  return (',
      '    <div>',
      '      <input className="peer" disabled />',
      '      <Label text="Name" />',
      '      <div className="flex *:py-1">{items.map((i) => <Pill key={i} text={i} />)}</div>',
      // spacing utilities are kept through a box host (angular-host-spacing), not a gap
      '      <div className="flex space-x-2"><Plain text="a" /><Plain text="b" /></div>',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  const gaps = ng.diagnostics.filter((d) => d.code === 'angular-host-element').map((d) => d.message);
  // (M5: each of these parts has one static root element, so on Angular it is that element (the plain host form): no
  // host sits between, and the peer pair, the *: parent and first: match as in React. Where a component keeps its host
  // the same warnings still fire: tests/unit/hostless-angular.test.ts)
  assert.deepEqual(gaps, []);
  const code = ng.files.map((f) => f.contents).join('\n');
  for (const selector of ['label[uiLabel]', 'span[uiPill]', 'span[uiPlain]']) assert.ok(code.includes(`selector: '${selector}'`), selector);
  assert.ok(!ng.diagnostics.some((d) => d.code === 'angular-host-spacing'), 'no host made a box');
});
