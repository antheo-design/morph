import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componentFile } from '../../src/verify/runner.js';

const files = [
  { path: 'ArcLoader.css', kind: 'style' },
  { path: 'ArcLoader/LoaderFrame.vue', kind: 'component' },
  { path: 'ArcLoader/ArcLoader.vue', kind: 'component' },
  { path: 'ArcLoader/index.ts', kind: 'module' },
];

test('verify finds the emitted component for a source at the project root', () => {
  assert.equal(componentFile(files, 'ArcLoader', '.vue', 'ArcLoader.tsx'), 'ArcLoader/ArcLoader.vue');
});

test('verify finds the emitted component only under the source folder, not a look-alike folder', () => {
  const nested = [
    { path: 'loaders-old/Arc.vue', kind: 'component' },
    { path: 'loaders/Arc.vue', kind: 'component' },
  ];
  assert.equal(componentFile(nested, 'Arc', '.vue', 'loaders/Arc.tsx'), 'loaders/Arc.vue');
  assert.equal(componentFile(nested, 'Missing', '.vue', 'loaders/Arc.tsx'), null);
  assert.equal(componentFile(files, 'ArcLoader', '.svelte', 'ArcLoader.tsx'), null);
});
