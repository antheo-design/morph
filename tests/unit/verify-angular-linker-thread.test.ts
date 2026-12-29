/**
 * verify links Angular libraries (the Angular linker over `@angular/core`, …) on a thread of its own: the first bundle
 * of a process waits for the links while this thread stays free (the sandbox's file server and the page clocks of a
 * verify run sharing the process run on it), and says how long it waited on that once-per-process work, which a second
 * bundle no longer waits for.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bundleEntry, type BundleRequest } from '../../src/verify/bundle.js';
import { compileAngular } from '../../src/targets/angular/ngc.js';
import { PACKAGE_ROOT, tempProject } from '../helpers.js';

const PROBE = `import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({ selector: 'morph-probe', template: '<p>probe</p>', changeDetection: ChangeDetectionStrategy.OnPush })
export class Probe {}
`;

test('verify angular: the linker runs off this thread, and its once-per-process wait is reported once', async () => {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.verify-linker-test-'));
  try {
    const { outputs, problems } = await compileAngular([{ path: 'probe.ts', contents: PROBE, kind: 'component' }], true);
    assert.deepEqual(problems, []);
    writeFileSync(join(dir, 'probe.js'), outputs.get('probe.js') ?? '');
    const request = (outDir: string, waits: string[], at: number[] = []): BundleRequest => ({
      framework: 'angular',
      file: join(dir, 'probe.js'),
      exportName: 'Probe',
      props: {},
      children: null,
      outDir,
      project: { root: dir, aliases: {}, exact: {} },
      nextFonts: [],
      oneTimeWork: (phase) => {
        waits.push(phase);
        at.push(Date.now());
      },
    });
    // the longest gap between ticks of this thread while the first bundle links @angular/core
    let last = Date.now();
    let longest = 0;
    const ticks = setInterval(() => {
      const now = Date.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 20);
    const first: string[] = [];
    const firstAt: number[] = [];
    const started = Date.now();
    try {
      await bundleEntry(request(dir, first, firstAt));
    } finally {
      clearInterval(ticks);
    }
    const took = Date.now() - started;
    const js = readFileSync(join(dir, 'angular.js'), 'utf8');
    // linked: the partial declarations are gone, the full definitions are there
    assert.ok(!js.includes('ɵɵngDeclare'), 'no partial declaration is left');
    assert.ok(js.includes('ɵɵdefineInjectable') || js.includes('defineInjectable'));
    // the first bundle waited on the links and said when: a wait per wave of loads (esbuild finds @angular/common
    // only once @angular/core's file is in), each a start and its end, never two starts in a row
    assert.ok(first.length >= 2 && first.length % 2 === 0, `waits reported: ${first.join(', ')}`);
    first.forEach((phase, i) => assert.equal(phase, i % 2 === 0 ? 'start' : 'end', `waits reported: ${first.join(', ')}`));
    // the longest wait on the links: the linker's work, during which this thread kept ticking. Linking on this thread
    // (the code before the linker had its own) holds it for nearly all of that wait, so the longest gap between ticks
    // would be a large part of the wait (measured: 405 ms of an 847 ms wait); here it is a small one (62 ms of 737 ms)
    const wait = Math.max(...firstAt.filter((_, i) => i % 2 === 1).map((end, i) => end - (firstAt[i * 2] ?? end)));
    assert.ok(wait >= 300, `the links took ${wait} ms: too short to tell where they ran`);
    assert.ok(longest < wait / 4, `this thread was held for ${longest} ms during a ${wait} ms wait on the links (${took} ms bundle)`);
    // the links are done: a second bundle in the same process waits for nothing
    const second: string[] = [];
    await bundleEntry(request(dir, second));
    assert.deepEqual(second, []);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('verify angular: a library replaced while the process lives is linked again', async () => {
  // an Angular library as it is published: its factory is a partial declaration the linker finishes
  const library = (label: string): string =>
    `import * as i0 from '@angular/core';\nexport class Labels {\n  text = '${label}';\n  static ɵfac = i0.ɵɵngDeclareFactory({ minVersion: '12.0.0', version: '20.0.0', ngImport: i0, type: Labels, deps: [], target: i0.ɵɵFactoryTarget.Injectable });\n}\n`;
  const p = tempProject({
    'node_modules/ng-labels/package.json': '{ "name": "ng-labels", "version": "1.0.0", "type": "module", "main": "index.js", "peerDependencies": { "@angular/core": "*" } }\n',
    'node_modules/ng-labels/index.js': library('from version one'),
    'probe.js': "import { Labels } from 'ng-labels';\nexport class Probe { labels = new Labels(); }\n",
  });
  const bundled = async (): Promise<string> => {
    const { js } = await bundleEntry({ framework: 'angular', file: p.file('probe.js'), exportName: 'Probe', props: {}, children: null, outDir: p.dir, project: { root: p.dir, aliases: {}, exact: {} }, nextFonts: [] });
    return readFileSync(js, 'utf8');
  };
  try {
    const first = await bundled();
    assert.ok(first.includes('from version one'));
    assert.ok(!first.includes('ɵɵngDeclare'), 'the library went through the linker');
    writeFileSync(p.file('node_modules/ng-labels/index.js'), library('from version two!'));
    assert.ok((await bundled()).includes('from version two!'), 'the second bundle holds the first version');
  } finally {
    p.remove();
  }
});
