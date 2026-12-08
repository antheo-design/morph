import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { Diagnostic, TargetResult, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * UI SDK's map (ir/ui-sdk, targets/{vue,svelte,angular}/ui-sdk): a React component built on `definePrimitive` and
 * `createParts` comes out on the target's own adapter. One case per construct, each converted for all three web targets
 * through the real compilers (Vue, Svelte, Angular strict templates) and the strict type check, then read for the
 * output that carries it; and each construct the map does not convert, refused with a located `ui-sdk` error.
 *
 * The cases live in a folder inside the package, so `@ui-sdk/core` (morph's dependency) and `@ui-sdk/react` resolve.
 */

const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

/** A primitive the cases share: a toggle with a button slot that listens to keydown, and an item slot with props. */
const PRIMITIVE = `import { createChange, definePrimitive } from '@ui-sdk/core';
import { createParts } from '@ui-sdk/react/primitive';

interface ToggleOptions {
  pressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
}

const toggle = definePrimitive({
  name: 'probe-toggle',
  options: { pressed: 'boolean', onPressedChange: 'callback' },
  state: (o: ToggleOptions) => ({ pressed: o.pressed ?? false }),
  sync: (o: ToggleOptions) => (o.pressed === undefined ? {} : { pressed: o.pressed }),
  api: (context) => {
    const change = createChange(context);
    return {
      toggle: () => {
        change('pressed', !context.store.get().pressed, { reason: 'imperative' });
      },
    };
  },
  slots: (slot) => ({
    root: slot({}),
    button: slot<{ note: string }>({
      props: { note: 'string' },
      on: {
        keydown: (event, { api }) => {
          if (event.key === 'ArrowDown') api.toggle();
        },
      },
    }),
    item: slot<{ value: string }>({ props: { value: 'string' } }),
  }),
  agent: { actions: ['toggle'] },
});
`;

function project(files: Record<string, string>): { file: (name: string) => string; remove: () => void } {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.ui-sdk-unit-'));
  writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "esnext", "moduleResolution": "bundler", "target": "es2022", "skipLibCheck": true } }\n');
  for (const [name, code] of Object.entries(files)) writeFileSync(join(dir, name), code);
  return { file: (name) => join(dir, name), remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

async function convert(body: string, extra = ''): Promise<Map<WebTarget, TargetResult>> {
  const p = project({ 'Probe.tsx': `'use client';\nimport { useRef, useState } from 'react';\n${PRIMITIVE}${extra}\n${body}\n` });
  try {
    const out = await compile(p.file('Probe.tsx'), { targets: TARGETS });
    return new Map(out.targets.map((t) => [t.target as WebTarget, t]));
  } finally {
    p.remove();
  }
}

const text = (r: TargetResult | undefined): string => (r?.files ?? []).map((f) => f.contents).join('\n');
const problems = (r: TargetResult | undefined): Diagnostic[] => (r?.diagnostics ?? []).filter((d) => d.severity === 'error' || d.code === 'type-error');
const uiSdkErrors = (r: TargetResult | undefined): Diagnostic[] => (r?.diagnostics ?? []).filter((d) => d.code === 'ui-sdk' && d.severity === 'error');

function assertClean(results: Map<WebTarget, TargetResult>): void {
  for (const target of TARGETS) {
    const r = results.get(target);
    assert.deepEqual(problems(r).map((d) => `${d.code}: ${d.message}`), [], `${target}: no error and no type error`);
    assert.equal(r?.status, 'clean', `${target}: clean`);
  }
}

const TOGGLE = `const ToggleParts = createParts(toggle, { button: 'button', item: 'div' });

export function Probe({ label = 'Bold' }: { label?: string }) {
  const [pressed, setPressed] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <ToggleParts.Root pressed={pressed} onPressedChange={setPressed}>
      <ToggleParts.Button note="x" render={
        <button ref={button} type="button" aria-pressed={pressed} className={pressed ? 'on' : 'off'} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onClick={() => setPressed(!pressed)}>
          {label}
        </button>
      } />
      <ToggleParts.Item value="a" className="row" tabIndex={-1}>A</ToggleParts.Item>
    </ToggleParts.Root>
  );
}`;

test('ui-sdk: imports move to each adapter; the primitive is copied as core code; @ui-sdk/core is kept with no note', async () => {
  const results = await convert(TOGGLE);
  assertClean(results);
  for (const target of TARGETS) {
    const out = text(results.get(target));
    assert.match(out, /from '@ui-sdk\/core'/, `${target}: core is imported as it is`);
    assert.doesNotMatch(out, /@ui-sdk\/react/, `${target}: nothing of the React adapter is left`);
    assert.match(out, /const toggle = definePrimitive\(\{/, `${target}: the primitive is copied`);
    assert.match(out, /keydown: \(event, \{ api \}\) => \{/, `${target}: its behaviour is copied with it`);
    assert.match(out, /agent: \{\s*actions: \['toggle'\],?\s*\}/, `${target}: and its agent actions`);
    const notes = (results.get(target)?.diagnostics ?? []).filter((d) => d.code === 'unknown-dependency' && d.message.includes('@ui-sdk'));
    assert.deepEqual(notes, [], `${target}: UI SDK packages are known`);
  }
  assert.match(text(results.get('vue')), /import \{ createParts \} from '@ui-sdk\/vue\/primitive';/);
  assert.match(text(results.get('svelte')), /import \{ createParts \} from '@ui-sdk\/svelte\/primitive';/);
  const ng = text(results.get('angular'));
  assert.match(ng, /import \{ usePart, usePrimitive \} from '@ui-sdk\/angular\/primitive';/);
  assert.doesNotMatch(ng, /createParts/, 'Angular has no createParts: the call is gone');
});

test('ui-sdk: a Root with no tag holds the instance (Vue and Svelte parts, an Angular directive on <ng-container>)', async () => {
  const results = await convert(TOGGLE);
  assert.match(text(results.get('vue')), /<ToggleParts\.Root :pressed="pressed" :onPressedChange="setPressed">/);
  assert.match(text(results.get('svelte')), /<ToggleParts\.Root\s+\{pressed\}\s+onPressedChange=/);
  const ng = text(results.get('angular'));
  assert.match(ng, /<ng-container toggleParts[Rr]oot \[pressed\]="pressed\(\)" \(pressedChange\)="pressed\.set\(\$event\)">/);
  // the root directive makes the instance from the options, each callback an output
  assert.match(ng, /class TogglePartsRoot \{[\s\S]*readonly pressed = input<OptionsOf<typeof toggle>\['pressed'\]>\(\);[\s\S]*readonly pressedChange = output<UiSdkFirstArg<OptionsOf<typeof toggle>\['onPressedChange'\]>>\(\);[\s\S]*readonly handle = usePrimitive\(toggle,/);
  assert.doesNotMatch(ng.slice(ng.indexOf('class TogglePartsRoot'), ng.indexOf('class TogglePartsButton')), /usePart\(this\.handle, 'root'/, 'a Root with no tag binds no element');
});

test('ui-sdk: render onto our element: its props spread on it, the element winning as React merges them', async () => {
  const results = await convert(TOGGLE);
  // Vue: listeners before v-bind (they run first), the other attributes after it (they win); the element keeps its ref
  const vue = text(results.get('vue'));
  assert.match(vue, /<ToggleParts\.Button note="x">\s*<template #render="\{ props: buttonProps \}">\s*<button\s+@keydown="[^"]*"\s+@click="[^"]*"\s+v-bind="buttonProps"\s+ref="button"/);
  // Svelte: the spread first; a handler for an event the slot listens to (keydown) moves to the part, which runs it
  // before the slot's; the others stay on the element
  const svelte = text(results.get('svelte'));
  assert.match(svelte, /<ToggleParts\.Button\s+note="x"\s+onkeydown=\{[\s\S]*?\}\s*>\{#snippet render\(\{ props: buttonProps \}: \{ props: Record<string, any>; \}\)\}<button\s+\{\.\.\.buttonProps\}\s+bind:this=\{button\}/);
  assert.match(svelte, /<button[^>]*onclick=/, 'Svelte: the click handler stays on the element');
  // Angular: the element itself, with the part's directive and its slot props as inputs
  const ng = text(results.get('angular'));
  assert.match(ng, /<button\s+togglePartsButton\s+\[note\]="'x'"\s+#button\s+type="button"/);
  assert.match(ng, /class TogglePartsButton \{[\s\S]*readonly note = input<PropsOf<typeof toggle, 'button'>\['note'\]>\(\);[\s\S]*readonly part = usePart\(inject\(TogglePartsRoot\)\.handle, 'button', \(\) => \(\{[\s\S]*note: this\.note\(\) as PropsOf<typeof toggle, 'button'>\['note'\]/);
});

test('ui-sdk: a part with no render renders its own tag, the rest of its props on that element', async () => {
  const results = await convert(TOGGLE);
  assert.match(text(results.get('vue')), /<ToggleParts\.Item value="a" class="row" :tabIndex="-1">A<\/ToggleParts\.Item>/);
  assert.match(text(results.get('svelte')), /<ToggleParts\.Item value="a" class="row" tabIndex=\{-1\}>A<\/ToggleParts\.Item\s*>/);
  assert.match(text(results.get('angular')), /<div togglePartsItem \[value\]="'a'" class="row" \[attr\.tabindex\]="-1">A<\/div>/);
});

test('ui-sdk: a Root that renders an element (the palette\'s dialog) binds it with its slot, render onto our own element', async () => {
  const results = await convert(`const DialogParts = createParts(toggle, { root: 'section', button: 'button' });

export function Probe() {
  const [pressed, setPressed] = useState(false);
  return (
    <DialogParts.Root pressed={pressed} onPressedChange={setPressed} render={
      <section aria-label="Panel" className="panel">
        <DialogParts.Button note="y" render={<button type="button">Go</button>} />
      </section>
    } />
  );
}`);
  assertClean(results);
  assert.match(text(results.get('vue')), /<DialogParts\.Root :pressed="pressed" :onPressedChange="setPressed">\s*<template #render="\{ props: rootProps \}">\s*<section v-bind="rootProps" aria-label="Panel" class="panel">/);
  assert.match(text(results.get('svelte')), /\{#snippet render\(\{ props: rootProps \}[^)]*\)\}<section\s+\{\.\.\.rootProps\}\s+aria-label="Panel"/);
  const ng = text(results.get('angular'));
  assert.match(ng, /<section\s+dialogPartsRoot\s+\[pressed\]="pressed\(\)"\s+\(pressedChange\)="pressed\.set\(\$event\)"\s+aria-label="Panel"\s+class="panel"\s*>/);
  assert.match(ng, /readonly part = usePart\(this\.handle, 'root', \(\) => \(\{\s*\}\)\);/);
});

test('ui-sdk: an element ref given to a part stays a ref object (Vue: a live box, not the unwrapped element)', async () => {
  const results = await convert(`const ToggleParts = createParts(toggle, { button: 'button' });
const ListParts = createParts(list, { box: 'div' });

export function Probe() {
  const root = useRef<HTMLDivElement | null>(null);
  const intent = useRef<'first' | null>(null);
  return (
    <ListParts.Root>
      <div ref={root}>
        <ListParts.Box inside={root} intent={intent} render={<div className="box">Box</div>} />
      </div>
    </ListParts.Root>
  );
}`, `
const list = definePrimitive({
  name: 'probe-list',
  options: {},
  state: () => ({}),
  api: () => ({}),
  slots: (slot) => ({
    box: slot<{ inside: { current: HTMLElement | null }; intent: { current: 'first' | null } }>({
      props: { inside: 'value', intent: 'value' },
      bind: (el, part) => {
        el.dataset.inside = String(part.props.inside.current === el.parentElement);
        part.props.intent.current = 'first';
        return () => {};
      },
    }),
  }),
});
`);
  for (const target of TARGETS) assert.deepEqual(problems(results.get(target)).map((d) => d.message), [], `${target}: no error`);
  const vue = text(results.get('vue'));
  assert.match(vue, /:inside="\{\s*get current\(\) \{\s*return root;\s*\},?\s*\}"/, 'Vue: the element ref is boxed');
  assert.match(vue, /:intent="intent"/, 'Vue: a value ref is a plain { current } object already');
  assert.doesNotMatch((results.get('vue')?.diagnostics ?? []).map((d) => d.code).join(' '), /ref-prop/, 'no ref-prop warning for a part');
});

test('ui-sdk: the agent entry moves to the adapter\'s (it re-exports core\'s createAgent in every framework)', async () => {
  const results = await convert(`${TOGGLE.replace('export function Probe', 'function Probe')}
export function useProbeAgent() {
  return createAgent();
}
export { Probe };`, "import { createAgent } from '@ui-sdk/react/agent';\n");
  assert.match(text(results.get('vue')), /import \{ createAgent \} from '@ui-sdk\/vue\/agent';/);
  assert.match(text(results.get('svelte')), /import \{ createAgent \} from '@ui-sdk\/svelte\/agent';/);
  assert.match(text(results.get('angular')), /import \{ createAgent \} from '@ui-sdk\/angular\/agent';/);
});

/** A construct the map refuses: every target reports a located ui-sdk error whose message has `why`, and is not clean. */
async function refused(body: string, why: RegExp, targets: WebTarget[] = TARGETS, extra = ''): Promise<void> {
  const results = await convert(body, extra);
  for (const target of TARGETS) {
    const r = results.get(target);
    const errors = uiSdkErrors(r);
    if (!targets.includes(target)) {
      assert.deepEqual(errors.map((d) => d.message), [], `${target}: converts`);
      continue;
    }
    assert.ok(errors.some((d) => why.test(d.message) && d.line !== undefined), `${target}: a located ui-sdk error saying ${why} (got ${JSON.stringify(errors.map((d) => d.message))})`);
    assert.notEqual(r?.status, 'clean', `${target}: not clean`);
  }
}

test('ui-sdk refuses: render as a function', async () => {
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Probe() {
  return <ToggleParts.Root><ToggleParts.Button note="x" render={(props) => <button {...props}>Go</button>} /></ToggleParts.Root>;
}`, /render is a function/);
});

test('ui-sdk refuses: render onto a component', async () => {
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
function Pill({ children }: { children?: React.ReactNode }) { return <button>{children}</button>; }
export function Probe() {
  return <ToggleParts.Root><ToggleParts.Button note="x" render={<Pill>Go</Pill>} /></ToggleParts.Root>;
}`, /render is a component/);
});

test('ui-sdk refuses: a member that is no part, attributes beside render, a spread on a part', async () => {
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Probe() {
  return <ToggleParts.Root><ToggleParts.Thumb /></ToggleParts.Root>;
}`, /has no such part/);
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Probe() {
  return <ToggleParts.Root><ToggleParts.Button note="x" className="pill" render={<button>Go</button>} /></ToggleParts.Root>;
}`, /"className" is not a prop of the slot of toggle, and the part renders `render`'s element/);
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Probe(props: { note: string }) {
  return <ToggleParts.Root><ToggleParts.Button {...props} render={<button>Go</button>} /></ToggleParts.Root>;
}`, /a spread on a part/);
});

test('ui-sdk refuses: what the React adapter has beyond createParts and the agent (hooks, ready-made components)', async () => {
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Probe() {
  usePrimitive(toggle, {});
  return <ToggleParts.Root><ToggleParts.Button note="x" render={<button>Go</button>} /></ToggleParts.Root>;
}`, /usePrimitive from @ui-sdk\/react\/primitive: .*morph converts parts made with createParts only/, TARGETS, "import { usePrimitive } from '@ui-sdk/react/primitive';\n");
  await refused(`export function Probe() {
  return <Switch />;
}`, /ready-made React components are not in morph's map/, TARGETS, "import { Switch } from '@ui-sdk/react/switch';\n");
});

test('ui-sdk refuses on Vue and Svelte: a ref on a part with no render element (it would hold the component)', async () => {
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Probe() {
  const el = useRef<HTMLButtonElement>(null);
  return <ToggleParts.Root><ToggleParts.Button note="x" ref={el}>Go</ToggleParts.Button></ToggleParts.Root>;
}`, /a ref on a part with no `render` element/, ['vue', 'svelte']);
});

test('ui-sdk on Angular: a part in a private component the file renders only inside the Root finds it', async () => {
  const results = await convert(`const ToggleParts = createParts(toggle, { button: 'button' });
function Inner() {
  return <ToggleParts.Button note="x" render={<button>Go</button>} />;
}
export function Probe() {
  return <ToggleParts.Root><Inner /></ToggleParts.Root>;
}`);
  assertClean(results);
});

test('ui-sdk refuses on Angular: a part outside its Root\'s template', async () => {
  await refused(`const ToggleParts = createParts(toggle, { button: 'button' });
export function Inner() {
  return <ToggleParts.Button note="x" render={<button>Go</button>} />;
}
export function Probe() {
  return <ToggleParts.Root><Inner /></ToggleParts.Root>;
}`, /is not inside <ToggleParts\.Root> in Inner's own markup, nor is Inner rendered only inside it/, ['angular']);
});

/** A primitive whose options pair a value with a callback of the same name once `on` is dropped (`pick` and `onPick`). */
const PICKER = `
interface PickOptions {
  pick?: string;
  onPick?: (pick: string) => void;
  marks?: { value: string; done: boolean }[];
  onMarks?: (id: string) => void;
}

const picker = definePrimitive({
  name: 'probe-picker',
  options: { pick: 'string', onPick: 'callback', marks: 'value', onMarks: 'callback' },
  state: (o: PickOptions) => ({ pick: o.pick ?? '', marks: o.marks ?? [] }),
  api: (context) => ({
    choose: (value: string) => context.options().onPick?.(value),
    mark: (id: string) => context.options().onMarks?.(id),
  }),
  slots: (slot) => ({ box: slot({}) }),
  agent: { actions: ['choose', 'mark'] },
});
`;

test('ui-sdk on Angular: an option and its callback of one name (pick and onPick) are an input and a renamed output', async () => {
  const results = await convert(`const PickParts = createParts(picker, { box: 'div' });

export function Probe() {
  const [pick, setPick] = useState('a');
  const [marks, setMarks] = useState([{ value: 'x', done: false }]);
  return (
    <PickParts.Root pick={pick} onPick={setPick} marks={marks} onMarks={(id) => setMarks(marks.map((m) => (m.value === id ? { ...m, done: !m.done } : m)))}>
      <PickParts.Box render={<div className="box">{pick}</div>} />
    </PickParts.Root>
  );
}`, PICKER);
  assertClean(results);
  const ng = text(results.get('angular'));
  const root = ng.slice(ng.indexOf('class PickPartsRoot'), ng.indexOf('class PickPartsBox'));
  // a value and its change (a scalar option and its callback): Angular's value + valueChange, so [(pick)] reads as it should
  assert.match(root, /readonly pick = input<OptionsOf<typeof picker>\['pick'\]>\(\);/);
  assert.match(root, /readonly pickChange = output<UiSdkFirstArg<OptionsOf<typeof picker>\['onPick'\]>>\(\);/);
  assert.match(root, /onPick: \(\.\.\.args: unknown\[\]\) => this\.pickChange\.emit\(/);
  // a list and a callback that is no change of it (one item toggled): the output member takes another name
  assert.match(root, /readonly marks = input<OptionsOf<typeof picker>\['marks'\]>\(\);/);
  assert.match(root, /readonly marksEvent = output<UiSdkFirstArg<OptionsOf<typeof picker>\['onMarks'\]>>\(/);
  assert.equal((root.match(/readonly pick\b/g) ?? []).length, 1, 'one member named pick');
  assert.equal((root.match(/readonly marks\b/g) ?? []).length, 1, 'one member named marks');
  assert.match(ng, /\[pick\]="pick\(\)"/);
  assert.match(ng, /\(pickChange\)="pick\.set\(\$event\)"/);
});

/** A primitive whose callback passes two values (`onSet(key, on)`), as settings and preferences do. */
const SETTER = `
interface SetOptions {
  values?: Record<string, boolean>;
  onSet?: (key: string, on: boolean) => void;
}

const setter = definePrimitive({
  name: 'probe-setter',
  options: { values: 'value', onSet: 'callback' },
  state: (o: SetOptions) => ({ values: o.values ?? {} }),
  api: (context) => ({ set: (key: string, on: boolean) => context.options().onSet?.(key, on) }),
  slots: (slot) => ({ box: slot({}) }),
  agent: { actions: ['set'] },
});
`;

test('ui-sdk on Angular: a callback that passes several values (onSet(key, on)) is an output of all of them', async () => {
  const results = await convert(`const SetParts = createParts(setter, { box: 'div' });

export function Probe() {
  const [values, setValues] = useState<Record<string, boolean>>({ a: true });
  const [last, setLast] = useState('');
  function save(key: string, on: boolean) {
    setLast(key + (on ? ' on' : ' off'));
  }
  return (
    <div>
      <SetParts.Root values={values} onSet={(key, on) => setValues({ ...values, [key]: on })}>
        <SetParts.Box render={<div className="box">{Object.keys(values).length}</div>} />
      </SetParts.Root>
      <SetParts.Root values={values} onSet={save}>
        <SetParts.Box render={<div className="box">{last}</div>} />
      </SetParts.Root>
    </div>
  );
}`, SETTER);
  assertClean(results);
  const ng = text(results.get('angular'));
  const root = ng.slice(ng.indexOf('class SetPartsRoot'), ng.indexOf('class SetPartsBox'));
  // the output carries every value the callback is given, as a tuple typed from the primitive
  assert.match(root, /readonly set = output<UiSdkArgs<OptionsOf<typeof setter>\['onSet'\]>>\(\);/);
  assert.match(root, /onSet: \(\.\.\.args: unknown\[\]\) => this\.set\.emit\(args as UiSdkArgs<OptionsOf<typeof setter>\['onSet'\]>\)/);
  // each handler takes them all: the function by its own parameters, the inline one through its own names
  assert.match(ng, /\(set\)="save\(\$event\[0\], \$event\[1\]\)"/);
  assert.match(ng, /\(set\)="[^"]*\$event[^"]*"/);
  assert.doesNotMatch(ng, /\(set\)="save\(\$event\)"/);
});

test('ui-sdk: the pilots\' fixtures convert for all three targets with no error (tests/fixtures/ui-sdk)', async () => {
  const dir = join(PACKAGE_ROOT, 'tests', 'fixtures', 'ui-sdk');
  for (const name of ['PilotMenu', 'PilotSelect', 'PaletteDemo']) {
    const out = await compile(join(dir, `${name}.tsx`), { targets: TARGETS });
    for (const r of out.targets) {
      assert.deepEqual(problems(r).map((d) => `${d.code}: ${d.message}`), [], `${name}/${r.target}: no error and no type error`);
      assert.notEqual(r.status, 'unsupported', `${name}/${r.target}: converted`);
    }
  }
});

/** A primitive of choices for the render-helper cases: rows of options, one chosen per row. */
const CHOICES = `
interface ChoiceOptions {
  rows?: { id: string; options: string[] }[];
  onChoose?: (id: string, option: string) => void;
}

const choices = definePrimitive({
  name: 'probe-choices',
  options: { rows: 'value', onChoose: 'callback' },
  state: (o: ChoiceOptions) => ({ rows: o.rows ?? [] }),
  api: (context) => ({ choose: (id: string, option: string) => context.options().onChoose?.(id, option) }),
  slots: (slot) => ({ root: slot({}), option: slot<{ value: string }>({ props: { value: 'string' } }) }),
  agent: { actions: ['choose'] },
});
`;

test('ui-sdk: a part in a render helper that renders itself (a tree): Vue\'s h() fills its render slot, Angular\'s template bank writes its directive', async () => {
  const results = await convert(`const ChoiceParts = createParts(choices, { root: 'section', option: 'button' });

interface Row {
  id: string;
  options: string[];
  children?: Row[];
}

export function Probe({ items = [{ id: 'a', options: ['x', 'y'], children: [{ id: 'b', options: ['x', 'y'] }] }] }: { items?: Row[] }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const pick = (id: string, option: string) => setValues({ ...values, [id]: option });
  const row = (item: Row, child?: { depth: number }) => {
    const label = item.id + (child ? child.depth : 0);
    return (
      <li key={item.id}>
        <div role="radiogroup" aria-label={label}>
          {item.options.map((o) => (
            <ChoiceParts.Option key={o} value={item.id + ':' + o} render={
              <button type="button" role="radio" aria-checked={values[item.id] === o} className="opt" onClick={() => pick(item.id, o)}>{o}</button>
            } />
          ))}
        </div>
        {item.children?.length ? <ul>{item.children.map((c) => row(c, { depth: (child ? child.depth : 0) + 1 }))}</ul> : null}
      </li>
    );
  };
  return (
    <ChoiceParts.Root rows={items} onChoose={pick} render={
      <section className="rows"><ul>{items.map((item) => row(item))}</ul></section>
    } />
  );
}`, CHOICES);
  for (const target of TARGETS) {
    const r = results.get(target);
    assert.deepEqual(problems(r).map((d) => `${d.code}: ${d.message}`), [], `${target}: no error and no type error`);
    assert.notEqual(r?.status, 'unsupported', `${target}: converted`);
  }
  const vue = text(results.get('vue'));
  // the part's render slot, not a prop it would ignore: the element takes the part's props, its handler first, its
  // other attributes winning (React's mergeProps)
  assert.doesNotMatch(vue, /render: h\(/);
  assert.match(vue, /h\(\s*ChoiceParts\.Option,\s*\{[^}]*value:[^}]*\},\s*\{\s*render: \(\{ props: partProps \}: \{ props: Record<string, unknown> \}\) =>\s*h\(\s*'button',\s*mergeProps\(\s*\{\s*onClick:/);
  assert.match(vue, /mergeProps\([\s\S]*?\},\s*partProps,\s*\{\s*type: 'button',\s*role: 'radio'/);
  assert.match(vue, /import \{[^}]*mergeProps[^}]*\} from 'vue'/);
  // Angular: the helper is shown from the file's template bank; its part is render's element with the part's directive
  // (imported lazily, the bank being declared above the directives), and the bank's views take the injector of the
  // place they are shown, under the Root's element
  const ng = text(results.get('angular'));
  assert.match(ng, /<ng-template #Probe_row_1 [^>]*>[\s\S]*?<button\s+choicePartsOption\s+\[value\]="item\.id \+ ':' \+ o"\s+type="button"\s+role="radio"/);
  assert.match(ng, /imports: \[forwardRef\(\(\) => ChoicePartsOption\), MorphNode\]/);
  assert.match(ng, /<section choicePartsRoot [^>]*>\s*<ul>\s*@for \(item of items\(\); track \$index\) \{<ng-container \[morphNode\]="row\(item\)" \/>\}/);
  // (a banked value's template is the bank's; a template value, MarkupArg, is its own: both shown with this injector)
  assert.match(ng, /const template = 'template' in item \? item\.template : this\.banks\.template\(item\.bank, item\.name\);\s*const view = this\.container\.createEmbeddedView\(template, context, \{\s*index,\s*injector: this\.injector,?\s*\}\)/);
});

test('ui-sdk on Angular: a part in a render helper the Root\'s markup calls is written in place inside the Root', async () => {
  const results = await convert(`const ChoiceParts = createParts(choices, { option: 'button' });

export function Probe({ options = ['x', 'y'] }: { options?: string[] }) {
  const [value, setValue] = useState('x');
  const option = (o: string) => (
    <ChoiceParts.Option key={o} value={o} render={<button type="button" aria-pressed={value === o} onClick={() => setValue(o)}>{o}</button>} />
  );
  return (
    <ChoiceParts.Root rows={[{ id: 'a', options }]} onChoose={(_id, o) => setValue(o)}>
      <div role="group">{options.map((o) => option(o))}</div>
    </ChoiceParts.Root>
  );
}`, CHOICES);
  assertClean(results);
  assert.match(text(results.get('angular')), /<ng-container choicePartsRoot [^>]*>\s*<div role="group">\s*@for \(o of options\(\); track o\) \{\s*<button\s+choicePartsOption\s+\[value\]="o"/);
});
