/**
 * Radix on Angular (targets/angular/radix): shadcn/ui's wrappers and a demo each (tests/fixtures/radix), converted with
 * no error and no type error (the Angular compiler's strict template check runs on every file); each part is the element
 * Radix renders with its radix-ng directive, Radix's props as the directive's inputs, Radix's callbacks as its outputs and
 * Radix's data-state read from it; a wrapper that spreads its rest props onto the part takes Radix's props as its own;
 * and the boundary: asChild and unmapped packages are refused with located errors.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { NG_GATED, NG_REFUSED } from '../../src/targets/angular/radix/index.js';
import { PACKAGE_ROOT } from '../helpers.js';

const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');

const loud = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

/** A fixture on Angular; null when its package is gated (then refused once, with the gate's reason). */
async function fixture(name: string, pkg: string): Promise<{ result: TargetResult; code: string } | null> {
  const r = await compile(join(RADIX, `${name}.tsx`), { targets: ['angular'] });
  const result = r.targets.find((x) => x.target === 'angular');
  assert.ok(result, 'angular was compiled');
  const why = Object.hasOwn(NG_GATED, pkg) ? NG_GATED[pkg] : undefined;
  if (why !== undefined) {
    const said = result.diagnostics.filter((d) => d.code === 'react-library' && d.severity === 'error' && d.line !== undefined && d.message.includes(why));
    assert.equal(said.length, 1, `${pkg} is refused once, with the gate's reason (${loud(result).join('; ')})`);
    assert.notEqual(result.status, 'clean');
    return null;
  }
  return { result, code: result.files.map((f) => `// ${f.path}\n${f.contents}`).join('\n') };
}

function assertConverted(result: TargetResult, code: string): void {
  const bad = result.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error');
  assert.deepEqual(bad.map((d) => `${d.code}: ${d.message}`), []);
  assert.doesNotMatch(code, /from '(@radix-ui\/[a-z-]+|radix-ui)'/, 'no Radix import is left');
  assert.doesNotMatch(code, /antheo-morph: not converted/);
}

