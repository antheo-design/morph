/**
 * M3: Radix packages morph writes itself (headless cores) for Svelte 5 and Angular, in place of a library's parts that
 * differ from Radix (bits-ui's Collapsible, Slider and AlertDialog; no provider in bits-ui; radix-ng's missing slider and
 * alert dialog). Each fixture converts with no error and no type error; a conversion writes the cores of the packages it
 * uses and nothing else (no core file at all when it uses none); the emitted sources keep the banned forms out; what a
 * core cannot do is a located diagnostic. The browser proofs are tests/visual/headless-cores.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { SVELTE_CORES } from '../../src/targets/svelte/radix/index.js';
import { PRESENCE_SOURCE } from '../../src/targets/svelte/radix/cores/presence.js';
import { SLIDER_LOGIC_SOURCE } from '../../src/targets/svelte/radix/cores/slider-logic.js';
import { MODAL_LAYER_SOURCE } from '../../src/targets/svelte/radix/cores/modal-layer.js';
import { NG_SLIDER_SOURCE } from '../../src/targets/angular/radix/cores/slider.js';
import { NG_ALERT_DIALOG_SOURCE } from '../../src/targets/angular/radix/cores/alert-dialog.js';
import type { TargetResult, WebTarget } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');

async function convert(name: string, target: WebTarget): Promise<TargetResult> {
  const r = await compile(join(RADIX, `${name}.tsx`), { targets: [target] });
  const out = r.targets.find((x) => x.target === target);
  assert.ok(out, `${target} was compiled`);
  return out;
}

/** Compiles one source in a throwaway project inside the package, so radix-ui resolves. */
async function convertSource(source: string, target: WebTarget): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.headless-cores-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "moduleResolution": "bundler", "module": "esnext" } }\n');
    writeFileSync(join(dir, 'App.tsx'), source);
    const r = await compile(join(dir, 'App.tsx'), { targets: [target] });
    const out = r.targets.find((x) => x.target === target);
    assert.ok(out, `${target} was compiled`);
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const loud = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.severity} ${d.code} ${d.line ?? ''}: ${d.message}`);
const coreFiles = (r: TargetResult): string[] => r.files.map((f) => f.path).filter((p) => /^radix-cores(\.ts|\/)/.test(p)).sort();
const code = (r: TargetResult): string => r.files.map((f) => f.contents).join('\n');

/** Svelte fixtures, the cores' files each writes (exactly). */
const SVELTE: Record<string, string[]> = {
  Collapsible: ['radix-cores.ts', 'radix-cores/collapsible/Content.svelte', 'radix-cores/collapsible/Root.svelte', 'radix-cores/collapsible/Trigger.svelte', 'radix-cores/collapsible/context.ts', 'radix-cores/collapsible/index.ts', 'radix-cores/collapsible/types.ts', 'radix-cores/presence.ts'],
  CollapsibleControlled: ['radix-cores.ts', 'radix-cores/collapsible/Content.svelte', 'radix-cores/collapsible/Root.svelte', 'radix-cores/collapsible/Trigger.svelte', 'radix-cores/collapsible/context.ts', 'radix-cores/collapsible/index.ts', 'radix-cores/collapsible/types.ts', 'radix-cores/presence.ts'],
  CollapsibleRemount: ['radix-cores.ts', 'radix-cores/collapsible/Content.svelte', 'radix-cores/collapsible/Root.svelte', 'radix-cores/collapsible/Trigger.svelte', 'radix-cores/collapsible/context.ts', 'radix-cores/collapsible/index.ts', 'radix-cores/collapsible/types.ts', 'radix-cores/presence.ts'],
  Direction: ['radix-cores.ts', 'radix-cores/direction/Consumer.svelte', 'radix-cores/direction/Provider.svelte', 'radix-cores/direction/context.ts', 'radix-cores/direction/index.ts', 'radix-cores/direction/types.ts'],
  DirectionDirect: ['radix-cores.ts', 'radix-cores/direction/Consumer.svelte', 'radix-cores/direction/Provider.svelte', 'radix-cores/direction/context.ts', 'radix-cores/direction/index.ts', 'radix-cores/direction/types.ts'],
  Slider: ['radix-cores.ts', 'radix-cores/direction/Consumer.svelte', 'radix-cores/direction/Provider.svelte', 'radix-cores/direction/context.ts', 'radix-cores/direction/index.ts', 'radix-cores/direction/types.ts', 'radix-cores/slider-logic.ts', 'radix-cores/slider/Range.svelte', 'radix-cores/slider/Root.svelte', 'radix-cores/slider/Thumb.svelte', 'radix-cores/slider/Track.svelte', 'radix-cores/slider/context.ts', 'radix-cores/slider/index.ts', 'radix-cores/slider/types.ts'],
  SliderKeys: [],
  SliderDirection: [],
  AlertDialog: ['radix-cores.ts', 'radix-cores/alert-dialog/Action.svelte', 'radix-cores/alert-dialog/Cancel.svelte', 'radix-cores/alert-dialog/Content.svelte', 'radix-cores/alert-dialog/Description.svelte', 'radix-cores/alert-dialog/Overlay.svelte', 'radix-cores/alert-dialog/Portal.svelte', 'radix-cores/alert-dialog/Root.svelte', 'radix-cores/alert-dialog/Title.svelte', 'radix-cores/alert-dialog/Trigger.svelte', 'radix-cores/alert-dialog/context.ts', 'radix-cores/alert-dialog/index.ts', 'radix-cores/alert-dialog/types.ts', 'radix-cores/modal-layer.ts', 'radix-cores/presence.ts', 'radix-cores/slot.ts'],
  AlertDialogPlain: [],
  AlertDialogSplit: [],
};
SVELTE.SliderKeys = SVELTE.Slider ?? [];
SVELTE.SliderDirection = SVELTE.Slider ?? [];
SVELTE.AlertDialogPlain = SVELTE.AlertDialog ?? [];
SVELTE.AlertDialogSplit = SVELTE.AlertDialog ?? [];

for (const [name, files] of Object.entries(SVELTE)) {
  test(`headless cores (Svelte): ${name} converts clean through morph's cores, writing only the cores it uses`, async () => {
    const r = await convert(name, 'svelte');
    assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error' || d.code === 'radix-behaviour' || d.code === 'radix-data'), []);
    assert.equal(r.status, 'clean', loud(r).join('\n'));
    assert.deepEqual(coreFiles(r), files);
    // a package morph writes itself is never imported from bits-ui
    const own = /(Collapsible|Slider|AlertDialog|Direction)/;
    for (const m of code(r).matchAll(/import \{([^}]*)\} from 'bits-ui';/g)) assert.doesNotMatch(m[1] ?? '', own);
  });
}

