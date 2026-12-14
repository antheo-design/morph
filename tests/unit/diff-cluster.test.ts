import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { boxDiff, compare, largestCluster } from '../../src/verify/diff.js';

// The largest patch of differing pixels, which verify and gate report (with its box) to say where a shot differs most.
// It is not a verdict: text a framework places a fraction of a pixel off makes patches as large as a wrong icon's (the
// gate judges icons box by box, boxDiff below, and the text itself).

const W = 40;
const H = 30;
const mask = (points: [number, number][]): Uint8Array => {
  const m = new Uint8Array(W * H);
  for (const [x, y] of points) m[y * W + x] = 1;
  return m;
};
const block = (x0: number, y0: number, w: number, h: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push([x, y]);
  return out;
};

test('largestCluster: no differing pixel is no patch', () => {
  assert.equal(largestCluster(new Uint8Array(W * H), W, H), null);
});

test('largestCluster: scattered single pixels, 3 px apart or more, stay patches of one', () => {
  const points: [number, number][] = [];
  for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 3) points.push([x, y]);
  const c = largestCluster(mask(points), W, H);
  assert.equal(c?.pixels, 1);
});

test('largestCluster: a dense square is one patch, with its box', () => {
  assert.deepEqual(largestCluster(mask(block(5, 6, 8, 7)), W, H), { pixels: 56, x: 5, y: 6, width: 8, height: 7 });
});

test('largestCluster: strokes 2 px apart join (one icon), 3 px apart stay apart, and the largest is returned', () => {
  // two vertical strokes with one empty column between them (2 px apart): one patch of 20
  const joined = largestCluster(mask([...block(2, 2, 1, 10), ...block(4, 2, 1, 10)]), W, H);
  assert.equal(joined?.pixels, 20);
  // two strokes with two empty columns between them (3 px apart): two patches of 10
  const apart = largestCluster(mask([...block(2, 2, 1, 10), ...block(5, 2, 1, 10)]), W, H);
  assert.equal(apart?.pixels, 10);
  // the larger of two patches is the one returned
  const two = largestCluster(mask([...block(0, 0, 2, 2), ...block(20, 10, 5, 5)]), W, H);
  assert.deepEqual(two, { pixels: 25, x: 20, y: 10, width: 5, height: 5 });
});

const png = (paint: (x: number, y: number) => [number, number, number]): Buffer => {
  const p = new PNG({ width: 60, height: 40 });
  for (let y = 0; y < 40; y++)
    for (let x = 0; x < 60; x++) {
      const [r, g, b] = paint(x, y);
      const i = (y * 60 + x) * 4;
      p.data[i] = r;
      p.data[i + 1] = g;
      p.data[i + 2] = b;
      p.data[i + 3] = 255;
    }
  return PNG.sync.write(p);
};

test('compare: the same shot has no patch; a small square drawn differently is a patch of its size, at its place', () => {
  const white = png(() => [255, 255, 255]);
  assert.equal(compare(white, white).cluster, null);
  const marked = png((x, y) => (x >= 30 && x < 36 && y >= 10 && y < 15 ? [20, 20, 20] : [255, 255, 255]));
  const d = compare(white, marked);
  assert.equal(d.diffPixels, 30);
  assert.ok(d.match > 0.98, 'a whole-page score barely moves');
  assert.deepEqual(d.cluster, { pixels: 30, x: 30, y: 10, width: 6, height: 5 });
});

// boxDiff: the gate's icon check. Each icon React draws is compared inside its own box, at the best shift of up to 2 px.
const glyph = (draw: (x: number, y: number) => boolean, ox = 0, oy = 0): Buffer =>
  png((x, y) => (x >= 20 && x < 36 && y >= 10 && y < 26 && draw(x - 20 - ox, y - 10 - oy) ? [200, 40, 40] : [255, 255, 255]));
// a bin-like mark (a frame with two bars) and a clock-like one (a ring), each in a 16x16 box at 20,10
const bin = (x: number, y: number): boolean => (y === 2 || x === 3 || x === 12 || y === 14 || ((x === 6 || x === 9) && y > 4 && y < 12)) && x >= 3 && x <= 12 && y >= 2 && y <= 14;
const ring = (x: number, y: number): boolean => Math.abs(Math.hypot(x - 7.5, y - 7.5) - 6) < 0.8;
const BOX = [{ x: 20, y: 10, width: 16, height: 16 }];

test('boxDiff: the same icon matches, and so does the same icon a pixel off; a different icon or none does not', () => {
  const react = glyph(bin);
  assert.deepEqual(boxDiff(react, glyph(bin), BOX), [0]);
  assert.deepEqual(boxDiff(react, glyph(bin, 1, 0), BOX), [0], 'a pixel to the right (a layout a pixel apart) is the same icon');
  assert.deepEqual(boxDiff(react, glyph(bin, -2, 1), BOX), [0], 'up to 2 px each way');
  const [other] = boxDiff(react, glyph(ring), BOX);
  assert.ok((other ?? 0) > 0.15, `a different icon differs at every shift (${other})`);
  const [none] = boxDiff(react, png(() => [255, 255, 255]), BOX);
  assert.ok((none ?? 0) > 0.15, `a missing icon differs (${none})`);
  assert.deepEqual(boxDiff(react, react, []), []);
});
