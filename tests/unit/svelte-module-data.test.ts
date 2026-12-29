/**
 * Svelte, elements module code builds (src/targets/svelte/markup-data/module-data): a module table of elements, a table
 * of functions that return one, a module function that builds them in statements. The code stays as written with a
 * record in place of each element; the sites are snippets of `<Main>Elements.svelte`, exported from its module script;
 * the template draws each read through MarkupView, as React draws a child. Every file passes the real Svelte compiler
 * and the strict type check. A read that cannot be drawn exactly keeps the module-jsx error.
 *
 * Also, on Svelte: an async component (a React Server Component) writes no instance script or markup, so the Svelte
 * compiler never sees an `await` at the top of a component (validation-failed on Magic UI's tweet-card); a table of
 * motion elements keyed by their tags read with an `as` prop is a motion element of that tag (src/targets/svelte/
 * motion-table); useAnimationFrame; a row's object of React DOM props spread onto elements gets the DOM's names.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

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

const said = (tr: { diagnostics: { code: string; message: string }[] }): string => tr.diagnostics.map((d) => `${d.code}: ${d.message}`).join('\n');

const DISC = `import React from 'react';

const DOODLES = [
  <path key="star" d="M10 2.5 11.4 8.6 17.5 10Z" fill="currentColor" />,
  <g key="dots" fill="currentColor">
    <circle cx="6" cy="7" r="2" />
    <circle cx="14" cy="9" r="1.6" />
  </g>,
];

const STICKERS: ((g: string) => React.ReactElement)[] = [
  (g) => <path key="burst" d="M10 .8 11.1 8.9Z" fill={\`url(#\${g}-chrome)\`} stroke="#fff" />,
  (g) => (
    <g key="orb">
      <circle cx="10" cy="10" r="4.6" fill={\`url(#\${g}-glass)\`} />
    </g>
  ),
];

function pick<T>(shapes: T[], count: number) {
  return Array.from({ length: count }, (_, i) => ({ key: i, art: shapes[i % shapes.length], size: 6 + i }));
}

export function Disc({ y2k, count, gid }: { y2k: boolean; count: number; gid: string }) {
  return (
    <div className="disc">
      {(y2k ? pick(STICKERS.map((draw) => draw(gid)), count) : pick(DOODLES, count)).map(({ key, art, size }) => (
        <svg key={key} viewBox="0 0 20 20" style={{ width: \`\${size}%\` }}>
          {art}
        </svg>
      ))}
    </div>
  );
}
`;

test('a module table of elements and a table of functions returning one: records, snippets in a file of their own', async () => {
  const tr = await svelteOf({ 'Disc.tsx': DISC }, 'Disc.tsx');
  assert.equal(tr.status, 'clean', said(tr));
  assert.ok(tr.validated);
  const disc = tr.files.find((f) => f.path.endsWith('Disc.svelte'))?.contents ?? '';
  const sites = tr.files.find((f) => f.path.endsWith('DiscElements.svelte'))?.contents ?? '';
  // the tables stay module code, each element a record (the key React keeps, the values the element reads)
  assert.match(disc, /const DOODLES = \[\s*\{\s*draw: doodlesItem,\s*key: 'star',?\s*\},\s*\{\s*draw: doodlesItem2,\s*key: 'dots',?\s*\},?\s*\];/);
  assert.match(disc, /const STICKERS: \(\(g: string\) => Markup\)\[\] = \[/);
  assert.match(disc, /\(g\) => \(\{\s*draw: stickersItem,\s*key: 'burst',\s*fill: `url\(#\$\{g\}-chrome\)`,?\s*\}\)/);
  assert.match(disc, /import \{ doodlesItem, doodlesItem2, stickersItem, stickersItem2 \} from '\.\/DiscElements\.svelte';/);
  assert.match(disc, /import type \{ Markup \} from '\.\/markup';/);
  // the loop item React rendered as a child is drawn as React draws one
  assert.match(disc, /<MarkupView value=\{art\} \/>/);
  assert.match(disc, /import MarkupView from '\.\/MarkupView\.svelte';/);
  // the sites: snippets that read only their record, exported from the module script
  assert.match(sites, /<script module lang="ts">/);
  assert.match(sites, /export \{ doodlesItem, doodlesItem2, stickersItem, stickersItem2 \};/);
  assert.match(sites, /\{#snippet doodlesItem\(el: MarkupElement\)\}<path d="M10 2\.5 11\.4 8\.6 17\.5 10Z" fill="currentColor"\s*\/>\{\/snippet\}/);
  assert.match(sites, /\{#snippet stickersItem\(el: MarkupElement & \{ fill: string; \}\)\}<path d="M10 \.8 11\.1 8\.9Z" fill=\{el\.fill\} stroke="#fff"\s*\/>\{\/snippet\}/);
  assert.ok(!tr.diagnostics.some((d) => d.code === 'module-jsx'), said(tr));
});

const SEARCH = `import type { ReactNode } from 'react';

type Range = [number, number];

function marked(text: string, ranges: Range[]) {
  if (!ranges.length) return text;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([s, e], i) => {
    if (s > at) out.push(text.slice(at, s));
    out.push(
      <mark key={i} className="hit">
        {text.slice(s, e)}
      </mark>,
    );
    at = e;
  });
  if (at < text.length) out.push(text.slice(at));
  return out;
}

export function Results({ items, ranges }: { items: { id: string; label: string }[]; ranges: Range[] }) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>
          <span className="title">{marked(item.label, ranges)}</span>
        </li>
      ))}
    </ul>
  );
}
`;

test('a module function that builds elements in statements keeps its code; its call is drawn by MarkupView', async () => {
  const tr = await svelteOf({ 'Results.tsx': SEARCH }, 'Results.tsx');
  assert.equal(tr.status, 'clean', said(tr));
  assert.ok(tr.validated);
  const results = tr.files.find((f) => f.path.endsWith('Results.svelte'))?.contents ?? '';
  const sites = tr.files.find((f) => f.path.endsWith('ResultsElements.svelte'))?.contents ?? '';
  assert.match(results, /const out: Markup\[\] = \[\];/);
  assert.match(results, /out\.push\(\{\s*draw: markedItem,\s*key: i,\s*child: text\.slice\(s, e\),?\s*\}\);/);
  assert.match(results, /<span class="title"\s*><MarkupView value=\{marked\(item\.label, ranges\)\} \/><\/span/);
  assert.match(sites, /\{#snippet markedItem\(el: MarkupElement & \{ child: string; \}\)\}<mark class="hit">\{el\.child\}<\/mark>\{\/snippet\}/);
});

test('data drawn beside snippet values in one place, or passed to a component, keeps its module-jsx error', async () => {
  // exported, DOODLES is markup the file's data holds as snippets: a loop that mixes it with STICKERS' records has no
  // one form MarkupView draws, so STICKERS stays reported
  const exported = await svelteOf({ 'Disc.tsx': DISC.replace('const DOODLES = [', 'export const DOODLES = [') }, 'Disc.tsx');
  assert.equal(exported.status, 'unsupported');
  assert.ok(exported.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error' && d.message.includes('STICKERS')), said(exported));
  assert.ok(!exported.files.some((f) => f.path.endsWith('DiscElements.svelte')));
  const passed = `import { Badge } from './Badge';

const ICONS = [<svg key="a" viewBox="0 0 2 2"><path d="M0 0h2v2Z" /></svg>, <b key="b">b</b>];

export function Row({ label, n }: { label: string; n: number }) {
  return <div>{ICONS.slice(0, n).map((icon, i) => <Badge key={i} icon={icon} label={label} />)}</div>;
}
`;
  const badge = `import type { ReactNode } from 'react';
export function Badge({ icon, label }: { icon: ReactNode; label: string }) {
  return <span>{icon}{label}</span>;
}
`;
  const tr = await svelteOf({ 'Row.tsx': passed, 'Badge.tsx': badge }, 'Row.tsx');
  assert.ok(tr.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error' && d.message.includes('ICONS')), said(tr));
  assert.ok(!tr.files.some((f) => f.path.endsWith('RowElements.svelte')));
});

const RISE = `import type { ReactNode } from 'react';
import { motion } from 'framer-motion';

const motionElements = {
  div: motion.div,
  span: motion.span,
  p: motion.p,
};

type Tag = keyof typeof motionElements;

export function Rise({ children, as: Component = 'div', delay = 0 }: { children: ReactNode; as?: Tag; delay?: number }) {
  const MotionComponent = motionElements[Component];
  return (
    <MotionComponent className="rise" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay }}>
      {children}
    </MotionComponent>
  );
}
`;

test('a table of motion elements keyed by their tags, read with the as prop: a motion element of that tag', async () => {
  const tr = await svelteOf({ 'Rise.tsx': RISE }, 'Rise.tsx');
  assert.notEqual(tr.status, 'unsupported', said(tr));
  assert.ok(tr.validated, said(tr));
  assert.ok(!tr.diagnostics.some((d) => d.code === 'motion-value'), said(tr));
  const rise = tr.files.find((f) => f.path.endsWith('Rise.svelte'))?.contents ?? '';
  assert.match(rise, /<svelte:element\s+this=\{Component\}\s+class="rise"\s+use:motionAction=\{\{[^]*initial: \{\s*opacity: 0,\s*y: 8,?\s*\}/);
  assert.doesNotMatch(rise, /motionElements|MotionComponent/);
});

test('a table of motion elements read any other way keeps the motion-value error', async () => {
  const code = RISE.replace('const MotionComponent = motionElements[Component];', "const MotionComponent = motionElements[Component === 'p' ? 'span' : Component];");
  const tr = await svelteOf({ 'Rise.tsx': code }, 'Rise.tsx');
  assert.ok(tr.diagnostics.some((d) => d.code === 'motion-value' && d.severity === 'error'), said(tr));
});

test('a motion element spreading an entry of a table of Framer props gets them as its own motion props', async () => {
  const code = `import { motion } from 'framer-motion';

const presets = {
  up: { initial: { y: 40, opacity: 0 }, animate: { y: 0, opacity: 1 }, exit: { y: 40, opacity: 0 } },
  left: { initial: { x: -60, opacity: 0 }, animate: { x: 0, opacity: 1 }, exit: { x: -60, opacity: 0 } },
};

export function Pop({ style = 'up', label }: { style?: keyof typeof presets; label: string }) {
  const selected = presets[style];
  return <motion.div {...selected} transition={{ duration: 0.2 }}>{label}</motion.div>;
}
`;
  const tr = await svelteOf({ 'Pop.tsx': code }, 'Pop.tsx');
  // (the exit of an exported component's root element is the motion-exit warning it always was)
  assert.deepEqual(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['motion-exit'], said(tr));
  const out = tr.files.find((f) => f.path.endsWith('Pop.svelte'))?.contents ?? '';
  assert.match(out, /animate: selected\.animate,\s*exit: selected\.exit,\s*initial: selected\.initial\s*\}\}/);
  assert.doesNotMatch(out, /\{\.\.\.selected\}/);
  // an entry with other keys: the spread stays reported
  const mixed = await svelteOf({ 'Pop.tsx': code.replace("left: { initial", "left: { title: 'x', initial") }, 'Pop.tsx');
  assert.ok(mixed.diagnostics.some((d) => d.code === 'motion-spread'), said(mixed));
});

test('useAnimationFrame: the callback on each frame, time counted from the first frame, removed on unmount', async () => {
  const code = `import { useRef, useState } from 'react';
import { useAnimationFrame } from 'framer-motion';

export function Spinner({ speed }: { speed: number }) {
  const [turn, setTurn] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useAnimationFrame((time, delta) => {
    setTurn((time * speed) / 1000);
    if (box.current) box.current.dataset.delta = String(Math.round(delta));
  });
  return <div ref={box} style={{ transform: \`rotate(\${turn}deg)\` }}>spin</div>;
}
`;
  const tr = await svelteOf({ 'Spinner.tsx': code }, 'Spinner.tsx');
  assert.equal(tr.status, 'clean', said(tr));
  assert.ok(tr.validated);
  const out = tr.files.find((f) => f.path.endsWith('Spinner.svelte'))?.contents ?? '';
  assert.match(out, /import \{ cancelFrame, frame \} from 'motion';/);
  assert.match(out, /let firstFrame = 0;/);
  assert.match(out, /\$effect\(\(\) => \{\s*const frameCallback: \(time: number, delta: number\) => void = \(time: number, delta: number\) => \{/);
  assert.match(out, /const tick = \(\{\s*timestamp,\s*delta,?\s*\}: \{\s*timestamp: number;\s*delta: number;?\s*\}\) => \{\s*if \(!firstFrame\) firstFrame = timestamp;\s*frameCallback\(timestamp - firstFrame, delta\);\s*\};/);
  assert.match(out, /frame\.update\(tick, true\);\s*return \(\) => cancelFrame\(tick\);/);
  // a callback that takes the time only still type-checks (Framer calls it with both)
  const one = await svelteOf({ 'Spinner.tsx': code.replace('(time, delta) => {', '(time) => {').replace(/\n\s*if \(box\.current\)[^\n]*/, '') }, 'Spinner.tsx');
  assert.equal(one.status, 'clean', said(one));
});

