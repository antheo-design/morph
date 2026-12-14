import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import { tempProject } from '../helpers.js';

// A module name holding an element made by a module function (`const IconChevron = svg(<path … />)`), rendered as a
// child (`{IconChevron}`): the module's data holds it as a functional component on Vue, and the template must render
// it as one. Until 0.3.9 Vue wrote `{{ IconChevron }}`, which printed the function's code as text (the site's
// ProofChip showed `()=>h("svg",…` in its chevron, under 1% of its pixels: the gate's content check found it).

const CHIP = `import type { ReactNode } from 'react';

const svg = (d: ReactNode) => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    {d}
  </svg>
);
const ICONS: Record<'web' | 'file', ReactNode> = {
  web: svg(<circle cx="8" cy="8" r="5.5" />),
  file: svg(<path d="M4 2h5l3 3v9H4z" />),
};
const IconChevron = svg(<path d="m4.5 6.5 3.5 3.5 3.5-3.5" />);

export function Chip({ kind = 'web', label = 'Sources' }: { kind?: 'web' | 'file'; label?: string }) {
  return (
    <button type="button">
      <span>{ICONS[kind]}</span>
      {label}
      <span aria-hidden="true">{IconChevron}</span>
    </button>
  );
}
`;

test('vue: a module name holding an element a module function made renders as an element, not as its code', async () => {
  const p = tempProject({ 'Chip.tsx': CHIP });
  try {
    const r = await compile(p.file('Chip.tsx'), { targets: ['vue'] });
    const vue = r.targets.find((x) => x.target === 'vue') as TargetResult;
    const sfc = vue.files.find((f) => f.path.endsWith('Chip.vue'))?.contents ?? '';
    assert.ok(sfc, 'Chip.vue was written');
    const unguarded = sfc.replace(/<template v-else>\{\{\s*IconChevron\s*\}\}<\/template>/g, '');
    assert.doesNotMatch(unguarded, /\{\{\s*IconChevron\s*\}\}/, `IconChevron is never printed as text outside its guard:\n${sfc}`);
    assert.match(sfc, /<component :is="IconChevron" v-if="typeof IconChevron === 'function'" \/>/);
    assert.ok(vue.validated, `passes Vue's compiler and the strict type check: ${vue.diagnostics.map((d) => d.code + ' ' + d.message).join('\n')}`);
  } finally {
    p.remove();
  }
});
