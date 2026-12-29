/**
 * Bridge mode (opt-in): a web target the compiler refuses gets a thin wrapper that mounts the React original with
 * react-dom. Off, nothing changes; on, the wrapper passes the target's real compiler and the strict type check, the
 * status is `bridged` (never clean or partial), the refusal's errors stay, and what cannot cross is refused, located.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compile } from '../../src/index.js';
import { runBatch } from '../../src/batch.js';
import type { CompileResult, Target, TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/** A project inside the package, so React's types resolve from its node_modules; `@/` maps to its root. */
function project(files: Record<string, string>): { dir: string; file: (name: string) => string; remove: () => void } {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.bridge-test-'));
  writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler", "baseUrl": ".", "paths": { "@/*": ["./*"] } } }\n');
  for (const [name, code] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), code);
  }
  return { dir, file: (name) => join(dir, name), remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

/**
 * Each fixture is refused on every web target for a reason of principle, not one conversion is working towards: it
 * renders a class component of its own that catches errors (`class-component`: no function does that). The exported
 * component is a function component, so what the tests check of the bridge is unchanged.
 */
const MARKER = `
class Marker extends Component<{ on: boolean }> {
  componentDidCatch(error: Error) { console.error(error); }
  render() {
    return this.props.on ? ' *' : null;
  }
}
`;

/** Refused on every web target (it renders a class component that catches errors). */
const STACK = `import { Component, useState, type ReactNode } from 'react';

export function Stack({ count, label, icon, onPick, children }: { count: number; label: string; icon?: ReactNode; onPick?: (n: number) => void; children?: ReactNode }) {
  const [picked, setPicked] = useState(-1);
  const rows: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    rows.push(<li key={i} onClick={() => { setPicked(i); onPick?.(i); }}>{label} {i}<Marker on={picked === i} /></li>);
  }
  return <div>{icon}<ul>{rows}</ul>{children}</div>;
}
${MARKER}`;

/** Refused, and a required render prop that no host framework can write. */
const LISTING = `import { Component, useState, type ReactNode } from 'react';

export function Listing({ count, renderItem }: { count: number; renderItem: (n: number) => ReactNode }) {
  const [picked, setPicked] = useState(-1);
  const rows: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    rows.push(<li key={i} onClick={() => setPicked(i)}>{renderItem(i)}<Marker on={picked === i} /></li>);
  }
  return <ul>{rows}</ul>;
}
${MARKER}`;

/** The precondition of every test here: the source is still refused, for the class component it renders. */
const NO_LONGER_REFUSED = 'this fixture is no longer refused: the bridge tests need a refused source';
async function assertRefused(file: string, targets: Target[] = WEB_TARGETS): Promise<void> {
  const r = await compile(file, { targets, typecheck: false });
  for (const t of r.targets) {
    assert.ok(t.status === 'unsupported' && t.diagnostics.some((d) => d.severity === 'error' && d.code === 'class-component'), `${t.target}: ${NO_LONGER_REFUSED} (status ${t.status})`);
  }
}
const WEB_TARGETS: Target[] = ['vue', 'svelte', 'angular'];

const WEB: Target[] = ['vue', 'svelte', 'angular'];
const of = (r: CompileResult, t: Target): TargetResult => {
  const found = r.targets.find((x) => x.target === t);
  assert.ok(found, t);
  return found;
};

test('bridge mode off: the result is the same as without the option, and the file stays refused', async () => {
  const p = project({ 'Stack.tsx': STACK });
  try {
    await assertRefused(p.file('Stack.tsx'));
    const plain = await compile(p.file('Stack.tsx'), { targets: WEB, typecheck: false });
    const off = await compile(p.file('Stack.tsx'), { targets: WEB, typecheck: false, bridge: false });
    assert.equal(JSON.stringify(off), JSON.stringify(plain));
    for (const t of WEB) assert.equal(of(plain, t).status, 'unsupported', t);
  } finally {
    p.remove();
  }
});

test('bridge mode on: each refused web target gets a wrapper that passes its compiler and the strict check, status bridged', async () => {
  const p = project({ 'Stack.tsx': STACK });
  try {
    await assertRefused(p.file('Stack.tsx'));
    const r = await compile(p.file('Stack.tsx'), { targets: WEB, bridge: true });
    assert.equal(r.status, 'bridged');
    for (const t of WEB) {
      const tr = of(r, t);
      const shown = tr.diagnostics.map((d) => `${d.severity} ${d.code}: ${d.message}`).join('\n');
      assert.equal(tr.status, 'bridged', `${t}\n${shown}`);
      assert.equal(tr.validated, true, t);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'bridge-invalid' || d.code === 'type-error'), shown);
      // the refusal's own errors are carried along, and the bridged warning names them and the costs
      const bridged = tr.diagnostics.find((d) => d.code === 'bridged');
      assert.ok(bridged && bridged.severity === 'warning', shown);
      assert.ok(tr.diagnostics.some((d) => d.severity === 'error' && d.code !== 'bridged'), 'the refusal stays an error');
      assert.match(bridged.message, /react and react-dom/);
      assert.match(bridged.message, /not DOM-identical/);
      assert.match(bridged.message, /server/);
      assert.match(bridged.message, /context/);
      assert.match(bridged.message, /refused because: .+/);
      // icon is markup that also takes text: narrowed, and said so
      assert.ok(tr.diagnostics.some((d) => d.code === 'bridge-prop-text' && d.message.includes('icon')), shown);
      const wrapper = tr.files.find((f) => f.kind === 'component');
      assert.ok(wrapper, t);
      assert.match(wrapper.contents, /import \{ Stack as ReactStack \} from '@\/Stack';/);
      assert.match(wrapper.contents, /createRoot/);
      assert.match(wrapper.contents, /\.unmount\(\)/);
      assert.match(wrapper.contents, /display: ?'?contents/);
      assert.match(wrapper.contents, /type Props = Omit<ReactProps, 'icon' \| 'children'> & \{\s*icon\?: TextOnly<ReactProps\['icon'\]>;\s*children\?: TextOnly<ReactProps\['children'\]>;?\s*\};/);
      assert.ok(tr.files.some((f) => f.path === 'Stack.react.d.ts' && f.contents.includes("declare module '@/Stack'")), t);
    }
    const vue = of(r, 'vue').files.find((f) => f.path === 'Stack.vue');
    assert.ok(vue);
    assert.match(vue.contents, /onMounted\(/);
    assert.match(vue.contents, /onUpdated\(render\)/);
    assert.match(vue.contents, /onBeforeUnmount\(/);
    assert.match(vue.contents, /inheritAttrs: false/);
    // a host's slot of text is compiled as stable: the wrapper's render reads it, so a change of the text re-renders
    // the wrapper and onUpdated renders React again (measured: without it a host's text change never reached React)
    // text a host writes in a `<template v-if>` arrives in a keyed Fragment: it is read through, not refused
    assert.match(vue.contents, /if \(node\.type === Fragment && Array\.isArray\(node\.children\)\) \{\n\s+text \+= slotText\(node\.children as VNode\[\]\);/);
    assert.match(vue.contents, /return \(\) => \{\n\s+if \(slots\.default\) slotText\(slots\.default\(\)\);\n\s+return h\('div', \{ ref: host, style: \{ display: 'contents' \} \}\);\n\s+\};/);
    const svelte = of(r, 'svelte').files.find((f) => f.path === 'Stack.svelte');
    assert.ok(svelte);
    assert.match(svelte.contents, /\$props\(\)/);
    assert.match(svelte.contents, /return \(\) => \{\n\s+own\.unmount\(\);/);
    const ng = of(r, 'angular').files.find((f) => f.path === 'Stack.component.ts');
    assert.ok(ng);
    assert.match(ng.contents, /ChangeDetectionStrategy\.OnPush/);
    assert.match(ng.contents, /readonly count = input\.required<ReactProps\['count'\]>\(\);/);
    assert.match(ng.contents, /readonly onPick = input<ReactProps\['onPick'\]>\(\);/);
    assert.match(ng.contents, /afterRenderEffect\(/);
    assert.match(ng.contents, /inject\(DestroyRef\)\.onDestroy\(\(\) => \{\n\s+watch\?\.disconnect\(\);\n\s+root\.unmount\(\);/);
    // text projected between the tags becomes children (in place of the input, as a Vue slot does); an element throws
    assert.match(ng.contents, /template: '<span #projected><ng-content \/><\/span>'/);
    assert.match(ng.contents, /readonly children = input<TextOnly<ReactProps\['children'\]>>\(\);/);
    assert.match(ng.contents, /children: projectedText\(holder\) \?\? this\.children\(\)/);
    assert.match(ng.contents, /if \(node\.nodeType !== Node\.TEXT_NODE\)\s+throw new Error\(\s*'Stack \(bridged React component\) takes text as its content: an Angular element or component is not a React node\.',?\s*\);/);
  } finally {
    p.remove();
  }
});

/** Refused, with a union of props types: the wrapper's props stay a union. */
const CARD = `import { Component, useState, type ReactNode } from 'react';

type Shared = { children: ReactNode; tone?: 'dark' | 'light' };
type CardProps = Shared & ({ as: 'button'; onPress: () => void } | { as?: 'div' });

export function Card(props: CardProps) {
  const [picked, setPicked] = useState(-1);
  const parts: ReactNode[] = [];
  for (let i = 0; i < 2; i++) {
    parts.push(<span key={i} onClick={() => setPicked(i)}>{i === 0 ? props.children : props.tone}<Marker on={picked === i} /></span>);
  }
  if (props.as === 'button') return <button type="button" onClick={props.onPress}>{parts}</button>;
  return <div>{parts}</div>;
}
${MARKER}`;

test('bridge mode without a path alias: the wrapper imports its sibling, typed by a declaration file of that name; a union of props stays a union', async () => {
  const p = project({ 'Card.tsx': CARD });
  writeFileSync(p.file('tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler" } }\n');
  try {
    await assertRefused(p.file('Card.tsx'));
    const r = await compile(p.file('Card.tsx'), { targets: WEB, bridge: true });
    for (const t of ['vue', 'svelte'] as const) {
      const tr = of(r, t);
      const shown = tr.diagnostics.map((d) => `${d.severity} ${d.code}: ${d.message}`).join('\n');
      assert.equal(tr.status, 'bridged', `${t}\n${shown}`);
      const wrapper = tr.files.find((f) => f.kind === 'component');
      assert.ok(wrapper);
      assert.match(wrapper.contents, /import \{ Card as ReactCard \} from '\.\/Card';/);
      assert.match(wrapper.contents, /type Props = OmitEach<ReactProps, 'children'> & \{ children: TextOnly<ReactProps\['children'\]> \};/);
      const declaration = tr.files.find((f) => f.path === 'Card.d.ts');
      assert.ok(declaration && !declaration.contents.includes('declare module'), t);
    }
    // Angular inputs are separate values: a union that pairs props (`as: 'button'` with onPress) is refused, located
    const ng = of(r, 'angular');
    assert.equal(ng.status, 'unsupported');
    const boundary = ng.diagnostics.find((d) => d.code === 'bridge-boundary');
    assert.ok(boundary && boundary.severity === 'error' && boundary.line === 6, JSON.stringify(boundary));
    assert.match(boundary.message, /onPress/);
  } finally {
    p.remove();
  }
});

const BOARD = `import { Component, useState, type ReactNode } from 'react';

export function Board() {
  const [picked, setPicked] = useState(-1);
  const rows: ReactNode[] = [];
  for (let i = 0; i < 3; i++) {
    rows.push(<li key={i} onClick={() => setPicked(i)}>{i}<Marker on={picked === i} /></li>);
  }
  return <ul>{rows}</ul>;
}
${MARKER}`;

test('bridge mode: a component with no props parameter is bridged with an empty props type', async () => {
  const p = project({ 'Board.tsx': BOARD });
  try {
    await assertRefused(p.file('Board.tsx'));
    const r = await compile(p.file('Board.tsx'), { targets: WEB, bridge: true });
    for (const t of WEB) {
      const tr = of(r, t);
      const shown = tr.diagnostics.map((d) => `${d.severity} ${d.code}: ${d.message}`).join('\n');
      assert.equal(tr.status, 'bridged', `${t}\n${shown}`);
      const wrapper = tr.files.find((f) => f.kind === 'component');
      assert.ok(wrapper);
      assert.match(wrapper.contents, /type ReactProps = Record<string, never>;/);
      assert.doesNotMatch(wrapper.contents, /ComponentProps/);
    }
  } finally {
    p.remove();
  }
});

test('bridge mode: a required render prop cannot cross, so the file stays refused with a located error', async () => {
  const p = project({ 'Listing.tsx': LISTING });
  try {
    await assertRefused(p.file('Listing.tsx'));
    const r = await compile(p.file('Listing.tsx'), { targets: WEB, typecheck: false, bridge: true });
    assert.equal(r.status, 'unsupported');
    for (const t of WEB) {
      const tr = of(r, t);
      assert.equal(tr.status, 'unsupported', t);
      const boundary = tr.diagnostics.find((d) => d.code === 'bridge-boundary');
      assert.ok(boundary, t);
      assert.equal(boundary.severity, 'error');
      assert.equal(boundary.file, 'Listing.tsx');
      assert.equal(boundary.line, 3);
      assert.match(boundary.message, /renderItem/);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'bridged'), t);
    }
  } finally {
    p.remove();
  }
});

/** An exported class component that catches errors: refused on every target, and exactly what bridge mode is for. */
const COUNTER = `import { Component, type ReactNode } from 'react';

export class Counter extends Component<{ label: string; start?: number; onCount?: (n: number) => void; children?: ReactNode }, { n: number }> {
  componentDidCatch(error: Error) { console.error(error); }
  state = { n: this.props.start ?? 0 };
  render() {
    return <button type="button" onClick={() => { this.setState({ n: this.state.n + 1 }); this.props.onCount?.(this.state.n + 1); }}>{this.props.label} {this.state.n}{this.props.children}</button>;
  }
}
`;

test('bridge mode: an exported class component is bridged, its props read from its constructor', async () => {
  const p = project({ 'Counter.tsx': COUNTER });
  try {
    await assertRefused(p.file('Counter.tsx'));
    const r = await compile(p.file('Counter.tsx'), { targets: WEB, bridge: true });
    assert.equal(r.status, 'bridged');
    for (const t of WEB) {
      const tr = of(r, t);
      const shown = tr.diagnostics.map((d) => `${d.severity} ${d.code}: ${d.message}`).join('\n');
      assert.equal(tr.status, 'bridged', `${t}\n${shown}`);
      assert.equal(tr.validated, true, t);
      assert.ok(!tr.diagnostics.some((d) => d.code === 'bridge-invalid' || d.code === 'type-error'), shown);
      assert.ok(tr.diagnostics.some((d) => d.severity === 'error' && d.code === 'class-component'), 'the refusal stays an error');
      assert.ok(tr.diagnostics.some((d) => d.code === 'bridge-prop-text' && d.message.includes('children')), shown);
      const wrapper = tr.files.find((f) => f.kind === 'component');
      assert.ok(wrapper, t);
      assert.match(wrapper.contents, /import \{ Counter as ReactCounter \} from '@\/Counter';/);
      assert.match(wrapper.contents, /type ReactProps = ComponentProps<typeof ReactCounter>;/);
    }
    const ng = of(r, 'angular').files.find((f) => f.path === 'Counter.component.ts');
    assert.ok(ng);
    assert.match(ng.contents, /readonly label = input\.required<ReactProps\['label'\]>\(\);/);
    assert.match(ng.contents, /readonly start = input<ReactProps\['start'\]>\(\);/);
    assert.match(ng.contents, /readonly onCount = input<ReactProps\['onCount'\]>\(\);/);
  } finally {
    p.remove();
  }
});

test('bridge mode in a batch: a separate bridged count; without it the totals have no bridged key', async () => {
  const p = project({ 'ui/Stack.tsx': STACK, 'ui/Listing.tsx': LISTING });
  try {
    await assertRefused(p.file('ui/Stack.tsx'));
    await assertRefused(p.file('ui/Listing.tsx'));
    const off = await runBatch(p.dir, { include: ['ui'], targets: WEB, typecheck: false });
    assert.deepEqual(off.totals.byTarget.vue, { clean: 0, partial: 0, unsupported: 2 });
    assert.deepEqual(off.totals.allTargets, { clean: 0, partial: 0, unsupported: 2 });
    const on = await runBatch(p.dir, { include: ['ui'], targets: WEB, typecheck: false, bridge: true });
    for (const t of WEB) assert.deepEqual(on.totals.byTarget[t], { clean: 0, partial: 0, unsupported: 1, bridged: 1 }, t);
    assert.deepEqual(on.totals.allTargets, { clean: 0, partial: 0, unsupported: 1, bridged: 1 });
    assert.equal(on.entries.find((e) => e.file.endsWith('Stack.tsx'))?.status, 'bridged');
  } finally {
    p.remove();
  }
});