test("a row's object of React DOM props spread onto elements is written with the DOM's names", async () => {
  const code = `import { useState } from 'react';

export function Menu({ items }: { items: string[] }) {
  const [picked, setPicked] = useState(-1);
  return (
    <ul>
      {items.map((item, i) => {
        const props = { className: i === picked ? 'row on' : 'row', tabIndex: -1, onClick: () => setPicked(i), onFocus: () => setPicked(i) } as const;
        return (
          <li key={item}>
            <button type="button" {...props}>{item}</button>
          </li>
        );
      })}
    </ul>
  );
}
`;
  const tr = await svelteOf({ 'Menu.tsx': code }, 'Menu.tsx');
  assert.equal(tr.status, 'clean', said(tr));
  const out = tr.files.find((f) => f.path.endsWith('Menu.svelte'))?.contents ?? '';
  assert.match(out, /\{@const props = \{\s*class: i === picked \? 'row on' : 'row',\s*tabindex: -1,\s*onclick: \(\) => picked = i,\s*onfocusin: \(\) => picked = i,?\s*\} as const\}/);
  assert.match(out, /<button type="button" \{\.\.\.props\}>/);
});

const TWEET = `async function load(id: string): Promise<string> {
  return id;
}

export function Skeleton({ lines }: { lines: number }) {
  return <div className="skeleton">{lines}</div>;
}

export default async function Tweet({ id }: { id: string }) {
  const text = await load(id);
  return <article>{text}</article>;
}
`;

