import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { CanvasRenderingContext2D } from '../../native-runtime/canvas-2d-types.js';
import { needsKit } from '../native.js';
import { loadDrawing, type CanvasLike } from './skia.js';

/** `new Image()`: it loads for real, tells when it has, and is drawn. */

interface Loaded {
  src: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  readonly complete: boolean;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  width: number;
  addEventListener(type: string, listener: () => void): void;
  decode(): Promise<void>;
  readPixels(): { width: number; height: number; data: Uint8ClampedArray } | null;
}

async function tools(): Promise<{ picture: () => Loaded; canvas: (width: number, height: number) => { canvas: CanvasLike; ctx: CanvasRenderingContext2D } }> {
  const { Image } = await loadDrawing<{ Image: new () => Loaded }>('browser-image.ts');
  const { OffscreenCanvas } = await loadDrawing<{ OffscreenCanvas: new (width: number, height: number) => CanvasLike }>('canvas-offscreen.ts');
  return {
    picture: () => new Image(),
    canvas: (width, height) => {
      const canvas = new OffscreenCanvas(width, height);
      return { canvas, ctx: canvas.getContext('2d') as CanvasRenderingContext2D };
    },
  };
}

it('a picture written by a canvas is loaded, drawn and read as it was', needsKit, async () => {
  const { picture, canvas } = await tools();
  const { canvas: from, ctx } = canvas(3, 2);
  ctx.fillStyle = 'rgb(10, 200, 30)';
  ctx.fillRect(1, 0, 2, 2);
  const address = from.toDataURL();
  assert.match(address, /^data:image\/png;base64,iVBOR/);

  const image = picture();
  const told: string[] = [];
  image.onload = () => told.push(`load ${image.naturalWidth}`);
  image.addEventListener('load', () => told.push('heard'));
  image.addEventListener('error', () => told.push('error'));
  assert.equal(image.complete, true);
  image.src = address;
  assert.deepEqual([image.src, image.complete, image.naturalWidth, told.length], [address, false, 0, 0]);
  await image.decode();
  await Promise.resolve();
  assert.deepEqual([image.complete, image.naturalWidth, image.naturalHeight, image.width], [true, 3, 2, 3]);
  assert.deepEqual(told, ['load 3', 'heard']);

  const { ctx: on } = canvas(10, 10);
  on.imageSmoothingEnabled = false;
  on.drawImage(image, 0, 0, 6, 4);
  assert.deepEqual([[...on.getImageData(2, 3, 1, 1).data], [...on.getImageData(1, 0, 1, 1).data]], [[10, 200, 30, 255], [0, 0, 0, 0]]);
  // a texture of WebGL is filled from its pixels, the first row on top
  assert.deepEqual([...(image.readPixels()?.data.slice(0, 8) ?? [])], [0, 0, 0, 0, 10, 200, 30, 255]);
});

it('a picture that cannot be read says so, and one whose address changes tells only of the last', needsKit, async () => {
  const { picture, canvas } = await tools();
  const broken = picture();
  let errors = 0;
  broken.onerror = () => (errors += 1);
  broken.onload = () => assert.fail('nothing was loaded');
  broken.src = 'data:image/png;base64,AAAA';
  await assert.rejects(broken.decode(), /cannot be decoded/);
  await Promise.resolve();
  assert.deepEqual([errors, broken.complete, broken.naturalWidth, broken.readPixels()], [1, true, 0, null]);

  const image = picture();
  let loads = 0;
  image.onload = () => (loads += 1);
  image.src = canvas(3, 3).canvas.toDataURL();
  image.src = canvas(5, 5).canvas.toDataURL();
  await image.decode();
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([loads, image.naturalWidth], [1, 5]);
});