/** Compiles one source in a throwaway project inside the package, so radix-ui and radix-ng resolve. */
async function compileOne(source: string): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-radix-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Demo.tsx'), source);
    const r = await compile(join(dir, 'Demo.tsx'), { targets: ['angular'] });
    const out = r.targets.find((x) => x.target === 'angular');
    assert.ok(out, 'angular was compiled');
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('radix angular: Toggle is a button with rdxToggle, Radix state through its inputs and output, data-state read from it', async () => {
  const f = await fixture('Toggle', 'toggle');
  if (!f) return;
  assertConverted(f.result, f.code);
  assert.match(f.code, /import \{ RdxToggle \} from '@radix-ng\/primitives\/toggle';/);
  // (H6: the wrapper's root is the part, so the wrapper takes the host form, tests/unit/angular-host-form.test.ts: the
  // directive is its host directive, Radix's props its inputs bound by the caller)
  assert.match(f.code, /hostDirectives: \[\s*\{\s*directive: RdxToggle,/);
  assert.match(f.code, /protected readonly toggle = inject\(RdxToggle\);/);
  assert.match(f.code, /'\[attr\.data-state\]': "toggle\.pressed\(\) \? 'on' : 'off'"/);
  // the demo binds the directive's input and output on the button; aria-label is the button's own attribute
  assert.match(f.code, /<button uiToggle \[pressed\]="bold\(\)" \(pressedChange\)="bold\.set\(\$event\)" aria-label="Bold">/);
});

test('radix angular: Separator is Radix\'s own div, its role and orientation computed as Radix computes them', async () => {
  const f = await fixture('Separator', 'separator');
  if (!f) return;
  assertConverted(f.result, f.code);
  assert.deepEqual(loud(f.result), []);
  assert.doesNotMatch(f.code, /@radix-ng/);
  assert.match(f.code, /\[attr\.data-orientation\]/);
  assert.match(f.code, /\[attr\.role\]="[^"]*'none' : 'separator'"/);
});

test('radix angular: Label is a label with rdxLabel, htmlFor passed on', async () => {
  const f = await fixture('Label', 'label');
  if (!f) return;
  assertConverted(f.result, f.code);
  // nothing differs from Radix; (H6) in the host form the label is the input's real sibling, so shadcn's peer-disabled
  // classes match as in React and the host-element warning has nothing to say
  assert.deepEqual(f.result.diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'error').map((d) => d.code), []);
  assert.match(f.code, /import \{ RdxLabelDirective \} from '@radix-ng\/primitives\/label';/);
  assert.match(f.code, /selector: 'label\[uiLabel\]'/);
  assert.match(f.code, /directive: RdxLabelDirective,/);
});

test('radix angular: Switch is a button with rdxSwitchRoot, checked controlled through controlledChecked, the Thumb reading its Root', async () => {
  const f = await fixture('Switch', 'switch');
  if (!f) return;
  assertConverted(f.result, f.code);
  assert.match(f.code, /import \{ RdxSwitchRoot, RdxSwitchThumb \} from '@radix-ng\/primitives\/switch';/);
  // (H6, host form) the caller binds radix-ng's controlledChecked; Radix's value is the member of radix-ng's event object
  assert.match(f.code, /\[controlledChecked\]="airplane\(\)"/);
  assert.match(f.code, /\[defaultChecked\]="true"/);
  assert.match(f.code, /\(onCheckedChange\)="airplane\.set\(\$event\.checked\)"/);
  assert.match(f.code, /<span[^>]*rdxSwitchThumb[^>]*\[attr\.data-state\]="switchRoot\.checkedState\(\) \? 'checked' : 'unchecked'"/);
  assert.match(f.code, /protected readonly switchRoot = inject\(RdxSwitchRoot\);/);
});

test('radix angular: Progress is Radix\'s own two divs, the indicator reading its root\'s props', async () => {
  const f = await fixture('Progress', 'progress');
  if (!f) return;
  assertConverted(f.result, f.code);
  assert.deepEqual(loud(f.result), []);
  assert.doesNotMatch(f.code, /@radix-ng/);
  assert.match(f.code, /role="progressbar"/);
  // shadcn's wrapper keeps value for the indicator's transform and does not pass it to the root (indeterminate, as in
  // React); the max a caller may pass through the rest is read by Radix's computation, written once in the file
  assert.equal(f.code.match(/function radixProgress\(/g)?.length, 1);
  assert.match(f.code, /\[attr\.data-state\]="radixProgress\(undefined, \w+(\(\))?\)\.state"/);
});

test('radix angular: AspectRatio is Radix\'s own two divs, the outer one sized by the ratio', async () => {
  const f = await fixture('AspectRatio', 'aspect-ratio');
  if (!f) return;
  assertConverted(f.result, f.code);
  assert.deepEqual(loud(f.result), []);
  assert.doesNotMatch(f.code, /@radix-ng/);
  assert.match(f.code, /data-radix-aspect-ratio-wrapper=""/);
  assert.match(f.code, /position: relative; width: 100%/);
  assert.match(f.code, /Object\.assign\(\{\}, style\(\), \{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 \}\)/);
});

test('radix angular: a click handler on a Toggle is said, located, as radix-ng toggles even when it prevents the default', async () => {
  const r = await compileOne(["import * as React from 'react';", "import { Toggle } from 'radix-ui';", 'export function Demo() {', '  const [n, setN] = React.useState(0);', '  return (', '    <Toggle.Root aria-label="Bold" onClick={() => setN(n + 1)}>', '      B{n}', '    </Toggle.Root>', '  );', '}'].join('\n'));
  if (Object.hasOwn(NG_GATED, 'toggle')) return;
  const said = r.diagnostics.filter((d) => d.code === 'radix-behaviour' && d.severity === 'warning' && d.line === 6);
  assert.equal(said.length, 1, loud(r).join('; '));
});

test('radix angular: asChild on a mapped part is refused, located', async () => {
  const r = await compileOne(["import * as React from 'react';", "import { Toggle } from 'radix-ui';", 'export function Demo() {', '  return (', '    <Toggle.Root asChild aria-label="Bold">', '      <span>B</span>', '    </Toggle.Root>', '  );', '}'].join('\n'));
  const why = r.diagnostics.filter((d) => d.severity === 'error' && (d.code === 'radix-prop' || d.code === 'react-library'));
  assert.ok(why.length > 0, loud(r).join('; '));
  assert.notEqual(r.status, 'clean');
});

// (H6, 4 Dec: Checkbox converts as the root of a component in the host form, tests/unit/angular-host-form.test.ts; written
// anywhere else its root directive's state cannot be read, and it stays refused, located, once.)
test('radix angular: a part that converts only in the host form, written elsewhere, says why, located, once', async () => {
  const r = await compileOne(["import * as React from 'react';", "import { Checkbox } from 'radix-ui';", 'export function Demo() {', '  return (', '    <Checkbox.Root aria-label="Terms">', '      <Checkbox.Indicator>x</Checkbox.Indicator>', '    </Checkbox.Root>', '  );', '}'].join('\n'));
  const said = r.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && d.line !== undefined && d.message.includes('has no exportAs'));
  assert.equal(said.length, 1, loud(r).join('; '));
  assert.notEqual(r.status, 'clean');
});

test('radix angular: a package radix-ng does not have is refused with that reason, located, once', async () => {
  const r = await compileOne(["import * as React from 'react';", "import { Tabs } from 'radix-ui';", 'export function Demo() {', '  return (', '    <Tabs.Root defaultValue="a">', '      <Tabs.List><Tabs.Trigger value="a">A</Tabs.Trigger></Tabs.List>', '    </Tabs.Root>', '  );', '}'].join('\n'));
  const said = r.diagnostics.filter((d) => d.code === 'react-library' && d.severity === 'error' && d.line !== undefined && d.message.includes(NG_REFUSED.tabs ?? '(none)'));
  assert.equal(said.length, 1, loud(r).join('; '));
  assert.notEqual(r.status, 'clean');
});

test('radix angular: a package with no map stays refused as react-library', async () => {
  // (M3: Slider converts through morph's own core since 4 Dec; Menubar has no map)
  const r = await compileOne(["import * as React from 'react';", "import { Menubar } from 'radix-ui';", 'export function Demo() {', '  return <Menubar.Root aria-label="Menu" />;', '}'].join('\n'));
  assert.ok(r.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error' && d.line !== undefined), loud(r).join('; '));
  assert.notEqual(r.status, 'clean');
});
