/**
 * A hook that returns markup built from its own state and from names of its module (`defs: map ? <svg><filter
 * id={id}>{CHANNELS.map((c, i) => <Fragment key={c.key}>…</Fragment>)}</filter></svg> : null`), rendered by components
 * as `{glow.defs}` or destructured (`const { defs } = useGlow()`, `{defs}`), or returned as the hook's whole value. Until
 * 0.3.7 only plain DOM markup reading the hook's own values moved (a module name or a component tag kept it in the hook,
 * `jsx-in-script` on every target), a destructured member never moved, and a hook's `useId()` was `$props.id()` on
 * Svelte (refused by Svelte's compiler) and read an undeclared `nextId` on Angular. Each case goes through the real Vue
 * and Svelte compilers and Angular's strict templates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const TARGETS = ['vue', 'svelte', 'angular'] as const;
const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n');
const file = (tr: TargetResult | undefined, re: RegExp): string => tr?.files.find((f) => re.test(f.path))?.contents ?? '';

function assertClean(tr: TargetResult): void {
  assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
  assert.ok(tr.validated, `${tr.target}: passes its compiler and the strict type check`);
  assert.ok(!tr.diagnostics.some((d) => d.code === 'jsx-in-script'), tr.target);
  assertAllCompile(tr.target, tr.files);
}

/** A glow for one surface: its filter is markup built from the hook's id, state and memo, and the module's tables. */
const GLOW = `
const CHANNELS = [
  { key: 'r', matrix: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0' },
  { key: 'g', matrix: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0' },
] as const;
const SPREAD = [1, 0.5] as const;

export interface Glow {
  surface: (el: HTMLElement | null) => void;
  filter: string | null;
  defs: ReactNode;
}

HOOK function useGlow(on: boolean, depth: number): Glow {
  const id = \`glow\${useId().replace(/[^a-zA-Z0-9]/g, '')}\`;
  const [el, setEl] = useState<HTMLElement | null>(null);
  const size = el ? { w: 40, h: 20 } : null;
  const map = useMemo(() => (on && size ? \`\${size.w}x\${size.h}\` : null), [on, size?.w, size?.h]);
  const surface = useCallback((node: HTMLElement | null) => setEl(node), []);
  return {
    surface,
    filter: map ? \`url(#\${id})\` : null,
    defs: map ? (
      <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
        <filter id={id} x="0" y="0" width={size?.w} height={size?.h}>
          {CHANNELS.map((c, i) => (
            <Fragment key={c.key}>
              <feOffset dx={Math.round(depth * SPREAD[i])} result={\`\${c.key}d\`} />
              <feColorMatrix in={\`\${c.key}d\`} type="matrix" values={c.matrix} result={c.key} />
            </Fragment>
          ))}
          <feBlend in="r" in2="g" mode="screen" />
        </filter>
      </svg>
    ) : null,
  };
}
`;

const RENDERERS = `
function Panel({ on }: { on: boolean }) {
  const glow = useGlow(on, 4);
  return (
    <div ref={glow.surface} className="panel" data-filter={glow.filter ?? 'none'}>
      {glow.defs}
      <span>Panel</span>
    </div>
  );
}

export default function Entry({ on = true }: { on?: boolean }) {
  const { surface, filter: badgeFilter, defs: badgeDefs } = useGlow(on, 2);
  return (
    <main>
      <span ref={surface} className="badge" data-filter={badgeFilter ?? 'none'}>
        {badgeDefs}
        Badge
      </span>
      <Panel on={on} />
    </main>
  );
}
`;

const IMPORTS = "import { Fragment, useCallback, useId, useMemo, useState, type ReactNode } from 'react';\n";

