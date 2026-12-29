import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looked } from './looked.js';

const box = (classes: string): string => `import './globals.css';\nexport function Box() { return <div className="${classes}"><hr/></div>; }`;

test('the theme and the utilities of the project are used, not those of Tailwind', async () => {
  const c = await looked(box('bg-brand p-2 card-line'), { 'globals.css': '@import "tailwindcss"; @theme { --color-brand: #123456; --spacing: 5px; } @utility card-line { border-top: 3px solid red; }' });
  const style = c.style('box');
  // p-2 is two steps of the project's 5px, not of Tailwind's 4
  assert.deepEqual([style.backgroundColor, style.padding, style.borderTopWidth, style.borderTopColor], ['#123456', 10, 3, '#ff0000']);
});

test('colours that a .dark class turns are two styles, asked by the scheme of the phone', async () => {
  const c = await looked(box('bg-background border-line border'), {
    'globals.css': `@import "tailwindcss";
@custom-variant dark (&:is(.dark *));
:root { --background: oklch(1 0 0); --line: #dddddd; }
.dark { --background: oklch(0.145 0 0); }
@theme inline { --color-background: var(--background); --color-line: var(--line); }`,
  });
  assert.match(c.code, /const dark = useColorScheme\(\) === 'dark'/);
  assert.match(c.code, /\[styles\.box, dark && styles\.boxDark\]/);
  // 0.145 is Tailwind's neutral-950, which its docs give as #0a0a0a; the line is the same in both, so it is not asked
  assert.equal(c.style('box').backgroundColor, '#ffffff');
  assert.deepEqual(c.style('boxDark'), { backgroundColor: '#0a0a0a' });
  assert.equal(c.style('box').borderColor, '#dddddd');
});

test('a project with the configuration of Tailwind 3 gets its names, and what 3 did where 4 does something else', async () => {
  const c = await looked(box('bg-brand p-13 border'), {
    'globals.css': '@tailwind base; @tailwind components; @tailwind utilities;',
    'tailwind.config.js': "module.exports = { content: ['./*.tsx'], theme: { extend: { colors: { brand: '#abcdef' }, spacing: { 13: '3.25rem' } } } };",
  });
  const style = c.style('box');
  assert.deepEqual([style.backgroundColor, style.padding], ['#abcdef', 52]);
  // a border with no colour is gray-200 in 3, and the colour of the text in 4
  assert.equal(style.borderColor, '#e5e7eb');
});

test('tailwind-variants merges what it puts together: the variant wins over the base wherever the sheet has them', async () => {
  const c = await looked(`import { tv } from 'tailwind-variants';
const box = tv({ base: 'border p-4', variants: { size: { sm: 'p-2', lg: 'p-8' } } });
export function Box({ size }: { size: 'sm' | 'lg' }) { return <div className={box({ size })}><hr/></div>; }`);
  // in the sheet p-2 stands before p-4, so without the merge the small one would be 16
  assert.deepEqual([c.style('boxSm').padding, c.style('boxLg').padding], [8, 32]);
  assert.ok(!/\btv\b/.test(c.code), c.code);
});

test('a class that Tailwind does not know is no style, and is not an error', async () => {
  const c = await looked('export function Box() { return <div className="border js-hook p-2"><hr/></div>; }');
  assert.equal(c.style('box').padding, 8);
  assert.ok(!c.code.includes('js-hook'), c.code);
});
