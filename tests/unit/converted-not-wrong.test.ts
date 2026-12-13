/**
 * Four output faults that made files convert with no error yet render other than React (found once 0.3.9's module
 * markup let the site's SelectField, ProofChip, StarterPrompts and MemoryLedger through):
 * - an effect whose dependency is a live member of a hook's object (`[layer.shown]` of `const layer = useLayer()`) ran
 *   once at mount, so the list it shows never opened (Vue, Svelte, Angular);
 * - a row value after the row's early return on a tag (`if (p.type === 'text') return …; const v = map.get(p.claim.id)`)
 *   was computed for every row, and threw on the rows React returned from (Vue's whole component went blank);
 * - a call of a module function that builds elements, inside a private component written in place in another's
 *   markup, was printed as text on Vue (`{{ wordNodes(…).nodes }}`: "Converting circular structure to JSON");
 * - an inline callback ref that acts on its element (`el.focus()`) ran on Vue while the parent's attributes (`inert`)
 *   were not yet patched, so the focus never moved.
 * Each case goes through the real Vue and Svelte compilers and Angular's strict templates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n');
const file = (tr: TargetResult | undefined, re: RegExp): string => tr?.files.find((f) => re.test(f.path))?.contents ?? '';
const of = (r: { targets: TargetResult[] }, target: string): TargetResult => r.targets.find((x) => x.target === target) as TargetResult;

function assertConverts(tr: TargetResult): void {
  assert.ok(tr.status === 'clean' || tr.status === 'partial', `${tr.target}: ${loud(tr)}`);
  assert.ok(!tr.diagnostics.some((d) => d.severity === 'error'), `${tr.target}: ${loud(tr)}`);
  assertAllCompile(tr.target, tr.files);
}

test("an effect on a live member of a hook's object follows it, on every web target", async () => {
  const p = tempProject({
    'use-layer.ts': [
      "import { useState } from 'react';",
      'export function useLayer() {',
      "  const [state, setState] = useState<'closed' | 'open'>('closed');",
      "  return { state, shown: state !== 'closed', toggle: () => setState(state === 'open' ? 'closed' : 'open') };",
      '}',
      '',
    ].join('\n'),
    'Pop.tsx': [
      "import { useLayoutEffect, useRef } from 'react';",
      "import { useLayer } from './use-layer';",
      'export default function Pop() {',
      '  const layer = useLayer();',
      '  const box = useRef<HTMLDivElement>(null);',
      '  useLayoutEffect(() => {',
      '    const el = box.current;',
      '    if (!layer.shown || !el) return;',
      "    el.dataset.placed = 'yes';",
      '  }, [layer.shown]);',
      '  return (',
      '    <div>',
      '      <button type="button" onClick={layer.toggle}>Open</button>',
      '      {layer.shown && <div ref={box} className="pop">List</div>}',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Pop.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) assertConverts(tr);
    assert.match(file(of(r, 'vue'), /Pop\.vue$/), /watch\(\s*\(\) => layer\.shown,/);
    assert.match(file(of(r, 'svelte'), /Pop\.svelte$/), /\$effect\(\(\) => \{[\s\S]*?layer\.shown/);
    assert.doesNotMatch(file(of(r, 'svelte'), /Pop\.svelte$/), /onMount\(\(\) => \{\s*const el = box/);
    const ng = file(of(r, 'angular'), /pop\.ts$/);
    assert.match(ng, /afterRenderEffect\(/);
    assert.doesNotMatch(ng, /afterNextRender\(/);
  } finally {
    p.remove();
  }
});

test("a row value after the row's early return on a tag is computed only for the rows past it", async () => {
  const p = tempProject({
    'Answer.tsx': [
      "import { Fragment } from 'react';",
      "type Piece = { type: 'text'; text: string; key: string } | { type: 'claim'; claim: { id: string }; text: string; index: number };",
      "const PIECES: Piece[] = [{ type: 'text', text: 'It is ', key: 't0' }, { type: 'claim', claim: { id: 'c1' }, text: 'refundable', index: 0 }];",
      "export default function Answer({ pieces = PIECES, notes = new Map([['c1', 'policy']]) }: { pieces?: Piece[]; notes?: Map<string, string> }) {",
      '  return (',
      '    <p>',
      '      {pieces.map((p) => {',
      '        if (p.type === "text") return <Fragment key={p.key}>{p.text}</Fragment>;',
      '        const note = notes.get(p.claim.id);',
      '        const i = p.index;',
      '        return <mark key={p.claim.id} data-i={i} title={note}>{p.text}</mark>;',
      '      })}',
      '    </p>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  try {
    // (Angular writes the row's values inside its last branch, and refuses this fixture for its track key, located)
    const r = await compile(p.file('Answer.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) assertConverts(tr);
    const vue = file(of(r, 'vue'), /Answer\.vue$/);
    assert.match(vue, /const note = p\.type === 'text' \? undefined! : notes\.get\(p\.claim\.id\);/);
    assert.match(vue, /const i = p\.type === 'text' \? undefined! : p\.index;/);
  } finally {
    p.remove();
  }
});

test('a module builder called inside a private component written in place renders as markup on Vue', async () => {
  const p = tempProject({
    'Words.tsx': [
      "import { useState, type CSSProperties, type ReactNode } from 'react';",
      'function wordNodes(text: string) {',
      '  const nodes: ReactNode[] = [];',
      '  let wi = 0;',
      '  text.split(/(\\s+)/).forEach((w, i) => {',
      '    if (/^\\s+$/.test(w)) nodes.push(w);',
      "    else if (w) nodes.push(<span key={i} className=\"w\" style={{ '--wi': wi++ } as CSSProperties}>{w}</span>);",
      '  });',
      '  return { nodes, next: wi };',
      '}',
      'function Line({ text }: { text: string }) {',
      '  return <>{wordNodes(text).nodes}</>;',
      '}',
      "export default function Words({ text = 'one two' }: { text?: string }) {",
      '  const [on, setOn] = useState(false);',
      '  return <p onClick={() => setOn(!on)}>{on && <span className="ghost"><Line text={text} /></span>}</p>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Words.tsx'), { targets: ['vue', 'svelte'] });
    for (const tr of r.targets) assertConverts(tr);
    const vue = r.targets.find((x) => x.target === 'vue')?.files.map((f) => f.contents).join('\n') ?? '';
    assert.doesNotMatch(vue, /\{\{\s*wordNodes\(/);
    assert.match(vue, /markupNodes\(wordNodes\(text\)\.nodes\)/);
  } finally {
    p.remove();
  }
});

test('a Vue callback ref that acts on its element runs once the patch is in the DOM', async () => {
  const p = tempProject({
    'Compose.tsx': [
      "import { useState } from 'react';",
      'export default function Compose() {',
      '  const [adding, setAdding] = useState<{ fact: string } | null>(null);',
      '  return (',
      '    <div>',
      '      <button type="button" onClick={() => setAdding({ fact: "" })}>Add</button>',
      '      <div className="fold" inert={adding === null}>',
      '        <textarea',
      '          aria-label="Fact"',
      "          value={adding?.fact ?? ''}",
      '          ref={(el) => {',
      '            if (el && adding && !el.dataset.focused) {',
      "              el.dataset.focused = 'true';",
      '              el.focus();',
      '            } else if (el && !adding) delete el.dataset.focused;',
      '          }}',
      '          onChange={(e) => adding && setAdding({ fact: e.target.value })}',
      '        />',
      '      </div>',
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Compose.tsx'), { targets: ['vue'] });
    const vue = of(r, 'vue');
    assertConverts(vue);
    const out = file(vue, /Compose\.vue$/);
    assert.match(out, /import \{[^}]*\bqueuePostFlushCb\b[^}]*\} from 'vue';/);
    assert.match(out, /if \(el\)\s*queuePostFlushCb\(\s*Object\.assign\(run, \{\s*id: -1,?\s*\}\),?\s*\);?\s*else run\(\);/);
  } finally {
    p.remove();
  }
});