test('a hook of the file returns markup reading its module and its own id, state and memo: it is written where each component renders it, on every web target', async () => {
  const p = tempProject({ 'Entry.tsx': IMPORTS + GLOW.replace('HOOK ', '') + RENDERERS });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: [...TARGETS] });
    for (const tr of r.targets) {
      assertClean(tr);
      const said = tr.diagnostics.find((d) => d.code === 'hook-markup');
      assert.match(said?.message ?? '', /useGlow returns markup as "defs": it is written where a component renders it, and useGlow returns the values it reads \(defsMap: map, defsId: id, defsSize: size, defsDepth: depth\)/, tr.target);
    }
    const [vue, svelte, ng] = TARGETS.map((target) => r.targets.find((x) => x.target === target) as TargetResult);
    // Vue: the destructured member's keys are taken by the pattern, the markup reads them; the other file imports the tables
    const vueMain = file(vue, /Entry\.vue$/);
    assert.match(vueMain, /defsMap: badgeDefsMap,\s*defsId: badgeDefsId,\s*defsSize: badgeDefsSize,\s*defsDepth: badgeDefsDepth,/);
    assert.match(vueMain, /<svg\s+v-if="badgeDefsMap"/);
    assert.match(vueMain, /<template v-for="\(c, i\) in CHANNELS" :key="c\.key">/);
    assert.match(file(vue, /EntryPanel\.vue$/), /import \{ CHANNELS, SPREAD, useGlow \} from '\.\/Entry\.vue';/);
    assert.match(file(vue, /EntryPanel\.vue$/), /<svg\s+v-if="glow\.defsMap"/);
    // Svelte: a hook's ids count on a module counter (`$props.id()` is a component's alone); a hook's function given to
    // ref is a callback ref (an attachment), never `bind:this={….current}`
    const svelteMain = file(svelte, /Entry\.svelte$/);
    assert.match(svelteMain, /let nextId = 0;\s*export function useGlow/);
    assert.match(svelteMain, /const uid = `h\$\{\+\+nextId\}`;/);
    assert.doesNotMatch(svelteMain, /\$props\.id\(\)/);
    assert.match(svelteMain, /\{@attach \(node\) => \{ const set: \(el: HTMLSpanElement \| null\) => void = surface;/);
    assert.doesNotMatch(svelteMain, /surface\.current/);
    assert.match(svelteMain, /get defsDepth\(\) \{\s*return depth\(\);/, 'a live parameter the markup reads is returned live');
    assert.match(file(svelte, /EntryPanel\.svelte$/), /\{@attach \(node\) => \{ const set: \(el: HTMLDivElement \| null\) => void = glow\.surface;/);
    // Angular: the hook's id counter is declared; the class reads the module's tables for the template
    const ngMain = file(ng, /entry\.ts$/);
    assert.match(ngMain, /let nextId = 0;/);
    assert.match(ngMain, /@for \(c of CHANNELS; track c\.key; let i = \$index\)/);
    assert.match(ngMain, /protected readonly CHANNELS = CHANNELS;/);
  } finally {
    p.remove();
  }
});

test('an exported hook of another file returns markup reading that file\'s names: the file that renders it imports them, on every web target', async () => {
  const p = tempProject({
    'use-glow.tsx': IMPORTS + GLOW.replace('HOOK ', 'export '),
    'Entry.tsx': "import { useGlow } from './use-glow';\n" + RENDERERS,
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: [...TARGETS] });
    for (const tr of r.targets) {
      assertClean(tr);
      // the hook's file exports the tables its markup reads; the component's file imports them
      assert.match(file(tr, /use-glow\.(ts|svelte\.ts)$/), /export const CHANNELS = /, tr.target);
      assert.match(file(tr, /use-glow\.(ts|svelte\.ts)$/), /export const SPREAD = /, tr.target);
      assert.match(file(tr, /entry\.(vue|svelte|ts)$/i), /import \{[^}]*\bCHANNELS\b[^}]*\} from '\.\/use-glow(\.svelte)?(\.js)?'/, tr.target);
    }
  } finally {
    p.remove();
  }
});

test('a hook whose whole value is markup: a component that renders the value renders the markup, reading the values the hook now returns', async () => {
  const p = tempProject({
    'Entry.tsx': [
      "import { useId, useState, type ReactNode } from 'react';",
      'const LEVELS = [0.25, 0.5, 1] as const;',
      'function useMeter(value: number): ReactNode {',
      '  const id = useId();',
      '  const [hover, setHover] = useState(false);',
      '  return value > 0 ? (',
      '    <svg width={60} height={8} aria-labelledby={id} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>',
      "      <title id={id}>{hover ? 'level' : 'meter'}</title>",
      '      {LEVELS.map((l) => <rect key={l} x={l * 40} width={10} height={8} fill={value >= l ? "black" : "silver"} />)}',
      '    </svg>',
      '  ) : null;',
      '}',
      'export default function Entry({ value = 0.6 }: { value?: number }) {',
      '  const meter = useMeter(value);',
      '  return <p className="row">{meter}<span>{value}</span></p>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: [...TARGETS] });
    for (const tr of r.targets) {
      assertClean(tr);
      assert.match(tr.diagnostics.find((d) => d.code === 'hook-markup')?.message ?? '', /useMeter returns markup: it is written where a component renders the hook's value, and useMeter returns the values it reads \(value, id, setHover, hover\)/, tr.target);
    }
    assert.match(file(r.targets.find((x) => x.target === 'vue') as TargetResult, /Entry\.vue$/), /<svg\s+v-if="meter\.value > 0"/);
    assert.match(file(r.targets.find((x) => x.target === 'svelte') as TargetResult, /Entry\.svelte$/), /\{#if meter\.value > 0\}<svg/);
    assert.match(file(r.targets.find((x) => x.target === 'angular') as TargetResult, /entry\.ts$/), /@if \(meter\.value > 0\) \{/);
  } finally {
    p.remove();
  }
});

test('a destructured member that moved, read as a value: said, located, never undefined', async () => {
  const p = tempProject({
    'Entry.tsx': IMPORTS + GLOW.replace('HOOK ', '') + [
      'export default function Entry({ on = true }: { on?: boolean }) {',
      '  const { surface, defs } = useGlow(on, 2);',
      '  const shown = defs !== null;',
      '  return <span ref={surface} data-shown={shown}>{defs}</span>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: [...TARGETS], validate: false });
    for (const tr of r.targets) {
      const d = tr.diagnostics.find((x) => x.code === 'hook-markup' && x.severity === 'error');
      assert.ok(d, `${tr.target}: ${loud(tr)}`);
      assert.match(d.message, /defs is markup useGlow returns; it is written where the component renders it \(\{defs\}\), and here it is read as a value/);
      assert.ok(d.line, 'located');
      assert.equal(tr.status, 'unsupported');
    }
  } finally {
    p.remove();
  }
});