/** Angular fixtures, the core files each writes. */
const ANGULAR: Record<string, string[]> = {
  Slider: ['radix-cores/slider-logic.ts', 'radix-cores/slider.ts'],
  SliderKeys: ['radix-cores/slider-logic.ts', 'radix-cores/slider.ts'],
  AlertDialogPlain: ['radix-cores/alert-dialog.ts', 'radix-cores/modal-layer.ts', 'radix-cores/presence.ts'],
};

for (const [name, files] of Object.entries(ANGULAR)) {
  test(`headless cores (Angular): ${name} converts through morph's directives, compiled by Angular, writing only the cores it uses`, async () => {
    const r = await convert(name, 'angular');
    assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error'), []);
    assert.ok(r.validated, 'the Angular compiler accepted every file');
    assert.deepEqual(coreFiles(r), files);
    assert.doesNotMatch(code(r), /@radix-ng\/primitives\/(slider|alert-dialog)/);
    const said = r.diagnostics.filter((d) => d.code === 'radix-behaviour');
    if (name === 'AlertDialogPlain') {
      // the children the wrapper projects into the Portal keep their state between openings: said, located
      assert.equal(said.length, 1, loud(r).join('\n'));
      assert.match(said[0]?.message ?? '', /made once by the template that declares them/);
      assert.ok(said[0]?.line, 'located');
    } else assert.deepEqual(said, []);
  });
}

