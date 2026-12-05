/**
 * The Radix packages added to the map after the first fifteen (aspect-ratio, toggle, collapsible, radio-group,
 * toggle-group), on Vue (reka-ui) and Svelte (bits-ui): shadcn/ui's wrappers and a demo each (the visual suite's own
 * fixtures, tests/fixtures/radix), converted with no error and no type error and every file through the real compiler;
 * each part named as the library exports it, Radix's state props in the library's form; and the boundary: a prop the
 * library lacks is refused with a located error, Angular still refuses every Radix import.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { Diagnostic, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, PACKAGE_ROOT } from '../helpers.js';
import { VUE_GATED } from '../../src/targets/vue/radix/index.js';
import { BITS_GATED } from '../../src/targets/svelte/radix/index.js';

const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');

/** The reason a package is gated on a target (mapped, its browser proof not passed), or undefined. */
function gate(target: Target, pkg: string): string | undefined {
  const table: Readonly<Record<string, string>> = target === 'vue' ? VUE_GATED : target === 'svelte' ? BITS_GATED : {};
  return Object.hasOwn(table, pkg) ? table[pkg] : undefined;
}

/**
 * Whether a result is a gated refusal: then exactly one located react-library error says the gate's reason, the
 * conversion is not clean, and the test's conversion checks do not apply until the gate is lifted.
 */
function gated(result: TargetResult, target: Target, pkg: string): boolean {
  const why = gate(target, pkg);
  if (why === undefined) return false;
  const said = result.diagnostics.filter((d) => d.code === 'react-library' && d.severity === 'error' && d.line !== undefined && d.message.includes(why));
  assert.equal(said.length, 1, `${pkg} on ${target} is refused once, with the gate's reason (${loud(result).join('; ')})`);
  assert.notEqual(result.status, 'clean');
  return true;
}

const kebabOf = (name: string): string => name.replace(/[A-Z]/g, (c, i: number) => (i ? '-' : '') + c.toLowerCase());

async function fixture(name: string, target: Target): Promise<{ result: TargetResult; code: string; gated: boolean }> {
  const r = await compile(join(RADIX, `${name}.tsx`), { targets: [target] });
  const result = r.targets.find((x) => x.target === target);
  assert.ok(result, `${target} was compiled`);
  return { result, code: result.files.filter((f) => !f.path.endsWith('.css')).map((f) => `// ${f.path}\n${f.contents}`).join('\n'), gated: gated(result, target, kebabOf(name)) };
}

/** Compiles one source in a throwaway project inside the package, so radix-ui, reka-ui and bits-ui resolve. */
async function compileOne(source: string, target: Target): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.radix-wider-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Demo.tsx'), source);
    const r = await compile(join(dir, 'Demo.tsx'), { targets: [target] });
    const out = r.targets.find((x) => x.target === target);
    assert.ok(out, `${target} was compiled`);
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

function assertConverted(result: TargetResult, target: 'vue' | 'svelte', code: string): void {
  const bad = result.diagnostics.filter((d: Diagnostic) => d.severity === 'error' || d.code === 'type-error');
  assert.deepEqual(bad.map((d) => `${d.code}: ${d.message}`), []);
  assertAllCompile(target, result.files);
  assert.doesNotMatch(code, /from '(@radix-ui\/[a-z-]+|radix-ui)'/, 'no Radix import is left');
}

/** The names a file imports (values) from a library, sorted, over every file. */
function importsFrom(code: string, library: string): string[] {
  const out = new Set<string>();
  for (const m of code.matchAll(new RegExp(`import \\{([^}]*)\\} from '${library}';`, 'g'))) for (const s of (m[1] ?? '').split(',')) if (s.trim()) out.add(s.trim());
  return [...out].sort();
}

const loud = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

test('radix wider (Vue): AspectRatio, the ratio passed on', async () => {
  const { result, code, gated: refused } = await fixture('AspectRatio', 'vue');
  if (refused) return;
  assertConverted(result, 'vue', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'reka-ui'), ['AspectRatio as AspectRatioPrimitive']);
});

