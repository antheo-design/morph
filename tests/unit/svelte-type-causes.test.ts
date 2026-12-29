/**
 * Svelte: causes of type errors in files that convert otherwise clean, each fixed by a general rule and checked by the
 * real compiler and the strict check: `Pick<HtmlProps, 'className'>` on a type that takes React's HTML attributes,
 * React's `e.nativeEvent` in an element handler (the DOM event itself in Svelte), and a function inside a handler
 * keeping the parameter types its author wrote.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function svelteOf(files: Record<string, string>, entry: string): Promise<TargetResult | undefined> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    return r.targets[0];
  } finally {
    p.remove();
  }
}

function file(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}: ${result?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function codes(result: TargetResult | undefined): string[] {
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
}

test("Svelte: Pick and Omit of 'className' on a type with React's HTML attributes name Svelte's `class`", async () => {
  const types = [
    "import type React from 'react';",
    "export interface CardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> { tone?: 'a' | 'b'; value?: string }",
    "export type CardPart = Pick<CardProps, 'value' | 'className' | 'style'>;",
    "export type CardRest = Omit<CardProps, 'className' | 'tone'>;",
  ].join('\n');
  const part = [
    "import type { CardPart } from './types';",
    'export function Part({ value, className }: CardPart) {',
    '  return <p className={className}>{value}</p>;',
    '}',
  ].join('\n');
  const svelte = await svelteOf({ 'types.ts': types, 'Part.tsx': part }, 'Part.tsx');
  assert.deepEqual(codes(svelte), []);
  assert.equal(svelte?.validated, true);
  const out = file(svelte, 'types.ts');
  assert.match(out, /Pick<CardProps, 'value' \| 'class' \| 'style'>/);
  assert.match(out, /Omit<CardProps, 'class' \| 'tone'>/);
  if (svelte) assertAllCompile('svelte', svelte.files);
});

test('Svelte: a type declaring its own className keeps the key', async () => {
  const types = [
    "import type React from 'react';",
    'export interface OwnProps extends React.HTMLAttributes<HTMLDivElement> { className?: string; size?: number }',
    "export type OwnPart = Pick<OwnProps, 'className' | 'size'>;",
  ].join('\n');
  const part = [
    "import type { OwnPart } from './types';",
    'export function Own({ size }: OwnPart) {',
    '  return <p>{size}</p>;',
    '}',
  ].join('\n');
  const svelte = await svelteOf({ 'types.ts': types, 'Own.tsx': part }, 'Own.tsx');
  assert.match(file(svelte, 'types.ts'), /Pick<OwnProps, 'className' \| 'size'>/);
});

test("Svelte: an element handler's e.nativeEvent reads the event, and a function inside it keeps its parameter types", async () => {
  const src = [
    "import { useState } from 'react';",
    'export function Wheel() {',
    '  const [at, setAt] = useState(0);',
    '  return (',
    '    <div',
    '      role="listbox"',
    '      tabIndex={0}',
    '      onKeyDown={(e) => {',
    '        const go = (i: number) => { e.preventDefault(); setAt(i); };',
    "        if (e.key === 'ArrowRight') go(at + 1);",
    '      }}',
    "      onClick={(e) => { if ((e.nativeEvent as PointerEvent).pointerType !== 'mouse') setAt(0); }}",
    '    >',
    '      {at}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const svelte = await svelteOf({ 'Wheel.tsx': src }, 'Wheel.tsx');
  assert.deepEqual(codes(svelte), []);
  assert.equal(svelte?.validated, true);
  const out = file(svelte, 'Wheel.svelte');
  assert.match(out, /const go = \(i: number\) =>/);
  // typed as React typed nativeEvent (the DOM MouseEvent of a click), then the author's own cast
  assert.match(out, /\(e as (?:Mouse)?Event as PointerEvent\)\.pointerType/);
  assert.doesNotMatch(out, /nativeEvent/);
  if (svelte) assertAllCompile('svelte', svelte.files);
});

test("Svelte: a handler and className the props' heritage declares arrive under Svelte's names, typed as the heritage types them", async () => {
  const types = [
    'export interface PickerProps { tiers: string[]; className?: string; onChange?: (id: string, index: number) => void }',
  ].join('\n');
  const destructured = [
    "import type { PickerProps } from './types';",
    'interface TierProps extends PickerProps { size?: number }',
    'export function Tier({ tiers, onChange, className }: TierProps) {',
    '  return <div className={className}>{tiers.map((id, i) => <button type="button" key={id} onClick={() => onChange?.(id, i)}>{id}</button>)}</div>;',
    '}',
  ].join('\n');
  const object = [
    "import type { PickerProps } from './types';",
    'export function Strip(props: PickerProps) {',
    '  return <div className={props.className}>{props.tiers.map((id, i) => <button type="button" key={id} onClick={() => props.onChange?.(id, i)}>{id}</button>)}</div>;',
    '}',
  ].join('\n');
  for (const [name, src] of [['Tier', destructured], ['Strip', object]] as const) {
    const svelte = await svelteOf({ 'types.ts': types, [`${name}.tsx`]: src }, `${name}.tsx`);
    assert.deepEqual(codes(svelte), [], name);
    assert.equal(svelte?.validated, true);
    // (Strip's own props type declares onChange: typed as written there, as before)
    if (name === 'Tier') assert.match(file(svelte, 'Tier.svelte'), /onchange\?: PickerProps\['onChange'\]/);
    if (svelte) assertAllCompile('svelte', svelte.files);
  }
});
