/**
 * Output faults the site's menus hit once their markup converted, each in a minimal fixture, through the real Vue and
 * Svelte compilers and Angular's strict templates:
 *
 * - A prop named as a module function (`text` beside `function text(…)`) was imported into the component's file from
 *   the main one, beside its own prop (Svelte: "Identifier 'text' has already been declared"; Vue: TS2440).
 * - A setter a hook returns (`const [width, setEl] = useWidth()`), given to `ref`, was taken for a ref box on Svelte
 *   (`bind:this={setEl.current}`): it is a callback ref.
 * - React's `ForwardedRef<T>` / `Ref<T>` were typed as a `{ current }` box only, so `if (typeof ref === 'function')
 *   ref(value)` did not compile ("This expression is not callable"); they are a callback, a box or null, as React types
 *   them.
 * - Angular: a hook's effect read its signal again in a function it made (`const measure = () => el.offsetWidth`
 *   after `if (!el) return`), which is not narrowed ("'elValue' is possibly 'null'"); a value the effect body tests is one
 *   snapshot there, its functions included, as React's effect closes over its render's values.
 * - Angular: a ref whose first value reads an input, handed to a hook while the component is built (`useRef(side)`
 *   then `useWidth(sideRef)`), read the required input in a field initializer, which Angular refuses; it is a box made
 *   at once whose first value is made at its first read (`lazyBox`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

const ENTRY = `import { useEffect, useLayoutEffect, useRef, useState, type ForwardedRef, type MutableRefObject, type ReactNode } from 'react';

/** A module function of the same name as a prop below. */
function text(value: unknown, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback;
}

/** Hands an element to a ref of any kind. */
function assignRef<T>(ref: ForwardedRef<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === 'function') ref(value);
  else ref.current = value;
}

function Label({ text, children }: { text: string; children?: ReactNode }) {
  const [shown, setShown] = useState(text);
  useEffect(() => setShown(text), [text]);
  return <span className="label" title={shown}>{text}{children}</span>;
}

/** Measures the element it is given once it is there, in an effect whose closure reads the narrowed value. */
function useWidth(sideRef: MutableRefObject<string>): [number, (el: HTMLElement | null) => void] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => setWidth(el.offsetWidth + sideRef.current.length);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [width, setEl];
}

function Box({ side, label }: { side: string; label: string }) {
  const sideRef = useRef(side);
  const [width, setEl] = useWidth(sideRef);
  const handle = useRef<HTMLDivElement | null>(null);
  useEffect(() => assignRef(handle, null), []);
  return (
    <div ref={setEl} data-side={side} data-width={width}>
      <Label text={text(label, 'none')} />
    </div>
  );
}

export default function Entry({ side = 'bottom' }: { side?: string }) {
  return <Box side={side} label="Box" />;
}
`;

const loud = (tr: TargetResult): string => tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}${d.line ? `:${d.line}` : ''}: ${d.message}`).join('\n');
const file = (tr: TargetResult | undefined, re: RegExp): string => tr?.files.find((f) => re.test(f.path))?.contents ?? '';

test('a prop named as a module function, a hook\'s setter given to ref, a callback-or-box ref, a hook effect\'s closure and a first value read from inputs convert on every web target', async () => {
  const p = tempProject({ 'Entry.tsx': ENTRY });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of r.targets) {
      assert.equal(tr.status, 'clean', `${tr.target}: ${loud(tr)}`);
      assert.ok(tr.validated, tr.target);
      assertAllCompile(tr.target, tr.files);
    }
    const vue = r.targets.find((x) => x.target === 'vue');
    const svelte = r.targets.find((x) => x.target === 'svelte');
    const ng = r.targets.find((x) => x.target === 'angular');
    // the prop is the component's own: the module function is not imported beside it
    assert.doesNotMatch(file(vue, /EntryLabel\.vue$/), /import \{[^}]*\btext\b/);
    assert.doesNotMatch(file(svelte, /EntryLabel\.svelte$/), /import \{[^}]*\btext\b/);
    assert.match(file(vue, /EntryBox\.vue$/), /import \{ assignRef, text, useWidth \} from '\.\/Entry\.vue';/);
    // a hook's setter given to ref is a callback ref
    assert.match(file(svelte, /EntryBox\.svelte$/), /\{@attach \(node\) => \{ const set: \(el: HTMLDivElement \| null\) => void = setEl; untrack\(\(\) => set\(node\)\); return \(\) => set\(null\); \}\}/);
    assert.doesNotMatch(file(svelte, /EntryBox\.svelte$/), /setEl\.current/);
    // ForwardedRef<T>: a callback, a box or null
    assert.match(file(ng, /entry\.ts$/), /ref:\s*\|\s*\(\(instance: T \| null\) => void\)\s*\|\s*\{\s*current: T \| null;\s*\}\s*\|\s*null\s*\|\s*undefined/);
    // Angular: the effect's closure reads the effect's snapshot; the box is there at once, its first value read late
    const ngCode = file(ng, /entry\.ts$/);
    assert.match(ngCode, /const elValue = el\(\);\s*if \(!elValue\) return;\s*const measure = \(\) => width\.set\(elValue\.offsetWidth \+ sideRef\.current\.length\);/);
    assert.match(ngCode, /private readonly sideRef: \{\s*current: string;\s*\} = lazyBox<string>\(\(\) => this\.side\(\)\);/);
    assert.match(ngCode, /function lazyBox<T>\(first: \(\) => T\): \{/);
  } finally {
    p.remove();
  }
});

