import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { CanvasRenderingContext2D, GlobalCompositeOperation, ImageData, Path2D as Path2DType } from '../../native-runtime/canvas-2d-types.js';
import { needsKit } from '../native.js';
import { loadDrawing, skiaPackages, type CanvasLike } from './skia.js';

type Rgba = [number, number, number, number];

/** A canvas on no screen, which draws with the same context as one on it. */
async function canvasOf(width: number, height: number, settings?: object): Promise<{ canvas: CanvasLike; ctx: CanvasRenderingContext2D }> {
  const { OffscreenCanvas } = await loadDrawing<{ OffscreenCanvas: new (width: number, height: number) => CanvasLike }>('canvas-offscreen.ts');
  const canvas = new OffscreenCanvas(width, height);
  return { canvas, ctx: canvas.getContext('2d', settings) as CanvasRenderingContext2D };
}

const at = (ctx: CanvasRenderingContext2D, x: number, y: number): Rgba => [...ctx.getImageData(x, y, 1, 1).data] as Rgba;
const near = (is: readonly number[], should: readonly number[], by = 1): void => assert.ok(is.length === should.length && is.every((v, i) => Math.abs(v - (should[i] ?? 0)) <= by), `${is.join()} is not ${should.join()}`);
/** How many whole pixels a drawing fills: the sum of what each lets through. */
const area = ({ data }: ImageData): number => data.reduce((sum, value, i) => sum + (i % 4 === 3 ? value / 255 : 0), 0);
const all = (ctx: CanvasRenderingContext2D): ImageData => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);

const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const NONE: Rgba = [0, 0, 0, 0];

it('a rectangle stands where the transform puts it, to the pixel', needsKit, async () => {
  const { ctx } = await canvasOf(40, 40);
  ctx.translate(10, 5);
  ctx.scale(2, 3);
  ctx.fillStyle = 'red';
  ctx.fillRect(1, 1, 4, 2); // from (12, 8) to (20, 14)
  assert.deepEqual([at(ctx, 12, 8), at(ctx, 19, 13)], [RED, RED]);
  assert.deepEqual([at(ctx, 11, 8), at(ctx, 20, 13), at(ctx, 12, 7), at(ctx, 12, 14)], [NONE, NONE, NONE, NONE]);
  assert.equal(area(all(ctx)), 8 * 6);
});

it('gradients have their colours where they were put, also under a transform', needsKit, async () => {
  const { ctx } = await canvasOf(100, 100);
  const line = ctx.createLinearGradient(0, 0, 50, 0);
  line.addColorStop(1, 'white');
  line.addColorStop(0, 'black');
  ctx.fillStyle = line;
  ctx.scale(2, 1);
  ctx.fillRect(0, 0, 50, 100);
  // the pixel 50 has its middle at 50.5 of 100
  near(at(ctx, 50, 50), [129, 129, 129, 255]);
  near(at(ctx, 25, 50), [65, 65, 65, 255]);
  ctx.resetTransform();
  const ring = ctx.createRadialGradient(50, 50, 10, 50, 50, 50);
  ring.addColorStop(0, 'rgba(255, 0, 0, 1)');
  ring.addColorStop(1, 'rgba(255, 0, 0, 0)');
  ctx.clearRect(0, 0, 100, 100);
  ctx.fillStyle = ring;
  ctx.fillRect(0, 0, 100, 100);
  near(at(ctx, 50, 50), RED);
  // 30 from the middle is halfway from 10 to 50; a colour is not darkened on its way to nothing
  near(at(ctx, 80, 50), [255, 0, 0, 124], 3);
  assert.deepEqual(at(ctx, 1, 1), NONE);
  const round = ctx.createConicGradient(Math.PI / 2, 50, 50);
  round.addColorStop(0, 'black');
  round.addColorStop(1, 'white');
  ctx.fillStyle = round;
  ctx.fillRect(0, 0, 100, 100);
  // it starts below and goes round with the clock: left is a quarter, above is half, right is three quarters
  near([at(ctx, 10, 50)[0], at(ctx, 50, 10)[0], at(ctx, 90, 50)[0]], [64, 128, 191], 3);
});

