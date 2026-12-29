import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { parseExpression } from '@babel/parser';
import * as t from '@babel/types';
import { build } from 'esbuild';
import type { FormHook, FormUnit } from '../../../src/form/types.js';
import { readReact } from '../../../src/readers/react/index.js';
import { amongFiles, writeReact, type WrittenReact } from '../../../src/writers/react/index.js';
import { PACKAGE } from '../../readers/side-by-side.js';

/**
 * Hooks that provide a context, which React has none of. The forms are read from React and then given what only the other
 * frameworks can say: the `provide` step in a hook, and a name without `use`.
 */
function unitOf(file: string, code: string, change?: (unit: FormUnit) => void): FormUnit {
  const unit = readReact({ file, code, files: new Map() });
  assert.deepEqual(unit.unread, []);
  unit.reads = 'live';
  unit.source = 'vue';
  change?.(unit);
  return unit;
}
const hook = (unit: FormUnit, name: string): FormHook => unit.hooks.find((h) => h.name === name)!;
const provides = (name: string, context: string, value: string) => (unit: FormUnit): void => {
  const h = hook(unit, name);
  h.steps.push({ kind: 'provide', context, value: parseExpression(value), at: h.at });
};
/** Gives a hook the name it had where any name will do. */
const called = (from: string, to: string) => (unit: FormUnit): void => {
  for (const h of unit.hooks) if (h.name === from) h.name = to;
  for (const i of unit.imports) if (i.local === from) Object.assign(i, { imported: to, local: to });
  for (const s of [...unit.hooks, ...unit.components].flatMap((of) => of.steps)) if (s.kind === 'hook' && t.isIdentifier(s.call.callee, { name: from })) s.call.callee.name = to;
};
const all = (...changes: ((unit: FormUnit) => void)[]) => (unit: FormUnit): void => changes.forEach((c) => c(unit));

const flat = (w: WrittenReact): string => (w.code ?? '').replace(/\s+/g, ' ');
function has(w: WrittenReact, ...parts: string[]): void {
  assert.deepEqual(w.refused, []);
  for (const part of parts) assert.ok(flat(w).includes(part), `not written: ${part}\n${w.code}`);
}

const GROUP = `import { createContext, useState } from 'react';
const GroupContext = createContext<{ picked: string } | null>(null);
export function useProvideGroup(first: string) {
  const [picked, setPicked] = useState(first);
  const pick = (next: string) => { setPicked(next); };
  return { pick };
}`;
const LIST = `import { useProvideGroup } from './group';
export function List() {
  const { pick } = useProvideGroup('a');
  return <button onClick={() => pick('b')}>b</button>;
}`;
const group = (file = 'ui/group.ts'): FormUnit => unitOf(file, GROUP, all(provides('useProvideGroup', 'GroupContext', '{ picked }'), called('useProvideGroup', 'provideGroup')));
const list = (from = './group'): FormUnit => unitOf('ui/List.tsx', LIST.replace('./group', from), called('useProvideGroup', 'provideGroup'));

test('a hook that provides gives the value back, and the component of another file puts the provider around its view', async () => {
  const units = [group(), list()];
  const [there, here] = await Promise.all(units.map((u) => writeReact(u, { imported: amongFiles(units) })));
  has(there!, 'export const GroupContext =', 'export function useProvideGroup(first: string)', 'return [{ pick }, { picked }] as const;');
  has(here!, `import { useProvideGroup, GroupContext } from './group';`, `const [{ pick }, group] = useProvideGroup('a');`, '<GroupContext.Provider value={group}> <button');
  assert.deepEqual(there!.notes.map((n) => `${n.code} ${n.at.line}`), ['react-hook-provides 3']);
  assert.deepEqual(here!.notes, []);
});

test('without the form of the other file the caller says what it does not know', async () => {
  const w = await writeReact(list());
  assert.deepEqual(w.notes.map((n) => `${n.code} ${n.at.line}`), ['react-hook-outside 3']);
  assert.match(w.notes[0]!.message, /is called useProvideGroup/);
});

test('files that only hand a hook on are followed, by path and by alias', async () => {
  const index = unitOf('ui/index.ts', `export { useProvideGroup } from './parts/group';`, (u) => {
    const [s] = u.module as [t.ExportNamedDeclaration];
    s.specifiers = [t.exportSpecifier(t.identifier('provideGroup'), t.identifier('provideGroup'))];
  });
  const units = [index, group('ui/parts/group.ts'), list('@/ui')];
  has(await writeReact(units[2]!, { imported: amongFiles(units) }), `import { useProvideGroup } from '@/ui';`, `import { GroupContext } from './parts/group';`, '<GroupContext.Provider value={group}>');
  has(await writeReact(index, { imported: amongFiles(units) }), `export { useProvideGroup } from './parts/group';`);
});