test('radix wider (Svelte): AspectRatio, the ratio passed on', async () => {
  const { result, code, gated: refused } = await fixture('AspectRatio', 'svelte');
  if (refused) return;
  assertConverted(result, 'svelte', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'bits-ui'), ['AspectRatio as AspectRatioPrimitive']);
  assert.match(code, /<AspectRatioPrimitive\.Root[\s\S]*data-slot="aspect-ratio"/);
});

test('radix wider (Vue): Toggle, pressed is reka-ui\'s model value and onPressedChange its update event', async () => {
  const { result, code, gated: refused } = await fixture('Toggle', 'vue');
  if (refused) return;
  assertConverted(result, 'vue', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'reka-ui'), ['Toggle as TogglePrimitive']);
  // shadcn's wrapper spreads its rest onto the part: Radix's names are renamed as they arrive
  assert.match(code, /pressed: 'modelValue'/);
  assert.match(code, /defaultPressed: 'defaultValue'/);
  assert.match(code, /onPressedChange: 'onUpdate:modelValue'/);
});

test('radix wider (Svelte): Toggle, the wrapper keeps Radix\'s pressed state and binds bits-ui\'s', async () => {
  const { result, code, gated: refused } = await fixture('Toggle', 'svelte');
  if (refused) return;
  assertConverted(result, 'svelte', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'bits-ui'), ['Toggle as TogglePrimitive']);
  assert.match(code, /bind:pressed=\{/);
  // the wrapper takes the default itself (Radix's useControllableState); bits-ui is never given it as a prop
  assert.match(code, /let pressedState = \$state\.raw\(defaultPressed \?\? false\);/);
  assert.doesNotMatch(code, /<TogglePrimitive\.Root[^>]*defaultPressed/);
});

test('radix wider (Vue): Collapsible, open and onOpenChange through the wrapper, every part a reka-ui part', async () => {
  const { result, code, gated: refused } = await fixture('Collapsible', 'vue');
  if (refused) return;
  assertConverted(result, 'vue', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'reka-ui'), ['CollapsibleContent as CollapsibleContentPrimitive', 'CollapsibleRoot', 'CollapsibleTrigger as CollapsibleTriggerPrimitive']);
  assert.match(code, /onOpenChange: 'onUpdate:open'/);
});

// (M3: Svelte's Collapsible is morph's own core since 4 Dec, which removes a closed content's children as Radix does and
// sets Radix's size variables itself: tests/unit/headless-cores.test.ts)
test('radix wider (Svelte): Collapsible, morph\'s core in place of bits-ui\'s, nothing said', async () => {
  const { result, code, gated: refused } = await fixture('Collapsible', 'svelte');
  if (refused) return;
  assertConverted(result, 'svelte', code);
  assert.deepEqual(importsFrom(code, 'bits-ui'), []);
  assert.match(code, /import \{ Collapsible as CollapsiblePrimitive \} from '\.\.\/radix-cores';/);
  assert.doesNotMatch(code, /--bits-collapsible/);
  assert.deepEqual(result.diagnostics.filter((d) => d.code === 'radix-behaviour'), []);
});

test('radix wider (Vue): RadioGroup, value as the model value and the Indicator as reka-ui\'s', async () => {
  const { result, code, gated: refused } = await fixture('RadioGroup', 'vue');
  if (refused) return;
  assertConverted(result, 'vue', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'reka-ui'), ['RadioGroupIndicator', 'RadioGroupItem as RadioGroupItemPrimitive', 'RadioGroupRoot']);
  assert.match(code, /value: 'modelValue', onValueChange: 'onUpdate:modelValue'/);
  assert.match(code, /<RadioGroupIndicator data-slot="radio-group-indicator"/);
});

