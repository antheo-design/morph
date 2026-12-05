/**
 * React markup written as Vue render-function code (targets/vue/render-fn/h): each shape is checked against the exact
 * `h()` it must give, then compiled by @vue/compiler-sfc inside a `<script setup>` that renders it with
 * `<component :is="render()" />` and type-checked strictly as vue-tsc would. Shapes with no exact form are refused.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as t from '@babel/types';
import prettier from 'prettier';
import { parseSource } from '../../src/analyzer/parse.js';
import { printRenderCode, writeMarkup, type HContext } from '../../src/targets/vue/render-fn/h.js';
import { typecheckWeb } from '../../src/typecheck/index.js';
import type { EmittedFile } from '../../src/types.js';
import { assertVueCompiles } from '../helpers.js';

interface Seen {
  imports: Map<string, Set<string>>;
  helpers: Set<string>;
  warnings: string[];
  errors: string[];
}

function context(seen: Seen, opts: { domRefs?: string[]; motionValues?: string[]; radix?: string[]; slots?: Record<string, string[]> } = {}): HContext {
  return {
    refKind: (name) => (opts.domRefs?.includes(name) ? 'dom' : null),
    isMotion: (name) => name === 'motion',
    isMotionValue: (name) => opts.motionValues?.includes(name) ?? false,
    tagProblem: (tag) => (opts.radix?.includes(tag) ? 'is a Radix part' : null),
    markupProp: (component, prop) => (opts.slots?.[component]?.includes(prop) ? 'slot' : null),
    use: (source, name) => {
      const set = seen.imports.get(source) ?? new Set<string>();
      set.add(name);
      seen.imports.set(source, set);
    },
    helper: (name) => void seen.helpers.add(name),
    markupChild: () => false,
    reactApi: () => null,
    childrenNodes: () => null,
    warn: (code, message) => void seen.warnings.push(`${code}: ${message}`),
    refuse: (code, message) => void seen.errors.push(`${code}: ${message}`),
  };
}

/** The statements of `src` (a function body, as TSX) with their markup written with h(). */
async function convert(src: string, opts: Parameters<typeof context>[1] = {}): Promise<{ code: string; seen: Seen }> {
  const seen: Seen = { imports: new Map(), helpers: new Set(), warnings: [], errors: [] };
  const program = parseSource(src, 'body.tsx').program;
  const out: t.Statement[] = [];
  for (const s of program.body) {
    const written = writeMarkup(s, context(seen, opts));
    if (!written) return { code: '', seen };
    out.push(written);
  }
  // formatted as the pipeline formats every output file
  const code = await prettier.format(printRenderCode(out), { parser: 'typescript', singleQuote: true, printWidth: 120, trailingComma: 'all' });
  return { code, seen };
}

const HELPERS: Record<string, string> = {
  toPx: "function toPx(value: string | number | null | undefined): string | undefined {\n  return typeof value === 'number' ? (value === 0 ? '0' : `${value}px`) : (value ?? undefined);\n}",
  toStyle: "function toStyle(style: object | null | undefined): CSSProperties {\n  const out: Record<string, unknown> = {};\n  for (const [key, value] of Object.entries(style ?? {})) out[key] = typeof value === 'number' && value !== 0 && !key.startsWith('--') ? `${value}px` : value;\n  return out as CSSProperties;\n}",
};

/** An SFC around the converted code, as the Vue emitter writes a component whose render is a function. */
function sfc(setup: string, converted: { code: string; seen: Seen }, extraImports = ''): EmittedFile {
  const vue = new Set(converted.seen.imports.get('vue') ?? []);
  vue.add('ref');
  const lines = [`import { ${[...vue].sort().join(', ')} } from 'vue';`];
  if (converted.seen.helpers.has('toStyle')) lines.push("import type { CSSProperties } from 'vue';");
  const motion = converted.seen.imports.get('motion-v');
  if (motion) lines.push(`import { ${[...motion].sort().join(', ')} } from 'motion-v';`);
  if (extraImports) lines.push(extraImports);
  for (const name of converted.seen.helpers) lines.push(HELPERS[name] ?? '');
  const contents = `<script setup lang="ts">\n${lines.join('\n')}\n${setup}\n${converted.code}\n</script>\n\n<template>\n  <component :is="render()" />\n</template>\n`;
  return { path: 'Piece.vue', contents, kind: 'component' };
}

