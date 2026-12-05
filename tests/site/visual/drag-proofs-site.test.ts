import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { compile, verify } from '../../../src/index.js';
import type { VerifyOptions, VerifyStep, WebTarget } from '../../../src/types.js';
import { SITE_ROOT, siteFile } from '../site-root.js';

// X6: real site components driven by the `drag` step (pointer drags with real input) and keys, against React, with the
// unmount check: the proofs that pass and repeat (4 Dec night), kept so a change that breaks them shows. Each target is
// its own run (verify's 60 s cap covers one run).

interface DragCase {
  name: string;
  path: string[];
  exportName: string;
  targets: WebTarget[];
  options: Omit<VerifyOptions, 'targets' | 'compiled' | 'steps' | 'unmount' | 'exportName'>;
  steps: VerifyStep[];
}

const slider = (label: string): VerifyStep[] => [
  { name: 'drag the thumb right', action: 'drag', target: { role: 'slider', name: label }, to: { dx: 60, dy: 0 }, moves: 6, duration: 240, wait: 600 },
  { name: 'arrow left', action: 'press', key: 'ArrowLeft', target: { role: 'slider', name: label }, wait: 600 },
  { name: 'drag the thumb left', action: 'drag', target: { role: 'slider', name: label }, to: { dx: -120, dy: 0 }, moves: 8, duration: 320, wait: 600 },
];

const zone = '.demo-grid > :first-child .dz-zone';
const CASES: DragCase[] = [
  { name: 'GlowSlider', path: ['sliders', 'sliders', 'glow.tsx'], exportName: 'GlowSlider', targets: ['vue', 'svelte'], options: { props: { label: 'Intensity', defaultValue: 30, max: 100, unit: '%' } }, steps: slider('Intensity') },
  { name: 'GooeySlider', path: ['sliders', 'sliders', 'gooey.tsx'], exportName: 'GooeySlider', targets: ['vue', 'svelte'], options: { props: { label: 'Volume', defaultValue: 45, max: 100, unit: '%' } }, steps: slider('Volume') },
  { name: 'EditorSlider', path: ['sliders', 'sliders', 'editor.tsx'], exportName: 'EditorSlider', targets: ['vue', 'svelte'], options: { props: { label: 'Radius', defaultValue: 40, max: 100 } }, steps: slider('Radius') },
  {
    name: 'Dropzone demo',
    path: ['essentials', 'dropzone', 'Demo.tsx'],
    exportName: 'Demo',
    targets: ['svelte'],
    options: { width: 1280, height: 1000 },
    steps: [
      { name: 'drag brief.pdf into the first zone', action: 'drag', target: { selector: '.demo-grid > :first-child [aria-label="Add brief.pdf"]' }, to: { selector: zone }, moves: 10, duration: 400, wait: 1500 },
      { name: 'drag budget.csv into the first zone', action: 'drag', target: { selector: '.demo-grid > :first-child [aria-label="Add budget.csv"]' }, to: { selector: zone }, moves: 10, duration: 400, wait: 3000 },
    ],
  },
  {
    name: 'Turntable',
    path: ['carousels', 'variants', 'turntable.tsx'],
    exportName: 'CarouselTurntable',
    targets: ['svelte', 'angular'],
    options: { width: 900, height: 600, assetsDir: join(SITE_ROOT, 'public') },
    steps: [
      { name: 'drag the turntable left', action: 'drag', target: { role: 'region', name: 'Photo turntable' }, to: { dx: -160, dy: 0 }, moves: 8, duration: 320, wait: 1200 },
      { name: 'arrow right', action: 'press', key: 'ArrowRight', target: { role: 'region', name: 'Photo turntable' }, wait: 1200 },
    ],
  },
];

for (const c of CASES) {
  for (const target of c.targets) {
    test(`drag proof: ${c.name} on ${target} matches React through every step, unmount clean`, { timeout: 240_000 }, async () => {
      const file = siteFile(...c.path);
      const compiled = await compile(file, { targets: [target] });
      const r = await verify(file, { ...c.options, exportName: c.exportName, targets: [target], compiled, steps: c.steps, unmount: true });
      for (const s of r.steps ?? []) console.log(`  ${s.step}: ${(s.match * 100).toFixed(2)}%`);
      assert.deepEqual(r.diagnostics.filter((d) => d.severity === 'error'), []);
      assert.equal(r.steps?.length, c.steps.length);
      for (const s of r.steps ?? []) {
        assert.equal(s.changedInReact, true, `${s.step} changes React`);
        assert.equal(s.failure, undefined, s.step);
        assert.deepEqual(s.state, [], s.step);
        assert.ok(s.match >= 0.99, `${s.step}: ${s.match}`);
      }
      assert.ok(r.minMatch >= 0.99, `lowest ${r.minMatch}`);
      for (const l of r.leaks ?? []) assert.equal(l.clean, true, l.framework);
    });
  }
}