it('a gradient with nowhere to go, or with no colours, paints nothing', needsKit, async () => {
  const { ctx } = await canvasOf(10, 10);
  const still = ctx.createLinearGradient(5, 5, 5, 5);
  still.addColorStop(0, 'red');
  still.addColorStop(1, 'blue');
  ctx.fillStyle = still;
  ctx.fillRect(0, 0, 10, 10);
  ctx.fillStyle = ctx.createLinearGradient(0, 0, 10, 0);
  ctx.fillRect(0, 0, 10, 10);
  assert.equal(area(all(ctx)), 0);
  assert.throws(() => still.addColorStop(2, 'red'), /between 0 and 1/);
  assert.throws(() => still.addColorStop(0, 'no colour'), SyntaxError);
});

it('a clip holds until its save is given back, and clips narrow each other', needsKit, async () => {
  const { ctx } = await canvasOf(20, 20);
  ctx.fillStyle = 'red';
  ctx.save();
  ctx.beginPath();
  ctx.rect(2, 2, 10, 10);
  ctx.clip();
  ctx.translate(5, 0);
  ctx.beginPath();
  ctx.rect(0, 0, 20, 4); // from x 5
  ctx.clip();
  ctx.fillRect(-20, -20, 60, 60);
  assert.equal(area(all(ctx)), 7 * 2);
  assert.deepEqual([at(ctx, 5, 2), at(ctx, 4, 2), at(ctx, 5, 4)], [RED, NONE, NONE]);
  ctx.restore();
  ctx.fillRect(0, 0, 20, 20);
  assert.equal(area(all(ctx)), 400);
  // a coat of paint covers no more than its clip, and one that is turned leaves the corners
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 5, 20);
  ctx.clip();
  ctx.fillStyle = 'blue';
  ctx.fillRect(0, 0, 20, 20);
  ctx.restore();
  assert.deepEqual([at(ctx, 4, 4), at(ctx, 5, 4)], [BLUE, RED]);
  ctx.translate(10, 10);
  ctx.rotate(Math.PI / 4);
  ctx.clearRect(-10, -10, 20, 20);
  assert.deepEqual([at(ctx, 10, 10), at(ctx, 19, 0)], [NONE, RED]);
});

it('every way of mixing gives what its rule says', needsKit, async () => {
  // blue from 0 to 20, then red from 10 to 30: what is left of blue alone, of both, and of red alone
  const rules: [GlobalCompositeOperation, Rgba, Rgba, Rgba][] = [
    ['source-over', BLUE, RED, RED],
    ['source-in', NONE, RED, NONE],
    ['source-out', NONE, NONE, RED],
    ['source-atop', BLUE, RED, NONE],
    ['destination-over', BLUE, BLUE, RED],
    ['destination-in', NONE, BLUE, NONE],
    ['destination-out', BLUE, NONE, NONE],
    ['destination-atop', NONE, BLUE, RED],
    ['copy', NONE, RED, RED],
    ['xor', BLUE, NONE, RED],
    ['lighter', BLUE, [255, 0, 255, 255], RED],
    ['multiply', BLUE, [0, 0, 0, 255], RED],
    ['screen', BLUE, [255, 0, 255, 255], RED],
    ['darken', BLUE, [0, 0, 0, 255], RED],
    ['lighten', BLUE, [255, 0, 255, 255], RED],
    ['difference', BLUE, [255, 0, 255, 255], RED],
    ['exclusion', BLUE, [255, 0, 255, 255], RED],
  ];
  for (const [rule, first, both, second] of rules) {
    const { ctx } = await canvasOf(30, 4);
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 0, 20, 4);
    ctx.globalCompositeOperation = rule;
    ctx.fillStyle = 'red';
    ctx.fillRect(10, 0, 20, 4);
    assert.deepEqual([at(ctx, 5, 1), at(ctx, 15, 1), at(ctx, 25, 1)], [first, both, second], rule);
  }
  const { ctx } = await canvasOf(2, 2);
  ctx.fillStyle = 'rgb(200, 100, 50)';
  ctx.fillRect(0, 0, 2, 2);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgb(100, 200, 250)';
  ctx.fillRect(0, 0, 2, 2);
  near(at(ctx, 0, 0), [78, 78, 49, 255]); // 200 · 100 / 255, 100 · 200 / 255, 50 · 250 / 255
  ctx.globalCompositeOperation = 'nonsense' as GlobalCompositeOperation;
  assert.equal(ctx.globalCompositeOperation, 'multiply');
});