async function assertTyped(files: EmittedFile[]): Promise<void> {
  for (const f of files) if (f.path.endsWith('.vue')) assertVueCompiles(f, files);
  const problems = await typecheckWeb(files, 'vue');
  assert.deepEqual(problems.map((p) => `${p.path}:${p.line ?? ''} ${p.message.split('\n')[0]}`), []);
}

test('statements that build markup in a loop stay statements; elements become h() with keys and callback refs', async () => {
  const r = await convert(`function render() {
  const cells: VNode[] = [];
  for (let i = 0; i < count.value; i++) {
    cells.push(<li key={i} className="cell" ref={(el) => { if (el) items.set(i, el); else items.delete(i); }}>{i}</li>);
  }
  return <ul className="list">{cells}</ul>;
}`);
  assert.deepEqual(r.seen.errors, []);
  assert.match(r.code, /cells\.push\(\s*h\(\s*'li',\s*\{\s*key: i,\s*class: 'cell',\s*ref: \(node\) => \{\s*const el = node as HTMLLIElement \| null;\s*if \(el\) items\.set\(i, el\);/);
  assert.match(r.code, /return h\('ul', \{ class: 'list' \}, \[cells\]\);/);
  await assertTyped([sfc("import type { VNode } from 'vue';\nconst count = ref(3);\nconst items = new Map<number, HTMLLIElement>();", r)]);
});

test('events: Vue event names in lower case, onChange by input type, capture and passive as Vue suffixes, bubbling focus', async () => {
  const r = await convert(`function render() {
  return (
    <div onClickCapture={() => clicks.value++} onFocus={() => focused.value = true} onBlur={() => focused.value = false} onWheel={(e: WheelEvent) => last.value = e.deltaY} onMouseDown={() => clicks.value++} onDoubleClick={() => clicks.value++}>
      <input type="text" value={text.value} onChange={(e: Event) => text.value = (e.currentTarget as HTMLInputElement).value} />
      <input type="checkbox" checked={on.value} onChange={(e: Event) => on.value = (e.currentTarget as HTMLInputElement).checked} />
    </div>
  );
}`);
  assert.deepEqual(r.seen.errors, []);
  // both fields are controlled: React restores a refused change at once, Vue on its next render
  assert.equal(r.seen.warnings.filter((w) => w.startsWith('controlled-input:')).length, 2);
  for (const key of ['onClickCapture', 'onFocusin', 'onFocusout', 'onWheelPassive', 'onMousedown', 'onDblclick', 'onInput', 'onChange']) assert.ok(r.code.includes(`${key}:`), `${key} in\n${r.code}`);
  await assertTyped([sfc('const clicks = ref(0);\nconst focused = ref(false);\nconst last = ref(0);\nconst text = ref("");\nconst on = ref(false);', r)]);
});

test("style: React's px rule on literal numbers at compile time, toPx on numbers known only at run time, toStyle on a whole object", async () => {
  const r = await convert(`function render() {
  return (
    <div>
      <span style={{ width: 12, opacity: 0.5, marginTop: 0, height: size.value, '--x': size.value }} />
      <span style={box.value} />
    </div>
  );
}`);
  assert.deepEqual(r.seen.errors, []);
  assert.match(r.code, /width: '12px'/);
  assert.match(r.code, /opacity: 0\.5/);
  assert.match(r.code, /marginTop: 0/);
  assert.match(r.code, /height: toPx\(size\.value\)/);
  assert.match(r.code, /'--x': size\.value/);
  assert.match(r.code, /style: toStyle\(box\.value\)/);
  await assertTyped([sfc('const size = ref(4);\nconst box = ref({ width: 3 });', r)]);
});

test('components: props as written, className as class, children as the default slot, markup as a named slot where the receiver renders one', async () => {
  const r = await convert(`function render() {
  return (
    <Card title="Hi" className="wide" onPick={pick} icon={<b>!</b>}>
      <p>body</p>
    </Card>
  );
}`, { slots: { Card: ['icon'] } });
  assert.deepEqual(r.seen.errors, []);
  assert.match(r.code, /h\(\s*Card,\s*\{ title: 'Hi', class: 'wide', onPick: pick \},\s*\{\s*default: \(\) => \[h\('p', null, \['body'\]\)\],\s*icon: \(\) => h\('b', null, \['!'\]\),?\s*\}/);
  const card: EmittedFile = {
    path: 'Card.vue',
    kind: 'component',
    contents: `<script setup lang="ts">\ndefineProps<{ title: string; onPick?: (id: string) => void }>();\ndefineSlots<{ default?(): unknown; icon?(): unknown }>();\n</script>\n\n<template>\n  <section><h2>{{ title }}</h2><slot name="icon" /><slot /></section>\n</template>\n`,
  };
  await assertTyped([sfc('function pick(id: string): void {\n  void id;\n}', r, "import Card from './Card.vue';"), card]);
});

test('fragments, keyed fragments, choices and lists stay JavaScript around h()', async () => {
  const r = await convert(`function render() {
  if (!items.value.length) return null;
  return (
    <>
      {open.value ? <h1>Open</h1> : <h2>Closed</h2>}
      {count.value && <em>{count.value}</em>}
      {items.value.map((item) => (
        <Fragment key={item.id}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </Fragment>
      ))}
    </>
  );
}`);
  assert.deepEqual(r.seen.errors, []);
  assert.match(r.code, /h\(Fragment, \{ key: item\.id \}, \[/);
  assert.match(r.code, /count\.value && h\('em'/);
  await assertTyped([sfc("const open = ref(true);\nconst count = ref(0);\nconst items = ref([{ id: 'a', label: 'A', value: 1 }]);", r)]);
});

test('element refs pass as the ref object; motion elements take motion-v names; Radix parts and refs on components are refused', async () => {
  const r = await convert(`function render() {
  return (
    <div ref={box}>
      <motion.button whileTap={{ scale: 0.9 }} onTap={tap} animate={{ opacity: 1 }} style={{ x }} className="b">Go</motion.button>
    </div>
  );
}`, { domRefs: ['box'], motionValues: ['x'] });
  assert.deepEqual(r.seen.errors, []);
  assert.match(r.code, /h\('div', \{ ref: box \}/);
  assert.match(r.code, /h\(\s*motion\.button,\s*\{\s*style: \{ x \},\s*class: 'b',\s*whilePress: \{ scale: 0\.9 \},\s*onPress: tap,\s*animate: \{ opacity: 1 \},?\s*\},\s*\{ default: \(\) => \['Go'\] \}/);
  await assertTyped([sfc("import { useMotionValue } from 'motion-v';\nconst box = ref<HTMLDivElement | null>(null);\nconst x = useMotionValue(0);\nfunction tap(): void {}", r)]);

  const radix = await convert('function render() { return <Dialog.Root open={true} />; }', { radix: ['Dialog.Root'] });
  assert.equal(radix.code, '');
  assert.match(radix.seen.errors[0] ?? '', /Radix part/);
  const refOnComponent = await convert('function render() { return <Card ref={box} />; }', { domRefs: ['box'] });
  assert.equal(refOnComponent.code, '');
  assert.match(refOnComponent.seen.errors[0] ?? '', /ref passed to <Card>/);
});

test('dangerouslySetInnerHTML is innerHTML with a warning', async () => {
  const r = await convert('function render() { return <div dangerouslySetInnerHTML={{ __html: html.value }} />; }');
  assert.deepEqual(r.seen.errors, []);
  assert.match(r.code, /innerHTML: html\.value/);
  assert.equal(r.seen.warnings.length, 1);
  await assertTyped([sfc("const html = ref('<b>x</b>');", r)]);
});
