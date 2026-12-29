/**
 * Which targets a batch runs when the caller names none (0.3.1). On a Node version Angular does not accept, npm leaves
 * the optional Angular packages out without an error. A batch that then ran Angular counted every file as
 * `unsupported` with `validation-failed`, which read as "morph could not convert my components" when Vue and Svelte were
 * clean. Now a run that names no target leaves Angular out and says why; a run that names it runs it as named.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchTargets, runBatch } from '../../src/batch.js';
import { ANGULAR_PACKAGES, angularLeftOutReason, missingAngularPackages } from '../../src/targets/angular/available.js';
import { tempProject } from '../helpers.js';

const notFound = (specifier: string): never => {
  throw Object.assign(new Error(`Cannot find package '${specifier}'`), { code: 'ERR_MODULE_NOT_FOUND' });
};

test('missing Angular packages: the ones that do not resolve, and none when all do', () => {
  assert.deepEqual(missingAngularPackages((s) => `file:///x/node_modules/${s}/index.js`), []);
  assert.deepEqual(missingAngularPackages(notFound), [...ANGULAR_PACKAGES]);
  assert.deepEqual(
    missingAngularPackages((s) => (s === '@angular/compiler-cli' ? notFound(s) : `file:///x/${s}`)),
    ['@angular/compiler-cli'],
  );
  assert.deepEqual([...ANGULAR_PACKAGES], ['@angular/compiler-cli', '@angular/core', '@angular/common', '@angular/compiler']);
});

test('batch targets: every target when Angular is installed and none is named', () => {
  assert.deepEqual(batchTargets(undefined, []), { targets: ['vue', 'svelte', 'angular', 'react-native'], skipped: [] });
});

test('batch targets: with none named and Angular not installed, Angular is left out with a reason that says what to do', () => {
  const missing = ['@angular/compiler-cli', '@angular/core'];
  const { targets, skipped } = batchTargets(undefined, missing);
  assert.deepEqual(targets, ['vue', 'svelte', 'react-native']);
  assert.deepEqual(skipped, [{ target: 'angular', reason: angularLeftOutReason(missing) }]);
  const reason = skipped[0]?.reason ?? '';
  assert.ok(reason.startsWith('not run: '), reason);
  assert.ok(reason.includes('@angular/compiler-cli, @angular/core'), reason);
  assert.ok(reason.includes('--target angular'), reason);
});

test('batch targets: a named target runs as named, installed or not', () => {
  assert.deepEqual(batchTargets(['angular'], ['@angular/core']), { targets: ['angular'], skipped: [] });
  assert.deepEqual(batchTargets(['vue', 'angular'], [...ANGULAR_PACKAGES]), { targets: ['vue', 'angular'], skipped: [] });
  assert.deepEqual(batchTargets(['svelte'], []), { targets: ['svelte'], skipped: [] });
});

test('a batch that names its targets reports no skipped target, and only the named ones are counted', async () => {
  const proj = tempProject({
    'Label.tsx': `export function Label({ text }: { text: string }) {\n  return <span className="label">{text}</span>;\n}\n`,
  });
  try {
    const report = await runBatch(proj.dir, { targets: ['vue', 'svelte'], root: proj.dir });
    assert.equal('skippedTargets' in report, false);
    assert.equal(report.totals.files, 1);
    assert.deepEqual(report.totals.byTarget.vue, { clean: 1, partial: 0, unsupported: 0 });
    assert.deepEqual(report.totals.byTarget.svelte, { clean: 1, partial: 0, unsupported: 0 });
    assert.deepEqual(report.totals.byTarget.angular, { clean: 0, partial: 0, unsupported: 0 });
    assert.deepEqual(Object.keys(report.entries[0]?.targets ?? {}).sort(), ['svelte', 'vue']);
  } finally {
    proj.remove();
  }
});

test('a batch that was told not to validate counts no file as failing its compiler', async () => {
  // refused when it is looked at: a phone has no document to look in
  const proj = tempProject({ 'Title.tsx': "export function Title() {\n  return <span>{document.querySelector('h1')?.textContent}</span>;\n}\n" });
  try {
    const failures = async (validate: boolean): Promise<number> => (await runBatch(proj.dir, { targets: ['react-native'], root: proj.dir, validate, webViews: false })).totals.validationFailures['react-native'];
    assert.equal(await failures(true), 1);
    assert.equal(await failures(false), 0);
  } finally {
    proj.remove();
  }
});
