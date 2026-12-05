/**
 * `ComponentProps<typeof Button>` with `Button` a component of another file imported for its type only (shadcn's
 * pagination: `Pick<React.ComponentProps<typeof Button>, "size">`): Svelte's own `ComponentProps` of the converted
 * component, imported as that file's default for its type, so the picked prop keeps its type.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import { tempProject } from '../helpers.js';

const BUTTON = `import * as React from 'react';
export function buttonClass(size: 'sm' | 'lg' = 'sm') {
  return 'btn btn-' + size;
}
export function Button({ size = 'sm', className, ...props }: React.ComponentProps<'button'> & { size?: 'sm' | 'lg' }) {
  return <button className={[buttonClass(size), className].join(' ')} {...props} />;
}
`;

const LINK = `import * as React from 'react';
import { buttonClass, type Button } from './Button';
type LinkProps = Pick<React.ComponentProps<typeof Button>, 'size'> & React.ComponentProps<'a'>;
export function Link({ size = 'lg', className, ...props }: LinkProps) {
  return <a className={[buttonClass(size), className].join(' ')} {...props} />;
}
`;

test('ComponentProps of a component imported for its type is Svelte\'s ComponentProps of that component', async () => {
  const p = tempProject({ 'Button.tsx': BUTTON, 'Link.tsx': LINK });
  try {
    const r = await compile(p.file('Link.tsx'), { targets: ['svelte'] });
    const svelte = r.targets[0];
    assert.ok(svelte?.validated, svelte?.diagnostics.map((d) => d.message).join(' | '));
    assert.deepEqual(svelte.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
    const link = svelte.files.find((f) => f.path === 'Link.svelte')?.contents ?? '';
    assert.match(link, /import type \{ ComponentProps \} from 'svelte';/);
    assert.match(link, /import type \{ default as Button \} from '\.\/Button\.svelte';/);
    assert.match(link, /Pick<ComponentProps<typeof Button>, 'size'>/);
  } finally {
    p.remove();
  }
});