/** Whether a drawing fills this much. Skia on the CPU makes a round edge up to a sixth of a pixel thin, so it is given one large enough. */
const fills = (ctx: CanvasRenderingContext2D, should: number): void => assert.ok(Math.abs(area(all(ctx)) / should - 1) < 0.005, `${area(all(ctx))} is not ${should}`);
const solid = (ctx: CanvasRenderingContext2D, ...points: [number, number][]): boolean[] => points.map(([x, y]) => at(ctx, x, y)[3] === 255);

it('an arc is as round and as large as it should be', needsKit, async () => {
  const { ctx } = await canvasOf(400, 400);
  ctx.arc(200, 200, 100, 0, Math.PI * 2);
  ctx.fill();
  fills(ctx, Math.PI * 10000);
  // 70.7 is where a circle of 100 is, across and down
  assert.deepEqual(solid(ctx, [298, 200], [301, 200], [269, 269], [272, 272]), [true, false, true, false]);
  ctx.clearRect(0, 0, 400, 400);
  ctx.beginPath();
  ctx.arc(200, 200, 100, 0, Math.PI, true); // against the clock from the right to the left: over the top
  ctx.fill();
  fills(ctx, Math.PI * 5000);
  assert.deepEqual(solid(ctx, [200, 150], [200, 250]), [true, false]);
  ctx.clearRect(0, 0, 400, 400);
  ctx.beginPath();
  ctx.ellipse(200, 200, 150, 50, Math.PI / 2, 0, 7); // more than a turn is one turn
  ctx.fill();
  fills(ctx, Math.PI * 7500);
  assert.deepEqual(solid(ctx, [200, 340], [340, 200]), [true, false]);
  assert.throws(() => ctx.arc(0, 0, -1, 0, 1), RangeError);
});

it('corners made with arcTo and roundRect leave out what a quarter circle leaves out', needsKit, async () => {
  const { ctx } = await canvasOf(300, 300);
  const left = 10000 - 2500 * Math.PI; // of a corner of 100
  ctx.moveTo(50, 50);
  ctx.arcTo(250, 50, 250, 250, 100);
  ctx.lineTo(250, 250);
  ctx.lineTo(50, 250);
  ctx.closePath();
  ctx.fill();
  fills(ctx, 40000 - left);
  // the corner's circle stands around 150, 150: its edge is 70.7 from there
  assert.deepEqual(solid(ctx, [219, 80], [222, 77], [50, 50]), [true, false, true]);
  ctx.clearRect(0, 0, 300, 300);
  ctx.beginPath();
  ctx.roundRect(50, 50, 200, 200, [100, 0]);
  ctx.fill();
  fills(ctx, 40000 - 2 * left);
  assert.deepEqual(solid(ctx, [77, 77], [80, 80], [249, 50], [222, 222], [50, 249]), [false, true, true, false, true]);
  ctx.clearRect(0, 0, 300, 300);
  ctx.beginPath();
  ctx.roundRect(50, 100, 200, 100, 500); // corners that do not fit are made to fit: two halves of a circle of 50
  ctx.fill();
  fills(ctx, 100 * 100 + Math.PI * 2500);
});

it('a shape keeps the transform its points were added under, and a line the one it is drawn with', needsKit, async () => {
  const { ctx } = await canvasOf(60, 40);
  ctx.save();
  ctx.translate(30, 20);
  ctx.scale(2, 1);
  ctx.arc(0, 0, 10, 0, Math.PI * 2);
  ctx.restore();
  ctx.lineWidth = 4;
  ctx.stroke();
  // twice as wide as high, with a line of 4 on every side
  const row = area(ctx.getImageData(30, 20, 30, 1));
  const column = area(ctx.getImageData(30, 20, 1, 20));
  assert.ok(Math.abs(row - 4) < 0.1 && Math.abs(column - 4) < 0.1, `${row} across, ${column} down`);
  assert.ok(at(ctx, 50, 20)[3] === 255 && at(ctx, 30, 30)[3] === 255);
});

