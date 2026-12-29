/**
 * Type errors the strict check (vue-tsc / svelte-check) found in real components, each on its smallest source: module
 * constants a Vue template reads with nothing to set up, a ref given only while a test holds, and the constant tests a
 * render helper leaves once its arguments are written in place.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function both(files: Record<string, string>, entry: string): Promise<TargetResult[]> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) {
      assert.ok(tr.validated, `${tr.target}: ${tr.diagnostics.map((d) => d.message).join('\n')}`);
      assertAllCompile(tr.target, tr.files);
      assert.deepEqual(tr.diagnostics.filter((d) => d.code === 'type-error').map((d) => d.message), [], tr.target);
    }
    return r.targets;
  } finally {
    p.remove();
  }
}

const text = (tr: TargetResult | undefined, name: string): string => tr?.files.find((f) => f.path.endsWith(name))?.contents ?? '';

test('Vue: a template reading module constants, with nothing to set up, still sees them (a setup script beside the module script)', async () => {
  const [vue] = await both({ 'Board.tsx': "const NOW = '2026-11-06';\nconst ROWS = [NOW, NOW].map((d) => d.length);\nexport function Board() {\n  return <p data-now={NOW}>{ROWS.join(',')}</p>;\n}\n" }, 'Board.tsx');
  const board = text(vue, 'Board.vue');
  assert.match(board, /<script lang="ts">[^]*const NOW = '2026-11-06';[^]*<\/script>\s*<script setup lang="ts">\s*defineOptions\(\{ name: 'Board' \}\);\s*<\/script>/);
});

test('a ref given only while a test holds fills and empties as in React', async () => {
  const src = `import { useEffect, useRef } from 'react';
export function Pick({ after }: { after: boolean }) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    img.current?.decode();
  }, [after]);
  return <img ref={after ? img : undefined} src="/a.png" alt="" />;
}
`;
  const [vue, svelte] = await both({ 'Pick.tsx': src }, 'Pick.tsx');
  const v = text(vue, 'Pick.vue');
  assert.match(v, /current: HTMLImageElement \| null;/);
  assert.match(v, /:ref="after \? \(el\) => \(img\.current = el as HTMLImageElement \| null\) : undefined"/);
  const s = text(svelte, 'Pick.svelte');
  assert.match(s, /\{@attach after \? \(node\) => \{ img\.current = node; return \(\) => \{ img\.current = null; \}; \} : undefined\}/);
});

test('a render helper written in place with literal arguments leaves no constant test behind', async () => {
  const src = `export function Pair({ a, b }: { a: string; b: string }) {
  const side = (which: 'left' | 'right', label: string, slat?: number) => (
    <span className={which === 'left' ? 'l' : 'r'} data-slat={slat ? slat : undefined} aria-hidden={slat ? true : undefined}>
      {label}
    </span>
  );
  return <div>{side('left', a)}{side('right', b, 2)}</div>;
}
`;
  const [vue, svelte] = await both({ 'Pair.tsx': src }, 'Pair.tsx');
  for (const out of [text(vue, 'Pair.vue'), text(svelte, 'Pair.svelte')]) {
    assert.doesNotMatch(out, /'left' === 'left'|'right' === 'left'|undefined \?|2 \?/, out);
    assert.match(out, /class="l"/);
    assert.match(out, /class="r"/);
  }
});

test('Vue: a callback ref whose statements test the element keeps the narrowing React had', async () => {
  const src = `import { useRef } from 'react';
export function Cards({ ids }: { ids: number[] }) {
  const nodes = useRef(new Map<number, HTMLDivElement>());
  return <section>{ids.map((id) => <div key={id} ref={(el) => { if (el) nodes.current.set(id, el); else nodes.current.delete(id); }}>{id}</div>)}</section>;
}
`;
  const [vue] = await both({ 'Cards.tsx': src }, 'Cards.tsx');
  assert.match(text(vue, 'Cards.vue'), /\(node\) => \{\s*const el = node as HTMLDivElement \| null;\s*if \(el\)/);
});

test('a component file listing an imported type again exports it, as a re-export from where it is declared', async () => {
  const files = {
    'frame.ts': "export type Frame = 'none' | 'box';\n",
    'Pic.tsx': "import { type Frame } from './frame';\n\nexport type { Frame };\n\nexport function Pic({ frame = 'none' }: { frame?: Frame }) {\n  return <i data-frame={frame} />;\n}\n",
    'Use.tsx': "import { Pic, type Frame } from './Pic';\n\nconst FRAME: Frame = 'box';\n\nexport function Use() {\n  return <Pic frame={FRAME} />;\n}\n",
  };
  const [vue, svelte] = await both(files, 'Use.tsx');
  assert.match(text(vue, 'Pic.vue'), /export type \{ Frame \} from '\.\/frame';/);
  assert.match(text(svelte, 'Pic.svelte'), /export type \{ Frame \} from '\.\/frame';/);
});

test("a hook's aliased conditions keep narrowing the values they guard, the branch itself included", async () => {
  const src = `import { useState } from 'react';
export function useLevel(levels?: number[], controlled?: number) {
  const [internal] = useState(0);
  const levelMode = !!levels?.length;
  const snaps = levelMode ? levels : [0, 1];
  const isControlled = controlled !== undefined;
  const raw = isControlled ? controlled : internal;
  const top = Math.max(...snaps);
  const clamped = Math.min(raw, 10);
  return { top, clamped };
}
export function Level({ levels, value }: { levels?: number[]; value?: number }) {
  const { top, clamped } = useLevel(levels, value);
  return <b data-top={top}>{clamped}</b>;
}
`;
  const [vue, svelte] = await both({ 'Level.tsx': src }, 'Level.tsx');
  assert.match(text(vue, 'Level.vue'), /levelMode\.value \? levels\(\)! : \[0, 1\]/);
  assert.match(text(vue, 'Level.vue'), /isControlled\.value \? controlled\(\)! : internal\.value/);
  assert.match(text(svelte, 'Level.svelte'), /isControlled\S* \? controlled\S*! : internal/);
});

test("Vue: the file's own functions and hooks handed to event props take the DOM event Vue hands on", async () => {
  const src = `import type { KeyboardEvent, SyntheticEvent } from 'react';
export function stop(e: SyntheticEvent) {
  e.stopPropagation();
}
export function useKeys() {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.currentTarget.blur();
  };
  return { onKeyDown };
}
export function Pad() {
  const { onKeyDown } = useKeys();
  return <div tabIndex={0} onMouseDown={stop} onKeyDown={onKeyDown}>pad</div>;
}
`;
  const [vue] = await both({ 'Pad.tsx': src }, 'Pad.tsx');
  const pad = text(vue, 'Pad.vue');
  assert.match(pad, /function stop\(e: Event\)/);
  assert.match(pad, /\(e: KeyboardEvent\) => \{\s*\(e\.currentTarget as HTMLDivElement\)\.blur\(\);/);
});

test('Vue: a handler moved out of its v-if branch keeps what the branch proved; React 19.2 SubmitEvent is the DOM one', async () => {
  const src = `import { useState, type SubmitEvent } from 'react';
export function Find({ onSearch, onRetry }: { onSearch?: (q: string) => void; onRetry?: () => void }) {
  const [query, setQuery] = useState('');
  const [left, setLeft] = useState(3);
  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.currentTarget.reset();
  };
  return (
    <div>
      {onSearch ? (
        <form onSubmit={submit}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
          <button type="button" onClick={() => { setLeft(1); onSearch(query.trim()); }}>go</button>
        </form>
      ) : onRetry ? (
        <button type="button" onClick={() => { setLeft(0); onRetry(); }}>{left}</button>
      ) : null}
    </div>
  );
}
`;
  const [vue, svelte] = await both({ 'Find.tsx': src }, 'Find.tsx');
  const find = text(vue, 'Find.vue');
  assert.match(find, /onSearch!\(query\.value\.trim\(\)\)/);
  assert.match(find, /onRetry!\(\);/);
  assert.match(find, /\(e: SubmitEvent\) => \{/);
  assert.match(text(svelte, 'Find.svelte'), /e: SubmitEvent & \{\s*currentTarget: HTMLFormElement;?\s*\}/);
});

test('a timer ref started as undefined admits undefined; a handler typed by an aliased React import keeps its type', async () => {
  const src = `import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
export function Menu({ onPick }: { onPick: (key: string) => void }) {
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);
  const first = (e: ReactKeyboardEvent<HTMLButtonElement>) => e.key === 'Home';
  return (
    <button
      type="button"
      onKeyDown={(e) => {
        if (first(e) || e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(closing.current);
          closing.current = setTimeout(() => onPick(e.key), 10);
        }
      }}
    >
      pick
    </button>
  );
}
`;
  const [vue, svelte] = await both({ 'Menu.tsx': src }, 'Menu.tsx');
  const menu = text(vue, 'Menu.vue');
  assert.match(menu, /let closing: ReturnType<typeof setTimeout> \| undefined = undefined;/);
  assert.match(menu, /function handleKeydown\(e: KeyboardEvent\)/);
  assert.match(text(svelte, 'Menu.svelte'), /let closing: ReturnType<typeof setTimeout> \| undefined = undefined;/);
});

test("state an effect or a branch tested stays narrowed in the frame callback and the handler React's const kept it in", async () => {
  const src = `import { useEffect, useState } from 'react';
export function Secret() {
  const [secret, setSecret] = useState<string | null>(null);
  const [typed, setTyped] = useState(0);
  useEffect(() => {
    if (!secret || typed >= secret.length) return;
    const frame = requestAnimationFrame(() => setTyped((n) => Math.min(secret.length, n + 2)));
    return () => cancelAnimationFrame(frame);
  }, [secret, typed]);
  return (
    <div>
      <button type="button" onClick={() => setSecret('abc')}>make</button>
      {secret && (
        <button type="button" onClick={async () => { await navigator.clipboard.writeText(secret); setSecret(null); }}>
          {secret.slice(0, typed)}
        </button>
      )}
    </div>
  );
}
`;
  const [vue, svelte] = await both({ 'Secret.tsx': src }, 'Secret.tsx');
  assert.match(text(vue, 'Secret.vue'), /const (\w+) = secret\.value;\s*if \(!\1 \|\| typed\.value >= \1\.length\) return;\s*const frame = [^;]*\1\.length/);
  const s = text(svelte, 'Secret.svelte');
  assert.match(s, /const (\w+) = secret;\s*if \(!\1 \|\| typed >= \1\.length\) return;/);
  assert.match(s, /writeText\(secret!\)/);
});

test('Vue: a derived value tested in a computed stays narrowed in the callbacks of its branch', async () => {
  const src = `import { useMemo, useState } from 'react';
type Spec = { label: string };
export function Tiers({ ids, pick }: { ids: string[]; pick?: Record<string, Spec> }) {
  const [picked] = useState<{ specs?: Record<string, Spec> } | null>(pick ? { specs: pick } : null);
  const specs = picked?.specs;
  const labels = useMemo(() => (specs ? ids.map((id) => specs[id]?.label ?? id) : ids), [ids, specs]);
  return <p>{labels.join(', ')}</p>;
}
`;
  const [vue] = await both({ 'Tiers.tsx': src }, 'Tiers.tsx');
  assert.match(text(vue, 'Tiers.vue'), /specs\.value \? ids\.map\(\(id: string\) => specs\.value!\[id\]\?\.label \?\? id\) : ids/);
});

test("Vue: `typeof` of a state names the value its Ref holds", async () => {
  const src = `import { useState } from 'react';
export function Steps() {
  const [step, setStep] = useState<'why' | 'offer' | 'confirm'>('why');
  const go = (next: typeof step) => {
    setStep(next);
  };
  return <button type="button" onClick={() => go(step === 'why' ? 'offer' : 'confirm')}>{step}</button>;
}
`;
  const [vue] = await both({ 'Steps.tsx': src }, 'Steps.tsx');
  assert.match(text(vue, 'Steps.vue'), /const go = \(next: typeof step\.value\) =>/);
});

test('Svelte: a callback ref on an SVG element names the element, which Svelte types attachments on HTML only', async () => {
  const src = `import { useRef } from 'react';
export function Marks({ ds }: { ds: string[] }) {
  const paths = useRef<(SVGPathElement | null)[]>([]);
  return <svg viewBox="0 0 10 10">{ds.map((d, i) => <path key={d} d={d} ref={(el) => { paths.current[i] = el; }} />)}</svg>;
}
`;
  const [, svelte] = await both({ 'Marks.tsx': src }, 'Marks.tsx');
  assert.match(text(svelte, 'Marks.svelte'), /\{@attach \(node: SVGPathElement\) => \{/);
});