test('headless cores: a conversion that uses no core writes no core file (Svelte and Angular)', async () => {
  for (const target of ['svelte', 'angular'] as const) {
    const r = await convert('Toggle', target);
    assert.deepEqual(coreFiles(r), [], target);
    assert.doesNotMatch(code(r), /radix-cores/, target);
  }
});

test('headless cores (Angular): the slider under a DirectionProvider (radix-ng\'s there) is said, located', async () => {
  const r = await convert('SliderDirection', 'angular');
  const said = r.diagnostics.filter((d) => d.code === 'radix-behaviour' && /follows its own dir/.test(d.message));
  assert.equal(said.length, 1, loud(r).join('\n'));
  assert.ok(said[0]?.line, 'located');
  assert.equal(r.status, 'partial');
});

test('headless cores (Angular): shadcn\'s AlertDialog with Button asChild over its parts stays refused, located', async () => {
  const r = await convert('AlertDialog', 'angular');
  const errors = r.diagnostics.filter((d) => d.severity === 'error');
  // (the Button takes asChild; the part of the dialog that is its own button is what cannot become another element)
  assert.ok(errors.some((d) => d.code === 'radix-prop' && /asChild/.test(d.message) && d.line !== undefined), loud(r).join('\n'));
  assert.equal(r.status, 'unsupported');
});

test("host form (Angular): a DOM handler a caller gives a host-form wrapper is the element's listener; an event prop the wrapper declares stays its output", async () => {
  const source = [
    "import * as React from 'react';",
    "import { Toggle as TogglePrimitive } from 'radix-ui';",
    'export function Toggle({ ...props }: React.ComponentProps<typeof TogglePrimitive.Root>) {',
    '  return <TogglePrimitive.Root data-slot="toggle" {...props} />;',
    '}',
    'export function Marked({ onMark, ...props }: React.ComponentProps<typeof TogglePrimitive.Root> & { onMark?: () => void }) {',
    '  return <TogglePrimitive.Root data-slot="toggle" onDoubleClick={() => onMark?.()} {...props} />;',
    '}',
    'export function Demo() {',
    '  const [n, setN] = React.useState(0);',
    '  return (',
    '    <div>',
    '      <Toggle aria-label="Bold" id="b" data-x="1" style={{ color: \'red\' }} disabled={n > 5} onClick={() => setN(n + 1)} onKeyDown={() => setN(2)} onFocus={() => setN(3)} onBlur={() => setN(4)} onPointerDown={() => setN(5)} onDoubleClick={() => setN(6)}>B</Toggle>',
    '      <Marked aria-label="Mark" onMark={() => setN(7)}>M</Marked>',
    '      <span>{n}</span>',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await convertSource(source, 'angular');
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), [], loud(r).join('\n'));
  const all = code(r);
  const toggle = /<button\s+uiToggle[\s\S]*?>B<\/button>/.exec(all)?.[0] ?? '';
  // DOM handlers as the DOM events React listens to (focus and blur as the bubbling focusin and focusout)
  for (const listener of ['(click)="n.set(n() + 1)"', '(keydown)="n.set(2)"', '(focusin)="n.set(3)"', '(focusout)="n.set(4)"', '(pointerdown)="n.set(5)"', '(dblclick)="n.set(6)"']) assert.ok(toggle.includes(listener), `${listener} in ${toggle}`);
  assert.doesNotMatch(toggle, /\(on[A-Z]/, "no listener under React's name");
  // attributes on the element; Radix's disabled the directive's input; the style object bound
  for (const attr of ['id="b"', 'data-x="1"', 'aria-label="Bold"', '[disabled]="n() > 5"', '[style]="{ color: \'red\' }"']) assert.ok(toggle.includes(attr), `${attr} in ${toggle}`);
  // an event prop the wrapper declares is its output
  const marked = /<button\s+uiMarked[\s\S]*?>M<\/button>/.exec(all)?.[0] ?? '';
  assert.match(marked, /\(mark\)="n\.set\(7\)"/);
  // a DOM handler the wrapper writes on its own root is its host's listener, under the DOM event's name
  assert.match(all, /'\(dblclick\)': 'mark\.emit\(\)'/);
  assert.doesNotMatch(all, /\(on[A-Z]\w*\)/, "no listener anywhere under React's name");
});