it('lines have their width, their ends and their gaps', needsKit, async () => {
  const { ctx } = await canvasOf(30, 10);
  const line = (): void => {
    ctx.clearRect(0, 0, 30, 10);
    ctx.beginPath();
    ctx.moveTo(5, 5);
    ctx.lineTo(17, 5);
    ctx.stroke();
  };
  ctx.lineWidth = 4;
  line();
  assert.equal(area(all(ctx)), 12 * 4);
  ctx.lineCap = 'square';
  line();
  assert.equal(area(all(ctx)), 16 * 4);
  ctx.lineCap = 'round';
  line();
  assert.ok(area(all(ctx)) > 58 && area(all(ctx)) < 48 + Math.PI * 4 + 0.1, String(area(all(ctx)))); // half a circle of 2 at each end
  ctx.lineCap = 'butt';
  ctx.setLineDash([4, 2]);
  ctx.lineDashOffset = 1;
  line(); // 3 on, 2 off, 4 on, 2 off, 1 on
  assert.deepEqual([5, 7, 8, 9, 10, 13, 14, 15, 16].map((x) => at(ctx, x, 5)[3]), [255, 255, 0, 0, 255, 255, 0, 0, 255]);
  ctx.setLineDash([3]);
  assert.deepEqual(ctx.getLineDash(), [3, 3]);
});

it('a shadow falls as far as it is set to, whatever the scale, and takes its own colour', needsKit, async () => {
  const { ctx } = await canvasOf(40, 10);
  ctx.scale(2, 2);
  ctx.fillStyle = 'red';
  ctx.shadowColor = 'blue';
  ctx.shadowOffsetX = 20;
  ctx.fillRect(0, 0, 4, 4); // red to 8, blue from 20 to 28
  assert.deepEqual([at(ctx, 7, 7), at(ctx, 8, 7), at(ctx, 20, 7), at(ctx, 27, 7), at(ctx, 28, 7)], [RED, NONE, BLUE, BLUE, NONE]);
});

it('a blur spreads a shape without making it more', needsKit, async () => {
  const { ctx } = await canvasOf(60, 60);
  ctx.filter = 'blur(4px)';
  ctx.fillRect(20, 20, 20, 20);
  assert.ok(Math.abs(area(all(ctx)) - 400) < 6, String(area(all(ctx))));
  const { data } = ctx.getImageData(19, 30, 2, 1);
  // the edge of a wide shape is where half is left; at 20 wide a blur of 4 leaves almost that
  near([data[3] ?? 0, data[7] ?? 0], [115, 140], 8);
  ctx.filter = 'nonsense(4px)';
  assert.equal(ctx.filter, 'blur(4px)');
});

it('text is as wide as its letters, and stands as it is aligned', needsKit, async () => {
  const { ctx } = await canvasOf(100, 60);
  ctx.font = 'bold 20px "Not There", monospace';
  near([ctx.measureText('AB i').width], [48], 0.1); // four letters of 0.6 · 20
  ctx.letterSpacing = '2px';
  near([ctx.measureText('AB i').width], [56], 0.1);
  ctx.letterSpacing = '0px';
  ctx.font = 'not a font';
  assert.equal(ctx.font, 'bold 20px "Not There", monospace');
  const inked = (): { left: number; right: number; top: number; bottom: number } => {
    const { data } = all(ctx);
    const on = Array.from({ length: 6000 }, (_, i) => i).filter((i) => (data[i * 4 + 3] ?? 0) > 100);
    return { left: Math.min(...on.map((i) => i % 100)), right: Math.max(...on.map((i) => i % 100)), top: Math.min(...on.map((i) => Math.floor(i / 100))), bottom: Math.max(...on.map((i) => Math.floor(i / 100))) };
  };
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HHH', 50, 30); // 36 wide
  const middle = inked();
  assert.ok(middle.left >= 32 && middle.right <= 67 && Math.abs(middle.left + middle.right - 99) <= 1, JSON.stringify(middle));
  assert.ok(Math.abs(middle.top + middle.bottom - 59) <= 3, JSON.stringify(middle));
  ctx.clearRect(0, 0, 100, 60);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('H', 50, 30);
  const right = inked();
  assert.ok(right.right < 50 && right.left >= 38 && right.bottom === 29, JSON.stringify(right));
  ctx.clearRect(0, 0, 100, 60);
  ctx.textAlign = 'left';
  ctx.fillText('HHHH', 10, 30, 24); // 48 in the room of 24
  assert.ok(inked().right < 34 && inked().right > 28, JSON.stringify(inked()));
});