test('an import finds the file it means, or none', () => {
  const units = ['src/ui/card.ts', 'src/ui/Card.vue', 'src/lib/index.ts', 'src/a/size.ts', 'src/b/size.ts', 'src/Main.vue'].map((file) => unitOf(file, 'export const a = 1;'));
  const find = amongFiles(units);
  const file = (from: string): string | null => find(from, 'src/Main.vue')?.file ?? null;
  assert.deepEqual(['./ui/Card.vue', './ui/card', './lib', '@/lib', '@/a/size', '@/size', './size', 'card'].map(file), ['src/ui/Card.vue', 'src/ui/card.ts', 'src/lib/index.ts', 'src/lib/index.ts', 'src/a/size.ts', null, null, null]);
});

test('a hook that provides what it gives back needs no list, and one that only provides its parameter no call', async () => {
  const code = `import { createContext, useContext, useState } from 'react';
const SizeContext = createContext(0);
const TONE = createContext('');
function useSize(first: number) { const [size] = useState(first); return size; }
function useTone(tone: string) { return tone; }
function useBoth() { const size = useSize(1); useTone('low'); return { size }; }
export function Box() { useSize(3); useTone('high'); return <Inner />; }
export function Pair() { const { size } = useBoth(); return <p>{size}<Inner /></p>; }
export function Inner() { const size = useContext(SizeContext); const tone = useContext(TONE); return <b>{size} {tone}</b>; }`;
  const change = all(provides('useSize', 'SizeContext', 'size'), provides('useTone', 'TONE', 'tone'));
  const w = await writeReact(unitOf('Box.tsx', code, change));
  has(w, 'const size = useSize(3); return ( <SizeContext.Provider value={size}> <TONE.Provider value="high">');
  // useBoth hands on what both provide
  has(w, `return [{ size }, size, 'low'] as const;`, 'const [{ size }, size2, tone] = useBoth();', '<SizeContext.Provider value={size2}> <TONE.Provider value={tone}>');
  assert.equal(await shown(w.code!, 'Box'), '<b>3 high</b>');
  assert.equal(await shown(w.code!, 'Pair'), '<p>1<b>1 low</b></p>');
  // what the page shows tells whether the providers are there
  assert.equal(await shown(w.code!.replace('<SizeContext.Provider value={size}>', '<SizeContext.Provider value={0}>'), 'Box'), '<b>0 high</b>');
});

test('a hook that provides through another one gives back what its callers expect', async () => {
  const make = unitOf('make.ts', `import { createContext } from 'react';
const PanelContext = createContext<{ open: boolean } | null>(null);
export function useProvidePanel(panel: { open: boolean }) { return panel; }`, provides('useProvidePanel', 'PanelContext', 'panel'));
  const panel = unitOf('panel.ts', `import { useState } from 'react';
import { useProvidePanel } from './make';
export function usePanel() { const [open] = useState(true); const state = { open }; useProvidePanel(state); return state; }
export function useOpen() { const [open] = useState(true); useProvidePanel({ open }); return open; }`);
  const page = unitOf('Page.tsx', `import { usePanel, useOpen } from './panel';
export function Page() { const panel = usePanel(); return <p>{String(panel.open)}</p>; }
export function Other() { const open = useOpen(); return <p>{String(open)}</p>; }`);
  const units = [make, panel, page];
  const [, there, here] = await Promise.all(units.map((u) => writeReact(u, { imported: amongFiles(units) })));
  has(there!, 'const state = { open }; return state;', 'return [open, { open }] as const;');
  has(here!, `import { PanelContext } from './make';`, 'const panel = usePanel(); return ( <PanelContext.Provider value={panel}>', 'const [open, panel] = useOpen(); return ( <PanelContext.Provider value={panel}>');
});

test('a context that is provided only sometimes is refused with its place', async () => {
  const unit = group();
  const s = unit.hooks[0]!.steps.at(-1)!;
  if (s.kind === 'provide') s.given = parseExpression('first');
  const w = await writeReact(unit);
  assert.deepEqual([w.code, ...w.refused.map((r) => `${r.code} ${r.at.line}`)], [null, 'react-hook-provides 3']);
});