test('headless cores (Svelte): Button asChild over a core part gives the part the Slot\'s props to merge', async () => {
  const r = await convert('AlertDialog', 'svelte');
  const cancel = r.files.find((f) => f.path.endsWith('AlertDialogCancel.svelte'))?.contents ?? '';
  assert.match(cancel, /\{#snippet child\(\{ props: slotProps \}: \{ props: Record<string, unknown>; \}\)\}<AlertDialogPrimitive\.Cancel \{slotProps\}/);
});

test('headless cores (Svelte): a component as the one child of an asChild Slot is refused, located, never rendered as nothing', async () => {
  const source = [
    "import * as React from 'react';",
    "import { Slot } from 'radix-ui';",
    'function Button({ asChild = false, ...props }: React.ComponentProps<\'button\'> & { asChild?: boolean }) {',
    "  const Comp = asChild ? Slot.Root : 'button';",
    '  return <Comp data-slot="button" {...props} />;',
    '}',
    'function Link({ href, children }: { href: string; children?: React.ReactNode }) {',
    '  return <a href={href}>{children}</a>;',
    '}',
    'export default function App() {',
    '  return (',
    '    <Button asChild onClick={() => undefined}>',
    '      <Link href="/docs">Docs</Link>',
    '    </Button>',
    '  );',
    '}',
  ].join('\n');
  const r = await convertSource(source, 'svelte');
  const refused = r.diagnostics.filter((d) => d.code === 'as-child' && d.severity === 'error' && /would render nothing/.test(d.message));
  assert.equal(refused.length, 1, loud(r).join('\n'));
  assert.equal(refused[0]?.line, 12);
  assert.equal(r.status, 'unsupported');
});

test('headless cores (Svelte): asChild on a slider part is refused (the parts\' elements are the slider\'s own)', async () => {
  const source = [
    "import * as React from 'react';",
    "import { Slider } from 'radix-ui';",
    'export default function App() {',
    '  return (',
    '    <Slider.Root defaultValue={[50]}>',
    '      <Slider.Track><Slider.Range /></Slider.Track>',
    '      <Slider.Thumb asChild><b className="thumb" /></Slider.Thumb>',
    '    </Slider.Root>',
    '  );',
    '}',
  ].join('\n');
  const r = await convertSource(source, 'svelte');
  assert.ok(r.diagnostics.some((d) => d.code === 'radix-prop' && d.severity === 'error' && /asChild/.test(d.message)), loud(r).join('\n'));
  assert.equal(r.status, 'unsupported');
});

test('headless cores: the cores\' sources keep the banned forms out and import nothing but their framework', () => {
  const sources = [PRESENCE_SOURCE, SLIDER_LOGIC_SOURCE, MODAL_LAYER_SOURCE, NG_SLIDER_SOURCE, NG_ALERT_DIALOG_SOURCE, ...Object.values(SVELTE_CORES).flatMap(({ core }) => Object.values(core.files))];
  for (const s of sources) {
    assert.doesNotMatch(s, /:\s*any\b|as any\b|<any>|as unknown as|@ts-ignore|@ts-expect-error|\beval\(|new Function|catch \{\s*\}/);
    for (const m of s.matchAll(/from '([^']+)'/g)) assert.match(m[1] ?? '', /^(svelte|svelte\/elements|svelte\/attachments|@angular\/core|\.{1,2}\/.*)$/, `imports ${m[1]}`);
  }
});