it('pixels come back as they were written, past every transform and clip', needsKit, async () => {
  const { ctx } = await canvasOf(4, 4);
  const data = ctx.createImageData(2, 2);
  data.data.set([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 10, 20, 30, 0]);
  ctx.fillRect(0, 0, 4, 4);
  ctx.translate(50, 50);
  ctx.beginPath();
  ctx.rect(0, 0, 1, 1);
  ctx.clip();
  ctx.globalAlpha = 0.1;
  ctx.putImageData(data, 1, 1);
  assert.deepEqual([at(ctx, 1, 1), at(ctx, 1, 2), at(ctx, 0, 0)], [RED, BLUE, [0, 0, 0, 255]]);
  near(at(ctx, 2, 1), [0, 255, 0, 128]);
  assert.deepEqual(at(ctx, 2, 2), NONE); // what lets everything through takes the black away
  // outside the canvas there is nothing
  const over = ctx.getImageData(-1, -1, 3, 3).data;
  assert.deepEqual([[...over.slice(0, 4)], [...over.slice(16, 20)], [...over.slice(32, 36)]], [NONE, [0, 0, 0, 255], RED]);
});

it('a canvas can be drawn on another: whole, stretched, and a part of it', needsKit, async () => {
  const { canvas: source, ctx: on } = await canvasOf(4, 2);
  on.fillStyle = 'red';
  on.fillRect(0, 0, 2, 2);
  on.fillStyle = 'blue';
  on.fillRect(2, 0, 2, 2);
  const { ctx } = await canvasOf(20, 20);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 1, 1);
  assert.deepEqual([at(ctx, 1, 1), at(ctx, 4, 2), at(ctx, 5, 1)], [RED, BLUE, NONE]);
  ctx.drawImage(source, 0, 10, 8, 4);
  assert.deepEqual([at(ctx, 3, 13), at(ctx, 4, 10), at(ctx, 8, 10)], [RED, BLUE, NONE]);
  ctx.drawImage(source, 2, 0, 4, 2, 10, 0, 8, 4); // half of that part is outside the picture and stays empty
  assert.deepEqual([at(ctx, 10, 0), at(ctx, 13, 3), at(ctx, 14, 0)], [BLUE, BLUE, NONE]);
  // what was drawn stays when its source changes
  on.clearRect(0, 0, 4, 2);
  assert.deepEqual(at(ctx, 1, 1), RED);
  const tiles = ctx.createPattern((await canvasOf(1, 1)).canvas, 'repeat');
  assert.equal(tiles, null);
  on.fillStyle = 'red';
  on.fillRect(0, 0, 2, 2);
  ctx.clearRect(0, 0, 20, 20);
  ctx.fillStyle = ctx.createPattern(source, 'repeat-x') ?? '';
  ctx.fillRect(0, 0, 20, 20);
  assert.deepEqual([at(ctx, 1, 1), at(ctx, 3, 1), at(ctx, 9, 1), at(ctx, 1, 2)], [RED, NONE, RED, NONE]);
});

