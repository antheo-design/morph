/**
 * Svelte, a value the component computes from a prop that may hold markup (`const picture = isPerState(art) ?
 * art[state] : art`): the caller's markup arrives as a snippet, so the value renders as a snippet where it is one and as
 * text otherwise, as React draws a child; never as the snippet function's source text. React draws no boolean, so a
 * boolean prints nothing. Each file passes the real Svelte compiler and the strict type check (status clean).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const CARD = `import type { ReactNode } from 'react';

type Mood = 'calm' | 'busy';
const isPerMood = (art: CardProps['art']): art is Partial<Record<Mood, ReactNode>> =>
  !!art && typeof art === 'object' && !('$$typeof' in art) && !Array.isArray(art) && ['calm', 'busy'].some((k) => k in art);

export interface CardProps {
  title: string;
  mood: Mood;
  art?: ReactNode | Partial<Record<Mood, ReactNode>>;
}

export function Card({ title, mood, art }: CardProps) {
  const picture = isPerMood(art) ? (art[mood] ?? art.calm) : art;
  const heading = title.toUpperCase();
  return (
    <section>
      <h2>{heading}</h2>
      {picture && <div className="art">{picture}</div>}
    </section>
  );
}
`;

const DEMO = `import { Card } from './Card';

export function Demo({ mood, ink }: { mood: 'calm' | 'busy'; ink: boolean }) {
  return (
    <div>
      <Card title="Markup" mood={mood} art={ink ? { calm: <i>calm sea</i>, busy: <b>storm</b> } : undefined} />
      <Card title="Text" mood={mood} art="just words" />
      <Card title="Nothing" mood={mood} />
    </div>
  );
}
`;

const svelteOf = async (files: Record<string, string>, entry: string) => {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['svelte'] });
    const tr = r.targets[0];
    assert.ok(tr);
    return tr;
  } finally {
    p.remove();
  }
};

test('a derived value that may hold the markup a caller passed renders as a snippet, text, or nothing', async () => {
  const tr = await svelteOf({ 'Card.tsx': CARD, 'Demo.tsx': DEMO }, 'Demo.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  assert.ok(tr.validated);
  const card = tr.files.find((f) => f.path.endsWith('Card.svelte'))?.contents ?? '';
  assert.match(card, /const picture = \$derived\(/);
  assert.match(card, /<div class="art">\{#if typeof picture === 'function'\}\{@render picture\(\)\}\{:else if typeof picture !== 'boolean'\}\{picture\}\{\/if\}<\/div\s*>/);
  // never printed as text on its own, except where React's `picture && …` was tested as a number (0 prints)
  assert.doesNotMatch(card, /<div class="art">\{picture\}/);
  assert.match(card, /\{:else if typeof picture === 'number'\}\{picture\}\{\/if\}/);
  // a derived value React types as text only stays text
  assert.match(card, /<h2>\{heading\}<\/h2\s*>/);
  const demo = tr.files.find((f) => f.path.endsWith('Demo.svelte'))?.contents ?? '';
  assert.match(demo, /\{#snippet /);
});

test('a derived value tested as a number renders as text inside that branch', async () => {
  const code = `import type { ReactNode } from 'react';

export function Count({ value }: { value: ReactNode | number }) {
  const shown = value === 0 ? 'none' : value;
  return <p>{typeof shown === 'number' ? <span>{shown}</span> : null}</p>;
}
`;
  const tr = await svelteOf({ 'Count.tsx': code }, 'Count.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Count.svelte'))?.contents ?? '';
  assert.match(out, /<span>\{shown\}<\/span>/);
});

test('markup beside a render function in a union comes through the function only: a snippet would be taken for it', async () => {
  const code = `import type { ReactNode } from 'react';

export function Erase({ word, art }: { word: string; art?: ReactNode | ((left: number) => ReactNode) }) {
  const left = Math.max(0, 1 - word.length / 10);
  const picture = typeof art === 'function' ? art(left) : art;
  return <div className="art">{picture}</div>;
}
`;
  const tr = await svelteOf({ 'Erase.tsx': code }, 'Erase.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = (tr.files.find((f) => f.path.endsWith('Erase.svelte'))?.contents ?? '').replace(/\s+/g, ' ');
  // the prop: text or nothing, or the render function, whose result may be a snippet; never a bare snippet
  assert.match(out, /art\?: \| string \| number \| boolean \| null \| undefined \| \(\(left: number\) => Snippet \| string \| number \| boolean \| null \| undefined\);/);
  assert.match(out, /\{#if typeof picture === 'function'\}\{@render picture\(\)\}\{:else if typeof picture !== 'boolean'\}\{picture\}\{\/if\}/);
});

test('a markup prop with a default draws nothing for a boolean, as React does, and its default only for undefined', async () => {
  const code = `import type { ReactNode } from 'react';

export function Badge({ icon = <b>*</b>, label }: { icon?: ReactNode; label: string }) {
  return <span>{icon}{label}</span>;
}
`;
  const tr = await svelteOf({ 'Badge.tsx': code }, 'Badge.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Badge.svelte'))?.contents ?? '';
  assert.match(out, /\{#if typeof icon === 'function'\}\{@render icon\(\)\}\{:else if typeof icon === 'boolean'\}\{:else if icon !== undefined\}\{icon\}\{:else\}<b>\*<\/b>\{\/if\}/);
});

test('a boolean read as a child prints nothing and a list of text prints its items joined, as React draws them', async () => {
  const code = `export function Names({ flag, parts, maybe, label }: { flag: boolean; parts: (string | number)[]; maybe?: string[]; label: string | boolean }) {
  return (
    <p>
      {parts}
      {maybe}
      {flag}
      {label}
    </p>
  );
}
`;
  const tr = await svelteOf({ 'Names.tsx': code }, 'Names.tsx');
  assert.equal(tr.status, 'clean', tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n'));
  const out = tr.files.find((f) => f.path.endsWith('Names.svelte'))?.contents ?? '';
  assert.match(out, /\{parts\.join\(''\)\}\{maybe\?\.join\(''\)\}\{#if typeof flag !== 'boolean'\}\{flag\}\{\/if\}\{#if typeof label !== 'boolean'\}\{label\}\{\/if\}/);
});
