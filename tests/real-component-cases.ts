import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verify } from '../src/index.js';
import type { WebTarget } from '../src/types.js';

/**
 * Real components, rendered in React and in each Tier 1 target with real Chrome, at rest, on hover and while pressed.
 * Each must match React to 99% in every state (pixels compared at the 0.1 threshold), with no blank render, no page
 * error and no blocking diagnostic.
 */
export interface Case {
  name: string;
  file: string;
  exportName: string;
  props: Record<string, unknown>;
  fill: boolean;
}

const TARGETS: WebTarget[] = ['vue', 'svelte'];
export function registerRealComponentTests(cases: Case[]): void {
  for (const c of cases) {
    for (const target of TARGETS) {
      // one target per run: each stays inside verify's 60 s budget on a busy machine, as the scorecard renders them
      test(`real component: ${c.name} matches React in ${target}`, { timeout: 120_000 }, async () => {
        const r = await verify(c.file, { exportName: c.exportName, props: c.props, fill: c.fill, targets: [target] });
        const blocking = r.diagnostics.filter((d) => d.severity === 'error');
        assert.deepEqual(blocking, [], 'no blocking diagnostic');
        for (const s of r.shots) {
          assert.ok(s.box.width > 0 && s.box.height > 0, `${s.framework} ${s.state}: zero-size render`);
          assert.ok(s.variance > 0, `${s.framework} ${s.state}: blank render`);
        }
        assert.equal(r.comparisons.length, 3, 'compared in every state');
        for (const x of r.comparisons) assert.ok(x.match >= 0.99, `${x.target} ${x.state}: ${(x.match * 100).toFixed(2)}% < 99%`);
        // a missing image is the page's (React's too); anything thrown is a failure
        assert.deepEqual(r.pageErrors.filter((e) => !/Failed to load resource/.test(e)), []);
      });
    }
  }
}
