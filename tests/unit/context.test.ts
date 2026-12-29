/**
 * React context in every web target: createContext, useContext / use, <Ctx.Provider> and React 19's <Ctx>, defaults,
 * a context declared in one file and read in another, a custom hook that throws outside its provider, providers nested,
 * a provided value that is state or a memoised object (it must stay live in the consumer), and what has no faithful form.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { EmittedFile, Target, TargetResult } from '../../src/types.js';
import { assertAllCompile, tempProject } from '../helpers.js';

async function compileFiles(files: Record<string, string>, entry: string, targets: Target[]): Promise<Map<Target, TargetResult>> {
  const p = tempProject(files);
  try {
    const r = await compile(p.file(entry), { targets });
    return new Map(r.targets.map((x) => [x.target, x]));
  } finally {
    p.remove();
  }
}

function file(result: TargetResult | undefined, suffix: string): string {
  const f = result?.files.find((x: EmittedFile) => x.path.endsWith(suffix));
  assert.ok(f, `emitted ${suffix}: ${result?.files.map((x) => x.path).join(', ')}`);
  return f.contents;
}

function codes(result: TargetResult | undefined): string[] {
  return (result?.diagnostics ?? []).filter((d) => d.severity !== 'info').map((d) => d.code);
}

/** No diagnostic above info: no type-error (Vue and Svelte are type-checked strictly), Angular passed ngtsc. */
function assertClean(result: TargetResult | undefined): void {
  assert.ok(result, 'target compiled');
  assert.deepEqual(codes(result), [], `${result.target}: ${result.diagnostics.map((d) => `${d.code}: ${d.message}`).join(' | ')}`);
  assert.equal(result.validated, true);
  assertAllCompile(result.target, result.files);
}

const THEME = [
  "import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';",
  "export type Theme = 'light' | 'dark';",
  'interface ThemeState {',
  '  theme: Theme;',
  '  toggle: () => void;',
  '}',
  '/** The theme and its switch. */',
  'export const ThemeContext = createContext<ThemeState | null>(null);',
  'export const SizeContext = createContext({ scale: 1 });',
  'export function ThemeProvider({ children }: { children: ReactNode }) {',
  "  const [theme, setTheme] = useState<Theme>('light');",
  "  const value = useMemo(() => ({ theme, toggle: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')) }), [theme]);",
  '  return (',
  '    <ThemeContext.Provider value={value}>',
  "      <SizeContext.Provider value={{ scale: theme === 'dark' ? 2 : 1 }}>{children}</SizeContext.Provider>",
  '    </ThemeContext.Provider>',
  '  );',
  '}',
  'export function useTheme() {',
  '  const ctx = useContext(ThemeContext);',
  "  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');",
  '  return ctx;',
  '}',
].join('\n');

const LABEL = [
  "import { useContext } from 'react';",
  "import { SizeContext, useTheme } from './theme';",
  'export default function ThemeLabel() {',
  '  const { theme, toggle } = useTheme();',
  '  const scale = useContext(SizeContext).scale;',
  '  return (',
  '    <button type="button" onClick={toggle} style={{ fontSize: 12 * scale }}>',
  '      {theme}',
  '    </button>',
  '  );',
  '}',
].join('\n');

test('a provider whose value is a memoised object of state, a guarded custom hook, a consumer in another file: Vue', async () => {
  const r = await compileFiles({ 'theme.tsx': THEME, 'App.tsx': LABEL }, 'App.tsx', ['vue']);
  const provider = file(r.get('vue'), 'ThemeProvider.vue');
  // a typed InjectionKey, exported from the module that declared the context, under its React name
  assert.match(provider, /export const ThemeContext: InjectionKey<Readonly<Ref<ThemeState \| null>>> = Symbol\('ThemeContext'\);/);
  // a default that is not a literal is a constant beside the key, which consumers in other files import
  assert.match(provider, /export const SizeContextDefault = \{\s*scale: 1,?\s*\};/);
  assert.match(provider, /export const SizeContext: InjectionKey<Readonly<Ref<typeof SizeContextDefault>>> = Symbol\('SizeContext'\);/);
  // the provider hands over refs, never a value read at setup: its memo (a computed) and a computed of the inline object
  assert.match(provider, /provide\(ThemeContext, value\);/);
  assert.match(provider, /provide\(\s*SizeContext,\s*computed\(\(\) => \(\{\s*scale: theme\.value === 'dark' \? 2 : 1,?\s*\}\)\),?\s*\);/);
  // the wrappers render no element: their children in place
  assert.match(provider, /<template>\s*<slot><\/slot>\s*<\/template>/);
  assert.doesNotMatch(provider, /\.Provider/);
  // the guard runs once, at setup; the hook returns the ref as React's types see it after the guard
  assert.match(provider, /const ctx = inject\(ThemeContext, shallowRef\(null\)\);\s*if \(!ctx\.value\) throw new Error\('useTheme must be used inside ThemeProvider'\);\s*return ctx as Readonly<Ref<NonNullable<typeof ctx\.value>>>;/);
  const label = file(r.get('vue'), 'ThemeLabel.vue');
  assert.match(label, /import \{ SizeContext, SizeContextDefault, useTheme \} from '\.\/ThemeProvider\.vue';/);
  assert.match(label, /const sizeContext = inject\(SizeContext, shallowRef\(SizeContextDefault\)\);/);
  // live reads: each value derived from the context is a computed over the injected ref
  assert.match(label, /const theme = computed\(\(\) => themeValue\.value\.theme\);/);
  assert.match(label, /const toggle = computed\(\(\) => themeValue\.value\.toggle\);/);
  assert.match(label, /const scale = computed\(\(\) => sizeContext\.value\.scale\);/);
  assert.doesNotMatch(label, /inject\([^)]*\)\)\.value/);
  assertClean(r.get('vue'));
});