test('radix wider (Svelte): RadioGroup, the Indicator written as Radix renders it inside the item\'s children snippet', async () => {
  const { result, code, gated: refused } = await fixture('RadioGroup', 'svelte');
  if (refused) return;
  assertConverted(result, 'svelte', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'bits-ui'), ['RadioGroup as RadioGroupPrimitive']);
  assert.match(code, /\{#snippet children\(\{ checked: checkedValue \}\)\}\{#if checkedValue\}<span\s+data-state=\{checkedValue \? 'checked' : 'unchecked'\}\s+data-slot="radio-group-indicator"/);
  // bits-ui's fallback of the bound value is '' (binding undefined to it throws)
  assert.match(code, /\$state\.raw\(defaultValue \?\? ''\)/);
});

test('radix wider (Vue): ToggleGroup, type, value and onValueChange through the wrapper; the items\' roles said to differ', async () => {
  const { result, code, gated: refused } = await fixture('ToggleGroup', 'vue');
  if (refused) return;
  assertConverted(result, 'vue', code);
  assert.deepEqual(result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['radix-behaviour']);
  assert.deepEqual(importsFrom(code, 'reka-ui'), ['ToggleGroupItem as ToggleGroupItemPrimitive', 'ToggleGroupRoot']);
  assert.match(code, /type="single"/);
  assert.match(code, /type="multiple"/);
});

test('radix wider (Svelte): ToggleGroup, a value given through the wrapper\'s rest is bits-ui\'s, with the radix-state warning', async () => {
  const { result, code, gated: refused } = await fixture('ToggleGroup', 'svelte');
  if (refused) return;
  assertConverted(result, 'svelte', code);
  assert.deepEqual(importsFrom(code, 'bits-ui'), ['ToggleGroup as ToggleGroupPrimitive']);
  // the default of a multiple group is bits-ui's value, given once
  assert.match(code, /type="multiple"\s+value=\{\['bold'\]\}/);
  assert.deepEqual(result.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code), ['radix-state']);
});

test('radix wider: dir on RadioGroup and ToggleGroup, reka-ui\'s prop on Vue, the root\'s attribute on Svelte (bits-ui reads the computed direction)', async () => {
  for (const pkg of ['RadioGroup', 'ToggleGroup'] as const) {
    const source = [
      "import * as React from 'react';",
      `import { ${pkg} as P } from 'radix-ui';`,
      'export function Demo() {',
      `  return <P.Root ${pkg === 'ToggleGroup' ? 'type="single" ' : ''}dir="rtl" aria-label="Pick"><P.Item value="a" aria-label="A">A</P.Item></P.Root>;`,
      '}',
    ].join('\n');
    const vue = await compileOne(source, 'vue');
    if (!gated(vue, 'vue', kebabOf(pkg))) {
      assert.deepEqual(vue.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error'), [], `${pkg} on Vue`);
      assertAllCompile('vue', vue.files);
      assert.match(vue.files.map((f) => f.contents).join('\n'), /<(RadioGroupRoot|ToggleGroupRoot)[^>]*dir="rtl"/);
    }
    const svelte = await compileOne(source, 'svelte');
    if (!gated(svelte, 'svelte', kebabOf(pkg))) {
      assert.deepEqual(loud(svelte), [], `${pkg} on Svelte`);
      assertAllCompile('svelte', svelte.files);
      assert.match(svelte.files.map((f) => f.contents).join('\n'), /<P\.Root[^>]*dir="rtl"/);
    }
  }
});

test('radix wider (Svelte): asChild on the RadioGroup indicator, written as Radix\'s own span, is refused with a located error', async () => {
  const source = [
    "import * as React from 'react';",
    "import { RadioGroup as P } from 'radix-ui';",
    'export function Demo() {',
    '  return (',
    '    <P.Root defaultValue="a" aria-label="Pick">',
    '      <P.Item value="a" aria-label="A">',
    '        <P.Indicator asChild><i className="dot" /></P.Indicator>',
    '      </P.Item>',
    '    </P.Root>',
    '  );',
    '}',
  ].join('\n');
  const svelte = await compileOne(source, 'svelte');
  if (gated(svelte, 'svelte', 'radio-group')) return;
  const refused = svelte.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && /asChild on the indicator/.test(d.message));
  assert.equal(refused.length, 1, loud(svelte).join('; '));
  assert.ok(refused[0]?.line, 'located');
  assert.notEqual(svelte.status, 'clean');
});