it('a Path2D of an SVG path is drawn, clipped and asked about', needsKit, async () => {
  const { Path2D } = await loadDrawing<{ Path2D: new (from?: string | Path2DType) => Path2DType }>('canvas-path.ts');
  const { ctx } = await canvasOf(20, 20);
  const frame = new Path2D('M0 0h10v10h-10z M2 2h6v6h-6z');
  ctx.translate(5, 5);
  ctx.fill(frame, 'evenodd');
  assert.equal(area(all(ctx)), 100 - 36);
  assert.deepEqual([ctx.isPointInPath(frame, 6, 6, 'evenodd'), ctx.isPointInPath(frame, 10, 10, 'evenodd'), ctx.isPointInPath(frame, 10, 10), ctx.isPointInPath(frame, 1, 1)], [true, false, true, false]);
  assert.deepEqual([ctx.isPointInStroke(frame, 5, 10), ctx.isPointInStroke(frame, 6, 10)], [true, false]);
  const more = new Path2D(frame);
  more.addPath(frame, { a: 1, d: 1, e: 10 });
  more.lineTo(10, 0); // nothing new: the last shape is closed
  ctx.clearRect(-5, -5, 20, 20);
  ctx.save();
  ctx.clip(more);
  ctx.fillRect(-5, -5, 20, 20);
  ctx.restore();
  assert.equal(area(all(ctx)), 10 * 15);
  assert.equal(area(all(ctx)) > 0 && new Path2D('nonsense') instanceof Path2D, true);
});

it('what is saved is everything that was set, and what means nothing changes nothing', needsKit, async () => {
  const { canvas, ctx } = await canvasOf(10, 10);
  ctx.fillStyle = 'rgba(255, 0, 0, 0.5)';
  assert.equal(ctx.fillStyle, 'rgba(255, 0, 0, 0.502)');
  ctx.fillStyle = 'no colour at all';
  assert.equal(ctx.fillStyle, 'rgba(255, 0, 0, 0.502)');
  ctx.fillStyle = 'oklch(1 0 0)';
  assert.equal(ctx.fillStyle, '#ffffff');
  ctx.save();
  Object.assign(ctx, { fillStyle: 'blue', lineWidth: 7, globalAlpha: 0.25, font: '12px serif', textAlign: 'end', lineCap: 'round', shadowBlur: 3, filter: 'blur(1px)' });
  ctx.lineWidth = -1;
  ctx.globalAlpha = 2;
  assert.deepEqual([ctx.lineWidth, ctx.globalAlpha], [7, 0.25]);
  ctx.restore();
  assert.deepEqual([ctx.fillStyle, ctx.lineWidth, ctx.globalAlpha, ctx.font, ctx.textAlign, ctx.lineCap, ctx.shadowBlur, ctx.filter], ['#ffffff', 1, 1, '10px sans-serif', 'start', 'butt', 0, 'none']);
  ctx.translate(3, 4);
  const { a, b, c, d, e, f } = ctx.getTransform();
  assert.deepEqual([a, b, c, d, e, f], [1, 0, 0, 1, 3, 4]);
  ctx.setTransform({ a: 2, d: 2 });
  ctx.fillRect(1, 1, 1, 1);
  assert.equal(area(all(ctx)), 4);
  // the same size again empties a canvas and forgets what was set
  canvas.width = 10;
  assert.deepEqual([area(all(ctx)), ctx.fillStyle, ctx.getTransform().a], [0, '#000000', 1]);
});

