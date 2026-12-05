/**
 * forwardRef, React 19's `ref` prop and useImperativeHandle in every web target: a ref forwarded to an element, a handle
 * that is one of the component's own elements (the benchmark checkbox), literal handles, handles built from a value, a
 * spread or a choice, and parents calling `ref.current.method()`. What has no faithful form is said precisely.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileFiles(files: Record<string, string>, entry: string, targets: Target[]): Promise<Map<Target, TargetResult>> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets });
    return new Map(r.targets.map((x) => [x.target, x]));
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
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => d.code);
}

/** No diagnostic above info: no type-error (Vue and Svelte are type-checked strictly), Angular passed ngtsc. */
function assertClean(result: TargetResult | undefined): void {
  assert.ok(result, 'target compiled');
  assert.deepEqual(codes(result), [], `${result.target}: ${result.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
  assert.equal(result.validated, true);
  assertAllCompile(result.target, result.files);
}

const ALL: Target[] = ['vue', 'svelte', 'angular'];

test('a handle that is one of its own elements, with an inner ref of its own (the benchmark checkbox)', async () => {
  const source = [
    "import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';",
    'export const Check = forwardRef<HTMLInputElement, { label: string; mixed?: boolean }>(({ label, mixed = false }, ref) => {',
    '  const inputRef = useRef<HTMLInputElement>(null);',
    '  useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);',
    '  useEffect(() => {',
    '    if (inputRef.current) inputRef.current.indeterminate = mixed;',
    '  }, [mixed]);',
    '  return (',
    '    <label>',
    '      <input ref={inputRef} type="checkbox" />',
    '      {label}',
    '    </label>',
    '  );',
    '});',
  ].join('\n');
  const r = await compileFiles({ 'Check.tsx': source }, 'Check.tsx', ALL);
  const vue = file(r.get('vue'), 'Check.vue');
  // the parent's template ref reaches the element as `el`, and focus() / blur() on it
  assert.match(vue, /const inputRef = ref<HTMLInputElement \| null>\(null\);/);
  assert.match(vue, /defineExpose\(\{\s*el: inputRef,\s*focus: \(options\?: FocusOptions\) => inputRef\.value\?\.focus\(options\),\s*blur: \(\) => inputRef\.value\?\.blur\(\),?\s*\}\);/);
  assert.match(vue, /<input ref="inputRef" type="checkbox"/);
  assert.doesNotMatch(vue, /vueRef/);
  const svelte = file(r.get('svelte'), 'Check.svelte');
  // the inner ref is the bindable `ref` prop: the element the component binds is the one the parent's bind:ref holds
  assert.match(svelte, /ref\?: HTMLInputElement \| null;/);
  assert.match(svelte, /ref: inputRef = \$bindable\(null\)/);
  assert.doesNotMatch(svelte, /let inputRef = \$state/);
  assert.match(svelte, /bind:this=\{inputRef\}/);
  assert.match(svelte, /if \(inputRef\) inputRef\.indeterminate = mixed;/);
  const angular = file(r.get('angular'), 'check.ts');
  // a public query the parent reads (`check.el()?.nativeElement`), filled by the element's template ref
  assert.match(angular, /public readonly el = viewChild<ElementRef<HTMLInputElement>>\('el'\);/);
  assert.match(angular, /<input #el type="checkbox"/);
  assert.match(angular, /const el = this\.el\(\)\?\.nativeElement;/);
  for (const target of ALL) assertClean(r.get(target));
});

test("a ref forwarded to an element: forwardRef and React 19's ref prop", async () => {
  const forwarded = [
    "import { forwardRef } from 'react';",
    'export const TextField = forwardRef<HTMLInputElement, { label: string }>(function TextField({ label }, ref) {',
    '  return (',
    '    <label>',
    '      {label}',
    '      <input ref={ref} />',
    '    </label>',
    '  );',
    '});',
  ].join('\n');
  const prop = [
    "import type { Ref } from 'react';",
    'export function Search({ ref, hint }: { ref?: Ref<HTMLInputElement>; hint: string }) {',
    '  return <input ref={ref} placeholder={hint} />;',
    '}',
  ].join('\n');
  for (const [name, source] of [['TextField', forwarded], ['Search', prop]] as const) {
    const r = await compileFiles({ [`${name}.tsx`]: source }, `${name}.tsx`, ALL);
    const vue = file(r.get('vue'), `${name}.vue`);
    assert.match(vue, /const el = ref<HTMLInputElement \| null>\(null\);/, name);
    assert.match(vue, /defineExpose\(\{\s*el,\s*focus: \(options\?: FocusOptions\) => el\.value\?\.focus\(options\),\s*blur: \(\) => el\.value\?\.blur\(\),?\s*\}\);/, name);
    assert.match(vue, /<input ref="el"/, name);
    const svelte = file(r.get('svelte'), `${name}.svelte`);
    assert.match(svelte, /ref\?: HTMLInputElement \| null;/, name);
    assert.match(svelte, /ref = \$bindable\(null\)/, name);
    assert.match(svelte, /<input bind:this=\{ref\}/, name);
    const angular = file(r.get('angular'), name === 'TextField' ? 'text-field.ts' : 'search.ts');
    assert.match(angular, /public readonly el = viewChild<ElementRef<HTMLInputElement>>\('el'\);/, name);
    assert.match(angular, /<input #el/, name);
    for (const target of ALL) assertClean(r.get(target));
  }
});

const PLAYER = [
  "import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';",
  'export interface PlayerHandle {',
  '  play: () => void;',
  '  stop: () => void;',
  '  seek?: (to: number) => void;',
  '}',
  'export const Player = forwardRef<PlayerHandle, { looping: boolean }>(function Player({ looping }, ref) {',
  '  const [playing, setPlaying] = useState(false);',
  '  const [at, setAt] = useState(0);',
  '  const audio = useRef<HTMLAudioElement>(null);',
  '  const base = useMemo(() => ({ play: () => setPlaying(true), stop: () => setPlaying(false) }), []);',
  '  useImperativeHandle(ref, () => (looping ? { ...base, seek: (to: number) => setAt(to) } : base), [base, looping]);',
  '  return <audio ref={audio} data-playing={playing} data-at={at} />;',
  '});',
].join('\n');

const DECK = [
  "import { useRef } from 'react';",
  "import { Player, type PlayerHandle } from './Player';",
  "import { TextField } from './TextField';",
  'export default function Deck() {',
  '  const player = useRef<PlayerHandle>(null);',
  '  const field = useRef<HTMLInputElement>(null);',
  '  return (',
  '    <div>',
  '      <Player ref={player} looping />',
  '      <TextField ref={field} label="Name" />',
  '      <button type="button" onClick={() => player.current?.play()}>Play</button>',
  '      <button type="button" onClick={() => field.current?.focus()}>Edit</button>',
  '    </div>',
  '  );',
  '}',
].join('\n');

const TEXT_FIELD = [
  "import { forwardRef } from 'react';",
  'export const TextField = forwardRef<HTMLInputElement, { label: string }>(({ label }, ref) => (',
  '  <label>',
  '    {label}',
  '    <input ref={ref} />',
  '  </label>',
  '));',
].join('\n');

test('a handle built from a spread and a choice, read live; a parent calling ref.current.method()', async () => {
  const r = await compileFiles({ 'Player.tsx': PLAYER, 'TextField.tsx': TEXT_FIELD, 'Deck.tsx': DECK }, 'Deck.tsx', ALL);
  const vue = file(r.get('vue'), 'Player.vue');
  // the handle follows `looping`: a computed of it, each member a getter of the current one
  assert.match(vue, /const handle = computed<PlayerHandle>\(\(\) =>\s*looping\s*\?/);
  assert.match(vue, /defineExpose\(\{\s*get play\(\) \{\s*return handle\.value\.play;\s*\},\s*get stop\(\) \{\s*return handle\.value\.stop;\s*\},\s*get seek\(\) \{\s*return handle\.value\.seek;\s*\},?\s*\}\);/);
  const vueDeck = file(r.get('vue'), 'Deck.vue');
  assert.match(vueDeck, /<Player ref="player" :looping="true" \/>/);
  // in the template a ref is unwrapped: the handle is read as `player` (`player.value` only in script code)
  assert.match(vueDeck, /<button type="button" @click="player\?\.play\(\)">Play<\/button>/);
  const svelte = file(r.get('svelte'), 'Player.svelte');
  assert.match(svelte, /const handle = \$derived<PlayerHandle>\(/);
  assert.match(svelte, /export function play\(\.\.\.args: Parameters<typeof handle\.play>\) \{\s*return handle\.play\(\.\.\.args\);\s*\}/);
  // a member one form lacks is called only where the current handle has it
  assert.match(svelte, /export function seek\(\.\.\.args: Parameters<NonNullable<typeof handle\.seek>>\) \{\s*return handle\.seek\?\.\(\.\.\.args\);\s*\}/);
  const svelteDeck = file(r.get('svelte'), 'Deck.svelte');
  // a handle is the child's exports (bind:this); a forwarded element is its `ref` prop (bind:ref)
  assert.match(svelteDeck, /<Player bind:this=\{player\}/);
  assert.match(svelteDeck, /<TextField bind:ref=\{field\}/);
  const angular = file(r.get('angular'), 'player.ts');
  assert.match(angular, /private readonly handle = computed<PlayerHandle>\(\(\) =>/);
  assert.match(angular, /public get seek\(\) \{\s*return this\.handle\(\)\.seek;\s*\}/);
  const angularDeck = file(r.get('angular'), 'deck.ts');
  // the parent queries the child's instance by its template variable; a forwarded element is the child's `el`
  assert.match(angularDeck, /protected readonly player = viewChild\('playerInstance', \{\s*read: Player,?\s*\}\);/);
  assert.match(angularDeck, /<ui-player #playerInstance/);
  assert.match(angularDeck, /\(click\)="player\(\)\?\.play\(\)"/);
  assert.match(angularDeck, /\(click\)="field\(\)\?\.el\(\)\?\.nativeElement\?\.focus\(\)"/);
  for (const target of ALL) assertClean(r.get(target));
});

test('a handle that is a value of the component: exposed as it is when it never changes', async () => {
  const source = [
    "import { forwardRef, useImperativeHandle, useState } from 'react';",
    'export interface DrawerHandle { open: () => void; close: () => void }',
    'export const Drawer = forwardRef<DrawerHandle>(function Drawer(_props, ref) {',
    '  const [shown, setShown] = useState(false);',
    '  const api = { open: () => setShown(true), close: () => setShown(false) };',
    '  useImperativeHandle(ref, () => api, [api]);',
    '  return <aside hidden={!shown}>drawer</aside>;',
    '});',
  ].join('\n');
  const r = await compileFiles({ 'Drawer.tsx': source }, 'Drawer.tsx', ALL);
  assert.match(file(r.get('vue'), 'Drawer.vue'), /defineExpose\(api\);/);
  const svelte = file(r.get('svelte'), 'Drawer.svelte');
  assert.match(svelte, /const handle: DrawerHandle = api;/);
  assert.match(svelte, /export function open\(\.\.\.args: Parameters<typeof handle\.open>\) \{\s*return handle\.open\(\.\.\.args\);\s*\}/);
  assert.match(file(r.get('angular'), 'drawer.ts'), /public get close\(\) \{\s*return this\.handle\.close;\s*\}/);
  for (const target of ALL) assertClean(r.get(target));
});

test('no faithful form, said precisely: a handle whose members nothing shows, a live value member in Svelte', async () => {
  const hidden = [
    "import { forwardRef, useImperativeHandle } from 'react';",
    'function makeHandle() { return { ping: () => 1 }; }',
    'export const Pinger = forwardRef(function Pinger(_props: { size?: number }, ref) {',
    '  useImperativeHandle(ref, () => makeHandle(), []);',
    '  return <i />;',
    '});',
  ].join('\n');
  const r = await compileFiles({ 'Pinger.tsx': hidden }, 'Pinger.tsx', ALL);
  for (const target of ALL) {
    // nothing reactive: Vue exposes the value as it is; Svelte and Angular must name each member
    const errors = (r.get(target)?.diagnostics ?? []).filter((d) => d.code === 'imperative-handle');
    if (target === 'vue') assert.deepEqual(errors, []);
    else assert.ok(errors.some((d) => d.severity === 'error' && /members are not visible/.test(d.message)), target);
  }
  const live = [
    "import { forwardRef, useImperativeHandle, useState } from 'react';",
    'export const Counter = forwardRef(function Counter(_props: { step?: number }, ref) {',
    '  const [count, setCount] = useState(0);',
    '  const base = { bump: () => setCount((c) => c + 1) };',
    '  useImperativeHandle(ref, () => ({ ...base, count }), [count]);',
    '  return <b>{count}</b>;',
    '});',
  ].join('\n');
  const c = await compileFiles({ 'Counter.tsx': live }, 'Counter.tsx', ['vue', 'svelte']);
  // Vue: a getter reads the current count
  assert.match(file(c.get('vue'), 'Counter.vue'), /get count\(\) \{\s*return handle\.value\.count;\s*\}/);
  assertClean(c.get('vue'));
  assert.ok(c.get('svelte')?.diagnostics.some((d) => d.code === 'imperative-handle' && d.severity === 'error' && /"count" is a value that follows reactive state/.test(d.message)));
});
