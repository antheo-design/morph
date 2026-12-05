import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile, verify } from '../../../src/index.js';
import type { EmittedFile, WebTarget } from '../../../src/types.js';
import { PACKAGE_ROOT } from '../../helpers.js';
import { SITE_ROOT, siteFile } from '../site-root.js';

// X6: a host page changes the text it gives a bridged class component (the site's WebGLErrorBoundary, refused as a
// class component and bridged): React's own host and a hand-written Vue and Svelte host around the bridge wrapper.
// Before the fix the Vue wrapper never passed the new text on (0.00% on the step): Vue compiles a slot of text as
// stable, and the wrapper's render did not read it.
const HOSTS = join(PACKAGE_ROOT, 'tests', 'fixtures', 'bridge-host');
const CLASS = siteFile('ui', 'liquid-glass-carousel-utils', 'webgl-error-boundary.tsx');

for (const [target, ext] of [['vue', '.vue'], ['svelte', '.svelte'], ['angular', '.ts']] as const) {
  test(`bridge host (${target}): a host's change of a bridged class component's text reaches React`, { timeout: 240_000 }, async () => {
    const bridged = (await compile(CLASS, { root: SITE_ROOT, targets: [target as WebTarget], bridge: true, typecheck: false })).targets[0];
    assert.equal(bridged?.status, 'bridged');
    const hostPath = `packages/morph/tests/fixtures/bridge-host/BoundaryHost${ext}`;
    const files: EmittedFile[] = [...(bridged?.files ?? []), { path: hostPath, contents: readFileSync(join(HOSTS, `BoundaryHost${ext}`), 'utf8'), kind: 'component' }];
    const r = await verify(join(HOSTS, 'BoundaryHost.tsx'), {
      root: SITE_ROOT,
      exportName: 'BoundaryHost',
      targets: [target],
      files: { [target]: files },
      steps: [{ name: 'host changes the text', action: 'click', target: { role: 'button', name: 'Change' }, wait: 300 }],
      unmount: true,
    });
    const step = r.steps?.[0];
    console.log(`  idle ${r.comparisons.find((c) => c.state === 'idle')?.match} step ${step?.match}`);
    assert.equal(step?.changedInReact, true, 'the step changes React');
    assert.ok((step?.match ?? 0) >= 0.99, `step ${step?.match}`);
    assert.ok(r.minMatch >= 0.99, `lowest ${r.minMatch}`);
    assert.deepEqual(r.pageErrors, []);
    for (const l of r.leaks ?? []) assert.equal(l.clean, true, l.framework);
  });
}
