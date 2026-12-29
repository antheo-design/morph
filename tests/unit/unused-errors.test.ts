/**
 * An error in a declaration of an imported file that nothing the converted file uses reaches (it renders, calls or reads
 * it, directly or through other declarations) does not refuse the conversion, on every target: shadcn's pagination
 * imports only `buttonVariants` from the file its `Button` is in. Here `Button` catches the errors of what is inside it,
 * which no target can write; the source step that rewrites classes and the emitter both say so. The error
 * becomes a warning that names what was not converted. Rendering the component keeps the error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const BUTTON = [
  "import * as React from 'react';",
  '',
  "const base = 'btn';",
  "export function buttonVariants({ size = 'md' }: { size?: 'sm' | 'md' } = {}) {",
  "  return `${base} btn-${size}`;",
  '}',
  '',
  'export class Button extends React.Component<{ children?: React.ReactNode }, { failed: boolean }> {',
  '  state = { failed: false };',
  '  componentDidCatch() { this.setState({ failed: true }); }',
  '  render() { return this.state.failed ? <p>failed</p> : <button className={buttonVariants()}>{this.props.children}</button>; }',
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
  '  return <Button><a href="/docs">Docs</a></Button>;',
  '}',
  '',
].join('\n');

const errors = (tr: TargetResult): string[] => tr.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code}: ${d.message}`);

test('an error in a component the converted file never renders is a warning on every target, and the output compiles', async () => {
  const p = tempProject({ 'Button.tsx': BUTTON, 'Pager.tsx': PAGER, 'Nav.tsx': NAV });
  try {
    const pager = await compile(p.file('Pager.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    assert.equal(pager.targets.length, 3);
    for (const tr of pager.targets) {
      assert.deepEqual(errors(tr), [], tr.target);
      assert.equal(tr.status, 'partial', tr.target);
      // compiled by the target's own compiler, since nothing refuses the file any more
      assert.ok(tr.validated, tr.diagnostics.map((d) => d.message).join(' | '));
      const spared = tr.diagnostics.filter((d) => d.code === 'class-component');
      assert.deepEqual(spared.map((d) => [d.severity, d.line]).sort(), [['warning', 10], ['warning', 8]], tr.target);
      for (const d of spared) assert.match(d.message, /Button is not converted, and the converted file does not use it\.$/);
    }

    // the file that renders Button is still refused for it
    const nav = await compile(p.file('Nav.tsx'), { targets: ['vue', 'svelte', 'angular'] });
    for (const tr of nav.targets) assert.ok(tr.diagnostics.some((d) => d.code === 'class-component' && d.severity === 'error'), tr.target);
  } finally {
    p.remove();
  }
});
