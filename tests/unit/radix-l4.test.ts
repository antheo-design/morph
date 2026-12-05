/**
 * Wave 4 Radix changes on Svelte: a ContextMenu trigger takes no focus, as Radix's does (bits-ui's own trigger has
 * tabindex="-1", which a right click focuses and the closing menu returns focus to), keeping a tabindex the source gives;
 * its div where Radix renders a span is said. And the step checker takes the new step kinds (held press, right click).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { checkSteps } from '../../src/verify/steps.js';
import type { TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

async function svelte(code: string): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.radix-l4-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "moduleResolution": "bundler", "module": "esnext" } }\n');
    writeFileSync(join(dir, 'App.tsx'), code);
    const r = await compile(join(dir, 'App.tsx'), { targets: ['svelte'] });
    const out = r.targets.find((x) => x.target === 'svelte');
    assert.ok(out, 'svelte was compiled');
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

const WRAPPED = `import * as React from 'react';
import { ContextMenu as ContextMenuPrimitive } from 'radix-ui';
function ContextMenuTrigger({ ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}
export function App() {
  return (
    <ContextMenuPrimitive.Root>
      <ContextMenuTrigger className="flex h-24 w-56">Right click here</ContextMenuTrigger>
      <ContextMenuPrimitive.Portal>
        <ContextMenuPrimitive.Content>
          <ContextMenuPrimitive.Item>Back</ContextMenuPrimitive.Item>
        </ContextMenuPrimitive.Content>
      </ContextMenuPrimitive.Portal>
    </ContextMenuPrimitive.Root>
  );
}
`;

test('radix-l4: a ContextMenu trigger takes the tabindex its rest props give, else none, and its div is said', async () => {
  const r = await svelte(WRAPPED);
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error'), []);
  const code = r.files.map((f) => f.contents).join('\n');
  assert.match(code, /<ContextMenuPrimitive\.Trigger[^>]*tabindex=\{props\.tabindex \?\? null\}/s, code);
  const said = r.diagnostics.filter((d) => d.code === 'radix-behaviour' && /renders a div where Radix renders a span/.test(d.message));
  assert.equal(said.length, 1);
  assert.ok(said[0]?.line !== undefined, 'the warning is located');
  // Radix's menu content sets outline: none under its own style; bits-ui's does not
  assert.match(code, /<ContextMenuPrimitive\.Content\s+style="outline: none"/, code);
});

test('radix-l4: a ContextMenu content keeps Radix outline: none under a static style, and says a spread may replace it', async () => {
  const r = await svelte(`import * as React from 'react';
import { ContextMenu } from 'radix-ui';
function Content(props: React.ComponentProps<typeof ContextMenu.Content>) {
  return <ContextMenu.Content {...props} />;
}
export function App() {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger className="block">Here</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content style={{ color: 'red' }}>
          <ContextMenu.Item>Back</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
      <Content />
    </ContextMenu.Root>
  );
}
`);
  const code = r.files.map((f) => f.contents).join('\n');
  const spread = r.diagnostics.filter((d) => d.code === 'radix-behaviour' && /outline: none/.test(d.message));
  assert.ok(spread.length >= 1, JSON.stringify(r.diagnostics));
  assert.match(code, /outline: none/);
});

test('radix-l4: a trigger given its own tabIndex keeps it', async () => {
  const r = await svelte(`import * as React from 'react';
import { ContextMenu } from 'radix-ui';
export function App() {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger tabIndex={0}>Here</ContextMenu.Trigger>
    </ContextMenu.Root>
  );
}
`);
  const code = r.files.map((f) => f.contents).join('\n');
  assert.doesNotMatch(code, /\?\? null/);
  assert.match(code, /tabindex=\{0\}/);
});

test('radix-l4: the step checker takes a held press and a right click, and refuses a bad hold', () => {
  checkSteps([
    { name: 'a', action: 'press', key: 'ArrowDown', hold: 60 },
    { name: 'b', action: 'right-click', target: { text: 'Here' } },
  ]);
  assert.throws(() => checkSteps([{ name: 'a', action: 'press', key: 'ArrowDown', hold: -1 }]), /hold is virtual ms/);
  assert.throws(() => checkSteps([{ name: 'a', action: 'press', key: 'ArrowDown', hold: Number.NaN }]), /hold is virtual ms/);
});