test('radix wider (Vue): AlertDialog, reka-ui\'s parts, its Root\'s rest typed as reka-ui types it (AlertDialogProps)', async () => {
  const { result, code, gated: refused } = await fixture('AlertDialog', 'vue');
  if (refused) return;
  assertConverted(result, 'vue', code);
  assert.deepEqual(loud(result), []);
  for (const part of ['AlertDialogRoot', 'AlertDialogTrigger', 'AlertDialogPortal', 'AlertDialogOverlay', 'AlertDialogContent', 'AlertDialogTitle', 'AlertDialogDescription', 'AlertDialogAction', 'AlertDialogCancel']) {
    assert.ok(importsFrom(code, 'reka-ui').some((s) => s === part || s.startsWith(`${part} as `)), `${part} is imported`);
  }
  assert.match(code, /as AlertDialogProps/);
  assert.doesNotMatch(code, /AlertDialogRootProps/);
});

// (M3: bits-ui's AlertDialog focuses its content where Radix's focuses Cancel; morph's own core converts it since 4 Dec)
test('radix wider (Svelte): AlertDialog converts through morph\'s core, not bits-ui\'s', async () => {
  const { result, code } = await fixture('AlertDialog', 'svelte');
  assertConverted(result, 'svelte', code);
  assert.deepEqual(loud(result), []);
  assert.deepEqual(importsFrom(code, 'bits-ui'), []);
});

test('radix wider: HoverCard, reka-ui\'s HoverCard on Vue and bits-ui\'s LinkPreview on Svelte, the Radix CSS variable renamed', async () => {
  const vue = await fixture('HoverCard', 'vue');
  if (!vue.gated) {
  assertConverted(vue.result, 'vue', vue.code);
  assert.deepEqual(loud(vue.result), []);
  assert.match(vue.code, /origin-\(--reka-hover-card-content-transform-origin\)/);
  }
  const svelte = await fixture('HoverCard', 'svelte');
  if (svelte.gated) return;
  assertConverted(svelte.result, 'svelte', svelte.code);
  // bits-ui's trigger is a role="button": said where the part is used
  assert.deepEqual(svelte.result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['radix-behaviour']);
  assert.deepEqual(importsFrom(svelte.code, 'bits-ui'), ['LinkPreview as HoverCardPrimitive']);
  assert.match(svelte.code, /origin-\(--bits-floating-transform-origin\)/);
  assert.match(svelte.code, /<HoverCardPrimitive\.Root[\s\S]*openDelay=\{100\}/);
});

test('radix wider: ScrollArea on both; on Svelte the Scrollbar given Radix\'s default orientation, its wrapper typed so callers may leave it out', async () => {
  const vue = await fixture('ScrollArea', 'vue');
  if (!vue.gated) {
  assertConverted(vue.result, 'vue', vue.code);
  assert.deepEqual(loud(vue.result), []);
  }
  const svelte = await fixture('ScrollArea', 'svelte');
  if (svelte.gated) return;
  assertConverted(svelte.result, 'svelte', svelte.code);
  // the scrollbar's data-state, which bits-ui does not set, is said where the part is used
  assert.deepEqual(svelte.result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['radix-behaviour']);
  assert.match(svelte.code, /type Props = Omit<ScrollAreaPrimitive\.ScrollbarProps, 'orientation'> & \{/);
  assert.match(svelte.code, /orientation=\{orientation \?\? 'vertical'\}/);
});

test('radix wider (Svelte): asChild on the ScrollArea viewport (bits-ui\'s takes no child snippet) is refused with a located error', async () => {
  const r = await compileOne(["import * as React from 'react';", "import { ScrollArea as S } from 'radix-ui';", 'export function Demo() {', '  return <S.Root><S.Viewport asChild><section className="v">Text</section></S.Viewport></S.Root>;', '}'].join('\n'), 'svelte');
  if (gated(r, 'svelte', 'scroll-area')) return;
  const refused = r.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && /asChild has no Svelte counterpart on ScrollArea\.Viewport/.test(d.message));
  assert.equal(refused.length, 1, loud(r).join('; '));
  assert.notEqual(r.status, 'clean');
});