it('a drawing that is added to frame by frame stays, and is shown once for every turn of drawing', needsKit, async () => {
  const { Context2D } = await loadDrawing<{ Context2D: new (canvas: object, settings: object, show: () => void) => CanvasRenderingContext2D & { paper: { picture(width: number, height: number): { dispose(): void } } } }>('canvas-2d-context.ts');
  let shown = 0;
  const ctx: InstanceType<typeof Context2D> = new Context2D({ width: 40, height: 2 }, {}, () => {
    shown += 1;
    ctx.paper.picture(20, 1).dispose();
  });
  ctx.fillStyle = 'red';
  for (let i = 0; i < 40; i += 1) {
    ctx.fillRect(i, 0, 1, 1);
    ctx.fillRect(i, 1, 1, 1);
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.equal(shown, 40);
  assert.equal(area(all(ctx)), 80);
  await Promise.resolve();
  assert.equal(shown, 40, 'nothing was drawn, so nothing is shown');
  // a coat of paint over everything begins again
  ctx.fillStyle = 'blue';
  ctx.fillRect(0, 0, 40, 2);
  assert.deepEqual(at(ctx, 5, 0), BLUE);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = 'red';
  ctx.fillRect(0, 0, 40, 2);
  assert.deepEqual(at(ctx, 5, 0), BLUE);
});

it('a canvas without alpha is black where nobody drew', needsKit, async () => {
  const { ctx } = await canvasOf(4, 4, { alpha: false });
  assert.deepEqual(at(ctx, 0, 0), [0, 0, 0, 255]);
  ctx.fillStyle = 'red';
  ctx.fillRect(0, 0, 1, 1);
  assert.deepEqual([at(ctx, 0, 0), at(ctx, 2, 2)], [RED, [0, 0, 0, 255]]);
});

interface Painted {
  Skia: { Surface: { MakeOffscreen(width: number, height: number): { getCanvas(): { drawPicture(picture: unknown): void }; makeImageSnapshot(): { readPixels(x: number, y: number, info: object): Uint8Array } } } };
}

it('the view shows the whole drawing in its own size, also when that is another shape', needsKit, async () => {
  const { Context2D } = await loadDrawing<{ Context2D: new (canvas: object, settings: object, show: () => void) => CanvasRenderingContext2D & { paper: { picture(width: number, height: number): unknown } } }>('canvas-2d-context.ts');
  const { Skia } = (await skiaPackages())['@shopify/react-native-skia'] as Painted;
  const ctx = new Context2D({ width: 200, height: 40 }, {}, () => {});
  ctx.fillStyle = 'red';
  ctx.fillRect(100, 0, 100, 40);
  ctx.clearRect(150, 20, 50, 20);
  const surface = Skia.Surface.MakeOffscreen(100, 40);
  surface.getCanvas().drawPicture(ctx.paper.picture(100, 40));
  const shown = surface.makeImageSnapshot();
  const point = (x: number, y: number): number[] => [...shown.readPixels(x, y, { width: 1, height: 1, alphaType: 3, colorType: 4 })];
  assert.deepEqual([point(49, 0), point(50, 0), point(99, 19), point(74, 39), point(75, 20)], [NONE, RED, RED, RED, NONE]);
});

/** Everything that is made from now on and holds pixels of its own, and whether it was given back. */
async function pictures(): Promise<{ made: () => { live: number; all: number }; stop: () => void }> {
  const { Skia } = (await skiaPackages())['@shopify/react-native-skia'] as { Skia: { Surface: { MakeOffscreen(width: number, height: number): Surface } } };
  type Image = { makeNonTextureImage(): Image; dispose(): void };
  type Surface = { makeImageSnapshot(): Image };
  const { MakeOffscreen } = Skia.Surface;
  const live = new Set<object>();
  let all = 0;
  Skia.Surface.MakeOffscreen = (width, height) => {
    const surface = MakeOffscreen(width, height);
    const snapshot = surface.makeImageSnapshot.bind(surface);
    surface.makeImageSnapshot = () => {
      const shot = snapshot();
      const copy = shot.makeNonTextureImage.bind(shot);
      shot.makeNonTextureImage = () => {
        const image = copy();
        const dispose = image.dispose.bind(image);
        live.add(image);
        all += 1;
        image.dispose = () => {
          live.delete(image);
          dispose();
        };
        return image;
      };
      return shot;
    };
    return surface;
  };
  return { made: () => ({ live: live.size, all }), stop: () => void (Skia.Surface.MakeOffscreen = MakeOffscreen) };
}

interface Papered {
  paper: { picture(width: number, height: number, density?: number): { dispose(): void }; end(): void };
}

it('a picture made to look at a canvas is given back, also when another canvas drew it', needsKit, async () => {
  const { ctx } = await canvasOf(30, 20);
  const { canvas: buffer, ctx: behind } = await canvasOf(30, 20);
  const count = await pictures();
  try {
    for (let i = 0; i < 20; i++) {
      behind.clearRect(0, 0, 30, 20);
      behind.fillStyle = i % 2 ? 'red' : 'blue';
      behind.fillRect(0, 0, 10, 10);
      ctx.clearRect(0, 0, 30, 20);
      ctx.drawImage(buffer as never, 5, 5);
      // what was drawn stays, though the canvas it came from has changed
      behind.fillStyle = 'lime';
      behind.fillRect(0, 0, 30, 20);
      assert.deepEqual([...behind.getImageData(1, 1, 1, 1).data], [0, 255, 0, 255]);
      assert.deepEqual(at(ctx, 8, 8), i % 2 ? RED : BLUE);
      ctx.canvas.toDataURL();
      assert.ok(count.made().live <= 6, `${count.made().live} are held in frame ${i}`);
    }
    for (const one of [ctx, behind]) (one as unknown as Papered).paper.end();
    assert.ok(count.made().all >= 40);
    assert.equal(count.made().live, 0);
  } finally {
    count.stop();
  }
});

it('a pattern keeps the picture of its canvas, and a canvas can be drawn on itself', needsKit, async () => {
  const { canvas: tile, ctx: on } = await canvasOf(4, 4);
  on.fillStyle = 'red';
  on.fillRect(0, 0, 4, 4);
  const { canvas, ctx } = await canvasOf(20, 10);
  const pattern = ctx.createPattern(tile as never, 'repeat')!;
  on.fillStyle = 'blue';
  on.fillRect(0, 0, 4, 4);
  assert.deepEqual(at(on, 1, 1), BLUE);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, 10, 10);
  assert.deepEqual(at(ctx, 7, 7), RED);
  ctx.drawImage(canvas as never, 10, 0);
  assert.deepEqual([at(ctx, 17, 7), at(ctx, 3, 3)], [RED, RED]);
});

