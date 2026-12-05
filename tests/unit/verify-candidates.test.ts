import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTailwind, candidates } from '../../src/verify/bundle.js';

// verify's Tailwind build only sees the class names candidates() offers: a class with `=` inside its brackets
// (shadcn's `data-[state=open]:…`) must reach Tailwind whole, as it appears in each framework's built code.

const FORMS = [
  'data-[state=open]:animate-in',
  'data-[state="open"]:bg-accent',
  "data-[state='checked']:bg-primary",
  '[&[data-state=open]>svg]:rotate-180',
  'aria-[sort=ascending]:font-bold',
  'has-[[data-x=y]]:p-2',
  'group-data-[state=open]/item:rotate-180',
  "[&_svg:not([class*='size-'])]:size-4",
];

test('verify candidates: every token offered before is still offered', () => {
  const code = 'const a = "flex items-center data-[state=open]:bg-accent px-2";';
  const got = new Set(candidates(code));
  for (const c of ['flex', 'items-center', 'px-2', 'data-[state', 'open]:bg-accent']) assert.ok(got.has(c), c);
});

test('verify candidates: a class with = inside its brackets is offered whole, in each framework\'s built form', () => {
  for (const form of FORMS) {
    const plain = form.includes('"') ? form.replace(/"/g, '\\"') : form;
    const built = [
      // React / Vue render functions: a double-quoted string literal (a " inside it escaped)
      `className: "flex ${plain} px-2"`,
      // a single-quoted literal (a ' inside it escaped)
      `class: 'flex ${form.replace(/'/g, "\\'")} px-2'`,
      // a template literal (Svelte's compiled templates, Angular's template functions)
      `\`<div class="flex ${form} px-2"></div>\``,
      // an attribute in compiled markup
      `<span class="${form}">`,
      // a class list joined by a helper
      `cn("p-1", "${plain}")`,
    ];
    for (const code of built) assert.ok(candidates(code).includes(form), `${form} in ${code}`);
  }
});

test('verify candidates: Tailwind builds the rule for a data-[state=open] class', async () => {
  const css = await buildTailwind(['<div class="data-[state=open]:hidden data-[state=on]:underline aria-[sort=ascending]:italic">']);
  assert.match(css, /\[data-state=["']?open["']?\][^{]*\{[^}]*display:\s*none/);
  assert.match(css, /\[data-state=["']?on["']?\][^{]*\{[^}]*text-decoration-line:\s*underline/);
  assert.match(css, /\[aria-sort=["']?ascending["']?\][^{]*\{[^}]*font-style:\s*italic/);
});
