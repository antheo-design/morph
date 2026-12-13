/**
 * Markup held at module level that a component reads through code of its own (0.3.9):
 * - a component's function that picks a module table's element by its argument (`const ic = (n) => icons?.[n] ??
 *   ICONS[n]`, rendered `{ic('pin')}`), a table that may hold more keys than the key's type (`Record<Kind | 'trace',
 *   ReactNode>` read with a `Kind`);
 * - a module function that makes components (`export const IconChevron = make(<path …/>)`);
 * - a module function that splits text into word elements with a custom property per word (`style={{ '--wi': wi } as
 *   CSSProperties}`), rendered as a member of what it returns (`{wordNodes(text, 0, 'r').nodes}`).
 * Until 0.3.8 each was a `module-jsx` error on every target. Each case goes through the real Vue and Svelte compilers
 * and Angular's strict templates; what still does not convert stays a located refusal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const TARGETS = ['vue', 'svelte', 'angular'] as const;
const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n');
const file = (tr: TargetResult | undefined, re: RegExp): string => tr?.files.find((f) => re.test(f.path))?.contents ?? '';
const of = (r: { targets: TargetResult[] }, target: string): TargetResult => r.targets.find((x) => x.target === target) as TargetResult;

function assertClean(tr: TargetResult): void {
  assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
  assert.ok(tr.validated, `${tr.target}: passes its compiler and the strict type check`);
  assert.ok(!tr.diagnostics.some((d) => d.code === 'module-jsx' || d.code === 'jsx-in-script'), tr.target);
  assertAllCompile(tr.target, tr.files);
}

const LEDGER = `import type { ReactNode } from 'react';
type Kind = 'model' | 'tool';
type Icon = Kind | 'trace' | 'pin';
interface Span { id: string; kind: Kind; label: string }
const svg = (d: ReactNode) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {d}
  </svg>
);
const ICONS: Record<Icon, ReactNode> = {
  trace: svg(<path d="M2.5 3.5h5M4.5 8h6" />),
  model: svg(
    <>
      <circle cx="8" cy="6" r="3" />
      <path d="M6 13.5h4" />
    </>,
  ),
  tool: svg(<path d="m5.5 4.5-3.5 3.5 3.5 3.5" />),
  pin: svg(<path d="M8 13.5V9.5M5 9.5h6" />),
};
const SPANS: Span[] = [
  { id: 'a', kind: 'model', label: 'Plan' },
  { id: 'b', kind: 'tool', label: 'Search' },
];
export default function Ledger({ icons, spans = SPANS }: { icons?: Partial<Record<Icon, ReactNode>>; spans?: Span[] }) {
  const ic = (name: Icon) => icons?.[name] ?? ICONS[name];
  const iconOf = (k: Kind) => icons?.[k] ?? ICONS[k];
  return (
    <ul>
      <li className="head">{ic('trace')} Trace</li>
      {spans.map((s) => (
        <li key={s.id}>
          <span className="icon">{iconOf(s.kind)}</span>
          {s.label}
          <span className="pin">{ic('pin')}</span>
        </li>
      ))}
    </ul>
  );
}
`;

test("a component's function that picks a module table's element by its argument is written where markup calls it, on every web target", async () => {
  const p = tempProject({ 'Ledger.tsx': LEDGER });
  try {
    const r = await compile(p.file('Ledger.tsx'), { targets: [...TARGETS] });
    for (const tr of r.targets) assertClean(tr);
    const vue = file(of(r, 'vue'), /Ledger\.vue$/);
    // the table and the pick are gone from the code; each call is the table's branches in place
    assert.doesNotMatch(vue, /ICONS|const ic =|iconOf/);
    assert.match(vue, /v-if="icons\?\.\[s\.kind\] != null"/);
    assert.match(vue, /<svg v-if="s\.kind === 'model'"/);
    const svelte = file(of(r, 'svelte'), /Ledger\.svelte$/);
    assert.doesNotMatch(svelte, /ICONS|const ic =|iconOf/);
    const ng = file(of(r, 'angular'), /ledger\.ts$/);
    assert.doesNotMatch(ng, /ICONS|iconOf/);
    // a key typed `Kind` never picks 'trace' or 'pin': those branches are left out (Angular's strict check refused
    // "the types 'Kind' and '\"trace\"' have no overlap")
    for (const out of [vue, svelte, ng]) {
      assert.doesNotMatch(out, /s\.kind === 'trace'|s\.kind === 'pin'/);
      assert.match(out, /s\.kind === 'tool'/);
    }
  } finally {
    p.remove();
  }
});

test('a pick that script code also calls keeps its located error', async () => {
  const p = tempProject({
    'Ledger.tsx': LEDGER.replace("const iconOf = (k: Kind) => icons?.[k] ?? ICONS[k];", "const iconOf = (k: Kind) => icons?.[k] ?? ICONS[k];\n  const first = ic('pin');\n  void first;"),
  });
  try {
    const r = await compile(p.file('Ledger.tsx'), { targets: [...TARGETS], validate: false });
    for (const tr of r.targets) {
      assert.notEqual(tr.status, 'clean', tr.target);
      assert.ok(tr.diagnostics.some((d) => d.severity === 'error' && (d.code === 'module-jsx' || d.code === 'jsx-in-script') && d.line), `${tr.target}: ${loud(tr)}`);
    }
  } finally {
    p.remove();
  }
});

test('a pick written under a row that declares one of its names again is said, located, never written to read the row', async () => {
  const p = tempProject({
    'Ledger.tsx': [
      "import type { ReactNode } from 'react';",
      "type Icon = 'a' | 'b';",
      'const ICONS: Record<Icon, ReactNode> = { a: <svg viewBox="0 0 16 16"><path d="M1 1h4" /></svg>, b: <svg viewBox="0 0 16 16"><circle cx="2" cy="2" r="1" /></svg> };',
      'export default function Ledger({ icons, rows = [{ icons: 1 }] }: { icons?: Partial<Record<Icon, ReactNode>>; rows?: { icons: number }[] }) {',
      '  const ic = (name: Icon) => icons?.[name] ?? ICONS[name];',
      '  return <ul>{rows.map((icons, i) => <li key={i}>{icons.icons}{ic(\'a\')}</li>)}</ul>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Ledger.tsx'), { targets: [...TARGETS], validate: false });
    for (const tr of r.targets) assert.ok(tr.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error' && d.line === 6 && /which a loop row here declares again/.test(d.message)), `${tr.target}: ${loud(tr)}`);
  } finally {
    p.remove();
  }
});

const ICON_FILE = `import type { SVGProps } from 'react';
type P = SVGProps<SVGSVGElement> & { size?: number };
const STROKE = 1.6;
const make = (paths: React.ReactNode) =>
  function Icon({ size = 16, ...rest }: P) {
    return (
      <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={STROKE} aria-hidden="true" {...rest}>
        {paths}
      </svg>
    );
  };
export const IconChevron = make(<path d="m5 7 4 4 4-4" />);
export const IconCheck = make(
  <>
    <path d="m4 9 3.5 3.5L14 6" />
    <circle cx="9" cy="9" r="1" />
  </>,
);
`;

const FIELD = `import { useState } from 'react';
import { IconCheck, IconChevron } from './icons';
export default function Field({ label = 'Status' }: { label?: string }) {
  const [on, setOn] = useState(false);
  return (
    <button type="button" className="field" onClick={() => setOn(!on)}>
      {label}
      <IconChevron size={15} className="chev" />
      {on && <IconCheck size={14} />}
    </button>
  );
}
`;

test('a module function that makes components: each component it makes is a component of its own, on every web target', async () => {
  const p = tempProject({ 'icons.tsx': ICON_FILE, 'Field.tsx': FIELD });
  try {
    const r = await compile(p.file('Field.tsx'), { targets: [...TARGETS] });
    for (const tr of r.targets) assertClean(tr);
    const chevron = file(of(r, 'vue'), /IconChevron\.vue$/);
    assert.match(chevron, /const \{ size = 16 \} = defineProps<Props>\(\);/);
    assert.match(chevron, /<path d="m5 7 4 4 4-4" \/>\s*<\/svg>/);
    assert.match(file(of(r, 'svelte'), /IconCheck\.svelte$/), /<circle cx="9" cy="9" r="1"\s*\/><\/svg>/);
    const ng = file(of(r, 'angular'), /icons\.ts$/);
    assert.match(ng, /export class IconChevron \{/);
    assert.match(ng, /export class IconCheck \{/);
    assert.doesNotMatch(ng, /\bmake\b/);
  } finally {
    p.remove();
  }
});

test('a component factory called with a value made at run time keeps its located error', async () => {
  const p = tempProject({
    'icons.tsx': ICON_FILE.replace('make(<path d="m5 7 4 4 4-4" />)', 'make(<path d={String(Date.now() % 2)} />)'),
    'Field.tsx': FIELD,
  });
  try {
    const r = await compile(p.file('Field.tsx'), { targets: [...TARGETS], validate: false });
    for (const tr of r.targets) {
      // the factory stays as written: its markup is refused where the module holds it, never a component made up
      assert.notEqual(tr.status, 'clean', tr.target);
      assert.ok(tr.diagnostics.some((d) => (d.code === 'module-jsx' || d.code === 'jsx-in-expression') && d.severity === 'error'), `${tr.target}: ${loud(tr)}`);
      assert.ok(!tr.files.some((f) => /IconChevron\.(vue|svelte)$/.test(f.path)), tr.target);
    }
  } finally {
    p.remove();
  }
});

const WORDS = `import { Fragment, useState, type CSSProperties, type ReactNode } from 'react';
function wordNodes(text: string, start: number, keyPrefix: string) {
  const nodes: ReactNode[] = [];
  let wi = start;
  text.split(/(\\s+)/).forEach((w, i) => {
    if (!w) return;
    if (/^\\s+$/.test(w)) nodes.push(w);
    else
      nodes.push(
        <span key={\`\${keyPrefix}\${i}\`} className="w" style={{ '--wi': wi++ } as CSSProperties}>
          {w}
        </span>,
      );
  });
  return { nodes, next: wi };
}
function renderWords(text: string, start: number, hit?: (word: string) => boolean) {
  let n = start;
  return text.split(/(\\s+)/).map((part, i) => {
    if (!part) return null;
    if (/^\\s+$/.test(part)) return part;
    const wi = n++;
    return (
      <span key={i} className="pw" style={{ '--wi': wi } as CSSProperties} data-hit={hit?.(part) ? 'true' : undefined}>
        {part}
      </span>
    );
  });
}
export default function Words({ text = 'one two  three' }: { text?: string }) {
  const [more, setMore] = useState(false);
  const hit = (w: string) => more && w === 'two';
  const shown = more ? text + ' four' : text;
  return (
    <div onClick={() => setMore(!more)}>
      <p>{wordNodes(shown, 0, 'r').nodes}</p>
      <p>{[shown].map((s, k) => <Fragment key={k}>{wordNodes(s, 2, \`\${k}-\`).nodes}</Fragment>)}</p>
      <p>{renderWords(shown, 0, hit)}</p>
    </div>
  );
}
`;

test('module functions that split text into word elements with a custom property each: Vue render-function code, Svelte records; Angular says why not', async () => {
  const p = tempProject({ 'Words.tsx': WORDS });
  try {
    const r = await compile(p.file('Words.tsx'), { targets: [...TARGETS] });
    for (const target of ['vue', 'svelte'] as const) assertClean(of(r, target));
    const vue = file(of(r, 'vue'), /Words\.vue$/);
    // the style object's type assertion changes nothing: an exact h() style, the custom property as it is
    assert.match(vue, /style: \{\s*'--wi': wi\+\+,?\s*\}/);
    assert.match(vue, /markupNodes\(wordNodes\(shown, 0, 'r'\)\.nodes\)/);
    // Svelte: the records' snippets, with the style helper declared beside them
    const elements = file(of(r, 'svelte'), /WordsElements\.svelte$/);
    assert.match(elements, /function toStyleString\(/);
    assert.match(elements, /style=\{toStyleString\(el\.style\)\}/);
    const ng = of(r, 'angular');
    assert.ok(ng.diagnostics.some((d) => d.code === 'module-jsx' && d.severity === 'error' && d.line && /not one of the values it returns/.test(d.message)), loud(ng));
  } finally {
    p.remove();
  }
});
