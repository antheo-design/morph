/**
 * An error in a declaration of an imported file that nothing the converted file uses reaches (it renders, calls or reads
 * it, directly or through other declarations) does not refuse the conversion, on every target: shadcn's pagination
 * imports only `buttonVariants` from the file whose `Button` renders a Radix Slot, which Angular refuses. The error
 * becomes a warning that names what was not converted. Rendering the component keeps the error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const BUTTON = [
  "import * as React from 'react';",
  "import { Slot } from 'radix-ui';",
  '',
  "const base = 'btn';",
  "export function buttonVariants({ size = 'md' }: { size?: 'sm' | 'md' } = {}) {",
  "  return `${base} btn-${size}`;",
  '}',
  '',
  "export function Button({ className, asChild = false, ...props }: React.ComponentProps<'button'> & { asChild?: boolean }) {",
  "  const Comp = asChild ? Slot.Root : 'button';",
  '  return <Comp data-slot="button" className={[buttonVariants(), className].filter(Boolean).join(\' \')} {...props} />;',
  '}',
  '',
].join('\n');

const PAGER = [
  "import { buttonVariants } from './Button';",
  '',
  'export default function Pager({ page }: { page: number }) {',
  "  return <a className={buttonVariants({ size: 'sm' })} href={`?page=${page + 1}`}>Next</a>;",
  '}',
  '',
].join('\n');

const NAV = [
  "import { Button } from './Button';",
  '',
  'export default function Nav() {',
  '  return <Button asChild><a href="/docs">Docs</a></Button>;',
  '}',
  '',
].join('\n');

const errors = (tr: TargetResult): string[] => tr.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

test('an error in a component the converted file never renders is a warning on Angular, and the output compiles', async () => {
  const p = tempProject({ 'Button.tsx': BUTTON, 'Pager.tsx': PAGER, 'Nav.tsx': NAV });
  try {
    const pager = await compile(p.file('Pager.tsx'), { targets: ['angular'] });
    const ng = pager.targets[0];
    assert.ok(ng);
    assert.deepEqual(errors(ng), []);
    assert.equal(ng.status, 'partial');
    // compiled by Angular's compiler, since nothing refuses the file any more
    assert.ok(ng.validated, ng.diagnostics.map((d) => d.message).join(' | '));
    const spared = ng.diagnostics.find((d) => d.code === 'as-child');
    assert.equal(spared?.severity, 'warning');
    assert.equal(spared?.line, 9);
    assert.match(spared?.message ?? '', /Button is not converted, and the converted file does not use it\.$/);

    // the file that renders Button with asChild is still refused for it
    const nav = await compile(p.file('Nav.tsx'), { targets: ['angular'] });
    assert.ok(nav.targets[0]?.diagnostics.some((d) => d.code === 'as-child' && d.severity === 'error'));
  } finally {
    p.remove();
  }
});
