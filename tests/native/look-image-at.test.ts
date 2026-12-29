import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** `object-position`: which part of a picture that is cut shows. The phone of the tests says that a picture is 100 by 100. */

const picture = async (style: string, props: Record<string, unknown> = {}): Promise<{ box: Record<string, unknown>; drawn: Record<string, unknown>; said: string[]; code: string }> => {
  const app = await shown(`export function App({ at = '50% 50%' }: { at?: string }) { return <img alt="A" src="https://a.test/a.png" style={{ width: 200, height: 80, ${style} }} />; }`, { props });
  await app.screen.advance(10);
  const [drawn] = app.screen.findAll({ type: 'Image' });
  const [box] = app.screen.tree();
  const out = { box: (typeof box === 'string' ? undefined : box?.style) ?? {}, drawn: drawn?.style ?? {}, said: app.said, code: app.code };
  await app.screen.unmount();
  return out;
};
const place = ({ drawn }: { drawn: Record<string, unknown> }): unknown[] => [drawn.left, drawn.top, drawn.width, drawn.height].map((n) => Number(n) + 0);

test('a cut picture stands where it is told to, by share, by name, by length and from the other edge', needsKit, async () => {
  // cut to 200 by 80 it is drawn 200 by 200, with 120 left over above and below
  const wanted: [string, number][] = [["'50% 0%'", 0], ["'top'", 0], ["'50% 25%'", -30], ["'right bottom'", -120], ["'center 10px'", 10], ["'left 0 bottom 12px'", -132]];
  for (const [at, top] of wanted) {
    const app = await picture(`objectFit: 'cover', objectPosition: ${at}`);
    assert.deepEqual([place(app), app.box.overflow, app.said], [[0, top, 200, 200], 'hidden', []], at);
  }
  // all of it shows: the room is beside it
  assert.deepEqual(place(await picture("objectFit: 'contain', objectPosition: 'right'")), [120, 0, 80, 80]);
});

test('a place that is only known when it runs, and one that says nothing', needsKit, async () => {
  const app = await picture("objectFit: 'cover', objectPosition: at", { at: '10% 75%' });
  assert.deepEqual([place(app), app.said], [[0, -90, 200, 200], []]);
  for (const usual of ["objectFit: 'cover', objectPosition: 'center'", "objectPosition: 'top'"]) assert.doesNotMatch((await picture(usual)).code, /PictureAt/);
});
