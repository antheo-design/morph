import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openMorph, reactOf, saveMorph } from '../../src/morph-file/index.js';
import { worseThanSource } from '../../src/morph-file/save.js';
import type { Diagnostic, Target, TargetResult } from '../../src/types.js';
import { ONCE } from '../readers/once-samples.js';
import { NO_PAGE } from '../readers/page.js';
import { CALLED, firstDifference, load, play, type Run } from '../readers/side-by-side.js';
import { tempProject } from '../helpers.js';

/**
 * Saving compares forms with forms, so it cannot see what the reader misread. Here the component that comes out of a .morph
 * file runs beside its source instead: code the reader is most likely to put in a wrong place, and props that change.
 */
for (const [what, { code, later }] of Object.entries(ONCE)) {
  test(`out of a .morph file as from its source: ${what}`, { skip: NO_PAGE }, async () => {
    const project = tempProject({ 'app.tsx': code });
    const { text, refused } = await saveMorph(project.file('app.tsx')).finally(() => project.remove());
    assert.deepEqual(refused, []);
    const { react } = await reactOf(openMorph(text!));
    const run = async (from: string): Promise<Run> => play((await load(from, 'app.tsx', null)).App, code.includes('onSeen') ? { onSeen: CALLED } : {}, 6, undefined, later);
    assert.equal(firstDifference(await run(code), await run(react.get('app.tsx')!)), null, react.get('app.tsx'));
  });
}

test('a target that converts from the source and not from the file is told when saving', () => {
  const result = (target: Target, ...diagnostics: Diagnostic[]): TargetResult => ({ target, status: 'clean', files: [], diagnostics, validated: false });
  const error: Diagnostic = { code: 'unknown-hook', severity: 'error', message: 'useThing is not known.' };
  const warning: Diagnostic = { ...error, severity: 'warning' };
  const told = worseThanSource([result('vue'), result('svelte', error), result('angular')], [result('vue', error), result('svelte', error), result('angular', warning)]);
  assert.deepEqual(told.map((d) => [d.code, d.severity]), [['morph-target-lost', 'warning']]);
  assert.match(told[0]!.message, /to vue .*useThing is not known/);
});