test('the printer itself never leaves a provided context out', async () => {
  const hookOnly = group();
  hookOnly.reads = 'snapshot';
  assert.deepEqual((await writeReact(hookOnly)).refused.map((r) => r.code), ['react-hook-provides']);
  const lost = unitOf('Row.tsx', `export function Row({ a }: { a?: string }) { return <p>{a}</p>; }`, (u) => {
    const c = u.components[0]!;
    u.contexts.push({ name: 'Ctx', exported: false, type: null, fallback: null, at: c.at });
    c.steps.push({ kind: 'provide', context: 'Ctx', value: parseExpression('a'), given: parseExpression('a'), at: c.at });
  });
  assert.deepEqual((await writeReact(lost)).refused.map((r) => r.code), ['react-provider-place']);
});

test('the name a hook gets has to be free', async () => {
  const w = await writeReact(unitOf('a.ts', GROUP, (u) => {
    called('useProvideGroup', 'provideGroup')(u);
    u.module.push(t.variableDeclaration('const', [t.variableDeclarator(t.identifier('useProvideGroup'), t.numericLiteral(1))]));
  }));
  assert.deepEqual(w.refused.map((r) => r.code), ['react-name-taken']);
});

test('setup code that stops a component without its context does so before the next line needs it', async () => {
  const code = `import { createContext, useContext } from 'react';
const GroupContext = createContext<{ picked: string } | null>(null);
function useGroup() { const group = useContext(GroupContext); return group!; }
export function Row({ value }: { value?: string }) { const group = useGroup(); const { picked } = group; return <p>{picked}{value}</p>; }`;
  const row = (test: string) => (u: FormUnit): void => {
    const c = u.components[0]!;
    const stop = t.ifStatement(parseExpression(test), t.throwStatement(parseExpression(`new Error('Row needs a Group')`)));
    c.steps.splice(1, 0, { kind: 'run', statements: [stop], at: c.at });
  };
  const w = await writeReact(unitOf('Row.tsx', code, row('!group')));
  has(w, `const group = useGroup(); if (!group) throw new Error('Row needs a Group'); const { picked } = group;`);
  await assert.rejects(shown(w.code!, 'Row'), /Row needs a Group/);
  // a prop can change later, and the source does not ask again
  has(await writeReact(unitOf('Row.tsx', code, row('!value'))), `const [first] = useState(() => !value); if (first) throw`);
});

test('an ordinary function with the name of a hook is called where React wants hooks, and its first answer kept', async () => {
  const names = unitOf('names.ts', `export const useName = (base = 'el') => (part: string) => base + '-' + part;
let last = 0;
export const useNumber = () => ++last;`);
  // React's reader does not take such a call inside a function, so the names go in after it has read the file
  const box = unitOf('Box.tsx', `import { useMemo } from 'react';
import { makeName, makeNumber } from './names';
export function Box() { const id = useMemo(() => makeNumber(), []); const ns = useMemo(() => makeName(), []); return <p id={ns(String(id))} />; }`, (u) => {
    const hookish = (name: string): string => name.replace(/^make/, 'use');
    for (const i of u.imports) [i.local, i.imported] = [hookish(i.local), hookish(i.imported)];
    for (const s of u.components[0]!.steps) if (s.kind === 'derived') t.traverseFast(s.value, (n) => void (t.isIdentifier(n) && (n.name = hookish(n.name))));
  });
  const units = [names, box];
  // a counter gives another answer each time; a name is the same whenever it is asked for
  has(await writeReact(box, { imported: amongFiles(units) }), 'const newId = useNumber(); const [id] = useState(() => newId);', 'const ns = useName();');
  has(await writeReact(box), 'const newNs = useName(); const [ns] = useState(() => newNs);');
});

const OUT = join(PACKAGE, `.test-build-provided-${process.pid}`);
process.on('exit', () => rmSync(OUT, { recursive: true, force: true }));
let count = 0;

/** What a component of a written file shows, as React's server writes it. */
async function shown(code: string, name: string): Promise<string> {
  mkdirSync(OUT, { recursive: true });
  const outfile = join(OUT, `m${count++}.mjs`);
  const { outputFiles } = await build({ stdin: { contents: code, loader: 'tsx', resolveDir: PACKAGE }, write: false, bundle: true, packages: 'external', format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent' });
  writeFileSync(outfile, outputFiles[0]!.text);
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const module = (await import(pathToFileURL(outfile).href)) as Record<string, () => null>;
  return renderToStaticMarkup(createElement(module[name]!));
}
