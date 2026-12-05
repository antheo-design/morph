/**
 * verify, Angular: the stylesheets an Angular component names (styleUrl) are inlined by the Angular compiler as written,
 * so a Tailwind `@theme` in one (shadcn's theme.css) gets the same Tailwind build the esbuild CSS of the other bundles
 * gets (bundle.ts buildThemed, the bundle's own code as the class source); a stylesheet without `@theme` changes nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { angularStylesheets } from '../../src/verify/runner.js';
import { themedAngularStyles } from '../../src/verify/bundle.js';

const THEME = ':root { --primary: oklch(0.205 0 0); }\n@theme inline {\n  --color-primary: var(--primary);\n}\n';

test('verify angular: the stylesheets components name are found beside them, in order, once each', () => {
  const files = [
    { path: 'radix/progress.ts', contents: "@Component({ styleUrl: './theme.css' })\n@Component({ styleUrls: ['./theme.css', '../extra.css'] })" },
    { path: 'radix/theme.css', contents: THEME },
    { path: 'extra.css', contents: '.x { color: red; }' },
    { path: 'radix/other.ts', contents: "@Component({ styleUrl: './missing.css' })" },
  ];
  assert.deepEqual(angularStylesheets(files), [THEME, '.x { color: red; }']);
});

test('verify angular: a stylesheet with @theme is compiled by Tailwind for the bundle\'s classes; one without is left alone', async () => {
  const themed = await themedAngularStyles([THEME], 'template: `<div class="bg-primary h-2"></div>`');
  assert.ok(themed !== null);
  // (`@theme inline`: the utility reads the theme's value itself)
  assert.match(themed, /\.bg-primary\s*\{\s*background-color: var\(--primary\);/);
  assert.equal(await themedAngularStyles(['.x { color: red; }'], 'class="bg-primary"'), null);
  assert.equal(await themedAngularStyles([], ''), null);
});
