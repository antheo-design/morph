/**
 * Elements a component reaches through its script values (0.3.9): each shape is a minimal fixture of a form the UI SDK
 * library takes, converted on Vue, Svelte and Angular through their real compilers and Angular's strict templates, with
 * nothing reported. Each failed on 0.3.8 with `jsx-in-script` ("… holds elements and is read here as a value", "…
 * renders itself (a tree)", "… renders <Icon>, a component it picks from its arguments", "… reads a value it computes
 * more than once").
 *
 * - A render helper with a default parameter (`words(text, from = 0)`, `dots(rx, ry, shine = true)`): each call gives
 *   the parameter its value as JavaScript does, and the helper is written in place.
 * - A test of a render helper's result kept in a local (`const iconEl = renderIcon(icon); {iconEl && <i>{iconEl}</i>}`):
 *   the test is the helper's own tests; on Angular a helper that renders a component it picks from its arguments
 *   (`const Icon = ICONS[name]; return <Icon />`) is a function of the class returning template-bank values.
 * - A local built from calls of the component's own render helper (`custom === 'pill' ? box(4) : null`, then
 *   `icon ?? custom ?? <b />`): it holds elements as an element written there does.
 * - A render helper that renders itself (a tree) and reads module element constants, a small component of the file and
 *   a UI SDK part: on Vue its `h()` function writes the constants in place, the component keeps a file, and a handler
 *   inside the part's merged props is typed with the DOM event.
 *
 * The cases live in a folder inside the package, so `@ui-sdk/core`, `@ui-sdk/react` and `lucide-react` resolve.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { Diagnostic, TargetResult, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT, assertAllCompile } from '../helpers.js';

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

async function convert(code: string): Promise<Map<WebTarget, TargetResult>> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.element-values-script-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler", "target": "es2022", "skipLibCheck": true } }\n');
    writeFileSync(join(dir, 'Entry.tsx'), code);
    const out = await compile(join(dir, 'Entry.tsx'), { targets: TARGETS });
    return new Map(out.targets.map((t) => [t.target as WebTarget, t]));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const problems = (r: TargetResult | undefined): Diagnostic[] => (r?.diagnostics ?? []).filter((d) => d.severity === 'error' || (d.severity === 'warning' && d.code === 'type-error'));

function file(r: TargetResult | undefined, name: string): string {
  const f = r?.files.find((x) => x.path.endsWith(name));
  assert.ok(f, `${name} emitted: ${r?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function assertConverts(results: Map<WebTarget, TargetResult>, targets: WebTarget[] = TARGETS): void {
  for (const target of targets) {
    const r = results.get(target);
    assert.deepEqual(problems(r).map((d) => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`), [], `${target}: nothing reported`);
    assert.ok(r?.status === 'clean' || r?.status === 'partial', `${target}: converted (${r?.status})`);
    assert.ok(r?.validated, `${target}: passes its compiler and the strict type check`);
    assertAllCompile(target, r?.files ?? []);
  }
}

const DEFAULTS = `import type { CSSProperties } from 'react';

/** words of a line, each in its own span; the spaces stay text */
const words = (text: string, from = 0) =>
  text.split(/(\\s+)/).map((w, i) =>
    /^\\s+$/.test(w) || !w ? w : (
      <span key={i} className="w" style={{ '--wi': from + (i >> 1) } as CSSProperties}>
        {w}
      </span>
    ),
  );