test('an async component writes no instance script or markup: the Svelte compiler sees no await', async () => {
  const tr = await svelteOf({ 'Tweet.tsx': TWEET }, 'Tweet.tsx');
  assert.equal(tr.status, 'unsupported');
  assert.ok(tr.diagnostics.some((d) => d.code === 'async-component' && d.severity === 'error'), said(tr));
  assert.ok(!tr.diagnostics.some((d) => d.code === 'validation-failed'), said(tr));
  const tweet = tr.files.find((f) => f.path.endsWith('Tweet.svelte'))?.contents ?? '';
  assert.doesNotMatch(tweet, /await/);
  assert.match(tweet, /<!-- antheo-morph: not converted: Tweet is an async component/);
  // the file's other component still converts
  const skeleton = tr.files.find((f) => f.path.endsWith('Skeleton.svelte'))?.contents ?? '';
  assert.match(skeleton, /<div class="skeleton">\{lines\}<\/div>/);
});

test('a file that uses only the other component of a file with an async one converts, validated', async () => {
  const card = `import { Skeleton } from './Tweet';
export function Card() {
  return <section><Skeleton lines={3} /></section>;
}
`;
  const tr = await svelteOf({ 'Tweet.tsx': TWEET, 'Card.tsx': card }, 'Card.tsx');
  assert.ok(tr.validated, said(tr));
  assert.ok(!tr.diagnostics.some((d) => d.code === 'validation-failed'), said(tr));
  assert.ok(tr.diagnostics.some((d) => d.code === 'async-component' && d.severity === 'warning'), said(tr));
});
