/**
 * A Vue file with only a <template> (no script block at all) has to be accepted by validation, the strict type check and
 * the verify bundler. The emitter writes a `<script setup>` for `defineOptions`, so the template-only file is written by
 * hand here, next to the real compile of a component that needs no script.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import { validateFiles } from '../../src/validate.js';
import { bundleEntry } from '../../src/verify/bundle.js';
import { makeProject } from '../../src/analyzer/deps.js';
import { typecheckWeb } from '../../src/typecheck/index.js';
import type { EmittedFile } from '../../src/types.js';
import { tempProject } from '../helpers.js';

const DIVIDER = 'export function Divider() { return <hr className="divider" />; }\n';
const TEMPLATE_ONLY = '<template>\n  <hr class="divider" />\n</template>\n';

test('a component that needs no script compiles to Vue and passes validation and the strict type check', async () => {
  const proj = tempProject({ 'Divider.tsx': DIVIDER });
  try {
    const result = await compile(proj.file('Divider.tsx'), { targets: ['vue'] });
    const vue = result.targets[0];
    assert.ok(vue);
    assert.deepEqual(vue.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message), []);
    assert.deepEqual(validateFiles(vue.files, 'vue'), []);
  } finally {
    proj.remove();
  }
});

test('a template-only SFC passes validation', () => {
  const file: EmittedFile = { path: 'Divider.vue', kind: 'component', contents: TEMPLATE_ONLY };
  assert.deepEqual(validateFiles([file], 'vue'), []);
});

test('a template-only SFC passes the strict type check', async () => {
  const file: EmittedFile = { path: 'Divider.vue', kind: 'component', contents: TEMPLATE_ONLY };
  assert.deepEqual(await typecheckWeb([file], 'vue'), []);
});

test('a template-only SFC bundles for verify', async () => {
  const proj = tempProject({ 'Divider.tsx': DIVIDER });
  const out = mkdtempSync(join(tmpdir(), 'morph-noscript-'));
  try {
    writeFileSync(join(out, 'Divider.vue'), TEMPLATE_ONLY);
    const bundled = await bundleEntry({
      framework: 'vue',
      file: join(out, 'Divider.vue'),
      exportName: 'default',
      props: {},
      children: null,
      outDir: out,
      project: makeProject(proj.file('Divider.tsx')),
      nextFonts: [],
    });
    assert.ok(existsSync(bundled.js));
    assert.match(readFileSync(bundled.js, 'utf8'), /divider/, 'the template is in the bundle');
  } finally {
    rmSync(out, { recursive: true, force: true });
    proj.remove();
  }
});