export default function Entry({ title, hint, mood }: { title: string; hint?: string; mood: 'calm' | 'meh' | 'wow' }) {
  const sides = [-1, 1];
  const dots = (rx: number, ry: number, shine = true) => (
    <g data-eyes="blink">
      {sides.map((s) => (
        <g key={s} transform={\`translate(\${s * 20} 0)\`}>
          <ellipse className="ink" rx={rx} ry={ry} />
          {shine && <circle className="shine" r={rx * 0.36} />}
        </g>
      ))}
    </g>
  );
  const count = title.split(/\\s+/).length;
  return (
    <div>
      <p className="title">{words(title)}</p>
      {hint ? <p className="hint">{words(hint, count)}</p> : null}
      <svg viewBox="-40 -20 80 40">
        {mood === 'calm' ? dots(5.8, 7.4) : mood === 'meh' ? dots(4.6, 4.6, false) : dots(7.4, 9.6)}
      </svg>
    </div>
  );
}
`;

test('a render helper with a default parameter is written in place on every web target, the default given where a call leaves it out', async () => {
  const results = await convert(DEFAULTS);
  assertConverts(results);
  // Svelte: the call that leaves `shine` out passes its default, the one that gives it passes false
  const svelte = file(results.get('svelte'), 'Entry.svelte');
  assert.match(svelte, /\{@render dots\(5\.8, 7\.4, true\)\}/, 'the default where the call leaves it out');
  assert.match(svelte, /\{@render dots\(4\.6, 4\.6, false\)\}/, 'the argument where the call gives it');
  assert.match(svelte, /\{#snippet dots\(rx: number, ry: number, shine: boolean\)\}/, 'the parameter typed from its default');
  assert.match(svelte, /--wi/);
  // Angular: words(hint, count) reads `count` for `from` (filled as `count === undefined ? 0 : count`, read in each row)
  const ng = file(results.get('angular'), 'entry.ts');
  assert.match(ng, /count\(\) === undefined \? 0 : count\(\)|count === undefined \? 0 : count/);
});

const PICKED = `import type { ReactNode } from 'react';
import { Bell, Check, Trash2, type LucideIcon } from 'lucide-react';

type IconName = 'check' | 'trash';
const ICONS: Record<IconName, LucideIcon> = { check: Check, trash: Trash2 };

function renderIcon(icon: IconName | 'auto' | 'none' | null, size: number): ReactNode {
  if (icon === 'none' || icon == null) return null;
  if (icon === 'auto') return <Bell size={size} aria-hidden="true" />;
  if (typeof icon === 'string') {
    const Icon = ICONS[icon as IconName];
    return Icon ? <Icon size={size} strokeWidth={1.9} aria-hidden="true" /> : null;
  }
  return null;
}

export default function Entry({ icon = 'auto', label, big = false }: { icon?: IconName | 'auto' | 'none' | null; label: string; big?: boolean }) {
  const iconEl = renderIcon(icon, big ? 18 : 14);
  return (
    <button type="button" className="b">
      {iconEl && <span className="ico">{iconEl}</span>}
      <span>{label}</span>
    </button>
  );
}
`;

test("a test of a render helper's result in a local is the helper's own tests; on Angular a helper picking its component is a function of the bank", async () => {
  const results = await convert(PICKED);
  assertConverts(results);
  // the test reads what the helper tests, every element of it `true`
  for (const [target, name] of [['vue', 'Entry.vue'], ['svelte', 'Entry.svelte']] as const) {
    assert.match(file(results.get(target), name), /icon === 'auto'\s*\?\s*true/, `${target}: the presence is the helper's tests`);
  }
  const ng = file(results.get('angular'), 'entry.ts');
  assert.match(ng, /protected readonly renderIcon = \(/, 'the helper is a function of the class');
  assert.match(ng, /markup\(EntryMarkup, 'Entry_renderIcon_\d', \{\s*Icon: Icon,/, 'the element carries the component it picked');
  assert.match(ng, /\[morphNode\]="renderIcon\(/, 'its result renders through [morphNode]');
});

const BUILT = `import type { ReactNode } from 'react';

export default function Entry({ custom, icon, on }: { custom?: 'pill' | 'bar' | ReactNode; icon?: ReactNode; on: boolean }) {
  const tint = on ? '#38bdf8' : '#a1a1aa';
  const box = (w: number, h: number): ReactNode => <span className="box" style={{ display: 'block', width: w, height: h, background: tint }} />;
  const shape: ReactNode = typeof custom === 'string' ? (custom === 'pill' ? box(10 * 0.4, 18) : custom === 'bar' ? box(3, 16) : null) : (custom ?? null);
  const node: ReactNode = on ? (icon ?? shape ?? <b className="dot" />) : null;
  return <div className="thumb">{node}</div>;
}
`;

test("a local built from calls of the component's own render helper holds elements: rendered and tested where it is read", async () => {
  const results = await convert(BUILT);
  assertConverts(results);
  for (const [target, name] of [['vue', 'Entry.vue'], ['svelte', 'Entry.svelte'], ['angular', 'entry.ts']] as const) {
    assert.match(file(results.get(target), name), /class="box"/, `${target}: the helper's element is written where the local renders`);
  }
});

const TREE = `import { useState, type CSSProperties, type ReactNode } from 'react';
import { definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';

interface Node { id: string; name: string; children?: Node[] }

const IconChevron = (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <path d="M4 3l3 3-3 3" />
  </svg>
);

function Roll({ text }: { text: string }) {
  const chars = [...text];
  return (
    <span className="roll">
      {chars.map((c, i) => (
        <span key={\`\${chars.length - i}:\${c}\`}>{c}</span>
      ))}
    </span>
  );
}

const picks = definePrimitive({
  name: 'probe-picks',
  options: { picked: 'string' },
  state: (o: { picked?: string }) => ({ picked: o.picked ?? '' }),
  api: () => ({ ping: () => {} }),
  slots: (slot) => ({ root: slot({}), pick: slot<{ value: string }>({ props: { value: 'string' }, on: { keydown: () => {} } }) }),
  agent: { actions: ['ping'] },
});

const PickParts = createParts(picks, { root: 'ul', pick: 'button' });

export default function Entry({ root }: { root: Node }) {
  const [folded, setFolded] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const renderNode = (node: Node, depth: number): ReactNode => {
    const kids = node.children ?? [];
    const open = kids.length > 0 && !folded.includes(node.id);
    return (
      <li key={node.id} style={{ '--d': depth } as CSSProperties}>
        <span className="name">{node.name}</span>
        <Roll text={String(kids.length)} />
        {kids.length > 0 ? (
          <button type="button" className="fold" aria-expanded={open} onClick={() => setFolded(open ? [...folded, node.id] : folded.filter((f) => f !== node.id))}>
            {IconChevron}
          </button>
        ) : null}
        <PickParts.Pick
          value={node.id}
          render={
            <button type="button" className="pick" onClick={(e) => {
                e.stopPropagation();
                setPicked(node.id);
              }}>
              {picked === node.id ? 'Picked' : 'Pick'}
            </button>
          }
        />
        {open ? <ul>{kids.map((k) => renderNode(k, depth + 1))}</ul> : null}
      </li>
    );
  };
  return (
    <div>
      <PickParts.Root
        picked={picked ?? ''}
        render={
          <ul className="tree">
            {renderNode(root, 0)}
          </ul>
        }
      />
      <Roll text={picked ?? 'none'} />
    </div>
  );
}
`;

test('Vue: a tree helper reading module element constants, a small component of the file and a UI SDK part is drawn with h()', async () => {
  const results = await convert(TREE);
  assertConverts(results, ['vue']);
  const vue = file(results.get('vue'), 'Entry.vue');
  assert.match(vue, /function renderNode\(node: Node, depth: number\): VNode \| null \{/, 'the tree is a function written with h()');
  assert.match(vue, /h\(\s*'svg'/, 'the element constant is written in place in it');
  assert.match(vue, /onClick: \(e: MouseEvent\) => \{/, 'a handler in the part\'s merged props takes the DOM event');
  assert.ok(results.get('vue')?.files.some((f) => f.path.endsWith('EntryRoll.vue')), 'Roll keeps a file, the binding h() is given');
});

const CASE_VALUES = `import { useState } from 'react';

const sideAt = (y: number) => 60 - Math.abs(y - 50) / 2;

export default function Entry({ prop }: { prop: 'balloon' | 'dot' }) {
  const [fy, setFy] = useState(10);
  switch (prop) {
    case 'balloon': {
      const hy = fy + 40;
      const hx = sideAt(hy) - 4;
      const bx = Math.min(hx + 20, 176);
      return (
        <svg viewBox="0 0 200 120" onClick={() => setFy(fy + 5)}>
          <circle className="hand" cx={hx} cy={hy} r="6" />
          <ellipse className="balloon" cx={bx} cy="30" rx="19" ry="22" />
        </svg>
      );
    }
    default:
      return <svg viewBox="0 0 200 120" onClick={() => setFy(fy + 5)}><circle cx="10" cy={fy} r="4" /></svg>;
  }
}
`;

test("a switch case's values that read each other are read as the values they became (Vue: .value), and follow the state", async () => {
  const results = await convert(CASE_VALUES);
  assertConverts(results);
  const vue = file(results.get('vue'), 'Entry.vue');
  assert.match(vue, /const hx = computed\(\(\) => sideAt\(hy\.value\) - 4\)/, 'hx reads hy as the computed it is');
  assert.match(vue, /const bx = computed\(\(\) => Math\.min\(hx\.value \+ 20, 176\)\)/, 'bx follows hx');
});
