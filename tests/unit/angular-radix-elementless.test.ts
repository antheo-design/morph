/**
 * Radix parts that render no element (Dialog's Root and Portal) on Angular: Radix reads its own props and passes
 * nothing else on (react-dialog's Dialog destructures open, defaultOpen, onOpenChange, modal and children; its
 * DialogPortal forceMount, container and children; nothing is spread onto an element), so an attribute given to such
 * a part goes nowhere in React. The output matches that and says it (info radix-ignored); a Radix prop with no proven
 * radix-ng form (Portal's forceMount and container) is a located radix-prop error, whether it is written on the part
 * or given to a wrapper whose rest props pass it on; nothing is dropped without a word.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { PACKAGE_ROOT } from '../helpers.js';

async function compileOne(source: string): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-elementless-'));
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

const said = (r: TargetResult, code: string, severity: string, text: string): string[] =>
  r.diagnostics.filter((d) => d.code === code && d.severity === severity && d.line !== undefined && d.message.includes(text)).map((d) => d.message);
const flat = (r: TargetResult): string => r.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');

const WRAPPERS = `import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
export function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}
export function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}
export function DialogContent({ children }: { children?: React.ReactNode }) {
  return (
    <DialogPortal>
      <DialogPrimitive.Content>{children}</DialogPrimitive.Content>
    </DialogPortal>
  );
}
`;

test('elementless: Portal props with no proven radix-ng form, given through a wrapper, are located radix-prop errors', async () => {
  const r = await compileOne(`${WRAPPERS}
export function Demo() {
  return (
    <Dialog>
      <DialogPortal forceMount>
        <DialogPrimitive.Content>A</DialogPrimitive.Content>
      </DialogPortal>
      <DialogPortal container={undefined}>
        <DialogPrimitive.Content>B</DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
`);
  assert.equal(said(r, 'radix-prop', 'error', 'is given forceMount').length, 1, r.diagnostics.map((d) => d.message).join('\n'));
  assert.equal(said(r, 'radix-prop', 'error', 'is given container').length, 1);
  assert.notEqual(r.status, 'clean');
});

test('elementless: written on the part itself, forceMount is refused as a prop the map does not cover', async () => {
  const r = await compileOne(`import * as React from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
export function Demo() {
  return (
    <DialogPrimitive.Root>
      <DialogPrimitive.Portal forceMount>
        <DialogPrimitive.Content>A</DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
`);
  assert.ok(r.diagnostics.some((d) => d.code === 'radix-prop' && d.severity === 'error' && d.message.includes('"forceMount"')), r.diagnostics.map((d) => d.message).join('\n'));
});

test('elementless: other attributes go nowhere, as in React, and are said: on the part, through a wrapper, on a contents host', async () => {
  const r = await compileOne(`${WRAPPERS}
export function Demo() {
  return (
    <Dialog className="dialog" data-test="x" onClick={() => undefined}>
      <DialogPortal className="portal" data-test="y">
        <DialogPrimitive.Content>A</DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
`);
  const errors = r.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error').map((d) => `${d.code}: ${d.message}`);
  assert.deepEqual(errors, []);
  // the wrappers' own data-slot on Root and Portal
  assert.equal(said(r, 'radix-ignored', 'info', 'data-slot on <DialogPrimitive.Root>').length, 1, r.diagnostics.map((d) => d.message).join('\n'));
  assert.equal(said(r, 'radix-ignored', 'info', 'data-slot on <DialogPrimitive.Portal>').length, 1);
  // the caller's, on the Root's contents host and through the Portal wrapper's rest props
  for (const what of ['className on <Dialog>', 'data-test on <Dialog>', 'onClick on <Dialog>', 'className on <DialogPortal>', 'data-test on <DialogPortal>']) assert.equal(said(r, 'radix-ignored', 'info', what).length, 1, what);
  // and none of them is in the output
  const code = flat(r);
  assert.doesNotMatch(code, /data-test|"dialog"|'dialog'|"portal"|'portal'|\(click\)/);
});

// (M3: radix-ng's alert-dialog root could not take open through a wrapper; morph's own core converts it since 4 Dec,
// tests/unit/headless-cores.test.ts)
test('alert-dialog converts through morph\'s core: the root the component\'s host directive, nothing refused', async () => {
  const r = await compileOne(`import * as React from 'react';
import { AlertDialog } from 'radix-ui';
export function Demo() {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger>Delete</AlertDialog.Trigger>
    </AlertDialog.Root>
  );
}
`);
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), [], r.diagnostics.map((d) => d.message).join('\n'));
  const code = r.files.map((f) => f.contents).join('\n');
  assert.match(code, /hostDirectives: \[[^\]]*MorphAlertDialogRoot/);
  assert.match(code, /<button morphAlertDialogTrigger>/);
});
