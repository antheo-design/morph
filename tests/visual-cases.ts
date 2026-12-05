import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { verify } from '../src/index.js';
import type { InteractionState, VerifyResult } from '../src/types.js';
import { PACKAGE_ROOT } from './helpers.js';

const REPORTS = join(PACKAGE_ROOT, '.verify-out');

export interface Case {
  name: string;
  file: string;
  exportName: string;
  /** states whose look must change from idle (asserted before any comparison counts) */
  interactive: InteractionState[];
  /** also rendered in Angular */
  angular: boolean;
}

function assertHonest(c: Case, r: VerifyResult): void {
  // every screenshot shows something: a box with area and pixels that are not one flat colour
  const targets = c.angular ? 3 : 2;
  assert.equal(r.shots.length, 3 * (targets + 1), 'React and every target in three states');
  for (const s of r.shots) {
    assert.ok(s.box.width > 0 && s.box.height > 0, `${s.framework} ${s.state}: zero-size render`);
    assert.ok(s.variance > 0, `${s.framework} ${s.state}: blank render`);
  }
  // an interaction must visibly change the React render before its comparison means anything
  for (const state of c.interactive) {
    const comps = r.comparisons.filter((x) => x.state === state);
    assert.ok(comps.length === targets, state);
    for (const x of comps) assert.equal(x.changedFromIdle, true, `${state} did not change the React render`);
  }
  assert.equal(r.comparisons.length, 3 * targets, 'every target compared in every state');
  for (const x of r.comparisons) assert.ok(x.match >= 0.99, `${x.target} ${x.state}: ${(x.match * 100).toFixed(2)}% < 99%`);
  assert.deepEqual(r.pageErrors, []);
  assert.deepEqual(r.diagnostics, []);
}

/** One test per case: React against every target in idle, hover and active, with the honesty checks of assertHonest. */
export function registerVisualCases(cases: Case[]): void {
  for (const c of cases) {
    test(`visual: ${c.name} matches React in Vue 3, Svelte 5${c.angular ? ' and Angular' : ''} (>= 99%)`, { timeout: 120_000 }, async () => {
      const r = await verify(c.file, { exportName: c.exportName, states: ['idle', 'hover', 'active'], reportDir: REPORTS, targets: c.angular ? ['vue', 'svelte', 'angular'] : ['vue', 'svelte'] });
      assertHonest(c, r);
      assert.ok(r.reportPath?.endsWith('.verify.html'));
      console.log(`  ${c.name}: ${r.comparisons.map((x) => `${x.state}/${x.target} ${(x.match * 100).toFixed(2)}%`).join(', ')}`);
    });
  }
}