test('Vue: a destructured prop named with a hyphen (`\'aria-label\': ariaLabel`) is declared and read by the name Vue gives it, ariaLabel', async () => {
  const p = tempProject({
    'Entry.tsx': [
      "import { useState } from 'react';",
      'function Pill({ label, \'aria-label\': ariaLabel }: { label: string; \'aria-label\'?: string }) {',
      '  const [n, setN] = useState(0);',
      '  return <button type="button" aria-label={ariaLabel ?? label} onClick={() => setN(n + 1)}>{label} {n}</button>;',
      '}',
      'export default function Entry() {',
      '  return <Pill label="Go" aria-label="Start the run" />;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue'] });
    const vue = r.targets[0] as TargetResult;
    assert.equal(vue.status, 'clean', loud(vue));
    assertAllCompile('vue', vue.files);
    const pill = file(vue, /EntryPill\.vue$/);
    // Vue's props object holds `ariaLabel` (it camelizes every prop's name): `__props['aria-label']` read undefined
    assert.match(pill, /ariaLabel\?: string;/);
    assert.match(pill, /const \{ label, ariaLabel \} = defineProps<Props>\(\);/);
    assert.doesNotMatch(pill, /'aria-label'\??: string;|'aria-label': ariaLabel/);
  } finally {
    p.remove();
  }
});

test('Vue and Svelte: children handed to a function, and a forwarded ref read as a value in script code, are refused, located (until 0.3.7 they converted with nothing to read)', async () => {
  const p = tempProject({
    'Entry.tsx': [
      "import { forwardRef, useCallback, useState, type ForwardedRef, type ReactNode } from 'react';",
      'function assignRef<T>(ref: ForwardedRef<T> | undefined, value: T | null): void {',
      '  if (!ref) return;',
      "  if (typeof ref === 'function') ref(value);",
      '  else ref.current = value;',
      '}',
      'function labelFrom(children: ReactNode): string {',
      "  return typeof children === 'string' ? children : '';",
      '}',
      'export const Row = forwardRef<HTMLDivElement, { children?: ReactNode }>(function Row({ children }, forwardedRef) {',
      '  const [hits, setHits] = useState(0);',
      '  const label = labelFrom(children);',
      '  const setRow = useCallback((el: HTMLDivElement | null) => assignRef(forwardedRef, el), [forwardedRef]);',
      '  return <div ref={setRow} data-label={label} onClick={() => setHits(hits + 1)}>{children}{hits}</div>;',
      '});',
      'export default function Entry() {',
      '  return <Row>New</Row>;',
      '}',
      '',
    ].join('\n'),
  });
  try {
    const r = await compile(p.file('Entry.tsx'), { targets: ['vue', 'svelte'], validate: false });
    for (const tr of r.targets) {
      const errors = tr.diagnostics.filter((d) => d.severity === 'error');
      const children = errors.find((d) => d.code === (tr.target === 'vue' ? 'children-in-script' : 'children-value'));
      assert.match(children?.message ?? '', /Row hands its children to a function in script code \(children as an argument\)/, `${tr.target}: ${loud(tr)}`);
      assert.equal(children?.line, 12);
      const ref = errors.find((d) => d.code === 'forward-ref');
      assert.match(ref?.message ?? '', /Row reads its forwarded ref \(forwardedRef\) as a value in script code/, `${tr.target}: ${loud(tr)}`);
      assert.equal(ref?.line, 13);
      assert.equal(tr.status, 'unsupported');
    }
  } finally {
    p.remove();
  }
});