test('radix wider: Direction, reka-ui\'s ConfigProvider on Vue; refused on Svelte with why; a module reading useDirection keeps its refusal', async () => {
  const vue = await fixture('Direction', 'vue');
  if (!vue.gated) {
  assertConverted(vue.result, 'vue', vue.code);
  // the demo's toggle group carries reka-ui's item-role difference, nothing else
  assert.deepEqual(vue.result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['radix-behaviour']);
  assert.match(vue.code, /<ConfigProvider :dir="direction \?\? dir">/);
  }
  // (M3: Svelte's provider is morph's own core since 4 Dec; bits-ui's toggle group is given its dir: headless-cores)
  const svelte = await fixture('Direction', 'svelte');
  if (svelte.gated) return;
  assertConverted(svelte.result, 'svelte', svelte.code);
  assert.deepEqual(loud(svelte.result), []);
  assert.match(svelte.code, /<Direction\.Consumer/);
  const hook = await compileOne(["import * as React from 'react';", "import { Direction } from 'radix-ui';", 'export const useDirection = Direction.useDirection;', 'export function Demo() {', '  return <Direction.Provider dir="rtl"><p>Text</p></Direction.Provider>;', '}'].join('\n'), 'vue');
  assert.ok(hook.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error'), loud(hook).join('; '));
  assert.notEqual(hook.status, 'clean');
});

const CONTEXT_MENU = `import * as React from 'react';
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui';

function ContextMenu({ ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />;
}

function ContextMenuItem({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Item>) {
  return <ContextMenuPrimitive.Item data-slot="context-menu-item" className={className} {...props} />;
}

export function Demo() {
  const [last, setLast] = React.useState('none');
  return (
    <ContextMenu onOpenChange={(open) => setLast(open ? 'open' : last)}>
      <ContextMenuPrimitive.Trigger className="area">Right click here</ContextMenuPrimitive.Trigger>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content className="menu" alignOffset={4}>
          <ContextMenuPrimitive.Label className="label">Edit</ContextMenuPrimitive.Label>
          <ContextMenuItem onSelect={() => setLast('Back')}>Back</ContextMenuItem>
          <ContextMenuPrimitive.Separator className="sep" />
          <ContextMenuItem disabled>Forward</ContextMenuItem>
        </ContextMenuPrimitive.Content>
      </ContextMenuPrimitive.Portal>
    </ContextMenu>
  );
}
`;

test('radix wider: ContextMenu, reka-ui\'s and bits-ui\'s parts; Radix\'s side, sideOffset and align (pointer placement) refused', async () => {
  const vue = await compileOne(CONTEXT_MENU, 'vue');
  if (!gated(vue, 'vue', 'context-menu')) {
    assert.deepEqual(loud(vue), []);
    assertAllCompile('vue', vue.files);
    const vueCode = vue.files.map((f) => f.contents).join('\n');
    assert.match(vueCode, /<ContextMenuContent class="menu" :align-offset="4">/);
    assert.match(vueCode, /<ContextMenuLabel class="label">Edit<\/ContextMenuLabel>/);
  }
  const svelte = await compileOne(CONTEXT_MENU, 'svelte');
  if (!gated(svelte, 'svelte', 'context-menu')) {
    // bits-ui's trigger is a div where Radix's is a span: said, located (wave 4, the browser proof pins the tag)
    assert.deepEqual(loud(svelte).map((d) => d.replace(/:.*/s, '')), ['radix-behaviour']);
    assert.ok(loud(svelte).every((d) => /renders a div where Radix renders a span/.test(d)), loud(svelte).join('; '));
    assertAllCompile('svelte', svelte.files);
    const svelteCode = svelte.files.map((f) => f.contents).join('\n');
    // Radix's Label is a plain div (bits-ui's GroupHeading must sit in a Group)
    assert.match(svelteCode, /<div class="label">Edit<\/div\s*>/);
  }
  for (const target of ['vue', 'svelte'] as const) {
    if (gate(target, 'context-menu') !== undefined) continue;
    const r = await compileOne(CONTEXT_MENU.replace('alignOffset={4}', 'side="left"'), target);
    assert.ok(r.diagnostics.some((d) => d.code === 'radix-prop' && d.severity === 'error' && /"side"/.test(d.message)), `${target}: ${loud(r).join('; ')}`);
  }
});

test('radix wider: the gates are the mapped packages without a passing browser proof, each with what was measured', () => {
  for (const [target, table] of [['vue', VUE_GATED], ['svelte', BITS_GATED]] as const) {
    for (const [pkg, why] of Object.entries(table)) assert.match(why, /^mapped, browser proof not passed: /, `${target} ${pkg}`);
  }
});

test('radix wider: Menubar on both, the open menu\'s value as each library takes it', async () => {
  const vue = await fixture('Menubar', 'vue');
  if (!vue.gated) {
  assertConverted(vue.result, 'vue', vue.code);
  assert.deepEqual(loud(vue.result), []);
  assert.match(vue.code, /origin-\(--reka-menubar-content-transform-origin\)/);
  }
  const svelte = await fixture('Menubar', 'svelte');
  if (svelte.gated) return;
  assertConverted(svelte.result, 'svelte', svelte.code);
  // the radio group's value reaches bits-ui through the wrapper's rest: said, as for every such wrapper
  assert.deepEqual(svelte.result.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code), ['radix-state']);
  assert.deepEqual(importsFrom(svelte.code, 'bits-ui'), ['Menubar as MenubarPrimitive']);
  // Radix's ItemIndicator, written inside each item's children snippet (bits-ui has no such part)
  assert.match(svelte.code, /\{#snippet children\(\{ checked: checkedValue, indeterminate: indeterminateValue \}\)\}[\s\S]*\{#if indeterminateValue \|\| checkedValue\}<span data-state=\{indeterminateValue \? 'indeterminate' : checkedValue \? 'checked' : 'unchecked'\}/);
  assert.match(svelte.code, /\{#snippet children\(\{ checked: (checkedValue\d*) \}\)\}[\s\S]*\{#if \1\}<span data-state=\{\1 \? 'checked' : 'unchecked'\}/);
});

test('radix wider: NavigationMenu on both, the viewport\'s size variables renamed (Vue) or aliased (Svelte)', async () => {
  const vue = await fixture('NavigationMenu', 'vue');
  if (!vue.gated) {
  assertConverted(vue.result, 'vue', vue.code);
  assert.deepEqual(loud(vue.result), []);
  assert.match(vue.code, /h-\[var\(--reka-navigation-menu-viewport-height\)\]/);
  }
  const svelte = await fixture('NavigationMenu', 'svelte');
  if (svelte.gated) return;
  assertConverted(svelte.result, 'svelte', svelte.code);
  assert.deepEqual(loud(svelte.result), []);
  assert.match(svelte.code, /--radix-navigation-menu-viewport-width: var\(--bits-navigation-menu-viewport-width\)/);
});

test('radix wider: a Slot rendered as a tag says Slot converts only through asChild', async () => {
  const source = ["import * as React from 'react';", "import { Slot } from 'radix-ui';", 'export function FormControl(props: React.ComponentProps<typeof Slot.Root>) {', '  return <Slot.Root data-slot="form-control" {...props} />;', '}'].join('\n');
  for (const target of ['vue', 'svelte'] as const) {
    const r = await compileOne(source, target);
    const said = r.diagnostics.filter((d) => d.code === 'react-library' && d.severity === 'error' && /morph converts Slot only where a component picks it by asChild/.test(d.message));
    assert.equal(said.length, 1, `${target}: ${loud(r).join('; ')}`);
  }
});

// (Toggle converts on Angular since 3 Dec, wave 3, through radix-ng: tests/unit/angular-radix-parts.test.ts; ToggleGroup,
// Collapsible and RadioGroup since 4 Dec, H6: tests/unit/angular-host-form.test.ts. So every package added here maps on
// Angular now; Slider too since 4 Dec (M3, morph's own core); one it does not map, Menubar, stays refused.)
test('radix wider: Angular still refuses a package it does not map', async () => {
  const r = await compileOne(["import * as React from 'react';", "import { Menubar } from 'radix-ui';", 'export function Demo() {', '  return <Menubar.Root aria-label="Menu" />;', '}'].join('\n'), 'angular');
  assert.ok(r.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error'), loud(r).join('; '));
  assert.notEqual(r.status, 'clean');
});
