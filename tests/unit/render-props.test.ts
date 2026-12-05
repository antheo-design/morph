/**
 * Markup passed to a component as a value: render props (`actions={(picked) => <Bar/>}`, children as a function) and
 * markup passed only while a test holds (`art={ink ? <Drawing/> : undefined}`). Vue: scoped slots and `v-if` on the
 * slot; Svelte: snippets with parameters, and a snippet passed under the test. Angular reports them (not printed yet).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileAll(files: Record<string, string>, targets: WebTarget[] = ['vue', 'svelte', 'angular']): Promise<Map<WebTarget, TargetResult>> {
  const proj = tempProject(files);
  try {
    const r = await compile(proj.file('Entry.tsx'), { targets });
    return new Map(r.targets.map((x) => [x.target as WebTarget, x]));
  } finally {
    proj.remove();
  }
}

function text(r: TargetResult | undefined, file: string): string {
  const f = r?.files.find((x) => x.path.endsWith(file));
  assert.ok(f, `${file} emitted: ${r?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function clean(r: TargetResult | undefined): void {
  assert.ok(r, 'compiled');
  const loud = r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`);
  assert.deepEqual(loud, [], `${r.target} ${r.status}`);
  assertAllCompile(r.target, r.files);
}

const CARD = `
import type { ReactNode } from 'react';
export default function Card({ art, title, items, actions }: { art?: ReactNode; title: string; items: string[]; actions?: (picked: string[], count: number) => ReactNode }) {
  return (
    <div className="card">
      {art && <div className="art">{art}</div>}
      <h2>{title}</h2>
      {actions && <span className="acts">{actions(items, items.length)}</span>}
    </div>
  );
}
`;

const DEMO = `
import Card from './Card';
export default function Demo({ ink }: { ink: boolean }) {
  return <Card title="T" items={['a']} art={ink ? <i className="ink" /> : undefined} actions={(picked, count) => <b className="act">{picked.join(',')} {count}</b>} />;
}
`;

test('render prop and conditional markup: Vue scoped slots, typed by defineSlots', async () => {
  const r = (await compileAll({ 'Entry.tsx': DEMO, 'Card.tsx': CARD })).get('vue');
  clean(r);
  const card = text(r, 'Card.vue');
  assert.match(card, /<slot name="actions" :picked="items" :count="items\.length" \/>/);
  assert.match(card, /defineSlots<\{\s*art\?\(\): unknown;\s*actions\?\(props: \{ picked: string\[\]; count: number \}\): unknown;\s*\}>\(\)/);
  assert.match(card, /v-if="\$slots\.actions"/);
  // markup arrives as the slot, text as the prop: the test sees either
  assert.match(card, /v-if="art \?\? \$slots\.art"/);
  // a render prop is a slot, not a prop
  assert.doesNotMatch(card, /actions\?: \(/);
  const demo = text(r, 'Demo.vue');
  assert.match(demo, /<template v-if="ink" #art>\s*<i class="ink"><\/i>\s*<\/template>/);
  assert.match(demo, /<template #actions="\{ picked, count \}">\s*<b class="act">\{\{ picked\.join\(','\) \}\} \{\{ count \}\}<\/b>/);
});

test('render prop and conditional markup: Svelte snippets with typed parameters, passed under the test', async () => {
  const r = (await compileAll({ 'Entry.tsx': DEMO, 'Card.tsx': CARD })).get('svelte');
  clean(r);
  const card = text(r, 'Card.svelte');
  assert.match(card, /actions\?: Snippet<\[string\[\], number\]>;/);
  assert.match(card, /\{@render actions\?\.\(items, items\.length\)\}/);
  const demo = text(r, 'Demo.svelte');
  assert.match(demo, /art=\{ink \? artSnippet : undefined\}/);
  assert.match(demo, /\{#snippet artSnippet\(\)\}<i class="ink"\s*><\/i>\{\/snippet\}/);
  assert.match(demo, /\{#snippet actions\(picked: string\[\], count: number\)\}<b class="act">\{picked\.join\(','\)\} \{count\}<\/b>\{\/snippet\}/);
});

test('render props on Angular: the emitter prints them (no gate reports them any more)', async () => {
  const r = (await compileAll({ 'Entry.tsx': DEMO, 'Card.tsx': CARD }, ['angular'])).get('angular');
  assert.ok(r);
  assert.ok(!r.diagnostics.some((d) => d.code === 'render-prop'), r.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | '));
});

test('children as a render function: the default scoped slot (Vue) and a children snippet with a parameter (Svelte)', async () => {
  const menu = `
import { useState, type ReactNode } from 'react';
export default function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="menu">
      <button type="button" onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className="menu-list">{children(() => setOpen(false))}</div>}
    </div>
  );
}
`;
  const entry = `
import Menu from './Menu';
export default function Demo({ items }: { items: string[] }) {
  return <Menu label="Open">{(close) => <ul>{items.map((i) => <li key={i}><button type="button" onClick={close}>{i}</button></li>)}</ul>}</Menu>;
}
`;
  const out = await compileAll({ 'Entry.tsx': entry, 'Menu.tsx': menu }, ['vue', 'svelte']);
  const vue = out.get('vue');
  clean(vue);
  assert.match(text(vue, 'Menu.vue'), /<slot :close="\(\) => \(open = false\)" \/>/);
  assert.match(text(vue, 'Menu.vue'), /default\?\(props: \{ close: \(\) => void \}\): unknown;/);
  assert.match(text(vue, 'Demo.vue'), /<template #default="\{ close \}">/);
  assert.match(text(vue, 'Demo.vue'), /@click="close"/);
  const svelte = out.get('svelte');
  clean(svelte);
  assert.match(text(svelte, 'Menu.svelte'), /children: Snippet<\[\(\) => void\]>;/);
  assert.match(text(svelte, 'Menu.svelte'), /\{@render children\?\.\(\(\) => open = false\)\}/);
  assert.match(text(svelte, 'Demo.svelte'), /\{#snippet children\(close: \(\) => void\)\}/);
});

test('markup chosen between two elements is always passed; markup never there is not passed', async () => {
  const entry = `
import Card from './Card';
export default function Demo({ wide }: { wide: boolean }) {
  return <Card title="T" items={[]} art={wide ? <i className="wide" /> : <b className="narrow" />} actions={undefined} />;
}
`;
  const out = await compileAll({ 'Entry.tsx': entry, 'Card.tsx': CARD }, ['vue', 'svelte']);
  const vue = text(out.get('vue'), 'Demo.vue');
  clean(out.get('vue'));
  assert.match(vue, /<template #art>\s*<i v-if="wide" class="wide"><\/i>\s*<b v-else class="narrow"><\/b>/);
  const svelte = text(out.get('svelte'), 'Demo.svelte');
  clean(out.get('svelte'));
  assert.match(svelte, /\{#snippet art\(\)\}\{#if wide\}<i class="wide"/);
  assert.doesNotMatch(svelte, /artSnippet/);
});

test('a render function with statements keeps a precise render-prop error', async () => {
  const entry = `
import Card from './Card';
export default function Demo() {
  return <Card title="T" items={[]} actions={(picked) => { const n = picked.length; return <b>{n}</b>; }} />;
}
`;
  const out = await compileAll({ 'Entry.tsx': entry, 'Card.tsx': CARD }, ['vue', 'svelte']);
  for (const r of out.values()) {
    assert.ok(r.diagnostics.some((d) => d.code === 'render-prop' && d.severity === 'error' && /more than one returned expression/.test(d.message) && d.line === 4), r.diagnostics.map((d) => d.message).join(' | '));
  }
});

test('markup for a prop the receiving component only reads as a value is reported, never dropped silently', async () => {
  const frame = `
export default function Frame({ title, header }: { title: string; header?: unknown }) {
  return <section className="frame" data-has-header={header !== undefined}>{title}</section>;
}
`;
  const entry = `
import Frame from './Frame';
export default function Demo() {
  return <Frame title="T" header={<b className="head">Head</b>} />;
}
`;
  const out = await compileAll({ 'Entry.tsx': entry, 'Frame.tsx': frame }, ['vue', 'svelte']);
  for (const r of out.values()) {
    assert.ok(r.diagnostics.some((d) => d.code === 'slot-prop' && d.severity === 'error' && /"header" on <Frame>/.test(d.message)), `${r.target}: ${r.diagnostics.map((d) => d.message).join(' | ')}`);
  }
});

test('markup held in locals and chosen by conditions is the slot content, read where the locals are in scope', async () => {
  const player = `
import type { ReactNode } from 'react';
export default function Player({ panel, strip }: { panel?: ReactNode; strip?: ReactNode }) {
  return <div className="player">{strip && <div className="strip">{strip}</div>}{panel && <div className="panel">{panel}</div>}</div>;
}
`;
  const entry = `
import Player from './Player';
export default function Music({ onCard, device, line }: { onCard: boolean; device: boolean; line: string }) {
  const content = <div className="content">{line}</div>;
  const lyricLine = line ? <p className="lyric">{line}</p> : null;
  return <Player strip={device ? content : undefined} panel={onCard ? content : device ? lyricLine || undefined : undefined} />;
}
`;
  const out = await compileAll({ 'Entry.tsx': entry, 'Player.tsx': player }, ['vue', 'svelte']);
  clean(out.get('vue'));
  clean(out.get('svelte'));
  const svelte = text(out.get('svelte'), 'Music.svelte');
  assert.match(svelte, /panel=\{onCard \|\| device && line \? panelSnippet : undefined\}/);
  assert.match(svelte, /\{#snippet panelSnippet\(\)\}\{#if onCard\}<div class="content">\{line\}<\/div\s*>\{:else if device\}\{#if line\}<p class="lyric">\{line\}<\/p>\{\/if\}\{\/if\}\{\/snippet\}/);
  assert.doesNotMatch(svelte, /\bcontent\b(?!")|lyricLine/);
  assert.match(text(out.get('vue'), 'Music.vue'), /<template v-if="onCard \|\| \(?device && line\)?" #panel>/);
});
