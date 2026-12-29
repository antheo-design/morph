import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFile } from '../../src/pipeline.js';
import type { Diagnostic } from '../../src/types.js';
import { tempProject } from '../helpers.js';
import { needsKit } from '../native.js';

/* iOS draws most filters only in an app that turns them on, or by a view around the box, which one that also moves behind a mask cannot have: said there until the app says that it does. */

const CARD = `export function Card({ look, open }: { look: string; open: boolean }) {
  const moves = { maskImage: 'linear-gradient(#000, transparent)', transition: 'transform 1s', transform: open ? 'scale(1.1)' : 'none' };
  return <div><p style={{ ...moves, filter: 'drop-shadow(0 0 4px red)' }}>a</p><p style={{ ...moves, filter: look }}>b</p><p style={{ ...moves, filter: open ? 'blur(4px)' : 'none' }}>c</p><p style={{ filter: 'sepia(1)' }}>d</p></div>;
}
`;

async function said(iosFilters: boolean | undefined, more: Record<string, string> = {}): Promise<Diagnostic[]> {
  const project = tempProject({ 'card.tsx': CARD, ...more });
  const { targets } = await compileFile(project.file('card.tsx'), { root: project.dir, targets: ['react-native'], ...(iosFilters === undefined ? {} : { iosFilters }) }).finally(() => project.remove());
  return targets[0]!.diagnostics.filter((d) => /iOS/.test(d.message));
}

test('a filter iOS draws only at times is a warning that names what turns it on', needsKit, async () => {
  const all = await said(false);
  assert.equal(all.length, 4);
  assert.ok(all.every((d) => d.severity === 'warning'));
  assert.equal(all.filter((d) => d.message.includes("unless the app turns on React Native's newer filters")).length, 3, 'nothing turns on sepia()');
});

test('an app that turned them on is told what is left', needsKit, async () => {
  const all = await said(true);
  assert.deepEqual(all.filter((d) => d.severity === 'warning').map((d) => /sepia/.test(d.message)), [true]);
  const [shadow] = all.filter((d) => /drop-shadow/.test(d.message));
  assert.match(shadow?.message ?? '', /iOS draws drop-shadow\(\) on a box from iOS 16\.4 on\.$/);
  assert.equal(all.filter((d) => /all but sepia\(\)/.test(d.message)).length, 1);
});

test('the app.json of the project says it too, unless the call says otherwise', needsKit, async () => {
  const app = (level: string): Record<string, string> => ({ 'app.json': JSON.stringify({ expo: { ios: { infoPlist: { ReactNativeReleaseLevel: level } } } }) });
  const loud = async (...given: Parameters<typeof said>): Promise<number> => (await said(...given)).filter((d) => d.severity === 'warning').length;
  assert.equal(await loud(undefined, app('canary')), 1);
  assert.equal(await loud(false, app('canary')), 4);
  assert.equal(await loud(undefined, app('stable')), 4);
  assert.equal(await loud(undefined, { 'app.json': '{' }), 4);
});