it('a line looks the same however many turns of drawing come after it, also in a larger view', needsKit, async () => {
  const { Skia } = (await skiaPackages())['@shopify/react-native-skia'] as { Skia: { Surface: { MakeOffscreen(width: number, height: number): { getCanvas(): { drawPicture(picture: object): void; scale(x: number, y: number): void }; makeImageSnapshot(): { readPixels(x: number, y: number, info: object): Uint8Array } } } } };
  const { ctx } = await canvasOf(100, 50);
  // a view of 100 by 50 on a screen with three pixels for each unit
  const shown = (): Uint8Array => {
    const surface = Skia.Surface.MakeOffscreen(300, 150);
    surface.getCanvas().scale(3, 3);
    surface.getCanvas().drawPicture((ctx as unknown as Papered).paper.picture(100, 50, 3));
    return surface.makeImageSnapshot().readPixels(0, 0, { width: 300, height: 150, alphaType: 3, colorType: 4 });
  };
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(10, 5);
  ctx.lineTo(40, 45);
  ctx.stroke();
  const line = (pixels: Uint8Array): number[] => Array.from({ length: 60 * 150 }, (_, i) => pixels[(Math.floor(i / 60) * 300 + 45 + (i % 60)) * 4 + 3] ?? 0);
  const first = line(shown());
  assert.ok(first.some((v) => v > 20 && v < 235), 'its edges are smooth');
  for (let turn = 2; turn <= 30; turn++) {
    ctx.fillRect(90, turn, 1, 1);
    const now = line(shown());
    assert.ok(now.every((v, i) => Math.abs(v - (first[i] ?? 0)) <= 2), `turn ${turn}`);
  }
});

it('a canvas that is only read keeps no more than a few turns of drawing', needsKit, async () => {
  const { ctx } = await canvasOf(60, 10);
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = 'red';
    ctx.fillRect(i, 0, 1, 10);
    assert.deepEqual(at(ctx, i, 5), RED);
  }
  assert.equal(area(all(ctx)), 600);
  assert.ok((ctx as unknown as { paper: { turns: unknown[] } }).paper.turns.length <= 13);
});