test('the same, Svelte: a typed context over createContext, a getter provided, read through $derived.by', async () => {
  const r = await compileFiles({ 'theme.tsx': THEME, 'App.tsx': LABEL }, 'App.tsx', ['svelte']);
  const provider = file(r.get('svelte'), 'ThemeProvider.svelte');
  assert.match(provider, /import \{ createContext \} from 'svelte';/);
  assert.match(provider, /function contextOf<T>\(fallback: T\) \{\s*const \[get, set, has\] = createContext<\(\) => T>\(\);/);
  assert.match(provider, /export const ThemeContext = contextOf<ThemeState \| null>\(null\);/);
  assert.match(provider, /export const SizeContext = contextOf\(\{\s*scale: 1,?\s*\}\);/);
  // getters over the provider's runes, so readers follow them
  assert.match(provider, /ThemeContext\.set\(\(\) => value\);/);
  assert.match(provider, /SizeContext\.set\(\(\) => \(\{\s*scale: theme === 'dark' \? 2 : 1,?\s*\}\)\);/);
  assert.match(provider, /\{@render children\?\.\(\)\}/);
  assert.match(provider, /const ctx = \$derived\.by\(ThemeContext\.get\(\)\);\s*if \(!ctx\) throw new Error/);
  assert.match(provider, /return ctx as NonNullable<typeof ctx>;/);
  const label = file(r.get('svelte'), 'ThemeLabel.svelte');
  // the consumer calls the provider's getter inside $derived.by: a reactive read, never a snapshot taken at setup
  assert.match(label, /const sizeContext = \$derived\.by\(SizeContext\.get\(\)\);/);
  assert.match(label, /const scale = \$derived\(sizeContext\.scale\);/);
  assert.match(label, /const \{ theme, toggle \} = \$derived\(themeValue\);/);
  assertClean(r.get('svelte'));
});

test('the same, Angular: an InjectionToken with a root default, providers handing over a computed signal', async () => {
  const r = await compileFiles({ 'theme.tsx': THEME, 'App.tsx': LABEL }, 'App.tsx', ['angular']);
  const theme = file(r.get('angular'), 'theme.ts');
  assert.match(theme, /export const ThemeContext = new InjectionToken<Signal<ThemeState \| null>>\('ThemeContext', \{\s*providedIn: 'root',\s*factory: \(\) => signal<ThemeState \| null>\(null\)\.asReadonly\(\),?\s*\}\);/);
  assert.match(theme, /providers: \[\s*\{\s*provide: ThemeContext,\s*useFactory: \(\) => inject\(ThemeProvider\)\.themeContextValue,?\s*\},/);
  assert.match(theme, /public readonly themeContextValue = computed\(\(\) => this\.value\(\)\);/);
  assert.match(theme, /public readonly sizeContextValue = computed\(\(\) => \(\{\s*scale: this\.theme\(\) === 'dark' \? 2 : 1,?\s*\}\)\);/);
  assert.match(theme, /template: `<ng-content \/>`/);
  // the question whether a provider is there reads nothing the provider gives (Angular has not set its inputs yet), and the
  // context is typed where it is read as React's types see it after the question
  assert.match(theme, /const ctx = inject\(ThemeContext\) as Signal<ThemeState>;\s*if \(!hasProvider\(ThemeContext, ctx\) && !ctx\(\)\) throw new Error\('useTheme must be used inside ThemeProvider'\);\s*return ctx;/);
  const app = file(r.get('angular'), 'app.ts');
  assert.match(app, /protected readonly sizeContext = inject\(SizeContext\);/);
  assert.match(app, /protected readonly scale = computed\(\(\) => this\.sizeContext\(\)\.scale\);/);
  // a function read from the context is called as its type says (no event passed to `() => void`)
  assert.match(app, /\(click\)="toggle\(\)\(\)"/);
  assertClean(r.get('angular'));
});

const DEPTH = [
  "import { createContext, use, useState, type ReactNode } from 'react';",
  'const DepthContext = createContext(0);',
  'function Level({ children }: { children?: ReactNode }) {',
  '  const depth = use(DepthContext);',
  '  return (',
  '    <DepthContext value={depth + 1}>',
  '      <div style={{ paddingLeft: depth * 8 }}>',
  '        <span>Level {depth}</span>',
  '        {children}',
  '      </div>',
  '    </DepthContext>',
  '  );',
  '}',
  'export default function Tree() {',
  '  const [open, setOpen] = useState(false);',
  '  return (',
  '    <div>',
  '      <button type="button" onClick={() => setOpen((o) => !o)}>{open ? "Close" : "Open"}</button>',
  '      <Level>',
  '        <Level>{open && <Level />}</Level>',
  '      </Level>',
  '    </div>',
  '  );',
  '}',
].join('\n');

test("use(Ctx) and React 19's <Ctx value>: a component reads its parent's value and provides the next one", async () => {
  const r = await compileFiles({ 'Tree.tsx': DEPTH }, 'Tree.tsx', ['vue', 'svelte', 'angular']);
  const vue = file(r.get('vue'), 'TreeLevel.vue');
  // inject reads the parent's provides, even after this component's own provide
  assert.match(vue, /const depth = inject\(DepthContext, shallowRef\(0\)\);\s*provide\(\s*DepthContext,\s*computed\(\(\) => depth\.value \+ 1\),?\s*\);/);
  assert.match(file(r.get('vue'), 'Tree.vue'), /export const DepthContext: InjectionKey<Readonly<Ref<number>>> = Symbol\('DepthContext'\);/);
  const svelte = file(r.get('svelte'), 'TreeLevel.svelte');
  // read before set: getContext after this component's own setContext would see its own value
  assert.match(svelte, /const depth = \$derived\.by\(DepthContext\.get\(\)\);\s*DepthContext\.set\(\(\) => depth \+ 1\);/);
  const angular = file(r.get('angular'), 'tree.ts');
  // the component's own provider would answer its own inject: it skips itself, as React reads the value from above
  assert.match(angular, /protected readonly depth = inject\(DepthContext, \{\s*skipSelf: true,?\s*\}\);/);
  assert.match(angular, /useFactory: \(\) => inject\(Level\)\.depthContextValue/);
  for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(r.get(target));
});

test('several providers nested in one component: one provide each, outermost first, no wrapper elements', async () => {
  const source = [
    "import { createContext, useContext, useState, type ReactNode } from 'react';",
    "const ColorContext = createContext('black');",
    'const WeightContext = createContext(400);',
    'function Swatch() {',
    '  const color = useContext(ColorContext);',
    '  const weight = useContext(WeightContext);',
    '  return <span title={color} data-weight={weight}>{color}</span>;',
    '}',
    'export default function Palette({ children }: { children?: ReactNode }) {',
    "  const [color, setColor] = useState('teal');",
    '  return (',
    '    <ColorContext.Provider value={color}>',
    '      <WeightContext.Provider value={700}>',
    "        <button type=\"button\" onClick={() => setColor(color === 'teal' ? 'plum' : 'teal')}>swap</button>",
    '        <Swatch />',
    '        {children}',
    '      </WeightContext.Provider>',
    '    </ColorContext.Provider>',
    '  );',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Palette.tsx': source }, 'Palette.tsx', ['vue', 'svelte', 'angular']);
  const vue = file(r.get('vue'), 'Palette.vue');
  // state is a ref already: provided as it is
  assert.match(vue, /provide\(ColorContext, color\);\s*provide\(\s*WeightContext,\s*computed\(\(\) => 700\),?\s*\);/);
  const svelte = file(r.get('svelte'), 'Palette.svelte');
  assert.match(svelte, /ColorContext\.set\(\(\) => color\);\s*WeightContext\.set\(\(\) => 700\);/);
  assert.doesNotMatch(svelte, /\.Provider/);
  const angular = file(r.get('angular'), 'palette.ts');
  assert.match(angular, /provide: ColorContext,[\s\S]*provide: WeightContext,/);
  for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(r.get(target));
});

test('no faithful form, said precisely: a provider in a loop or a condition, one provided twice, a library context', async () => {
  const source = [
    "import { createContext, useContext, type ReactNode } from 'react';",
    "import { SomeLibraryContext } from 'some-library';",
    'const ItemContext = createContext(0);',
    'function Cell() {',
    '  const index = useContext(ItemContext);',
    '  const lib = useContext(SomeLibraryContext);',
    '  return <i data-index={index}>{String(lib)}</i>;',
    '}',
    'export default function Grid({ items, wide, children }: { items: number[]; wide: boolean; children?: ReactNode }) {',
    '  return (',
    '    <div>',
    '      {items.map((n) => (',
    '        <ItemContext.Provider key={n} value={n}>',
    '          <Cell />',
    '        </ItemContext.Provider>',
    '      ))}',
    '      {wide ? <ItemContext.Provider value={-1}><Cell /></ItemContext.Provider> : null}',
    '      {children}',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const r = await compileFiles({ 'Grid.tsx': source }, 'Grid.tsx', ['vue', 'svelte', 'angular']);
  for (const target of ['vue', 'svelte', 'angular'] as const) {
    const diags = r.get(target)?.diagnostics ?? [];
    const provider = diags.filter((d) => d.code === 'context-provider').map((d) => d.message);
    assert.ok(provider.some((m) => /ItemContext\.Provider> sits inside a loop/.test(m)), `${target}: ${provider.join(' | ')}`);
    // every target provides it while the condition holds (the value from above otherwise); the children rendered
    // outside it would see it then, which is said
    assert.ok(!provider.some((m) => /sits inside a condition/.test(m)), `${target}: ${provider.join(' | ')}`);
    assert.ok(diags.some((d) => d.code === 'context-provider-scope' && /a slot/.test(d.message)), `${target}: ${diags.map((d) => d.code).join(', ')}`);
    assert.ok(diags.some((d) => d.code === 'context' && d.severity === 'error' && /SomeLibraryContext is not a context created with createContext/.test(d.message)), target);
    assert.equal(r.get(target)?.status, 'unsupported');
  }
  const twice = [
    "import { createContext, useContext } from 'react';",
    "const ToneContext = createContext('plain');",
    'function Tone() {',
    '  return <b>{useContext(ToneContext)}</b>;',
    '}',
    'export default function Tones() {',
    '  return (',
    '    <ToneContext.Provider value="warm">',
    '      <ToneContext.Provider value="cold"><Tone /></ToneContext.Provider>',
    '    </ToneContext.Provider>',
    '  );',
    '}',
  ].join('\n');
  const t2 = await compileFiles({ 'Tones.tsx': twice }, 'Tones.tsx', ['vue']);
  assert.ok(t2.get('vue')?.diagnostics.some((d) => d.code === 'context-provider' && /provides ToneContext twice/.test(d.message)));
  // a component rendered outside the provider would read the provided value too
  const outside = [
    "import { createContext, useContext } from 'react';",
    "const ToneContext = createContext('plain');",
    'function Tone() {',
    '  return <b>{useContext(ToneContext)}</b>;',
    '}',
    'export default function Split() {',
    '  return (',
    '    <div>',
    '      <ToneContext.Provider value="warm"><Tone /></ToneContext.Provider>',
    '      <Tone />',
    '    </div>',
    '  );',
    '}',
  ].join('\n');
  const t3 = await compileFiles({ 'Split.tsx': outside }, 'Split.tsx', ['svelte']);
  assert.ok(t3.get('svelte')?.diagnostics.some((d) => d.code === 'context-provider-scope' && d.severity === 'warning' && /renders <Tone> outside its ToneContext provider/.test(d.message)));
});

test('a context with no provider above reads its default, from a barrel too', async () => {
  const files = {
    'ctx/fan.ts': ["import React from 'react';", 'export const FanContext = React.createContext({ speed: 1 });'].join('\n'),
    'ctx/index.ts': "export { FanContext } from './fan';",
    'Fan.tsx': [
      "import React from 'react';",
      "import { FanContext } from './ctx';",
      'export default function Fan() {',
      '  const { speed } = React.useContext(FanContext);',
      '  return <div style={{ animationDuration: `${1 / speed}s` }} />;',
      '}',
    ].join('\n'),
  };
  const r = await compileFiles(files, 'Fan.tsx', ['vue', 'svelte', 'angular']);
  assert.match(file(r.get('vue'), 'ctx/fan.ts'), /export const FanContextDefault = \{\s*speed: 1,?\s*\};/);
  assert.match(file(r.get('vue'), 'Fan.vue'), /const fanContext = inject\(FanContext, shallowRef\(FanContextDefault\)\);\s*const speed = computed\(\(\) => fanContext\.value\.speed\);/);
  assert.match(file(r.get('svelte'), 'ctx/fan.ts'), /export const FanContext = contextOf\(\{\s*speed: 1,?\s*\}\);/);
  assert.match(file(r.get('angular'), 'ctx/fan.ts'), /export const FanContext = new InjectionToken\('FanContext', \{\s*providedIn: 'root',\s*factory: \(\) =>\s*signal\(\{\s*speed: 1,?\s*\}\)\.asReadonly\(\),?\s*\}\);/);
  for (const target of ['vue', 'svelte', 'angular'] as const) assertClean(r.get(target));
});
